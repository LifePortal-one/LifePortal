import { Injectable, Module, NotFoundException } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import {
  AUDIENCES,
  MAX_GROUP_GIFT_MEMBERS,
  RESERVATION_MODES,
  SUPPORTED_CURRENCIES,
  type Audience,
  type Currency,
  type FxContext,
  type ReservationMode,
  type WishlistSummary,
} from '@life-portal/shared-types';
import {
  addDays,
  audienceAllows,
  canLetGo,
  effectiveWishAudience,
  lapsesOf,
  reservationHolders,
  summariseWishes,
  wishReminderFor,
  wishState,
} from '@life-portal/shared-domain';
import { baseSchemaOptions, centsField, dayField } from '../common/mongoose';

/**
 * LP-457: the wishlist's storage. A wish belongs to its wisher (`userId`); its one reservation is
 * a subdocument, so taking it is a single conditional write and two people cannot both get it.
 * A reservation's lapse is never written: it is read from `giftBy` against the day asked about.
 *
 * LP-468: a group gift lives on its reservation too (members, requests, invites), so joining and
 * leaving are single conditional writes as well. A reservation that lapsed is copied into `lapses`
 * only when something replaces it, because the wisher keeps seeing who let the day pass.
 *
 * This module knows nothing of profiles, so Social (the portal widget) and Posts (a wish in a
 * post) can use it without a cycle; the people-facing reads live in `wishlist.module.ts`.
 */
@Schema({ _id: false })
export class WishGroupPerson {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) at!: Date;
  /** Members: what they said they will put in, in the wish's currency. */
  @Prop(centsField) pledgeCents?: number;
  /** Invites: who invited them. */
  @Prop() by?: string;
}
const WishGroupPersonSchema = SchemaFactory.createForClass(WishGroupPerson);

@Schema({ _id: false })
export class WishGroup {
  /** Anyone who may see the wish joins without asking; otherwise the organiser approves. */
  @Prop() open?: boolean;
  /** In the order they joined: the first is the organiser's successor when the organiser leaves. */
  @Prop({ type: [WishGroupPersonSchema], default: [] }) members!: WishGroupPerson[];
  @Prop({ type: [WishGroupPersonSchema], default: [] }) requests!: WishGroupPerson[];
  @Prop({ type: [WishGroupPersonSchema], default: [] }) invites!: WishGroupPerson[];
  /** The group's chat, once a member started it (a group conversation that follows the members). */
  @Prop() conversationId?: string;
}

@Schema({ _id: false })
export class WishReservation {
  /** Who reserved it; for a group gift, its organiser (always one of its members). */
  @Prop({ required: true }) userId!: string;
  @Prop({ type: String, required: true, enum: RESERVATION_MODES }) mode!: ReservationMode;
  /** Never moved once set (LP-468). */
  @Prop(dayField) giftBy?: string;
  @Prop(dayField) giftedAt?: string;
  @Prop({ required: true }) at!: Date;
  @Prop({ type: SchemaFactory.createForClass(WishGroup) }) group?: WishGroup;
  /** LP-468: which reminders went out (`letGo`, `today`, `lapsed`), so each goes once. Bookkeeping. */
  @Prop({ type: [String], default: undefined }) reminded?: string[];
}

@Schema({ _id: false })
export class WishLapse {
  @Prop({ type: [String], required: true }) userIds!: string[];
  @Prop({ ...dayField, required: true }) giftBy!: string;
}

@Schema({ _id: false })
export class WishImageFile {
  @Prop({ required: true }) key!: string;
  @Prop({ required: true }) width!: number;
  @Prop({ required: true }) height!: number;
}

@Schema({ ...baseSchemaOptions, collection: 'wishes' })
export class Wish {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true, trim: true }) title!: string;
  @Prop() url?: string;
  @Prop() notes?: string;
  @Prop(centsField) priceCents?: number;
  @Prop({ type: String, required: true, enum: SUPPORTED_CURRENCIES }) currency!: Currency;
  /** Absent: the wish follows the list's audience (`settings.moduleVisibility.wishlist`). */
  @Prop({ type: String, enum: AUDIENCES }) audience?: Audience;
  @Prop(dayField) receivedAt?: string;
  @Prop({ type: SchemaFactory.createForClass(WishReservation) }) reservation?: WishReservation;
  /** LP-468: the wisher's own order, smallest first; the first still wished for is "most wanted". */
  @Prop() rank?: number;
  /** LP-468: the app's own copy of its picture; the key never leaves the API. */
  @Prop({ type: SchemaFactory.createForClass(WishImageFile) }) image?: WishImageFile;
  /** LP-468: reservations that let their day pass and were then replaced, newest first. */
  @Prop({ type: [SchemaFactory.createForClass(WishLapse)], default: undefined }) lapses?: WishLapse[];
  /** LP-468: people who let a dated reservation of this go: they may reserve it only in their name. */
  @Prop({ type: [String], default: undefined }) letGo?: string[];
  createdAt!: Date;
}

