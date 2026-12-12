import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  forwardRef,
  Get,
  Inject,
  Injectable,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { addDays } from '@life-portal/shared-domain';
import type { HealthSample } from '@life-portal/shared-types';
import { CurrentUser, TokenAuth } from '../auth/current-user.decorator';
import { AccessService, RequireModule } from '../access/access.module';
import { NutritionService } from './nutrition.service';
/**
 * One Health connection per account (LP-132: the iPhone app reading Apple Health; until then a
 * Shortcut, retired). Old rows may still carry the Shortcut's ticket fields; nothing reads them.
 */
@Schema({ collection: 'nutrition_health', timestamps: true })
export class HealthConnection {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop({ default: false }) paired!: boolean;
  /** The last upload with data in it. */
  @Prop() lastSync?: string;
  @Prop() lastUploadAt?: string;
  @Prop() lastReceivedCount?: number;
  /**
   * LP-132: upload keys for the iPhone's background weigh-ins (a scale's reading arrives while
   * the app is closed, with no session to use). SHA-256 only, newest last, at most
   * `MAX_DEVICE_KEYS`; each can only send Health readings for this account. Disconnecting deletes them.
   */
  @Prop({ type: [{ hash: String, createdAt: String }], default: undefined })
  deviceKeys?: { hash: string; createdAt: string }[];
}
@Schema({ collection: 'nutrition_health_days' })
export class HealthDay {
  @Prop({ required: true }) connectionId!: string;
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) day!: string;
  @Prop({ type: [Object], default: [] }) samples!: HealthSample[];
}
export const HealthDaySchema = SchemaFactory.createForClass(HealthDay);
HealthDaySchema.index({ userId: 1, connectionId: 1, day: 1 }, { unique: true });
export const HealthConnectionSchema =
  SchemaFactory.createForClass(HealthConnection);
// LP-373: every health sync from a phone finds its connection by the device's key.
HealthConnectionSchema.index({ 'deviceKeys.hash': 1 }, { sparse: true });
/** LP-132: one hour's total of steps or active energy, as the iPhone app reads it from HealthKit. */
class HourDto {
  @IsIn(['activeEnergy', 'steps']) type!: HealthSample['type'];
  @IsISO8601({ strict: true }) start!: string;
  @IsISO8601({ strict: true }) end!: string;
  @Type(() => Number) @IsNumber() @Min(0) @Max(1_000_000) value!: number;
}

/** LP-132: a body weight reading, already reduced to one per day (the day's latest). */
class WeightDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
  @Type(() => Number) @IsInt() @Min(20_000) @Max(400_000) weightGrams!: number;
}

export const MAX_DEVICE_KEYS = 5;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** At most a month of hours for both kinds, and a year of daily weights. */
export const HEALTH_MAX_HOURS = 2 * 24 * 31;
export class NativeHealthUploadDto {
  /** LP-133: which phone's health store sent it; Apple Health when absent (older app copies). */
  @IsOptional() @IsIn(['appleHealth', 'healthConnect']) provider?: 'appleHealth' | 'healthConnect';
  @IsArray() @ArrayMaxSize(HEALTH_MAX_HOURS) @ValidateNested({ each: true }) @Type(() => HourDto)
  hours!: HourDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(366) @ValidateNested({ each: true }) @Type(() => WeightDto)
  weights?: WeightDto[];
}

/** The source name hourly totals are stored under: the store has already merged its apps and devices. */
export const APPLE_HEALTH_SOURCE = 'Apple Health';
export const HEALTH_CONNECT_SOURCE = 'Health Connect';

/**
 * Health data for food targets (spec 010; LP-132). The iPhone app reads Apple Health and posts
 * hourly totals and weights with the person's own session (`POST /nutrition/health/native`).
 * Each hour is one sample with a fixed id (`type:start`), so sending an hour again replaces it.
 * Samples are kept per day in `nutrition_health_days` (the activity chart and targets read them);
 * weights become weigh-ins (`NutritionService.importWeighIns`).
 */
