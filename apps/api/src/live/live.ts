import type { IncomingMessage } from 'node:http';
import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { type OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import { isValidObjectId, type Model } from 'mongoose';
import type { WebSocket } from 'ws';
import type { JwtPayload } from '@life-portal/shared-types';
import { CONFIG, type AppConfig } from '../config/configuration';
import { NATIVE_APP_ORIGINS } from '../app/native-origins';
import { AuthModule } from '../auth/auth.module';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { SessionsService } from '../auth/sessions.service';

/**
 * Live updates: one websocket per open app (`/api/live`). It carries no content, only "this
 * changed": `{type: 'chat', conversationId}` (a message sent, unsent or read) and
 * `{type: 'activity'}` (something for the bell). The app then reads through the normal routes, so
 * every access rule still applies and nothing private travels on the socket.
 *
 * A socket proves itself with its first message, `{type: 'auth', token}` (an access token, never
 * in the address, which would reach logs). It is checked exactly as a request is: an access token,
 * its sign-in still live (re-checked every few minutes), never the phone's background-sync token.
 * One server, so the fan-out is in memory; several would need Redis (docs/modules/live.md).
 */
export type LiveEvent =
  | { type: 'chat'; conversationId: string }
  /** `kind`: what else it can change (LP-376): friend requests, a post's counts, or only the bell. */
  | { type: 'activity'; kind?: 'friend' | 'post' | 'other' }
  /**
   * The person's own workout changed, perhaps on another of their devices (LP-374). `by` is the key
   * the device gave the write (`Idempotency-Key`): the one that made it need not read it (LP-403).
   */
  | { type: 'training'; by?: string }
  /** What the coach is doing in this person's answer now (LP-380): labels, never content. */
  | { type: 'coachStep'; steps: string[] }
  /** Someone you chat with came online or went away (only between people who both show it). */
  | { type: 'presence'; userId: string; online: boolean }
  /** The other member is typing in this conversation (same rule). */
  | { type: 'typing'; conversationId: string; userId?: string };

type PresenceListener = (userId: string, online: boolean) => void;
type MessageListener = (userId: string, message: Record<string, unknown>) => void;

const AUTH_WITHIN_MS = 5_000;
const PING_EVERY_MS = 30_000;
const RECHECK_EVERY_MS = 5 * 60_000;
const SOCKETS_PER_ACCOUNT = 10;
/** Accounts whose last change is remembered; past it, all are forgotten (and everyone reads once more). */
const CHANGES_KEPT = 20_000;

interface Live {
  userId: string;
  sessionId: string;
  alive: boolean;
}

@Injectable()
export class LiveHub implements OnModuleDestroy {
  private readonly logger = new Logger('Live');
  private readonly sockets = new Map<string, Set<WebSocket>>();
  private readonly state = new WeakMap<WebSocket, Live>();
  private readonly heartbeat: NodeJS.Timeout;
  private readonly presenceListeners = new Set<PresenceListener>();
  private readonly messageListeners = new Set<MessageListener>();
  private readonly recheck: NodeJS.Timeout;

  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: SessionsService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {
    this.heartbeat = setInterval(() => this.ping(), PING_EVERY_MS);
    this.recheck = setInterval(() => void this.recheckSessions(), RECHECK_EVERY_MS);
    this.heartbeat.unref?.();
    this.recheck.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.heartbeat);
    clearInterval(this.recheck);
  }

  /** Who may open a socket: the web app's origins and the apps', or no browser at all. */
  originAllowed(origin: string | undefined): boolean {
    return !origin || [...this.config.corsOrigins, ...NATIVE_APP_ORIGINS].includes(origin);
  }

  /** The token's account and sign-in, or nothing: the same rules as `JwtStrategy`. */
  async verify(token: unknown): Promise<{ userId: string; sessionId: string } | null> {
    if (typeof token !== 'string' || token.length > 4096) return null;
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token, { secret: this.config.jwtSecret });
      if (payload.typ !== 'access' || payload.scope || !payload.sid) return null;
      if (!(await this.sessions.isLive(payload.sub, payload.sid, new Date(), payload.pid))) return null;
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return null;
    }
  }

  /** Whether the account has the app open somewhere now. */
  isOnline(userId: string): boolean {
    return (this.sockets.get(userId)?.size ?? 0) > 0;
  }

  /** Told when an account's first socket opens and when its last one closes. */
  onPresence(listener: PresenceListener): () => void {
    this.presenceListeners.add(listener);
    return () => this.presenceListeners.delete(listener);
  }

  /** Told of each message a proven socket sends (`typing`, …), with whose socket it is. */
  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  received(userId: string, message: Record<string, unknown>) {
    for (const listener of this.messageListeners) {
      try {
        listener(userId, message);
      } catch {
        /* a listener never breaks the socket */
      }
    }
  }

  private presenceChanged(userId: string, online: boolean) {
    for (const listener of this.presenceListeners) {
      try {
        listener(userId, online);
      } catch {
        /* never breaks the socket */
      }
    }
  }

  add(socket: WebSocket, who: { userId: string; sessionId: string }): boolean {
    const set = this.sockets.get(who.userId) ?? new Set<WebSocket>();
    if (set.size >= SOCKETS_PER_ACCOUNT) return false;
    const first = set.size === 0;
    set.add(socket);
    this.sockets.set(who.userId, set);
    if (first) this.presenceChanged(who.userId, true);
    this.state.set(socket, { ...who, alive: true });
    socket.on('pong', () => {
      const live = this.state.get(socket);
      if (live) live.alive = true;
    });
    socket.on('close', () => this.remove(socket));
    return true;
  }

  private remove(socket: WebSocket) {
    const live = this.state.get(socket);
    if (!live) return;
    const set = this.sockets.get(live.userId);
    if (!set?.delete(socket)) return;
    if (!set.size) {
      this.sockets.delete(live.userId);
      this.presenceChanged(live.userId, false);
    }
  }

  /**
   * Tells these accounts something changed. A page's managers hear about the page's. Never
   * awaited by the change that caused it, and never throws.
   */
  publish(accountIds: readonly string[], event: LiveEvent): void {
    if (event.type !== 'typing' && event.type !== 'coachStep') this.note(accountIds);
    void this.deliver(accountIds, event).catch((error) => this.logger.warn(`Live event not sent: ${error instanceof Error ? error.message : 'unknown'}`));
  }

  /**
   * LP-397: when something last changed for an account, connected or not, so that an app whose
   * connection opens just after it read everything can tell that nothing happened in between and
   * not read it all again. From before this process, nobody knows: then it is the start.
   */
  changedAt(userId: string): number {
    return this.changed.get(userId) ?? this.knownSince;
  }
  private knownSince = Date.now();
  private readonly changed = new Map<string, number>();

  /** Notes a change for accounts that are not told of it because they are not connected. */
  note(accountIds: readonly string[]) {
    const now = Date.now();
    if (this.changed.size > CHANGES_KEPT) {
      this.changed.clear();
      this.knownSince = now;
    }
    for (const id of accountIds) if (typeof id === 'string' && id) this.changed.set(id, now);
  }

  private async deliver(accountIds: readonly string[], event: LiveEvent) {
    const ids = new Set(accountIds.filter((id) => typeof id === 'string' && id));
    if (!ids.size || !this.sockets.size) return;
    // A workout (or a coach's answer) is a person's own: nobody manages it, so there is nobody else to look for.
    // Nor does anyone with a socket of their own need looking up: a page never has one (LP-376).
    const unknown = event.type === 'training' || event.type === 'coachStep' ? [] : [...ids].filter((id) => !this.sockets.has(id) && isValidObjectId(id));
    const pages = !unknown.length ? [] : await this.users
      .find({ _id: { $in: unknown }, kind: 'page' })
      .select('managers')
      .lean<{ managers?: string[] }[]>();
    for (const page of pages) for (const manager of page.managers ?? []) ids.add(manager);
    const text = JSON.stringify(event);
    for (const id of ids) for (const socket of this.sockets.get(id) ?? []) if (socket.readyState === 1) socket.send(text);
  }

  /** How many are connected (for the slow-call log's neighbours; no one is named). */
  count(): number {
    let total = 0;
    for (const set of this.sockets.values()) total += set.size;
    return total;
  }

  private ping() {
    for (const set of this.sockets.values())
      for (const socket of set) {
        const live = this.state.get(socket);
        if (!live) continue;
        if (!live.alive) {
          socket.terminate();
          continue;
        }
        live.alive = false;
        socket.ping();
      }
  }

  /** A sign-in that ended (signed out, everywhere, a new password) closes its sockets. */
  private async recheckSessions() {
    const open = [...this.sockets.values()].flatMap((set) => [...set]).flatMap((socket) => {
      const live = this.state.get(socket);
      return live ? [{ socket, sessionId: live.sessionId }] : [];
    });
    if (!open.length) return;
    // A read that failed ends nobody's connection.
    const ended = await this.sessions.ended(open.map((each) => each.sessionId)).catch(() => new Set<string>());
    for (const each of open) if (ended.has(each.sessionId)) each.socket.close(4001, 'signed out');
  }
}