export const WishSchema = SchemaFactory.createForClass(Wish);
// "What I reserved for other people".
WishSchema.index({ 'reservation.userId': 1 });
// LP-468: the group gifts someone is in, asked to join or was invited to.
WishSchema.index({ 'reservation.group.members.userId': 1 });
// LP-468: the reminders job reads the dated reservations of three days.
WishSchema.index({ 'reservation.giftBy': 1 });

/** A stored wish as read with `lean()`. */
export type WishRow = Wish & { _id: unknown };

export interface WishWrite {
  title?: string;
  url?: string;
  notes?: string;
  /** `null` on an update clears it. */
  priceCents?: number | null;
  currency?: Currency;
  audience?: Audience | null;
}

/** Optional text fields: an empty string clears them. */
const CLEARABLE = ['url', 'notes'] as const;

/** A reservation's filter on the version that was read, so a write never acts on a newer one. */
function sameReservation(row: WishRow): Record<string, unknown> {
  return row.reservation ? { 'reservation.at': row.reservation.at } : { reservation: { $exists: false } };
}

/** `$push` of the current reservation into `lapses` when its day passed without the gift. */
function keepLapse(row: WishRow, today: string): Record<string, unknown> {
  const current = row.reservation;
  if (!current || current.giftedAt || !current.giftBy || current.giftBy >= today) return {};
  return { $push: { lapses: { $each: [{ userIds: reservationHolders(current), giftBy: current.giftBy }], $position: 0, $slice: 20 } } };
}

export type GroupChange =
  | { kind: 'joined' }
  | { kind: 'requested' }
  | { kind: 'already' };

@Injectable()
export class WishlistService {
  constructor(@InjectModel(Wish.name) private readonly wishes: Model<Wish>) {}

  /** In the wisher's order (LP-468): ranked first, then the oldest. */
  own(userId: string): Promise<WishRow[]> {
    return this.wishes.find({ userId }).sort({ rank: 1, createdAt: 1 }).lean<WishRow[]>();
  }

  async byId(id: string): Promise<WishRow | null> {
    if (!isValidObjectId(id)) return null;
    return this.wishes.findById(id).lean<WishRow>();
  }