@Injectable()
export class HealthService {
  constructor(
    @InjectModel(HealthConnection.name)
    private readonly model: Model<HealthConnection>,
    @InjectModel(HealthDay.name) private readonly days: Model<HealthDay>,
  ) {}

  async status(userId: string) {
    const row = await this.model.findOne({ userId }).lean();
    return {
      paired: row?.paired ?? false,
      lastSync: row?.lastSync,
      lastUploadAt: row?.lastUploadAt,
      lastReceivedCount: row?.lastReceivedCount,
    };
  }

  async data(userId: string, day: string) {
    const connection = await this.model.findOne({ userId, paired: true }).lean();
    if (!connection) return null;
    const days = await this.days
      .find({
        userId,
        connectionId: String(connection._id),
        day: { $gte: addDays(day, -4), $lte: addDays(day, 1) },
      })
      .lean();
    return {
      lastSync: connection.lastSync,
      samples: days.flatMap((d) => d.samples),
    };
  }

  /** Disconnect: the connection and every imported sample go (weigh-ins stay: they are the person's). */
  async revoke(userId: string) {
    await this.model.deleteOne({ userId });
    await this.days.deleteMany({ userId });
    return { paired: false };
  }

  /**
   * LP-132: a key for this phone's background uploads. Returned once; only its hash is kept. The
   * oldest goes when there are more than `MAX_DEVICE_KEYS` (phones replaced, the app reinstalled).
   */
  async deviceKey(userId: string): Promise<{ key: string }> {
    const key = randomBytes(32).toString('base64url');
    await this.model.updateOne(
      { userId },
      { $set: { paired: true }, $push: { deviceKeys: { $each: [{ hash: sha256(key), createdAt: new Date().toISOString() }], $slice: -MAX_DEVICE_KEYS } } },
      { upsert: true },
    );
    return { key };
  }

  /** The account a background upload key belongs to, or nothing. */
  async ownerOfKey(key: unknown): Promise<string | null> {
    if (typeof key !== 'string' || key.length < 20 || key.length > 100) return null;
    const row = await this.model.findOne({ paired: true, 'deviceKeys.hash': sha256(key) }).select('userId').lean();
    return row?.userId ?? null;
  }

  /** Stores the hours the app read. Connecting is implicit: the first upload pairs. */
  async storeHours(userId: string, hours: HourDto[], provider: 'appleHealth' | 'healthConnect' = 'appleHealth') {
    const source = provider === 'healthConnect' ? HEALTH_CONNECT_SOURCE : APPLE_HEALTH_SOURCE;
    const now = Date.now();
    const samples: HealthSample[] = hours.map((hour) => {
      const start = Date.parse(hour.start);
      const end = Date.parse(hour.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || start > now + 60_000) {
        throw new BadRequestException('Each hour needs a valid start and end, not in the future.');
      }
      const startIso = new Date(start).toISOString();
      return { id: `${hour.type}:${startIso}`, type: hour.type, source, start: startIso, end: new Date(end).toISOString(), value: hour.value };
    });
    const connection = await this.model.findOneAndUpdate(
      { userId },
      { $set: { paired: true } },
      { upsert: true, new: true },
    );
    const connectionId = String(connection._id);
    await this.storeSamples(userId, connectionId, samples);
    const receivedAt = new Date().toISOString();
    await this.model.updateOne(
      { _id: connection._id },
      { $set: { lastUploadAt: receivedAt, lastReceivedCount: samples.length, ...(samples.length ? { lastSync: receivedAt } : {}) } },
    );
    return { received: samples.length };
  }

