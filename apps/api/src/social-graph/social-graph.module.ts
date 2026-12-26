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
import { perRequest } from '../common/request-memo';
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
/** The other person of a row that is `userId`'s. */
const otherIn = (userId: string) => (row: { lowId: string; highId: string }) => (row.lowId === userId ? row.highId : row.lowId);
@Injectable()
export class SocialGraphService {
  constructor(
    @InjectModel(SocialConnection.name)
    private readonly connections: Model<SocialConnection>,
  ) {}
  async between(a: string, b: string) {
    return this.connections.findOne({ pair: connectionPair(a, b) }).lean();
  }
  /**
   * LP-397: every connection of a person, read once per GET request. Opening Home asked for them
   * five times, each with its own filter (requests, friends, blocks, the bell); the functions
   * below now pick from these rows. They are a person's friends, requests and blocks: small rows,
   * and few. Shared, so never changed.
   */
  private mine(userId: string) {
    return perRequest(`connections:${userId}`, async () =>
      this.connections.find({ $or: [{ lowId: userId }, { highId: userId }] }).batchSize(1000).lean(),
    );
  }
  /** LP-373: `between()` for many people at once, by the other person's id, in one read. */
  async betweenMany(userId: string, otherIds: string[]) {
    const ids = new Set(otherIds.filter((id) => id && id !== userId));
    if (!ids.size) return new Map<string, NonNullable<Awaited<ReturnType<SocialGraphService['between']>>>>();
    const other = otherIn(userId);
    return new Map((await this.mine(userId)).filter((row) => ids.has(other(row))).map((row) => [other(row), row]));
  }
  async blockedUserIds(userId: string): Promise<string[]> {
    return (await this.mine(userId)).filter((row) => row.blockedBy?.length).map(otherIn(userId));
  }
  /**
   * Authors a viewer never sees in For You: anyone blocked in either direction, and anyone the
   * viewer muted.
   */
  async hiddenAuthorIds(userId: string): Promise<string[]> {
    return (await this.mine(userId)).filter((row) => row.blockedBy?.length || row.mutedBy?.includes(userId)).map(otherIn(userId));
  }
  async isBlocked(a: string, b: string) {
    return !!(await this.between(a, b))?.blockedBy.length;
  }
  async wallAuthorIds(userId: string): Promise<string[]> {
    return (await this.mine(userId))
      .filter((row) => row.state === 'accepted' && !row.blockedBy?.length && !row.mutedBy?.includes(userId))
      .map(otherIn(userId));
  }
  /**
   * Connection events addressed to `userId` for Activity: incoming pending requests (by
   * `updatedAt`) and requests they sent that were accepted (by `acceptedAt`). Blocked pairs
   * never appear.
   */
  async activity(userId: string, since: Date, before: Date | undefined, limit: number) {
    const within = (at?: Date) => !!at && at >= since && (!before || at < before);
    const open = (await this.mine(userId)).filter((row) => !row.blockedBy?.length);
    const incoming = open
      .filter((row) => row.state === 'pending' && row.requestedBy !== userId && within(row.updatedAt))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit);
    const accepted = open
      .filter((row) => row.state === 'accepted' && row.requestedBy === userId && within(row.acceptedAt))
      .sort((a, b) => b.acceptedAt!.getTime() - a.acceptedAt!.getTime())
      .slice(0, limit);
    const other = otherIn(userId);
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
  /** Everyone `userId` is friends with, none blocked either way (LP-541). */
  async friendIds(userId: string): Promise<string[]> {
    return (await this.mine(userId)).filter((row) => row.state === 'accepted' && !row.blockedBy?.length).map(otherIn(userId));
  }
  /** Accepted, unblocked friendships: the count on your own profile. */
  async friendCount(userId: string): Promise<number> {
    return (await this.mine(userId)).filter((row) => row.state === 'accepted' && !row.blockedBy?.length).length;
  }
  /** The newest 21 incoming requests, as `list()` answers them, from the rows already read. */
  async incoming(userId: string) {
    return (await this.mine(userId))
      .filter((row) => row.state === 'pending' && row.requestedBy !== userId && !row.blockedBy?.length)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || String(a._id).localeCompare(String(b._id)))
      .slice(0, 21);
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
