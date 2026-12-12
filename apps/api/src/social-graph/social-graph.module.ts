import { ConflictException, Global, Injectable, Module } from '@nestjs/common';
import {
  InjectModel,
  MongooseModule,
  Prop,
  Schema,
  SchemaFactory,
} from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  ConnectionAction,
  ConnectionList,
} from '@life-portal/shared-types';
import {
  connectionPair,
  relationshipFor,
  transitionAllowed,
} from '@life-portal/shared-domain';
import { baseSchemaOptions } from '../common/mongoose';
@Schema({ ...baseSchemaOptions, collection: 'social_connections' })
class SocialConnection {
  @Prop({ required: true, unique: true }) pair!: string;
  @Prop({ required: true, index: true }) lowId!: string;
  @Prop({ required: true, index: true }) highId!: string;
  @Prop({
    type: String,
    enum: ['none', 'pending', 'accepted'],
    default: 'none',
  })
  state!: 'none' | 'pending' | 'accepted';
  @Prop() requestedBy?: string;
  @Prop({ type: [String], default: [] }) blockedBy!: string[];
  @Prop({ type: [String], default: [] }) mutedBy!: string[];
  /** When the pending request became a friendship. Unset whenever the pair returns to none. */
  @Prop() acceptedAt?: Date;
  updatedAt!: Date;
}
const ConnectionSchema = SchemaFactory.createForClass(SocialConnection);
@Injectable()
export class SocialGraphService {
  constructor(
    @InjectModel(SocialConnection.name)
    private readonly connections: Model<SocialConnection>,
  ) {}
  async between(a: string, b: string) {
    return this.connections.findOne({ pair: connectionPair(a, b) }).lean();
  }
  /** LP-373: `between()` for many people at once, by the other person's id, in one read. */
  async betweenMany(userId: string, otherIds: string[]) {
    const ids = [...new Set(otherIds)].filter((id) => id && id !== userId);
    if (!ids.length) return new Map<string, NonNullable<Awaited<ReturnType<SocialGraphService['between']>>>>();
    const rows = await this.connections.find({ pair: { $in: ids.map((id) => connectionPair(userId, id)) } }).lean();
    return new Map(rows.map((row) => [row.lowId === userId ? row.highId : row.lowId, row]));
  }
  async blockedUserIds(userId: string): Promise<string[]> {
    const rows = await this.connections
      .find({
        $or: [{ lowId: userId }, { highId: userId }],
        'blockedBy.0': { $exists: true },
      })
      .select('lowId highId')
      .lean();
    return rows.map((row) => (row.lowId === userId ? row.highId : row.lowId));
  }
  /**
   * Authors a viewer never sees in For You: anyone blocked in either direction, and anyone the
   * viewer muted.
   */
  async hiddenAuthorIds(userId: string): Promise<string[]> {
    const rows = await this.connections
      .find({
        $and: [
          { $or: [{ lowId: userId }, { highId: userId }] },
          { $or: [{ 'blockedBy.0': { $exists: true } }, { mutedBy: userId }] },
        ],
      })
      .select('lowId highId')
      .lean();
    return rows.map((row) => (row.lowId === userId ? row.highId : row.lowId));
  }
  async isBlocked(a: string, b: string) {
    return !!(await this.between(a, b))?.blockedBy.length;
  }
  async wallAuthorIds(userId: string): Promise<string[]> {
    const rows = await this.connections.find({ $or: [{ lowId: userId }, { highId: userId }], state: 'accepted', 'blockedBy.0': { $exists: false }, mutedBy: { $ne: userId } }).select('lowId highId').lean();
    return rows.map((row) => row.lowId === userId ? row.highId : row.lowId);
  }
  /**
   * Connection events addressed to `userId` for Activity: incoming pending requests (by
   * `updatedAt`) and requests they sent that were accepted (by `acceptedAt`). Blocked pairs
   * never appear.
   */
  async activity(userId: string, since: Date, before: Date | undefined, limit: number) {
    const range = (field: string) => ({
      [field]: { $gte: since, ...(before ? { $lt: before } : {}) },
    });
    const mine = { $or: [{ lowId: userId }, { highId: userId }], 'blockedBy.0': { $exists: false } };
    const [incoming, accepted] = await Promise.all([
      this.connections
        .find({ ...mine, state: 'pending', requestedBy: { $ne: userId }, ...range('updatedAt') })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean(),
      this.connections
        .find({ ...mine, state: 'accepted', requestedBy: userId, ...range('acceptedAt') })
        .sort({ acceptedAt: -1 })
        .limit(limit)
        .lean(),
    ]);
    const other = (row: { lowId: string; highId: string }) =>
      row.lowId === userId ? row.highId : row.lowId;
    return [
      ...incoming.map((row) => ({
        kind: 'incoming' as const,
        otherId: other(row),
        at: row.updatedAt,
      })),
      ...accepted.flatMap((row) =>
        row.acceptedAt
          ? [{ kind: 'accepted' as const, otherId: other(row), at: row.acceptedAt }]
          : [],
      ),
    ];
  }
  /**
   * The acceptance day of each current, unblocked friendship, for profile badges (spec 022).
   * `undefined` for rows accepted before `acceptedAt` existed.
   */
  async acceptedSince(userId: string): Promise<(string | undefined)[]> {
    const rows = await this.connections
      .find({
        $or: [{ lowId: userId }, { highId: userId }],
        state: 'accepted',
        'blockedBy.0': { $exists: false },
      })
      .select('acceptedAt')
      .lean<{ acceptedAt?: Date }[]>();
    return rows.map((row) => row.acceptedAt?.toISOString().slice(0, 10));
  }
  /** Accepted, unblocked friendships: the count on your own profile. */
  async friendCount(userId: string): Promise<number> {
    return this.connections.countDocuments({
      $or: [{ lowId: userId }, { highId: userId }],
      state: 'accepted',
      'blockedBy.0': { $exists: false },
    });
  }
  async list(userId: string, kind: ConnectionList, skip: number) {
    const filter: Record<string, unknown> =
      kind === 'blocked'
        ? { blockedBy: userId }
        : {
            'blockedBy.0': { $exists: false },
            state: kind === 'friends' ? 'accepted' : 'pending',
            ...(kind === 'incoming'
              ? { requestedBy: { $ne: userId } }
              : kind === 'outgoing'
                ? { requestedBy: userId }
                : {}),
          };
    return this.connections
      .find({ $or: [{ lowId: userId }, { highId: userId }], ...filter })
      .sort({ updatedAt: -1, _id: 1 })
      .skip(skip)
      .limit(21)
      .lean();
  }
  /** Applies one action. Returns false when it was a harmless repeat that changed nothing. */
  async act(
    actor: string,
    target: string,
    action: ConnectionAction,
  ): Promise<boolean> {
    const pair = connectionPair(actor, target);
    const [lowId, highId] = [actor, target].sort();
    let row = await this.between(actor, target);
    if (!row) {
      if (action !== 'request' && action !== 'block')
        throw new ConflictException(
          'This connection changed. Refresh and try again.',
        );
      try {
        await this.connections.updateOne(
          { pair },
          {
            $setOnInsert: {
              pair,
              lowId,
              highId,
              state: 'none',
              blockedBy: [],
              mutedBy: [],
            },
          },
          { upsert: true },
        );
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
      row = (await this.between(actor, target))!;
    }
    // Retries of an already-applied outgoing request are harmless; opposite requests never auto-accept.
    if (
      action === 'request' &&
      !row.blockedBy.length &&
      relationshipFor(row, actor, target) === 'outgoing'
    )
      return false;
    if (!transitionAllowed(row, actor, action))
      throw new ConflictException(
        'This connection changed. Refresh and try again.',
      );
    const filter: Record<string, unknown> = { pair };
    let update: Record<string, unknown>;
    if (action === 'block')
      update = {
        $addToSet: { blockedBy: actor },
        $set: { state: 'none', mutedBy: [] },
        $unset: { requestedBy: '', acceptedAt: '' },
      };
    else if (action === 'unblock') {
      filter['blockedBy'] = actor;
      update = { $pull: { blockedBy: actor } };
    } else {
      filter['blockedBy.0'] = { $exists: false };
      filter['state'] = row.state;
      if (row.state === 'pending') filter['requestedBy'] = row.requestedBy;
      if (action === 'request')
        update = { $set: { state: 'pending', requestedBy: actor } };
      else if (action === 'accept')
        update = { $set: { state: 'accepted', acceptedAt: new Date() } };
      else if (action === 'mute' || action === 'unmute')
        update =
          action === 'mute'
            ? { $addToSet: { mutedBy: actor } }
            : { $pull: { mutedBy: actor } };
      else
        update = {
          $set: { state: 'none', mutedBy: [] },
          $unset: { requestedBy: '', acceptedAt: '' },
        };
    }
    const changed = await this.connections.findOneAndUpdate(filter, update);
    if (!changed && action === 'request') {
      const latest = await this.between(actor, target);
      if (
        latest &&
        !latest.blockedBy.length &&
        relationshipFor(latest, actor, target) === 'outgoing'
      )
        return false;
    }
    if (!changed)
      throw new ConflictException(
        'This connection changed. Refresh and try again.',
      );
    return true;
  }
}
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SocialConnection.name, schema: ConnectionSchema },
    ]),
  ],
  providers: [SocialGraphService],
  exports: [SocialGraphService],
})
export class SocialGraphModule {}
