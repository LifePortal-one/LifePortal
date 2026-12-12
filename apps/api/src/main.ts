import 'dotenv/config';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app/app.module';
import { configureApp } from './app/configure-app';
import { loadConfig } from './config/configuration';

/** Nest names every module and every route at start: 700 lines, 15 times a day. Not in production. */
const START_UP_LIST = new Set(['RoutesResolver', 'RouterExplorer', 'InstanceLoader', 'WebSocketsController']);
class ProductionLogger extends ConsoleLogger {
  override log(message: unknown, ...rest: unknown[]) {
    if (!START_UP_LIST.has(String(rest[rest.length - 1]))) super.log(message, ...(rest as [string]));
  }
}

async function bootstrap() {
  // Loaded before the Nest context so a missing variable fails immediately with a clear
  // message rather than midway through dependency injection.
  const config = loadConfig();

  // `rawBody`: GitHub's webhook (spec 049) is checked against the exact bytes it signed.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    ...(process.env['NODE_ENV'] === 'production' ? { logger: new ProductionLogger() } : {}),
  });
  configureApp(app, config);

  await app.listen(config.port);
  Logger.log(
    `Life Portal API listening on http://localhost:${config.port}/api`,
    'Bootstrap',
  );
  if (!config.finnhubApiKey) {
    Logger.warn(
      'FINNHUB_API_KEY is not set — share prices must be entered manually.',
      'Bootstrap',
    );
  }
}

bootstrap();