  /** A new wish goes to the bottom of the list. */
  async create(userId: string, input: Omit<WishWrite, 'priceCents'> & { title: string; currency: Currency; priceCents?: number }): Promise<WishRow> {
    const { audience, ...rest } = input;
    const last = await this.wishes.findOne({ userId, rank: { $exists: true } }).sort({ rank: -1 }).select('rank').lean<{ rank?: number }>();
    const count = last ? 0 : await this.wishes.countDocuments({ userId });
    const created = await this.wishes.create({
      ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined && value !== '')),
      ...(audience ? { audience } : {}),
      rank: last?.rank !== undefined ? last.rank + 1 : count,
      userId,
    });
    return created.toObject() as unknown as WishRow;
  }

  async update(userId: string, id: string, input: WishWrite): Promise<WishRow> {
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue;
      if (value === null) unset[key] = '';
      else if ((CLEARABLE as readonly string[]).includes(key) && value === '') unset[key] = '';
      else set[key] = value;
    }
    const updated = await this.wishes
      .findOneAndUpdate(
        { _id: this.objectId(id), userId },
        { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<WishRow>();
    if (!updated) throw new NotFoundException('Wish not found.');
    return updated;
  }

  /** LP-468: the wisher's order. Wishes left out keep their place numbers. */
  async order(userId: string, ids: string[]): Promise<void> {
    const valid = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (!valid.length) return;
    await this.wishes.bulkWrite(valid.map((id, rank) => ({ updateOne: { filter: { _id: id, userId }, update: { $set: { rank } } } })));
  }

  /** Deletes a wish and answers it as it was, so its picture can be deleted too. */
  async remove(userId: string, id: string): Promise<WishRow> {
    const deleted = await this.wishes.findOneAndDelete({ _id: this.objectId(id), userId }).lean<WishRow>();
    if (!deleted) throw new NotFoundException('Wish not found.');
    return deleted;
  }

  /** LP-468: sets (or, with null, takes away) a wish's picture; answers the one it replaced. */
  async setImage(userId: string, id: string, image: WishImageFile | null): Promise<WishImageFile | undefined> {
    const before = await this.wishes
      .findOneAndUpdate({ _id: this.objectId(id), userId }, image ? { $set: { image } } : { $unset: { image: '' } })
      .select('image')
      .lean<{ image?: WishImageFile }>();
    if (!before) throw new NotFoundException('Wish not found.');
    return before.image;
  }

  /**
   * The wisher got it (or takes that back). Receiving it while someone's reservation still holds
   * credits them with the gift; a reservation that had lapsed is dropped, and kept as a lapse.
   */
  async setReceived(userId: string, id: string, received: boolean, today: string): Promise<WishRow> {
    const wish = await this.wishes.findOne({ _id: this.objectId(id), userId }).lean<WishRow>();
    if (!wish) throw new NotFoundException('Wish not found.');
    const update = received
      ? wish.reservation && !wish.reservation.giftedAt && wishState(wish, today) === 'reserved'
        ? { $set: { receivedAt: today, 'reservation.giftedAt': today } }
        : wish.reservation && !wish.reservation.giftedAt
          ? { $set: { receivedAt: today }, $unset: { reservation: '' }, ...keepLapse(wish, today) }
          : { $set: { receivedAt: today } }
      : { $unset: { receivedAt: '', 'reservation.giftedAt': '' } };
    return (await this.wishes.findOneAndUpdate({ _id: wish._id, userId }, update, { returnDocument: 'after' }).lean<WishRow>())!;
  }

  /**
   * Takes the reservation for `userId` in one conditional write, against the version of the wish
   * that was read: only when nobody holds it (none, or one whose day passed without the gift,
   * which is then kept in `lapses`). Never on one's own wish or one already received. A reservation
   * is never changed once made (LP-468): the caller refuses one that is already the viewer's.
   * Null: someone else got there first.
   */
  async reserve(row: WishRow, userId: string, mode: ReservationMode, giftBy: string | undefined, today: string, group?: { open: boolean }): Promise<WishRow | null> {
    if (row.userId === userId || row.receivedAt) return null;
    const at = new Date();
    return this.wishes
      .findOneAndUpdate(
        {
          _id: row._id,
          userId: { $ne: userId },
          receivedAt: { $exists: false },
          ...sameReservation(row),
          $or: [{ reservation: { $exists: false } }, { 'reservation.giftedAt': { $exists: false }, 'reservation.giftBy': { $lt: today } }],
        },
        {
          $set: {
            reservation: {
              userId,
              mode,
              ...(giftBy ? { giftBy } : {}),
              at,
              ...(group ? { group: { ...(group.open ? { open: true } : {}), members: [{ userId, at }], requests: [], invites: [] } } : {}),
            },
          },
          ...keepLapse(row, today),
        },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<WishRow>();
  }

  /**
   * Lets go of your own reservation (not a group's: members leave), only while it may still be let
   * go: without a date, or until two days before it. Letting go of a dated one is remembered, so
   * the date cannot be pushed back by reserving again.
   */
  async release(row: WishRow, userId: string, today: string): Promise<boolean> {
    const current = row.reservation;
    if (!current || current.userId !== userId || (current.group?.members.length ?? 0) > 1 || !canLetGo(current, today)) return false;
    const done = await this.wishes.updateOne(
      { _id: row._id, ...sameReservation(row), 'reservation.giftedAt': { $exists: false } },
      { $unset: { reservation: '' }, ...(current.giftBy ? { $addToSet: { letGo: userId } } : {}) },
    );
    return done.modifiedCount > 0;
  }

  /** You gave it (you, or anyone in its group): only while the reservation still holds. */
  async markGiven(id: string, userId: string, today: string): Promise<boolean> {
    const done = await this.wishes.updateOne(
      {
        _id: this.objectId(id),
        $and: [
          { $or: [{ 'reservation.userId': userId }, { 'reservation.group.members.userId': userId }] },
          { $or: [{ 'reservation.giftBy': { $exists: false } }, { 'reservation.giftBy': { $gte: today } }] },
        ],
        'reservation.giftedAt': { $exists: false },
      },
      { $set: { 'reservation.giftedAt': today } },
    );
    return done.modifiedCount > 0;
  }

  /** Wishes `userId` reserved for other people, alone or in a group, newest reservation first. */
  reservedBy(userId: string): Promise<WishRow[]> {
    return this.wishes
      .find({ $or: [{ 'reservation.userId': userId }, { 'reservation.group.members.userId': userId }] })
      .sort({ 'reservation.at': -1 })
      .limit(200)
      .lean<WishRow[]>();
  }

  // ------------------------------------------------------------ group gifts (LP-468)

  /** The holder of a reservation turns it into a group gift, as its organiser. */
  async startGroup(row: WishRow, userId: string, open: boolean): Promise<boolean> {
    const done = await this.wishes.updateOne(
      { _id: row._id, ...sameReservation(row), 'reservation.userId': userId, 'reservation.group': { $exists: false }, 'reservation.giftedAt': { $exists: false } },
      { $set: { 'reservation.group': { ...(open ? { open: true } : {}), members: [{ userId, at: new Date() }], requests: [], invites: [] } } },
    );
    return done.modifiedCount > 0;
  }

  async setGroupOpen(row: WishRow, organiserId: string, open: boolean): Promise<boolean> {
    const done = await this.wishes.updateOne(
      { _id: row._id, ...sameReservation(row), 'reservation.userId': organiserId, 'reservation.group': { $exists: true } },
      open ? { $set: { 'reservation.group.open': true } } : { $unset: { 'reservation.group.open': '' } },
    );
    return done.modifiedCount > 0;
  }

  /**
   * Joins a group gift, or asks to. In an open group, or with an invite, the viewer is in at once;
   * otherwise a request waits for the organiser. Who may see the wish is the caller's check.
   */
  async join(row: WishRow, userId: string): Promise<GroupChange | null> {
    const group = row.reservation?.group;
    if (!group || row.reservation?.giftedAt) return null;
    if (group.members.some((member) => member.userId === userId)) return { kind: 'already' };
    const at = new Date();
    const notFull = { [`reservation.group.members.${MAX_GROUP_GIFT_MEMBERS - 1}`]: { $exists: false } };
    const base = { _id: row._id, ...sameReservation(row), 'reservation.giftedAt': { $exists: false }, 'reservation.group.members.userId': { $ne: userId }, ...notFull };
    if (group.open || (group.invites ?? []).some((invite) => invite.userId === userId)) {
      const done = await this.wishes.updateOne(base, {
        $push: { 'reservation.group.members': { userId, at } },
        $pull: { 'reservation.group.requests': { userId }, 'reservation.group.invites': { userId } },
      });
      return done.modifiedCount ? { kind: 'joined' } : null;
    }
    if ((group.requests ?? []).some((request) => request.userId === userId)) return { kind: 'already' };
    const done = await this.wishes.updateOne({ ...base, 'reservation.group.requests.userId': { $ne: userId } }, { $push: { 'reservation.group.requests': { userId, at } } });
    return done.modifiedCount ? { kind: 'requested' } : null;
  }

  async cancelRequest(id: string, userId: string): Promise<void> {
    await this.wishes.updateOne({ _id: this.objectId(id) }, { $pull: { 'reservation.group.requests': { userId } } });
  }

  /** The organiser lets someone who asked in, or turns them away. */
  async answerRequest(row: WishRow, organiserId: string, userId: string, approve: boolean): Promise<boolean> {
    const filter = {
      _id: row._id,
      ...sameReservation(row),
      'reservation.userId': organiserId,
      'reservation.group.requests.userId': userId,
      ...(approve ? { 'reservation.group.members.userId': { $ne: userId }, [`reservation.group.members.${MAX_GROUP_GIFT_MEMBERS - 1}`]: { $exists: false } } : {}),
    };
    const done = await this.wishes.updateOne(
      filter,
      approve
        ? { $push: { 'reservation.group.members': { userId, at: new Date() } }, $pull: { 'reservation.group.requests': { userId }, 'reservation.group.invites': { userId } } }
        : { $pull: { 'reservation.group.requests': { userId } } },
    );
    return done.modifiedCount > 0;
  }

  /** A member invites someone (the organiser, or anyone in an open group): their join needs no approval. */
  async invite(row: WishRow, byId: string, userId: string): Promise<boolean> {
    const group = row.reservation?.group;
    if (!group || !group.members.some((member) => member.userId === byId)) return false;
    if (!group.open && row.reservation?.userId !== byId) return false;
    const done = await this.wishes.updateOne(
      { _id: row._id, ...sameReservation(row), 'reservation.group.members.userId': { $ne: userId }, 'reservation.group.invites.userId': { $ne: userId } },
      { $push: { 'reservation.group.invites': { userId, by: byId, at: new Date() } } },
    );
    return done.modifiedCount > 0;
  }

  /**
   * A member leaves, while the reservation may still be let go. An organiser who leaves hands the
   * group to whoever joined next; the last one out lets the reservation go, remembered like any
   * dated one. Answers who is left, or null when the reservation is gone.
   */
  async leave(row: WishRow, userId: string, today: string): Promise<{ left: boolean; members: string[] }> {
    const current = row.reservation;
    const group = current?.group;
    if (!current || !group || !group.members.some((member) => member.userId === userId) || !canLetGo(current, today)) return { left: false, members: [] };
    const rest = group.members.filter((member) => member.userId !== userId);
    if (!rest.length) {
      const done = await this.wishes.updateOne(
        { _id: row._id, ...sameReservation(row), 'reservation.giftedAt': { $exists: false } },
        { $unset: { reservation: '' }, ...(current.giftBy ? { $addToSet: { letGo: userId } } : {}) },
      );
      return { left: done.modifiedCount > 0, members: [] };
    }
    const done = await this.wishes.updateOne(
      { _id: row._id, ...sameReservation(row), 'reservation.giftedAt': { $exists: false }, 'reservation.group.members.userId': userId },
      {
        $pull: { 'reservation.group.members': { userId } },
        ...(current.userId === userId ? { $set: { 'reservation.userId': rest[0].userId } } : {}),
      },
    );
    return { left: done.modifiedCount > 0, members: rest.map((member) => member.userId) };
  }

  /** What a member says they will put in (null: nothing said). */
  async pledge(id: string, userId: string, cents: number | null): Promise<boolean> {
    const done = await this.wishes.updateOne(
      { _id: this.objectId(id), 'reservation.group.members.userId': userId },
      cents === null ? { $unset: { 'reservation.group.members.$.pledgeCents': '' } } : { $set: { 'reservation.group.members.$.pledgeCents': cents } },
    );
    return done.matchedCount > 0;
  }

  /** Keeps the group's chat, unless another member's started first: answers the one that stands. */
  async setConversation(id: string, conversationId: string): Promise<string | undefined> {
    await this.wishes.updateOne(
      { _id: this.objectId(id), 'reservation.group': { $exists: true }, 'reservation.group.conversationId': { $exists: false } },
      { $set: { 'reservation.group.conversationId': conversationId } },
    );
    return (await this.byId(id))?.reservation?.group?.conversationId;
  }

  // ------------------------------------------------------------ reminders (LP-468)

  /**
   * The dated reservations that have a reminder due today, each claimed once (a restart or a
   * second server never sends it twice): the last day to let go, the day, the day after a missed day.
   */
  async claimReminders(today: string): Promise<{ row: WishRow; kind: 'letGo' | 'today' | 'lapsed' }[]> {
    const days = [addDays(today, 2), today, addDays(today, -1)];
    const rows = await this.wishes
      .find({ 'reservation.giftBy': { $in: days }, 'reservation.giftedAt': { $exists: false }, receivedAt: { $exists: false } })
      .limit(500)
      .lean<WishRow[]>();
    const claimed: { row: WishRow; kind: 'letGo' | 'today' | 'lapsed' }[] = [];
    for (const row of rows) {
      const kind = wishReminderFor(row.reservation!.giftBy!, today);
      if (!kind) continue;
      const done = await this.wishes.updateOne(
        { _id: row._id, ...sameReservation(row), 'reservation.reminded': { $ne: kind } },
        { $addToSet: { 'reservation.reminded': kind } },
      );
      if (done.modifiedCount) claimed.push({ row, kind });
    }
    return claimed;
  }

  async summary(userId: string, today: string, fx: FxContext): Promise<WishlistSummary> {
    return summariseWishes(await this.own(userId), today, fx);
  }

  /**
   * LP-457: the portal widget's figures for someone else: only the wishes this viewer may see.
   * Null when there are none, so no empty widget is drawn.
   */
  async sharedCounts(ownerId: string, list: Audience | undefined, friends: boolean, today: string) {
    const visible = (await this.own(ownerId)).filter((wish) => audienceAllows(effectiveWishAudience(wish.audience, list), friends));
    if (!visible.length) return null;
    const states = visible.map((wish) => wishState(wish, today));
    return {
      open: states.filter((state) => state === 'open').length,
      reserved: states.filter((state) => state === 'reserved').length,
      gifted: states.filter((state) => state === 'gifted').length,
    };
  }

  private objectId(id: string): string {
    if (!isValidObjectId(id)) throw new NotFoundException('Wish not found.');
    return id;
  }
}

/** For callers that list who let a day pass (the views), re-exported so they need one import. */
export { lapsesOf };

@Module({
  imports: [MongooseModule.forFeature([{ name: Wish.name, schema: WishSchema }])],
  providers: [WishlistService],
  exports: [WishlistService],
})
export class WishlistDataModule {}
