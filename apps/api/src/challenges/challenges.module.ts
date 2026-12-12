import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Inject, Injectable, Logger, Module, NotFoundException, OnModuleInit, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, IsMongoId, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { isValidObjectId, type Model } from 'mongoose';
import {
  CHALLENGE_FORMATS,
  CHALLENGE_FORMAT_TEXT,
  CHALLENGE_LENGTHS,
  CHALLENGE_METRICS,
  CHALLENGE_METRIC_TEXT,
  CHALLENGE_TEAM_TARGET,
  type ChallengeFormat,
  type ChallengeMetric,
  type ChallengeRules,
  type ChallengeView,
  type ChatMessage,
  type ChatPerson,
} from '@life-portal/shared-types';
import { addDays, challengeDayNumber, challengeDays, challengeOutcome, challengeRules, challengeStandings, challengeStatus, challengeTeam, needsNudge, type ChallengeDayFacts } from '@life-portal/shared-domain';
import { CONFIG, type AppConfig } from '../config/configuration';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { Today } from '../common/today';
import { MessagesModule } from '../messages/messages.module';
import { MessagesService } from '../messages/messages.service';
import { NutritionModule } from '../nutrition/nutrition.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { SocialGraphModule, SocialGraphService } from '../social-graph/social-graph.module';
import { SocialModule, SocialNoStore, SocialService } from '../social/social.module';
import { TrainingModule } from '../training/training.module';
import { TrainingPortalService } from '../training/portal.service';

/**
 * Spec 057, slice 2: challenges in a group chat (race format). A challenge stores what it
 * measures, when, and who joined; every score is worked out on read from each person's own data
 * through Nutrition's and Training's reads, and others only ever see a tick per day and a total.
 * See specs/057-groups-challenges/spec.md and docs/modules/challenges.md.
 */
@Schema({ collection: 'challenges', timestamps: true, versionKey: false })
export class ChallengeRecord {
  /** The conversation it belongs to: a group, or a direct chat (a duel). */
  @Prop({ required: true, index: true }) groupId!: string;
  @Prop() duel?: boolean;
  @Prop() createdBy?: string;
  @Prop({ required: true, maxlength: 60 }) title!: string;
  @Prop({ type: String, enum: CHALLENGE_METRICS, required: true }) metric!: ChallengeMetric;
  /** Spec 057, slice 3: how it is played; absent means a race (challenges made before formats). */
  @Prop({ type: String, enum: CHALLENGE_FORMATS }) format?: ChallengeFormat;
  /** Team goal: the group's target in points. */
  @Prop() target?: number;
  /** Bookkeeping only (never a score): when the results card went in, the Monday the standings did. */
  @Prop() resultsAt?: Date;
  @Prop() weeklyOn?: string;
  /** Survival's evening nudge: the last day each participant was nudged, by user id. */
  @Prop({ type: Object }) nudged?: Record<string, string>;
  /** What a correct day is, as the creator set it (defaults filled in at creation). */
  @Prop({ type: { _id: false, proteinG: Number, deficitKcal: Number, floorKcal: Number, surplusMinKcal: Number, surplusMaxKcal: Number } })
  rules?: ChallengeRules;
  @Prop({ required: true }) startDay!: string;
  @Prop({ required: true }) endDay!: string;
  @Prop({ required: true }) days!: number;
  @Prop({ type: [{ _id: false, userId: { type: String, required: true }, joinedAt: { type: Date, required: true } }], default: [] })
  participants!: { userId: string; joinedAt: Date }[];
  createdAt!: Date;
}
export const ChallengeSchema = SchemaFactory.createForClass(ChallengeRecord);
ChallengeSchema.index({ 'participants.userId': 1 });
type ChallengeRow = ChallengeRecord & { _id: unknown };

/** Survival's nudge goes out at this local hour. */
const NUDGE_HOUR = 19;

/** A moment's day and hour in a time zone (an unknown zone answers nothing). */
function localParts(now: Date, timeZone: string): { day: string; hour: number } | undefined {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
        .formatToParts(now)
        .map((part) => [part.type, part.value]),
    );
    return { day: `${parts['year']}-${parts['month']}-${parts['day']}`, hour: Number(parts['hour']) };
  } catch {
    return undefined;
  }
}