  /** Merges samples into their days by identity (`type:source:id`): an hour sent again replaces itself. */
  private async storeSamples(userId: string, connectionId: string, rows: HealthSample[]) {
    const groups = new Map<string, HealthSample[]>();
    for (const row of rows) {
      const day = row.start.slice(0, 10);
      groups.set(day, [...(groups.get(day) ?? []), row]);
    }
    // LP-379: one write however many days: the first sync sends 90.
    const writes = [...groups].map(([day, samples]) => {
      const identities = samples.map((s) => `${s.type}:${s.source}:${s.id}`);
      return { updateOne: {
        filter: { userId, connectionId, day },
        update: [
          {
            $set: {
              connectionId: { $literal: connectionId },
              userId: { $literal: userId },
              day: { $literal: day },
              samples: {
                $concatArrays: [
                  {
                    $filter: {
                      input: { $ifNull: ['$samples', []] },
                      as: 's',
                      cond: { $not: [{ $in: [{ $concat: ['$$s.type', ':', '$$s.source', ':', '$$s.id'] }, identities] }] },
                    },
                  },
                  { $literal: samples },
                ],
              },
            },
          },
        ],
        upsert: true,
      } };
    });
    if (writes.length) await this.days.collection.bulkWrite(writes, { ordered: false });
  }
}

/** LP-132: lets a background upload in with its key (`x-health-key`), never with a session. */
@Injectable()
export class HealthKeyGuard implements CanActivate {
  constructor(
    private readonly health: HealthService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; healthUserId?: string }>();
    const userId = await this.health.ownerOfKey(req.headers['x-health-key']);
    if (!userId) throw new UnauthorizedException('This Health upload key is not valid. Open LifePortal to renew it.');
    await this.access.require(userId, 'nutrition');
    req.healthUserId = userId;
    return true;
  }
}

@RequireModule('nutrition')
@Controller('nutrition/health')
export class HealthController {
  constructor(
    private readonly health: HealthService,
    @Inject(forwardRef(() => NutritionService)) private readonly nutrition: NutritionService,
  ) {}

  @Get() status(@CurrentUser('userId') userId: string) {
    return this.health.status(userId);
  }

  /**
   * Disconnect. With `?weighIns=imported` the weigh-ins Health brought in go too (connected on the
   * wrong phone, say); weigh-ins the person entered always stay.
   */
  @Delete()
  async revoke(@CurrentUser('userId') userId: string, @Query('weighIns') weighIns?: string) {
    const removed =
      weighIns === 'imported'
        ? (await this.nutrition.removeImportedWeighIns(userId, 'appleHealth')) + (await this.nutrition.removeImportedWeighIns(userId, 'healthConnect'))
        : 0;
    return { ...(await this.health.revoke(userId)), removedWeighIns: removed };
  }

  /** LP-132: a key for this phone's background weigh-ins. */
  @Post('device-key')
  deviceKey(@CurrentUser('userId') userId: string) {
    return this.health.deviceKey(userId);
  }

  /**
   * LP-132: what the iPhone sends from the background (a scale's weigh-in), with its key instead
   * of a session: `@TokenAuth()`, never `@Public()`. Same body and rules as `native`.
   */
  @TokenAuth()
  @UseGuards(HealthKeyGuard)
  @Post('device-upload')
  async deviceUpload(@Req() req: { healthUserId: string }, @Body() dto: NativeHealthUploadDto) {
    return this.store(req.healthUserId, dto);
  }

  /** LP-132: what the iPhone app read from Apple Health since its last upload. */
  @Post('native')
  native(@CurrentUser('userId') userId: string, @Body() dto: NativeHealthUploadDto) {
    return this.store(userId, dto);
  }

  private async store(userId: string, dto: NativeHealthUploadDto) {
    const provider = dto.provider ?? 'appleHealth';
    const { received } = dto.hours.length ? await this.health.storeHours(userId, dto.hours, provider) : { received: 0 };
    const weighIns = dto.weights?.length ? await this.nutrition.importWeighIns(userId, provider, dto.weights) : 0;
    return { received, weighIns };
  }
}