@WebSocketGateway({ path: '/api/live' })
export class LiveGateway implements OnGatewayConnection {
  constructor(private readonly hub: LiveHub) {}

  handleConnection(socket: WebSocket, request: IncomingMessage) {
    if (!this.hub.originAllowed(request.headers.origin)) {
      socket.close(4003, 'origin');
      return;
    }
    const timer = setTimeout(() => socket.close(4001, 'auth'), AUTH_WITHIN_MS);
    let proven = false;
    let account: string | null = null;
    socket.on('message', (raw) => {
      let message: { type?: unknown; token?: unknown } = {};
      try {
        message = JSON.parse(String(raw)) as typeof message;
      } catch {
        /* not ours */
      }
      if (proven) {
        if (account && message && typeof message === 'object') this.hub.received(account, message as Record<string, unknown>);
        return;
      }
      if (message.type !== 'auth') return;
      void this.hub.verify(message.token).then((who) => {
        clearTimeout(timer);
        if (!who) return socket.close(4001, 'auth');
        if (!this.hub.add(socket, who)) return socket.close(4008, 'too many');
        proven = true;
        account = who.userId;
        socket.send(JSON.stringify({ type: 'ready', changedAt: this.hub.changedAt(who.userId) }));
      });
    });
    socket.on('close', () => clearTimeout(timer));
  }
}

@Global()
@Module({
  imports: [AuthModule, JwtModule.register({}), MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
  providers: [LiveHub, LiveGateway],
  exports: [LiveHub],
})
export class LiveModule {}
