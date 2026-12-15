import { Injectable, Module, NotFoundException } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import {
  AUDIENCES,
  RESERVATION_MODES,
  SUPPORTED_CURRENCIES,
  type Audience,
  type Currency,
  type FxContext,
  type ReservationMode,
  type WishlistSummary,
} from '@life-portal/shared-types';
import {
  audienceAllows,
  effectiveWishAudience,
  summariseWishes,
  wishState,
} from '@life-portal/shared-domain';
import { baseSchemaOptions, centsField, dayField } from '../common/mongoose';

/**
 * LP-457: the wishlist's storage. A wish belongs to its wisher (`userId`); its one reservation is
 * a subdocument, so taking it is a single conditional write and two people cannot both get it.
 * A reservation's lapse is never written: it is read from `giftBy` against the day asked about.
 *
 * This module knows nothing of profiles, so Social (the portal widget) and Posts (a wish in a
 * post) can use it without a cycle; the people-facing reads live in `wishlist.module.ts`.
 */
@Schema({ _id: false })
export class WishReservation {
  @Prop({ required: true }) userId!: string;
  @Prop({ type: String, required: true, enum: RESERVATION_MODES }) mode!: ReservationMode;
  @Prop(dayField) giftBy?: string;
  @Prop(dayField) giftedAt?: string;
  @Prop({ required: true }) at!: Date;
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
  createdAt!: Date;
}

export const WishSchema = SchemaFactory.createForClass(Wish);
// "What I reserved for other people".
WishSchema.index({ 'reservation.userId': 1 });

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

@Injectable()
export class WishlistService {
  constructor(@InjectModel(Wish.name) private readonly wishes: Model<Wish>) {}

  own(userId: string): Promise<WishRow[]> {
    return this.wishes.find({ userId }).sort({ createdAt: -1 }).lean<WishRow[]>();
  }

  async byId(id: string): Promise<WishRow | null> {
    if (!isValidObjectId(id)) return null;
    return this.wishes.findById(id).lean<WishRow>();
  }

  async create(userId: string, input: Omit<WishWrite, 'priceCents'> & { title: string; currency: Currency; priceCents?: number }): Promise<WishRow> {
    const { audience, ...rest } = input;
    const created = await this.wishes.create({
      ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined && value !== '')),
      ...(audience ? { audience } : {}),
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

  async remove(userId: string, id: string): Promise<void> {
    const deleted = await this.wishes.deleteOne({ _id: this.objectId(id), userId });
    if (!deleted.deletedCount) throw new NotFoundException('Wish not found.');
  }

  /**
   * The wisher got it (or takes that back). Receiving it while someone's reservation still holds
   * credits them with the gift; a reservation that had lapsed is dropped.
   */
  async setReceived(userId: string, id: string, received: boolean, today: string): Promise<WishRow> {
    const wish = await this.wishes.findOne({ _id: this.objectId(id), userId }).lean<WishRow>();
    if (!wish) throw new NotFoundException('Wish not found.');
    const update = received
      ? wish.reservation && !wish.reservation.giftedAt && wishState(wish, today) === 'reserved'
        ? { $set: { receivedAt: today, 'reservation.giftedAt': today } }
        : wish.reservation && !wish.reservation.giftedAt
          ? { $set: { receivedAt: today }, $unset: { reservation: '' } }
          : { $set: { receivedAt: today } }
      : { $unset: { receivedAt: '', 'reservation.giftedAt': '' } };
    return (await this.wishes.findOneAndUpdate({ _id: wish._id, userId }, update, { returnDocument: 'after' }).lean<WishRow>())!;
  }

  /**
   * Takes the reservation for `userId` in one conditional write: only when nobody holds it (none,
   * or one whose day has passed without being given), or when it is already theirs (changing the
   * mode or the day). Never on one's own wish, or one already received. Null: someone else has it.
   * Who may see the wish is the caller's check.
   */
  async reserve(id: string, userId: string, mode: ReservationMode, giftBy: string | undefined, today: string): Promise<WishRow | null> {
    return this.wishes
      .findOneAndUpdate(
        {
          _id: this.objectId(id),
          userId: { $ne: userId },
          receivedAt: { $exists: false },
          'reservation.giftedAt': { $exists: false },
          $or: [
            { reservation: { $exists: false } },
            { 'reservation.giftBy': { $lt: today } },
            { 'reservation.userId': userId },
          ],
        },
        { $set: { reservation: { userId, mode, ...(giftBy ? { giftBy } : {}), at: new Date() } } },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<WishRow>();
  }

  /** Lets go of your own reservation, if it is not marked given. */
  async release(id: string, userId: string): Promise<boolean> {
    const done = await this.wishes.updateOne(
      { _id: this.objectId(id), 'reservation.userId': userId, 'reservation.giftedAt': { $exists: false } },
      { $unset: { reservation: '' } },
    );
    return done.modifiedCount > 0;
  }

  /** You gave it: only while your reservation still holds. */
  async markGiven(id: string, userId: string, today: string): Promise<boolean> {
    const done = await this.wishes.updateOne(
      {
        _id: this.objectId(id),
        'reservation.userId': userId,
        'reservation.giftedAt': { $exists: false },
        $or: [{ 'reservation.giftBy': { $exists: false } }, { 'reservation.giftBy': { $gte: today } }],
      },
      { $set: { 'reservation.giftedAt': today } },
    );
    return done.modifiedCount > 0;
  }

  /** Wishes `userId` reserved for other people, newest reservation first. */
  reservedBy(userId: string): Promise<WishRow[]> {
    return this.wishes.find({ 'reservation.userId': userId }).sort({ 'reservation.at': -1 }).limit(200).lean<WishRow[]>();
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

@Module({
  imports: [MongooseModule.forFeature([{ name: Wish.name, schema: WishSchema }])],
  providers: [WishlistService],
  exports: [WishlistService],
})
export class WishlistDataModule {}
