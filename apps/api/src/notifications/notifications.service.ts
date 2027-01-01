import { LiveHub } from '../live/live';
import {
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import {
  NOTIFICATION_TYPES,
  type ActivityPage,
  type FeatureAccess,
  type FeatureId,
  type NotificationEvent,
  type NotificationPreferences,
  type NotificationType,
  type NotificationsConfig,
  type PushDeviceSummary,
} from '@life-portal/shared-types';
import {
  collapseCutoff,
  groupActivity,
  notificationTag,
  notificationText,
  pageNotification,
  shouldNotify,
  shouldRemind,
  typeEnabled,
  type ActivityRow,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import {
  NotificationDelivery,
  NotificationPreferencesRecord,
  PushDevice,
} from './notifications.schemas';
import { PushSender } from './push-sender';

/**
 * How one notification type behaves. The module that owns the event registers it, so adding
 * a type (chat, challenges) never changes this file (spec FR-029).
 */
export interface NotificationTypeDef {
  type: NotificationType;
  /** Features the recipient needs besides `push`. */
  requires: FeatureId[];
  /** 0 sends every event; otherwise at most one push per window per collapse key. */
  windowMs: number;
  collapseKey: (event: NotificationEvent) => string;
  /** Same-origin path the notification opens. */
  url: (event: NotificationEvent) => string;
  /** Re-checked at send time, e.g. the recipient can still read the post. */
  canStillSee?: (event: NotificationEvent) => Promise<boolean>;
  /**
   * Skip when the recipient already looks at the target (FR-030). Must be decided here, on
   * the server: iOS forbids a push that shows nothing, so the service worker cannot drop one.
   */
  suppress?: (event: NotificationEvent) => Promise<boolean>;
  /**
   * The event is about the recipient's own doing (a badge they earned), so actor and recipient
   * are the same person. Every other type keeps the `'self'` safeguard.
   */
  selfAllowed?: true;
  /**
   * A personal reminder from the app (spec 025: rest over), not something another member did.
   * Sent only through `remind()`, never `notify()`; it has no actor, so only the recipient's own
   * switches and features apply. Not a way around `selfAllowed`: no member action is involved.
   */
  personal?: true;
  /** LP-266: called once a push of this type reached at least one of the recipient's devices. Never awaited. */
  onDelivered?: (event: NotificationEvent) => Promise<void> | void;
}

/** Supplies Activity rows from data its module owns. Rows by blocked users are filtered here. */
export interface ActivitySource {
  /** `named` false (the bell's number, LP-397): nobody sees the names, so they are not read. */
  rows(userId: string, since: Date, before: Date | undefined, limit: number, named?: boolean): Promise<ActivityRow[]>;
}

/** An unread count that is not Activity, e.g. unread messages, added to the icon badge. */
export interface BadgeSource {
  unseen(userId: string): Promise<number>;
}

const ACTIVITY_DAYS = 30;
const PAGE = 20;
const PER_SOURCE = 50;
const MAX_DEVICES = 10;
const OFFER_PAUSE_MS = 14 * 24 * 60 * 60 * 1000;

/** How long a push may reuse the Activity part of the icon's number, and for how many accounts. */
const COUNT_FOR_MS = 60_000;
const COUNTS_KEPT = 5_000;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly types = new Map<NotificationType, NotificationTypeDef>();
  private readonly activitySources: ActivitySource[] = [];
  private readonly badgeSources: BadgeSource[] = [];
  /** Injectable for tests; "now" is otherwise the only implicit input. */
  now: () => Date = () => new Date();

  constructor(
    @InjectModel(PushDevice.name) private readonly devices: Model<PushDevice>,
    @InjectModel(NotificationPreferencesRecord.name)
    private readonly preferences: Model<NotificationPreferencesRecord>,
    @InjectModel(NotificationDelivery.name)
    private readonly deliveries: Model<NotificationDelivery>,
    private readonly sender: PushSender,
    private readonly access: AccessService,
    private readonly graph: SocialGraphService,
    /** Live updates (`live/live.ts`): the bell refreshes at once. */
    @Optional() private readonly live?: LiveHub,
  ) {}

  /** Spec 040: who manages a page, set by the pages module. A page has no devices of its own. */
  private pageOf?: (userId: string) => Promise<{ name: string; managers: string[]; aiManaged?: boolean } | null>;
  registerPageResolver(resolver: (userId: string) => Promise<{ name: string; managers: string[]; aiManaged?: boolean } | null>) {
    this.pageOf = resolver;
  }

  register(def: NotificationTypeDef) {
    this.types.set(def.type, def);
  }
  registerActivitySource(source: ActivitySource) {
    this.activitySources.push(source);
  }
  registerBadgeSource(source: BadgeSource) {
    this.badgeSources.push(source);
  }

  // ------------------------------------------------------------------ config & preferences

  async config(userId: string): Promise<NotificationsConfig> {
    if (!this.sender.configured) return { available: false };
    const access = await this.accessFor(userId);
    return access?.push && access.social
      ? {
          available: true,
          ...(this.sender.publicKey ? { publicKey: this.sender.publicKey } : {}),
          ...(this.sender.nativeConfigured ? { native: true } : {}),
          ...(this.sender.iosConfigured ? { ios: true } : {}),
        }
      : { available: false };
  }

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    const row = await this.preferences.findOne({ userId }).lean();
    return this.preferencesDto(row);
  }

  async updatePreferences(
    userId: string,
    dto: {
      enabled?: boolean;
      types?: Partial<Record<NotificationType, boolean>>;
      showCommentPreviews?: boolean;
      showMessagePreviews?: boolean;
    },
  ): Promise<NotificationPreferences> {
    const set: Record<string, unknown> = {};
    if (dto.enabled !== undefined) set['enabled'] = dto.enabled;
    if (dto.showCommentPreviews !== undefined)
      set['showCommentPreviews'] = dto.showCommentPreviews;
    if (dto.showMessagePreviews !== undefined)
      set['showMessagePreviews'] = dto.showMessagePreviews;
    for (const [type, value] of Object.entries(dto.types ?? {}))
      if (value !== undefined) set[`types.${type}`] = value;
    // Only userId is seeded on insert, so no field appears in both operators (CLAUDE.md).
    const row = await this.preferences
      .findOneAndUpdate(
        { userId },
        { ...(Object.keys(set).length ? { $set: set } : {}), $setOnInsert: { userId } },
        { upsert: true, new: true },
      )
      .lean();
    return this.preferencesDto(row);
  }

  /**
   * Spec 045: whether one page's notifications reach this manager always (the default) or only on
   * a device that is using the app as that page. 404 for a page they do not manage.
   */
  async setPageMode(userId: string, pageId: string, onlyWhileActing: boolean): Promise<NotificationPreferences> {
    const page = /^[0-9a-f]{24}$/.test(pageId) ? await this.pageOf?.(pageId) : null;
    if (!page?.managers.includes(userId)) throw new NotFoundException({ code: 'NOT_A_MANAGER', message: 'You do not manage that page.' });
    const row = await this.preferences
      .findOneAndUpdate(
        { userId },
        { [onlyWhileActing ? '$addToSet' : '$pull']: { pagesWhileActing: pageId }, $setOnInsert: { userId } },
        { upsert: true, new: true },
      )
      .lean();
    return this.preferencesDto(row);
  }

  async dismissOffer(userId: string): Promise<NotificationPreferences> {
    const row = await this.preferences
      .findOneAndUpdate(
        { userId },
        { $set: { offerDismissedAt: this.now() }, $setOnInsert: { userId } },
        { upsert: true, new: true },
      )
      .lean();
    return this.preferencesDto(row);
  }

  private preferencesDto(
    row: Partial<NotificationPreferencesRecord> | null,
  ): NotificationPreferences {
    const hiddenUntil = row?.offerDismissedAt
      ? new Date(row.offerDismissedAt.getTime() + OFFER_PAUSE_MS)
      : undefined;
    return {
      enabled: row?.enabled === true,
      types: Object.fromEntries(
        NOTIFICATION_TYPES.map((type) => [type, typeEnabled(row ?? undefined, type)]),
      ) as Record<NotificationType, boolean>,
      showCommentPreviews: row?.showCommentPreviews === true,
      showMessagePreviews: row?.showMessagePreviews === true,
      pagesWhileActing: row?.pagesWhileActing ?? [],
      ...(hiddenUntil && hiddenUntil > this.now()
        ? { offerHiddenUntil: hiddenUntil.toISOString() }
        : {}),
    };
  }

  // ------------------------------------------------------------------ devices

  async registerDevice(
    userId: string,
    subscription: { endpoint: string; keys?: { p256dh: string; auth: string }; platform?: 'fcm' | 'apns'; sandbox?: boolean },
    label: string,
    enable: boolean,
    actingAs?: string | null,
  ): Promise<{ id: string }> {
    const now = this.now();
    // Spec 045: a page is recorded only if this person manages it.
    const page = actingAs ? await this.pageOf?.(actingAs) : null;
    const acting = page?.managers.includes(userId) ? actingAs : undefined;
    // Upsert by endpoint: a device signed in by someone new moves to them (FR-008).
    const device = await this.devices
      .findOneAndUpdate(
        { endpoint: subscription.endpoint },
        {
          $set: {
            userId,
            label,
            lastUsedAt: now,
            ...(subscription.keys ? { keys: subscription.keys } : {}),
            ...(subscription.platform ? { platform: subscription.platform } : {}),
            ...(acting ? { actingAs: acting } : {}),
            ...(subscription.sandbox ? { sandbox: true } : {}),
          },
          $setOnInsert: { endpoint: subscription.endpoint },
          // What this registration does not say is cleared, so a device never keeps a stale page or service.
          ...(acting && subscription.sandbox ? {} : { $unset: { ...(acting ? {} : { actingAs: '' }), ...(subscription.sandbox ? {} : { sandbox: '' }) } }),
        },
        { upsert: true, new: true },
      )
      .lean();
    const extra = await this.devices
      .find({ userId })
      .sort({ lastUsedAt: -1 })
      .skip(MAX_DEVICES)
      .select('_id')
      .lean();
    if (extra.length)
      await this.devices.deleteMany({ _id: { $in: extra.map((d) => d._id) } });
    if (enable) {
      // Turning notifications on from a tap enables them; a background re-sync never does.
      await this.preferences.updateOne(
        { userId },
        { $set: { enabled: true }, $setOnInsert: { userId } },
        { upsert: true },
      );
    }
    if (!device) throw new NotFoundException('Device not found.');
    return { id: String(device._id) };
  }

  async listDevices(userId: string): Promise<PushDeviceSummary[]> {
    const rows = await this.devices
      .find({ userId })
      .sort({ lastUsedAt: -1 })
      .select('label createdAt lastUsedAt')
      .lean();
    return rows.map((row) => ({
      id: String(row._id),
      label: row.label,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
    }));
  }

  async removeDevice(userId: string, id: string) {
    if (!isValidObjectId(id)) throw new NotFoundException('Device not found.');
    const result = await this.devices.deleteOne({ _id: id, userId });
    if (!result.deletedCount) throw new NotFoundException('Device not found.');
    return { success: true };
  }

  async unregister(userId: string, endpoint: string) {
    await this.devices.deleteOne({ userId, endpoint });
    return { success: true };
  }

  // ------------------------------------------------------------------ sending

  /**
   * Sends one event to every device of its recipient. Callers do not await it and it never
   * rejects: a failing push service must not fail the like, comment or request (SC-007).
   */
  async notify(event: NotificationEvent): Promise<void> {
    if (this.types.get(event.type)?.personal) return;
    // Live: the recipient's open apps refresh their bell, whatever push does.
    // LP-376: not for a message, which is not in Activity: its own `chat` event refreshes the
    // chats and the unread number.
    if (event.type !== 'message') {
      this.keptCounts.delete(event.recipientId);
      if (event.recipientId !== event.actorId) this.live?.publish([event.recipientId], { type: 'activity', kind: activityKind(event.type) });
    }
    try {
      await this.deliver(event);
    } catch (error) {
      this.logger.warn(
        `Notification ${event.type} not sent: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  /**
   * LP-196: someone undid what a notification was about (unliked, deleted their comment or reply,
   * unsent their message). If the notification last shown for it was about them alone, it is
   * taken back from the recipient's Android phones. One that also named others ("Ana and 2
   * others liked") stays. Like `notify()`, never awaited and never throws.
   */
  async retract(event: Pick<NotificationEvent, 'type' | 'recipientId' | 'actorId' | 'targetId' | 'commentId'>): Promise<void> {
    try {
      const def = this.types.get(event.type);
      if (!def || !this.sender.nativeConfigured || event.actorId === event.recipientId) return;
      const key = def.collapseKey(event as NotificationEvent);
      const shown = await this.deliveries
        .findOneAndUpdate(
          { recipientId: event.recipientId, type: event.type, collapseKey: key, shownActorId: event.actorId, shownOthers: 0, shownAt: { $gte: new Date(this.now().getTime() - 24 * 60 * 60 * 1000) } },
          { $unset: { shownActorId: '', shownAt: '', shownOthers: '' } },
        )
        .lean();
      if (!shown) return;
      const page = (await this.pageOf?.(event.recipientId)) ?? null;
      const holders = page ? page.managers : [event.recipientId];
      const devices = await this.devices.find({ userId: { $in: holders }, platform: 'fcm' }).lean();
      const tag = notificationTag(event.type, page ? `${event.recipientId}:${key}` : key);
      await Promise.all(devices.map((device) => this.sender.retract(device, tag)));
    } catch (error) {
      this.logger.warn(`Notification ${event.type} not taken back: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  /**
   * A personal reminder (a `personal` type) to its recipient. Like `notify()`, callers do not
   * await it and it never rejects.
   */
  async remind(input: { type: NotificationType; recipientId: string; targetId: string }): Promise<void> {
    const def = this.types.get(input.type);
    if (!def?.personal) return;
    try {
      if (!this.sender.configured) return;
      const [prefs, recipientAccess] = await Promise.all([
        this.preferences.findOne({ userId: input.recipientId }).lean(),
        this.accessFor(input.recipientId),
      ]);
      if (!recipientAccess) return;
      if (shouldRemind({ type: input.type, prefs: prefs ?? undefined, requires: def.requires, recipientAccess })) return;
      const event: NotificationEvent = { ...input, actorId: input.recipientId, actorName: '' };
      if (def.suppress && (await def.suppress(event))) return;
      const devices = await this.devices.find({ userId: input.recipientId }).lean();
      if (devices.length) await this.sendToDevices(devices, event, def, prefs ?? undefined, 0);
    } catch (error) {
      this.logger.warn(
        `Reminder ${input.type} not sent: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private async deliver(event: NotificationEvent) {
    const def = this.types.get(event.type);
    if (!def || !this.sender.configured) return;
    // Spec 040/045: a page keeps no switches of its own; its notifications pass the page's checks
    // with everything on, then each manager's own switches decide below.
    const page = (await this.pageOf?.(event.recipientId)) ?? null;
    const [prefs, recipientAccess, actorAccess, connection] = await Promise.all([
      page ? Promise.resolve({ userId: event.recipientId, enabled: true } as NotificationPreferencesRecord) : this.preferences.findOne({ userId: event.recipientId }).lean(),
      this.accessFor(event.recipientId),
      this.accessFor(event.actorId),
      event.actorId === event.recipientId
        ? null
        : this.graph.between(event.actorId, event.recipientId),
    ]);
    // One line per notification says what became of it: a reason or the platforms, never a person.
    const outcome = (what: string) => this.logger.log(`Push ${event.type}: ${what}`);
    if (!recipientAccess || !actorAccess) return outcome('no access');
    const skip = shouldNotify({
      event,
      prefs: prefs ?? undefined,
      requires: def.requires,
      recipientAccess,
      actorAccess,
      connection,
      selfAllowed: def.selfAllowed,
    });
    if (skip) return outcome(`skipped (${skip})`);
    if (def.canStillSee && !(await def.canStillSee(event))) return outcome('skipped (cannot see)');
    if (def.suppress && (await def.suppress(event))) return outcome('skipped (suppressed, e.g. chat open)');
    // Spec 040: a page's notifications go to its managers' devices, labelled as the page's.
    // A page run with AI hears nothing on its manager's phone about what other pages do to it:
    // with many such pages reacting to each other that would be hundreds a day. What a person
    // does still arrives, and the page's Activity lists everything.
    if (page?.aiManaged && (await this.pageOf?.(event.actorId))) return outcome('skipped (page to AI page)');
    let holders = page ? page.managers.filter((id) => id !== event.actorId) : [event.recipientId];
    // A page's notification reaches a manager who has notifications on, and that type on.
    const managerPrefs = page && holders.length ? await this.preferences.find({ userId: { $in: holders } }).lean() : [];
    if (page) {
      const byManager = new Map(managerPrefs.map((row) => [row.userId, row]));
      holders = holders.filter((id) => {
        const own = byManager.get(id);
        return own?.enabled === true && typeEnabled(own, event.type);
      });
    }
    let devices = holders.length ? await this.devices.find({ userId: { $in: holders } }).lean() : [];
    // Spec 045: a manager who chose "only while using the app as this page" hears it only on a
    // device that is using it now.
    if (page && devices.length) {
      const quiet = new Set(managerPrefs.filter((row) => row.pagesWhileActing?.includes(event.recipientId)).map((row) => row.userId));
      devices = devices.filter((device) => !quiet.has(device.userId) || device.actingAs === event.recipientId);
    }
    if (!devices.length) return outcome('no devices');
    const others = await this.collapse(event, def.collapseKey(event), def.windowMs);
    if (others === null) return outcome('collapsed into a recent one');
    await this.sendToDevices(devices, event, def, prefs ?? undefined, others, page ? { id: event.recipientId, name: page.name } : undefined);
  }

  private async sendToDevices(
    devices: (PushDevice & { _id: unknown })[],
    event: NotificationEvent,
    def: NotificationTypeDef,
    prefs: { showCommentPreviews?: boolean; showMessagePreviews?: boolean } | undefined,
    others: number,
    page?: { id: string; name: string },
  ) {
    const key = def.collapseKey(event);
    const text = notificationText(event, {
      showCommentPreviews: prefs?.showCommentPreviews === true,
      showMessagePreviews: prefs?.showMessagePreviews === true,
      others,
    });
    // Spec 045: your own notification opens as you (`as=me`), even if the app was acting as a page.
    const own = def.url(event);
    const shown = page ? pageNotification(text, own, page) : { ...text, url: `${own}${own.includes('?') ? '&' : '?'}as=me` };
    const tag = notificationTag(event.type, page ? `${page.id}:${key}` : key);
    // The badge is the device owner's own count; a page's unread items do not add to it.
    const badges = new Map<string, number>();
    for (const device of devices) if (!badges.has(device.userId)) badges.set(device.userId, await this.badgeCount(device.userId));
    let delivered = false;
    await Promise.all(
      devices.map(async (device) => {
        const payload = { ...shown, tag, badge: badges.get(device.userId) ?? 0 };
        // The apps draw a rest-over alarm themselves (LP-136): the server's would ring twice.
        if ((device.platform === 'fcm' || device.platform === 'apns') && event.type === 'restOver') return;
        // A person's own message can be answered from the notification; a page's needs the app.
        const replyTo = event.type === 'message' && !page ? event.targetId : undefined;
        const result = await this.sender.send(device, payload, notificationChannel(event.type), replyTo);
        this.logger.log(`Push ${event.type}: ${device.platform ?? 'web'} ${result}`);
        if (result === 'gone')
          await this.devices.deleteOne({ _id: device._id, endpoint: device.endpoint });
        else if (result === 'ok') {
          delivered = true;
          await this.devices.updateOne(
            { _id: device._id },
            { $set: { lastSuccessAt: this.now() } },
          );
        }
      }),
    );
    if (delivered && def.onDelivered) void Promise.resolve(def.onDelivered(event)).catch(() => undefined);
    // LP-196: what is now on the phones, so an undo by this person can take it back.
    await this.deliveries.updateOne(
      { recipientId: event.recipientId, type: event.type, collapseKey: key },
      { $set: { shownActorId: event.actorId, shownAt: this.now(), shownOthers: others }, $setOnInsert: { lastSentAt: this.now(), suppressed: 0 } },
      { upsert: true },
    );
  }

  /**
   * Atomic collapse step (research R4). Returns how many sends were skipped since the last
   * one, or `null` when this one falls inside the window and must not be sent.
   */
  private async collapse(
    event: NotificationEvent,
    collapseKey: string,
    windowMs: number,
  ): Promise<number | null> {
    if (windowMs <= 0) return 0;
    const now = this.now();
    const key = { recipientId: event.recipientId, type: event.type, collapseKey };
    for (let attempt = 0; attempt < 2; attempt++) {
      const due = await this.deliveries
        .findOneAndUpdate(
          { ...key, lastSentAt: { $lte: collapseCutoff(now, windowMs) } },
          { $set: { lastSentAt: now, suppressed: 0 } },
        )
        .lean();
      if (due) return due.suppressed;
      const inside = await this.deliveries.updateOne(key, { $inc: { suppressed: 1 } });
      if (inside.matchedCount) return null;
      try {
        await this.deliveries.create({ ...key, lastSentAt: now, suppressed: 0 });
        return 0;
      } catch (error) {
        // Another like arrived at the same moment and created the row first: decide again.
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }
    return null;
  }

  private async accessFor(userId: string): Promise<FeatureAccess | null> {
    try {
      return (await this.access.forUser(userId)).access;
    } catch (error) {
      if (error instanceof UnauthorizedException) return null;
      throw error;
    }
  }

  // ------------------------------------------------------------------ activity & badge

  private floor(): Date {
    return new Date(this.now().getTime() - ACTIVITY_DAYS * 24 * 60 * 60 * 1000);
  }

  /**
   * Rows from every source, without the member's own actions or anyone blocked. A type that is
   * about the member's own doing (`selfAllowed`, e.g. a badge) is the exception.
   */
  private async rows(userId: string, since: Date, before: Date | undefined, limit: number, named = true) {
    const [blocked, ...batches] = await Promise.all([
      this.graph.blockedUserIds(userId),
      ...this.activitySources.map((source) => source.rows(userId, since, before, limit, named)),
    ]);
    const hidden = new Set(blocked);
    return {
      full: batches.some((batch) => batch.length >= limit),
      rows: batches
        .flat()
        .filter(
          (row) =>
            (row.actorId !== userId || this.types.get(row.type)?.selfAllowed) &&
            !hidden.has(row.actorId),
        ),
    };
  }

  async activity(userId: string, before?: Date): Promise<ActivityPage> {
    const [prefs, { rows, full }] = await Promise.all([
      this.preferences.findOne({ userId }).select('activitySeenAt').lean(),
      this.rows(userId, this.floor(), before, PER_SOURCE),
    ]);
    const grouped = groupActivity(rows, prefs?.activitySeenAt);
    const items = grouped.slice(0, PAGE);
    const last = items[items.length - 1];
    return {
      items,
      ...(last && (grouped.length > PAGE || full) ? { nextBefore: last.createdAt } : {}),
    };
  }

  /** The icon badge: unseen Activity items plus any module's own unread count. */
  /** The bell's number: Activity not seen yet. Unread messages have their own count on Messages. */
  async activityCount(userId: string): Promise<number> {
    const prefs = await this.preferences
      .findOne({ userId })
      .select('activitySeenAt')
      .lean();
    const seenAt = prefs?.activitySeenAt;
    const floor = this.floor();
    const since = seenAt && seenAt > floor ? seenAt : floor;
    const { rows } = await this.rows(userId, since, undefined, 100, false);
    return groupActivity(rows, seenAt).filter((item) => item.unseen).length;
  }

  /**
   * The app icon's number: Activity not seen plus unread messages (the badge sources). For a push:
   * the Activity part may be a minute old (LP-376), since working it out reads every source and a
   * conversation would pay for it with every message. `notify()` drops it for whoever it tells.
   */
  async badgeCount(userId: string): Promise<number> {
    const kept = this.keptCounts.get(userId);
    const [activity, others] = await Promise.all([
      kept && this.now().getTime() - kept.at < COUNT_FOR_MS ? kept.count : this.keepCount(userId),
      this.otherUnseen(userId),
    ]);
    return activity + others;
  }

  private async otherUnseen(userId: string): Promise<number> {
    const counts = await Promise.all(this.badgeSources.map((source) => source.unseen(userId)));
    return counts.reduce((sum, n) => sum + n, 0);
  }

  /** Reads the Activity count now, and keeps it for the pushes of the next minute. */
  private keepCount(userId: string): Promise<number> {
    const entry = { at: this.now().getTime(), count: this.activityCount(userId) };
    if (this.keptCounts.size >= COUNTS_KEPT) this.keptCounts.clear();
    this.keptCounts.set(userId, entry);
    entry.count.catch(() => {
      if (this.keptCounts.get(userId) === entry) this.keptCounts.delete(userId);
    });
    return entry.count;
  }
  private readonly keptCounts = new Map<string, { at: number; count: Promise<number> }>();

  /** `GET /activity/unseen`: the bell's count, and the app icon's (which adds unread messages). */
  async unseen(userId: string): Promise<{ count: number; badge: number }> {
    const [count, others] = await Promise.all([this.keepCount(userId), this.otherUnseen(userId)]);
    return { count, badge: count + others };
  }

  async markSeen(userId: string) {
    await this.preferences.updateOne(
      { userId },
      { $set: { activitySeenAt: this.now() }, $setOnInsert: { userId } },
      { upsert: true },
    );
    return this.unseen(userId);
  }
}

/** What on screen a new Activity item can change (LP-376), so the app reads only that again. */
function activityKind(type: NotificationType): 'friend' | 'post' | 'other' {
  if (type === 'friendRequest' || type === 'friendAccepted') return 'friend';
  if (type === 'postLike' || type === 'postRepost' || type === 'postComment' || type === 'commentReply' || type === 'commentLike' || type === 'commentMention') return 'post';
  return 'other';
}

/**
 * LP-134: the Android notification channel a type goes to, each switchable in the phone's
 * settings: messages, people and posts, training (badges, tournaments), and reminders.
 */
export function notificationChannel(type: NotificationType): 'messages' | 'social' | 'training' | 'reminders' {
  if (type === 'message') return 'messages';
  if (type === 'restOver' || type === 'aiUsage' || type === 'coachReview' || type === 'moneyReview' || type === 'challengeNudge' || type === 'creatorProgram') return 'reminders';
  if (type === 'badgeEarned' || type.startsWith('tournament')) return 'training';
  return 'social';
}