/** How far ahead a challenge may start. */
const START_WITHIN_DAYS = 14;
/** A card's standings are worked out at most this often per reader. */
const CARD_CACHE_MS = 15_000;
const OUTCOME_KEPT_MS = 60 * 60_000;

/** Checked in full by `challengeRules()`; here only their shape. */
class ChallengeRulesDto implements ChallengeRules {
  @IsOptional() @IsInt() proteinG?: number;
  @IsOptional() @IsInt() deficitKcal?: number;
  @IsOptional() @IsInt() floorKcal?: number;
  @IsOptional() @IsInt() surplusMinKcal?: number;
  @IsOptional() @IsInt() surplusMaxKcal?: number;
}

class CreateChallengeDto {
  @IsMongoId() groupId!: string;
  @IsIn(CHALLENGE_METRICS) metric!: ChallengeMetric;
  @Type(() => Number) @IsIn(CHALLENGE_LENGTHS) days!: (typeof CHALLENGE_LENGTHS)[number];
  @Matches(/^\d{4}-\d{2}-\d{2}$/) startDay!: string;
  @IsOptional() @IsString() @MaxLength(60) title?: string;
  @IsOptional() @ValidateNested() @Type(() => ChallengeRulesDto) rules?: ChallengeRulesDto;
  @IsOptional() @IsIn(CHALLENGE_FORMATS) format?: ChallengeFormat;
  @IsOptional() @IsInt() target?: number;
}
class ListQuery {
  @IsMongoId() groupId!: string;
  @IsOptional() @IsString() today?: string;
}

