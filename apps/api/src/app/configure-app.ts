import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import type { AppConfig } from '../config/configuration';
import { McpOAuthService } from '../mcp/oauth.service';
import { webProxyMiddleware } from './web-proxy';
import { NATIVE_APP_ORIGINS } from './native-origins';
import { WsAdapter } from '@nestjs/platform-ws';
import { logDatabaseDistance, requestTiming } from './request-timing';
import { requestMemo } from '../common/request-memo';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

const DISTANCE_AFTER_MS = 10_000;

/**
 * Everything `main.ts` does to the app between creating it and listening. Shared with the
 * integration tests (`integration/harness.ts`, issue #22) so they exercise the same prefix, body
 * parser, validation and CORS as production rather than a look-alike.
 */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.setGlobalPrefix('api');
  // LP-156: slow calls logged by route pattern, time and query count (no ids, no person).
  app.use(requestTiming());
  app.use(requestMemo());
  // LP-379: once the start itself is over, or the pings wait behind it and measure that instead.
  setTimeout(() => void logDatabaseDistance(app.get<Connection>(getConnectionToken())), DISTANCE_AFTER_MS).unref();
  // LP-379: every answer is somebody's: no browser or proxy may keep one unless its route says so
  // (it sets its own value later). Nothing is kept, so nothing is ever asked "still the same?"
  // either, and hashing every body for an ETag bought nothing.
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.set('etag', false);
  // Render terminates TLS one proxy hop away, so `req.ip` must come from that hop's
  // X-Forwarded-For. Needed by the OAuth server and, since #27, by sign-in's per-IP rate limits:
  // without it every request would carry the proxy's address and share one limit. Never trust
  // more hops than really exist, or a client could choose its own IP.
  if (config.trustProxyHops > 0) app.getHttpAdapter().getInstance().set('trust proxy', config.trustProxyHops);
  // Issue #29: requests through the web app's own `/api` carry a proof and the visitor's address.
  app.use(webProxyMiddleware(config.webProxySecret, config.trustProxyHops));
  const oauth = app.get(McpOAuthService);
  if (oauth.enabled) app.use(oauth.router());

  app.useBodyParser('json', { limit: '2mb' });

  app.useGlobalPipes(
    new ValidationPipe({
      // `whitelist` plus `forbidNonWhitelisted` turn an unexpected field into a 400 rather
      // than silently dropping it, which catches renamed fields during refactors.
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // LP-130: the iPhone and Android apps' pages come from the phone (`capacitor://localhost` on iOS,
  // `https://localhost` on Android) and call the API with a bearer token, never a cookie.
  // maxAge: browsers may reuse a preflight answer (Safari up to 10 min, Chrome 2 h) instead of asking
  // before every request; in the app every request is cross-origin, so this halves the round trips.
  app.enableCors({ origin: [...config.corsOrigins, ...NATIVE_APP_ORIGINS], credentials: true, maxAge: 7200 });
  app.enableShutdownHooks();
  // Live updates (`live/live.ts`): plain websockets on the same server and port.
  app.useWebSocketAdapter(new WsAdapter(app));
}

export { NATIVE_APP_ORIGINS } from './native-origins';