@Injectable()
export class ChallengesService implements OnModuleInit {
  private readonly cards = new Map<string, { at: number; view: ChallengeView }>();
  private readonly outcomes = new Map<string, { at: number; outcome: ReturnType<typeof challengeOutcome> }>();
  private readonly logger = new Logger('ChallengesService');

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifications: NotificationsService,
    @InjectModel(ChallengeRecord.name) private readonly challenges: Model<ChallengeRecord>,
    private readonly messages: MessagesService,
    private readonly nutrition: NutritionService,
    private readonly training: TrainingPortalService,
    private readonly social: SocialService,
    private readonly graph: SocialGraphService,
  ) {}

  onModuleInit() {
    // Survival's evening nudge: personal (sent with remind()), generic on the lock screen.
    this.notifications.register({
      type: 'challengeNudge',
      requires: ['groups'],
      windowMs: 0,
      personal: true,
      collapseKey: (event) => event.targetId,
      url: (event) => `/messages/${event.targetId}`,
    });
    this.messages.registerChallenges({
      // A card in the chat: as it stands now, for that reader (cached a few seconds).
      card: async (viewerId, challengeId) => {
        const key = `${viewerId}:${challengeId}`;
        const hit = this.cards.get(key);
        if (hit && Date.now() - hit.at < CARD_CACHE_MS) return hit.view;
        const row = isValidObjectId(challengeId) ? await this.challenges.findById(challengeId).lean<ChallengeRow>() : null;
        if (!row) return undefined;
        const view = await this.view(viewerId, row, new Date().toISOString().slice(0, 10));
        if (this.cards.size > 2000) this.cards.clear();
        this.cards.set(key, { at: Date.now(), view });
        return view;
      },
      groupGone: async (groupId) => {
        await this.challenges.deleteMany({ groupId });
      },
    });
  }

  private async row(userId: string, id: string): Promise<ChallengeRow> {
    const row = isValidObjectId(id) ? await this.challenges.findById(id).lean<ChallengeRow>() : null;
    if (!row) throw new NotFoundException('Challenge not found.');
    // Only the group's members: anyone else gets what a missing one gets.
    await this.messages.groupMembers(userId, row.groupId).catch(() => {
      throw new NotFoundException('Challenge not found.');
    });
    return row;
  }

  /** A member starts one; they are in it, and its card goes into the chat. */
  async create(userId: string, today: string, input: CreateChallengeDto): Promise<{ challenge: ChallengeView; message: ChatMessage }> {
    await this.messages.groupMembers(userId, input.groupId);
    const duel = await this.messages.isDirect(input.groupId);
    if (input.startDay < today || input.startDay > addDays(today, START_WITHIN_DAYS)) throw new BadRequestException(`Start today or within ${START_WITHIN_DAYS} days.`);
    const rules = challengeRules(input.metric, { ...input.rules });
    if (typeof rules === 'string') throw new BadRequestException(rules);
    const format = input.format ?? 'race';
    if (format === 'team' && (!input.target || input.target < CHALLENGE_TEAM_TARGET.min || input.target > CHALLENGE_TEAM_TARGET.max)) {
      throw new BadRequestException(`A team goal needs a target of ${CHALLENGE_TEAM_TARGET.min} to ${CHALLENGE_TEAM_TARGET.max}.`);
    }
    const days = challengeDays(input.startDay, input.days);
    const created = await this.challenges.create({
      groupId: input.groupId,
      ...(duel ? { duel: true } : {}),
      createdBy: userId,
      title: input.title?.replace(/\s+/g, ' ').trim().slice(0, 60) || `${format === 'race' ? '' : `${CHALLENGE_FORMAT_TEXT[format].name}: `}${CHALLENGE_METRIC_TEXT[input.metric].name}, ${input.days} days`,
      metric: input.metric,
      ...(format === 'race' ? {} : { format }),
      ...(format === 'team' ? { target: input.target } : {}),
      ...(Object.keys(rules).length ? { rules } : {}),
      startDay: input.startDay,
      endDay: days[days.length - 1],
      days: input.days,
      participants: [{ userId, joinedAt: new Date() }],
    });
    const message = await this.messages.postChallengeCard(userId, input.groupId, String(created._id), 'invite');
    return { challenge: await this.view(userId, created.toObject() as ChallengeRow, today), message };
  }

  /** Joining is open until the end of the first day. */
  async join(userId: string, id: string, today: string): Promise<ChallengeView> {
    const row = await this.row(userId, id);
    if (today > row.startDay) throw new ForbiddenException('This challenge has already started.');
    await this.challenges.updateOne({ _id: id, 'participants.userId': { $ne: userId } }, { $push: { participants: { userId, joinedAt: new Date() } } });
    this.forget(id);
    return this.view(userId, (await this.challenges.findById(id).lean<ChallengeRow>())!, today);
  }

  /** Leaving takes your scores out of the standings. */
  async leave(userId: string, id: string, today: string): Promise<ChallengeView> {
    await this.row(userId, id);
    await this.challenges.updateOne({ _id: id }, { $pull: { participants: { userId } } });
    this.forget(id);
    return this.view(userId, (await this.challenges.findById(id).lean<ChallengeRow>())!, today);
  }

  async one(userId: string, id: string, today: string): Promise<ChallengeView> {
    return this.view(userId, await this.row(userId, id), today);
  }

  async list(userId: string, groupId: string, today: string): Promise<ChallengeView[]> {
    await this.messages.groupMembers(userId, groupId);
    const rows = await this.challenges.find({ groupId }).sort({ startDay: -1 }).limit(20).lean<ChallengeRow[]>();
    return Promise.all(rows.map((row) => this.view(userId, row, today)));
  }

  /** "Share standings": a card with the standings as they are whenever it is read. */
  async share(userId: string, id: string): Promise<ChatMessage> {
    const row = await this.row(userId, id);
    return this.messages.postChallengeCard(userId, row.groupId, id, 'standings');
  }

  /**
   * Spec 057, slice 3, hourly: the results card the day after a challenge ends, the standings
   * every Monday morning while one runs, and survival's evening nudge. Each is claimed with an
   * update first, so a restart or two servers never post twice.
   */
  @Cron(CronExpression.EVERY_HOUR, { name: 'challenge-moments' })
  async hourly(): Promise<void> {
    if (this.config.disableSchedules) return;
    await this.moments(new Date()).catch((error) => this.logger.warn(`Challenge moments failed: ${error instanceof Error ? error.message : 'error'}`));
  }

  /** Exposed for tests: everything the hourly job does at `now`. */
  async moments(now: Date): Promise<{ results: number; weekly: number; nudges: number }> {
    const utcDay = now.toISOString().slice(0, 10);
    const done = { results: 0, weekly: 0, nudges: 0 };
    // Results: once the last day is over everywhere (from noon UTC the day after, the latest any
    // time zone's day ends is still a few hours away; two days after, always).
    const ended = await this.challenges
      .find({ resultsAt: { $exists: false }, endDay: { $lte: now.getUTCHours() >= 12 ? addDays(utcDay, -1) : addDays(utcDay, -2) } })
      .limit(200)
      .lean<ChallengeRow[]>();
    for (const row of ended) {
      const claimed = await this.challenges.updateOne({ _id: row._id, resultsAt: { $exists: false } }, { $set: { resultsAt: now } });
      if (!claimed.modifiedCount || !row.participants.length) continue;
      await this.messages.postAutoChallengeCard(row.groupId, String(row._id), 'results');
      this.forget(String(row._id));
      done.results += 1;
    }
    // The standings, Monday from 07:00 UTC, for challenges that started before this week's Monday.
    if (now.getUTCDay() === 1 && now.getUTCHours() >= 7) {
      const running = await this.challenges
        .find({ startDay: { $lt: utcDay }, endDay: { $gte: utcDay }, weeklyOn: { $ne: utcDay }, 'participants.1': { $exists: true } })
        .limit(500)
        .lean<ChallengeRow[]>();
      for (const row of running) {
        const claimed = await this.challenges.updateOne({ _id: row._id, weeklyOn: { $ne: utcDay } }, { $set: { weeklyOn: utcDay } });
        if (!claimed.modifiedCount) continue;
        await this.messages.postAutoChallengeCard(row.groupId, String(row._id), 'standings');
        done.weekly += 1;
      }
    }
    // Survival: at 19:00 in each person's own time, a nudge if they are still in and today is open.
    const survival = await this.challenges
      .find({ format: 'survival', startDay: { $lte: addDays(utcDay, 1) }, endDay: { $gte: addDays(utcDay, -1) } })
      .limit(500)
      .lean<ChallengeRow[]>();
    for (const row of survival) {
      for (const { userId } of row.participants) {
        try {
          const local = localParts(now, (await this.nutrition.profile(userId)).timeZone || 'UTC');
          if (!local || local.hour !== NUDGE_HOUR || local.day < row.startDay || local.day > row.endDay || row.nudged?.[userId] === local.day) continue;
          const [standing] = challengeStandings(row.metric, challengeDays(row.startDay, row.days), local.day, await this.factsOf([userId], row, local.day), row.rules ?? {}, 'survival');
          if (!needsNudge(standing)) continue;
          const claimed = await this.challenges.updateOne({ _id: row._id, [`nudged.${userId}`]: { $ne: local.day } }, { $set: { [`nudged.${userId}`]: local.day } });
          if (!claimed.modifiedCount) continue;
          void this.notifications.remind({ type: 'challengeNudge', recipientId: userId, targetId: row.groupId });
          done.nudges += 1;
        } catch (error) {
          this.logger.warn(`A challenge nudge was skipped: ${error instanceof Error ? error.constructor.name : 'error'}`);
        }
      }
    }
    return done;
  }

  /**
   * For the badges (spec 057): the end day of each challenge this person finished, and of each
   * they won, worked out on read from everyone's scores. Only challenges they are still in.
   *
   * LP-378: `atLeast` is how many it takes to reach the next badge; with fewer ended challenges
   * there is nothing to score, and both lists come back empty.
   */
  async badgeDays(userId: string, today: string, atLeast = 0): Promise<{ finished: string[]; won: string[] }> {
    const rows = await this.challenges
      .find({ 'participants.userId': userId, endDay: { $lt: today } })
      .sort({ endDay: -1 })
      .limit(200)
      .lean<ChallengeRow[]>();
    const finished: string[] = [];
    const won: string[] = [];
    if (rows.length < atLeast) return { finished, won };
    for (const row of rows) {
      const outcome = await this.outcome(row, today);
      if (outcome.finishers.includes(userId)) finished.push(row.endDay);
      if (outcome.winners.includes(userId)) won.push(row.endDay);
    }
    return { finished, won };
  }

  /** How an ended challenge came out. Settled ones are kept an hour; a late correction shows then. */
  private async outcome(row: ChallengeRow, today: string): Promise<ReturnType<typeof challengeOutcome>> {
    const id = String(row._id);
    const hit = this.outcomes.get(id);
    if (hit && Date.now() - hit.at < OUTCOME_KEPT_MS) return hit.outcome;
    const format = row.format ?? 'race';
    const members = await this.factsOf(row.participants.map(({ userId }) => userId), row, row.endDay);
    const outcome = challengeOutcome(format, challengeStandings(row.metric, challengeDays(row.startDay, row.days), today, members, row.rules ?? {}, format), row.target);
    if (row.endDay < addDays(today, -2)) {
      if (this.outcomes.size >= 2000) this.outcomes.clear();
      this.outcomes.set(id, { at: Date.now(), outcome });
    }
    return outcome;
  }

  private forget(id: string) {
    this.outcomes.delete(id);
    for (const key of this.cards.keys()) if (key.endsWith(`:${id}`)) this.cards.delete(key);
  }

  /** What each participant's days were, as far as this challenge's metric needs, read together. */
  private async factsOf(userIds: string[], row: ChallengeRow, to: string): Promise<{ userId: string; facts: Map<string, ChallengeDayFacts> }[]> {
    const members = userIds.map((userId) => ({ userId, facts: new Map<string, ChallengeDayFacts>() }));
    if (to < row.startDay || !userIds.length) return members;
    const blank = (): ChallengeDayFacts => ({ entries: 0, eatenKcal: 0, proteinG: 0, workouts: 0 });
    if (row.metric === 'workouts') {
      const counts = await this.training.workoutsPerDay(userIds, row.startDay, to);
      for (const { userId, facts } of members) for (const [day, workouts] of counts.get(userId) ?? []) facts.set(day, { ...blank(), workouts });
      return members;
    }
    const days = await this.nutrition.challengeDays(userIds, row.startDay, to);
    for (const { userId, facts } of members) for (const day of days.get(userId) ?? []) facts.set(day.day, { ...blank(), ...day });
    return members;
  }

  private async view(viewerId: string, row: ChallengeRow, today: string): Promise<ChallengeView> {
    const id = String(row._id);
    const blocked = new Set(await this.graph.blockedUserIds(viewerId));
    const shown = row.participants.map((participant) => participant.userId).filter((userId) => !blocked.has(userId));
    const people = await this.social.authors(shown);
    const person = (userId: string): ChatPerson => people.get(userId) ?? { userId, displayName: 'Former member', username: '' };
    const last = today > row.endDay ? row.endDay : today;
    const members = await this.factsOf(shown, row, last);
    const status = challengeStatus(row.startDay, row.endDay, today);
    const format = row.format ?? 'race';
    const standings = challengeStandings(row.metric, challengeDays(row.startDay, row.days), today, members, row.rules ?? {}, format);
    return {
      id,
      groupId: row.groupId,
      duel: row.duel === true,
      title: row.title,
      metric: row.metric,
      rules: row.rules ?? {},
      format,
      ...(format === 'team' && row.target ? { team: challengeTeam(standings, row.target) } : {}),
      ...(status === 'finished' ? { outcome: challengeOutcome(format, standings, row.target) } : {}),
      startDay: row.startDay,
      endDay: row.endDay,
      days: row.days,
      dayNumber: challengeDayNumber(row.startDay, row.endDay, today),
      status,
      ...(row.createdBy ? { createdBy: row.createdBy } : {}),
      joined: row.participants.some((participant) => participant.userId === viewerId),
      canJoin: today <= row.startDay,
      participants: shown.map(person),
      standings: standings.map(({ userId, ...rest }) => ({ person: person(userId), ...rest })),
    };
  }
}

/** Behind the `groups` switch, like group chats. A page never takes part (closed to pages). */
@RequireModule('groups')
@UseInterceptors(SocialNoStore)
@Controller('challenges')
export class ChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  @Post() create(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: CreateChallengeDto) {
    return this.challenges.create(userId, today, dto);
  }
  @Get() list(@CurrentUser('userId') userId: string, @Today() today: string, @Query() query: ListQuery) {
    return this.challenges.list(userId, query.groupId, today);
  }
  @Get(':id') one(@CurrentUser('userId') userId: string, @Today() today: string, @Param('id') id: string) {
    return this.challenges.one(userId, id, today);
  }
  @Post(':id/join') join(@CurrentUser('userId') userId: string, @Today() today: string, @Param('id') id: string) {
    return this.challenges.join(userId, id, today);
  }
  @Delete(':id/join') leave(@CurrentUser('userId') userId: string, @Today() today: string, @Param('id') id: string) {
    return this.challenges.leave(userId, id, today);
  }
  @Post(':id/share') share(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.challenges.share(userId, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: ChallengeRecord.name, schema: ChallengeSchema }]), MessagesModule, NutritionModule, TrainingModule, SocialModule, SocialGraphModule, NotificationsModule],
  controllers: [ChallengesController],
  providers: [ChallengesService],
  exports: [ChallengesService],
})
export class ChallengesModule {}
