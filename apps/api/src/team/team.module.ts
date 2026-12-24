import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
  type OnModuleInit,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Model, Types, isValidObjectId, type AnyBulkWriteOperation } from 'mongoose';
import { z } from 'zod';
import {
  REPORT_SCREENSHOT_MAX_LENGTH,
  TEAM_AI_VERDICTS,
  TEAM_TASK_KINDS,
  TEAM_TASK_PRIORITIES,
  TEAM_TASK_STATUSES,
  type BugContext,
  type EpicProgress,
  type TeamBoard,
  type TeamEpic,
  type TeamIntegrations,
  type TeamAiVerdict,
  type TeamPerson,
  type TeamTask,
  type TeamCommitCheck,
  type TeamTaskCommit,
  type TeamTaskKind,
  type TeamTaskPriority,
  type TeamTaskStatus,
  type TeamTaskSummary,
} from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { ciOf, mergeRun, type StoredCheck, type WorkflowRunEvent } from './commit-checks';
import { AsPerson } from '../auth/acting';
import { CurrentUser, TokenAuth } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { SEED_EPICS, SEED_TESTS } from './team-seed';
import { closesLoop } from './blocked-by';
import { StorageService } from '../storage/storage.module';
import { keepScreenshot, screenshotView, type StoredScreenshot } from './report-screenshot';

/**
 * Spec 049: the team's board. Only the developer and accounts in the `team` group reach any of
 * it. Tasks are numbered `LP-<n>`; a commit whose message names one is linked to it, with its CI
 * run (GitHub), its web deploy (Vercel, through GitHub) and its API deploy (Render, asked
 * directly). Keys and secrets for those are stored encrypted and never leave the API.
 */

// ------------------------------------------------------------------ records

@Schema({ collection: 'team_epics', timestamps: true })
export class TeamEpicRecord {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop({ required: true }) name!: string;
  @Prop() description?: string;
  @Prop({ required: true }) order!: number;
}
export const TeamEpicSchema = SchemaFactory.createForClass(TeamEpicRecord);

@Schema({ collection: 'team_tasks', timestamps: true })
export class TeamTaskRecord {
  @Prop({ required: true, unique: true }) number!: number;
  @Prop({ required: true }) title!: string;
  @Prop({ default: '' }) description!: string;
  @Prop({ type: String, required: true, enum: TEAM_TASK_KINDS }) kind!: TeamTaskKind;
  /** 1 (urgent) to 5 (someday); absent means 3. */
  @Prop({ type: Number, enum: TEAM_TASK_PRIORITIES }) priority?: TeamTaskPriority;
  @Prop({ type: String, required: true, enum: TEAM_TASK_STATUSES, index: true }) status!: TeamTaskStatus;
  /** LP-217: how an assistant's test ended. Unset when the task enters `aiTest` again. */
  @Prop({ type: String, enum: TEAM_AI_VERDICTS }) aiVerdict?: TeamAiVerdict;
  @Prop() epicId?: string;
  @Prop() assigneeId?: string;
  @Prop() reporterId?: string;
  /** The bug was found while testing this task. */
  @Prop() foundInId?: string;
  /** The task this one waits for (status `blocked`); cleared when that one is done. */
  @Prop({ index: true }) blockedById?: string;
  @Prop({ type: Object }) context?: BugContext;
  @Prop({ type: Object }) screenshot?: StoredScreenshot;
  @Prop({ required: true }) statusChangedAt!: Date;
  /** Its place in its column, set by dragging. Absent: not placed yet (newest at the top). */
  @Prop() rank?: number;
  createdAt?: Date;
  updatedAt?: Date;
}
export const TeamTaskSchema = SchemaFactory.createForClass(TeamTaskRecord);
TeamTaskSchema.index({ foundInId: 1 }, { sparse: true });

@Schema({ collection: 'team_task_comments', timestamps: true })
export class TeamCommentRecord {
  @Prop({ required: true, index: true }) taskId!: string;
  @Prop() authorId?: string;
  @Prop() viaAssistant?: boolean;
  @Prop({ required: true }) text!: string;
  createdAt?: Date;
}
export const TeamCommentSchema = SchemaFactory.createForClass(TeamCommentRecord);

@Schema({ collection: 'team_counters' })
export class TeamCounterRecord {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop({ required: true, default: 0 }) seq!: number;
}
export const TeamCounterSchema = SchemaFactory.createForClass(TeamCounterRecord);

@Schema({ collection: 'team_commits', timestamps: true })
export class TeamCommitRecord {
  @Prop({ required: true, unique: true }) sha!: string;
  @Prop({ default: '' }) message!: string;
  @Prop() url?: string;
  @Prop({ required: true }) at!: Date;
  @Prop({ type: [Number], default: [], index: true }) taskNumbers!: number[];
  @Prop({ type: String }) ci?: TeamTaskCommit['ci'];
  @Prop({ type: String }) web?: TeamTaskCommit['web'];
  @Prop({ type: String }) api?: TeamTaskCommit['api'];
  /** LP-174: each workflow's newest run (`commit-checks.ts`); `ci` is derived from them. */
  @Prop({ type: [Object], default: undefined }) checks?: StoredCheck[];
  @Prop() webUrl?: string;
  @Prop() apiUrl?: string;
}
export const TeamCommitSchema = SchemaFactory.createForClass(TeamCommitRecord);

/** One row: the board's links to GitHub and Render. Secrets are sealed with the app's key. */
@Schema({ collection: 'team_settings', timestamps: true })
export class TeamSettingsRecord {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop() githubSecret?: string;
  @Prop() githubLastEventAt?: Date;
  @Prop() renderKey?: string;
  @Prop() renderServiceId?: string;
  @Prop() renderServiceName?: string;
  @Prop() renderLastCheckedAt?: Date;
  @Prop() renderError?: string;
}
export const TeamSettingsSchema = SchemaFactory.createForClass(TeamSettingsRecord);

// ------------------------------------------------------------------ input

class BugContextDto implements BugContext {
  @IsOptional() @IsString() @MaxLength(300) path?: string;
  @IsOptional() @IsString() @MaxLength(40) viewport?: string;
  @IsOptional() @IsString() @MaxLength(20) theme?: string;
  @IsOptional() @IsString() @MaxLength(400) userAgent?: string;
  @IsOptional() @IsBoolean() standalone?: boolean;
}
class TaskInputDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(10_000) description?: string;
  @IsOptional() @IsIn(TEAM_TASK_KINDS) kind?: TeamTaskKind;
  @IsOptional() @IsIn(TEAM_TASK_PRIORITIES) priority?: TeamTaskPriority;
  @IsOptional() @IsIn(TEAM_TASK_STATUSES) status?: TeamTaskStatus;
  @ValidateIf((_, value) => value !== null && value !== undefined) @IsIn(TEAM_AI_VERDICTS) aiVerdict?: TeamAiVerdict | null;
  @ValidateIf((_, value) => value !== null && value !== undefined) @Matches(/^[0-9a-f]{24}$/) epicId?: string | null;
  @ValidateIf((_, value) => value !== null && value !== undefined) @Matches(/^[0-9a-f]{24}$/) assigneeId?: string | null;
  @IsOptional() @Matches(/^[0-9a-f]{24}$/) foundInId?: string;
  @ValidateIf((_, value) => value !== null && value !== undefined) @Matches(/^[0-9a-f]{24}$/) blockedById?: string | null;
  @IsOptional() @ValidateNested() @Type(() => BugContextDto) context?: BugContextDto;
}
class BugDto extends TaskInputDto {
  /** LP-513: a base64 JPEG of the screen, when the person chose to include it. */
  @IsOptional() @IsString() @MaxLength(REPORT_SCREENSHOT_MAX_LENGTH) screenshot?: string;
}
class CommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) text!: string;
}
class MoveTaskDto {
  @IsIn(TEAM_TASK_STATUSES) status!: TeamTaskStatus;
  @IsOptional() @IsString() @MaxLength(12) beforeRef?: string;
}
class EpicDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}
class RenderKeyDto {
  @IsString() @MinLength(10) @MaxLength(200) key!: string;
}
class RenderServiceDto {
  @Matches(/^srv-[a-z0-9]{8,40}$/) serviceId!: string;
}

/** `LP-12` in a commit message, a PR title or a comment. */
export function taskNumbersIn(text: string): number[] {
  return [...new Set([...text.matchAll(/\bLP-(\d{1,6})\b/gi)].map((match) => Number(match[1])))];
}

const SETTINGS_KEY = 'integrations';
const isoOf = (value: Date | string | undefined) => (value ? new Date(value).toISOString() : new Date(0).toISOString());

// ------------------------------------------------------------------ the service

@Injectable()
export class TeamService implements OnModuleInit {
  private readonly log = new Logger(TeamService.name);

  constructor(
    @InjectModel(TeamEpicRecord.name) private readonly epics: Model<TeamEpicRecord>,
    @InjectModel(TeamTaskRecord.name) private readonly tasks: Model<TeamTaskRecord>,
    @InjectModel(TeamCommentRecord.name) private readonly comments: Model<TeamCommentRecord>,
    @InjectModel(TeamCounterRecord.name) private readonly counters: Model<TeamCounterRecord>,
    @InjectModel(TeamCommitRecord.name) private readonly commits: Model<TeamCommitRecord>,
    @InjectModel(TeamSettingsRecord.name) private readonly settings: Model<TeamSettingsRecord>,
    private readonly access: AccessService,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  /** The epics and the first test tasks, once, on an empty board. */
  async onModuleInit() {
    try {
      await this.seed();
    } catch (error) {
      this.log.warn(`Could not seed the team board: ${(error as Error).message}`);
    }
  }
  private seeding?: Promise<void>;
  /** Idempotent and single-flight: two first reads at once seed once. */
  async seed() {
    this.seeding ??= this.seedEmpty().finally(() => (this.seeding = undefined));
    return this.seeding;
  }
  private async seedEmpty() {
    if (await this.epics.estimatedDocumentCount()) return;
    const made = await this.epics.insertMany(SEED_EPICS.map((epic, order) => ({ ...epic, order })));
    const idOf = new Map(made.map((epic) => [epic.key, String(epic._id)]));
    for (const test of SEED_TESTS) {
      await this.tasks.create({
        number: await this.next(),
        title: test.title,
        description: test.description,
        kind: 'test',
        status: 'toTest',
        epicId: idOf.get(test.epic),
        statusChangedAt: new Date(),
      });
    }
  }

  private async next(): Promise<number> {
    const row = await this.counters.findOneAndUpdate({ key: 'task' }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean();
    return row!.seq;
  }

  // ---- reads

  async board(userId: string): Promise<TeamBoard> {
    await this.access.requireTeam(userId);
    // Also on first read: a database emptied after the API started (screen tests) is seeded again.
    await this.seed();
    const [epics, rows, people] = await Promise.all([
      this.epics.find().sort({ order: 1 }).lean(),
      this.tasks.find().sort({ updatedAt: -1 }).limit(2000).lean(),
      this.access.teamPeople(),
    ]);
    // A column's order: tasks not placed yet first (newest first), then by where they were dragged.
    rows.sort((a, b) => (a.rank == null ? -1 : 0) - (b.rank == null ? -1 : 0) || (a.rank ?? 0) - (b.rank ?? 0));
    const numbers = rows.map((row) => row.number);
    const [commits, commentCounts] = await Promise.all([
      this.commits.find({ taskNumbers: { $in: numbers } }).sort({ at: -1 }).lean(),
      this.comments.aggregate<{ _id: string; count: number }>([{ $match: { taskId: { $in: rows.map((row) => String(row._id)) } } }, { $group: { _id: '$taskId', count: { $sum: 1 } } }]),
    ]);
    const countOf = new Map(commentCounts.map((row) => [row._id, row.count]));
    const latestOf = new Map<number, TeamCommitRecord>();
    for (const commit of commits) for (const number of commit.taskNumbers) if (!latestOf.has(number)) latestOf.set(number, commit);
    const personOf = new Map(people.map((person) => [person.id, person]));
    const rowOf = new Map(rows.map((row) => [String(row._id), row]));
    return {
      epics: epics.map(epicView),
      people,
      tasks: rows.map((row) => summaryView(row, personOf, latestOf.get(row.number), countOf.get(String(row._id)) ?? 0, row.blockedById ? rowOf.get(row.blockedById) : undefined)),
    };
  }

  async task(userId: string, ref: string): Promise<TeamTask> {
    await this.access.requireTeam(userId);
    const row = await this.find(ref);
    const people = await this.access.teamPeople();
    const personOf = new Map(people.map((person) => [person.id, person]));
    const [commits, comments, foundIn, bugs, blocker, blocking, screenshot] = await Promise.all([
      this.commits.find({ taskNumbers: row.number }).sort({ at: -1 }).limit(50).lean(),
      this.comments.find({ taskId: String(row._id) }).sort({ createdAt: 1 }).lean(),
      row.foundInId ? this.tasks.findById(row.foundInId).select('number title').lean() : null,
      this.tasks.find({ foundInId: String(row._id) }).select('number title status').lean(),
      row.blockedById ? this.tasks.findById(row.blockedById).select('number title status').lean() : null,
      this.tasks.find({ blockedById: String(row._id) }).select('number title status').sort({ number: 1 }).lean(),
      screenshotView(this.storage, row.screenshot),
    ]);
    return {
      ...summaryView(row, personOf, commits[0], comments.length, blocker ?? undefined),
      description: row.description,
      ...(row.reporterId && personOf.get(row.reporterId) ? { reporter: personOf.get(row.reporterId) } : {}),
      createdAt: isoOf(row.createdAt),
      statusChangedAt: isoOf(row.statusChangedAt),
      ...(foundIn ? { foundIn: { id: String(foundIn._id), ref: `LP-${foundIn.number}`, title: foundIn.title } } : {}),
      bugs: bugs.map((bug) => ({ id: String(bug._id), ref: `LP-${bug.number}`, title: bug.title, status: bug.status })),
      blocking: blocking.map((task) => ({ id: String(task._id), ref: `LP-${task.number}`, title: task.title, status: task.status })),
      ...(row.context ? { context: row.context } : {}),
      ...(screenshot ? { screenshot } : {}),
      commits: commits.map(commitView),
      comments: comments.map((comment) => ({
        id: String(comment._id),
        ...(comment.authorId && personOf.get(comment.authorId) ? { author: personOf.get(comment.authorId) } : {}),
        ...(comment.viaAssistant ? { viaAssistant: true as const } : {}),
        text: comment.text,
        createdAt: isoOf(comment.createdAt),
      })),
    };
  }

  /** `LP-12`, `12` or an id. */
  private async find(ref: string) {
    const number = /^(?:LP-)?(\d{1,6})$/i.exec(ref.trim())?.[1];
    const row = number
      ? await this.tasks.findOne({ number: Number(number) }).lean()
      : isValidObjectId(ref)
        ? await this.tasks.findById(ref).lean()
        : null;
    if (!row) throw new NotFoundException('No such task.');
    return row;
  }

  // ---- writes

  async create(userId: string, input: TaskInputDto & { title: string }, screenshot?: StoredScreenshot): Promise<TeamTask> {
    await this.access.requireTeam(userId);
    await this.checkRefs(input);
    const row = await this.tasks.create({
      number: await this.next(),
      title: input.title.trim(),
      description: input.description?.trim() ?? '',
      kind: input.kind ?? 'feature',
      // Created waiting for another task: blocked, unless told otherwise.
      status: input.status ?? (input.blockedById ? 'blocked' : 'todo'),
      ...(input.blockedById ? { blockedById: input.blockedById } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.aiVerdict ? { aiVerdict: input.aiVerdict } : {}),
      ...(input.epicId ? { epicId: input.epicId } : {}),
      ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
      ...(input.foundInId ? { foundInId: input.foundInId } : {}),
      ...(input.context ? { context: input.context } : {}),
      ...(screenshot ? { screenshot } : {}),
      reporterId: userId,
      statusChangedAt: new Date(),
    });
    if (row.status === 'done') await this.release(String(row._id));
    return this.task(userId, String(row._id));
  }

  /** A bug from anywhere in the app (the shake or Menu): to do, with where it was seen. */
  async reportBug(userId: string, { screenshot, ...input }: BugDto & { title: string }) {
    await this.access.requireTeam(userId);
    const kept = screenshot ? await keepScreenshot(this.storage, userId, screenshot) : undefined;
    return this.create(userId, { ...input, kind: 'bug', status: 'todo' }, kept);
  }

  async update(userId: string, ref: string, input: TaskInputDto): Promise<TeamTask> {
    await this.access.requireTeam(userId);
    const row = await this.find(ref);
    await this.checkRefs(input);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (input.title !== undefined) set['title'] = input.title.trim();
    if (input.description !== undefined) set['description'] = input.description.trim();
    if (input.kind !== undefined) set['kind'] = input.kind;
    if (input.priority !== undefined) set['priority'] = input.priority;
    if (input.blockedById === String(row._id)) throw new BadRequestException('A task cannot wait for itself.');
    if (input.blockedById && (await closesLoop(String(row._id), input.blockedById, (id) => this.waitsFor(id)))) {
      throw new BadRequestException('That task already waits for this one, so they would wait for each other.');
    }
    if (input.blockedById === null) unset['blockedById'] = 1;
    else if (input.blockedById !== undefined) set['blockedById'] = input.blockedById;
    // Naming what it waits for blocks it, unless the same change says where it goes.
    const status = input.status ?? (input.blockedById && row.status !== 'done' ? 'blocked' : undefined);
    if (status !== undefined && status !== row.status) {
      set['status'] = status;
      set['statusChangedAt'] = new Date();
      // Back for another AI test: the last one's verdict is about older work.
      if (status === 'aiTest' && input.aiVerdict === undefined) unset['aiVerdict'] = 1;
    }
    if (input.aiVerdict === null) unset['aiVerdict'] = 1;
    else if (input.aiVerdict !== undefined) set['aiVerdict'] = input.aiVerdict;
    for (const field of ['epicId', 'assigneeId'] as const) {
      if (input[field] === null) unset[field] = 1;
      else if (input[field] !== undefined) set[field] = input[field];
    }
    await this.tasks.updateOne({ _id: row._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    if (set['status'] === 'done') await this.release(String(row._id));
    return this.task(userId, String(row._id));
  }

  /**
   * A task is done: whatever waited for it is free. Blocked ones go back to To do; the link is
   * dropped from all of them, with a comment saying what unblocked it.
   */
  private async release(id: string) {
    const waiting = await this.tasks.find({ blockedById: id }).select('_id status').lean();
    if (!waiting.length) return;
    const done = await this.tasks.findById(id).select('number title').lean();
    await this.tasks.updateMany({ blockedById: id, status: 'blocked' }, { $set: { status: 'todo', statusChangedAt: new Date() }, $unset: { blockedById: 1 } });
    await this.tasks.updateMany({ blockedById: id }, { $unset: { blockedById: 1 } });
    if (done) {
      await this.comments.insertMany(
        waiting.map((task) => ({ taskId: String(task._id), text: `Unblocked: LP-${done.number} ${done.title} is done.${task.status === 'blocked' ? ' Moved back to To do.' : ''}` })),
      );
    }
  }

  /**
   * Dragging a card: into `status`, just before `beforeRef` (or at the end of the column). The
   * column is renumbered in the order it is shown, so a filtered view (one epic) places the card
   * next to the card it was dropped by, whatever is hidden.
   */
  async move(userId: string, ref: string, input: { status: TeamTaskStatus; beforeRef?: string }): Promise<{ ok: true }> {
    await this.access.requireTeam(userId);
    const row = await this.find(ref);
    const column = (await this.tasks.find({ status: input.status, _id: { $ne: row._id } }).sort({ updatedAt: -1 }).lean())
      .sort((a, b) => (a.rank == null ? -1 : 0) - (b.rank == null ? -1 : 0) || (a.rank ?? 0) - (b.rank ?? 0));
    const before = input.beforeRef ? (await this.find(input.beforeRef))._id : undefined;
    const at = before ? column.findIndex((task) => String(task._id) === String(before)) : -1;
    const ordered = [...column];
    ordered.splice(at === -1 ? ordered.length : at, 0, row);
    await this.tasks.bulkWrite(
      ordered.map((task, rank) => ({
        updateOne: {
          filter: { _id: task._id },
          update:
            String(task._id) === String(row._id) && row.status !== input.status
              ? { $set: { rank, status: input.status, statusChangedAt: new Date() }, ...(input.status === 'aiTest' ? { $unset: { aiVerdict: 1 } } : {}) }
              : { $set: { rank } },
          // Reordering is not an edit: the other cards keep their "updated" time.
          timestamps: String(task._id) === String(row._id),
        },
      })),
    );
    if (input.status === 'done' && row.status !== 'done') await this.release(String(row._id));
    return { ok: true };
  }

  async comment(userId: string, ref: string, text: string, viaAssistant = false): Promise<TeamTask> {
    await this.access.requireTeam(userId);
    const row = await this.find(ref);
    await this.comments.create({ taskId: String(row._id), authorId: userId, text: text.trim(), ...(viaAssistant ? { viaAssistant: true } : {}) });
    await this.tasks.updateOne({ _id: row._id }, { $set: { updatedAt: new Date() } });
    return this.task(userId, String(row._id));
  }

  async remove(userId: string, ref: string) {
    await this.access.requireTeam(userId);
    const row = await this.find(ref);
    await this.comments.deleteMany({ taskId: String(row._id) });
    await this.tasks.updateMany({ foundInId: String(row._id) }, { $unset: { foundInId: 1 } });
    // Deleting what others waited for frees them, as finishing it would.
    await this.release(String(row._id));
    if (row.screenshot) await this.storage.delete(row.screenshot.key);
    await this.tasks.deleteOne({ _id: row._id });
    return { deleted: true };
  }

  private async waitsFor(id: string): Promise<string | undefined> {
    const row = await this.tasks.findById(id).select('blockedById').lean();
    return row?.blockedById ?? undefined;
  }

  private async checkRefs(input: TaskInputDto) {
    if (input.epicId && !(await this.epics.exists({ _id: input.epicId }))) throw new BadRequestException('No such epic.');
    if (input.assigneeId && !(await this.access.isTeam(input.assigneeId))) throw new BadRequestException('Tasks go to people in the team.');
    if (input.foundInId && !(await this.tasks.exists({ _id: input.foundInId }))) throw new BadRequestException('No such task.');
    if (input.blockedById && !(await this.tasks.exists({ _id: input.blockedById }))) throw new BadRequestException('No such task to wait for.');
  }

  async createEpic(userId: string, dto: EpicDto): Promise<TeamEpic> {
    await this.access.requireTeam(userId);
    const key = dto.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'epic';
    if (await this.epics.exists({ key })) throw new BadRequestException('An epic with that name exists.');
    const order = ((await this.epics.findOne().sort({ order: -1 }).lean())?.order ?? -1) + 1;
    return epicView(await this.epics.create({ key, name: dto.name.trim(), description: dto.description?.trim(), order }));
  }

  async updateEpic(userId: string, id: string, dto: EpicDto): Promise<TeamEpic> {
    await this.access.requireTeam(userId);
    const row = await this.epics.findByIdAndUpdate(id, { $set: { name: dto.name.trim(), description: dto.description?.trim() } }, { new: true }).lean();
    if (!row) throw new NotFoundException('No such epic.');
    return epicView(row);
  }

  /** Per epic key: how far its tasks are. What the roadmap shows beside each step. */
  async progress(): Promise<Map<string, EpicProgress>> {
    const [epics, counts] = await Promise.all([
      this.epics.find().select('key').lean(),
      this.tasks.aggregate<{ _id: { epicId: string; status: TeamTaskStatus }; count: number }>([{ $group: { _id: { epicId: '$epicId', status: '$status' }, count: { $sum: 1 } } }]),
    ]);
    const out = new Map<string, EpicProgress>();
    for (const epic of epics) {
      const mine = counts.filter((row) => row._id.epicId === String(epic._id));
      const of = (...statuses: TeamTaskStatus[]) => mine.filter((row) => statuses.includes(row._id.status)).reduce((sum, row) => sum + row.count, 0);
      out.set(epic.key, { total: of(...TEAM_TASK_STATUSES), done: of('done'), testing: of('aiTest', 'toTest', 'testing'), inProgress: of('inProgress') });
    }
    return out;
  }

  // ---- integrations

  async integrations(userId: string, apiOrigin: string): Promise<TeamIntegrations> {
    await this.access.requireTeam(userId);
    const row = await this.settings.findOne({ key: SETTINGS_KEY }).lean();
    return {
      github: {
        connected: !!row?.githubSecret,
        webhookUrl: `${apiOrigin}/api/team/github`,
        ...(row?.githubLastEventAt ? { lastEventAt: isoOf(row.githubLastEventAt) } : {}),
      },
      render: {
        connected: !!row?.renderKey,
        ...(row?.renderServiceId ? { serviceId: row.renderServiceId } : {}),
        ...(row?.renderServiceName ? { serviceName: row.renderServiceName } : {}),
        ...(row?.renderLastCheckedAt ? { lastCheckedAt: isoOf(row.renderLastCheckedAt) } : {}),
        ...(row?.renderError ? { error: row.renderError } : {}),
      },
    };
  }

  /**
   * A new webhook secret for GitHub, answered once to paste into the repository's webhook; the
   * API keeps it sealed. Only the developer may change the integrations.
   */
  async connectGithub(userId: string): Promise<{ secret: string }> {
    this.access.requireDeveloper(userId);
    const secret = randomBytes(24).toString('hex');
    await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { githubSecret: this.seal(secret) } }, { upsert: true });
    return { secret };
  }
  async disconnect(userId: string, which: 'github' | 'render') {
    this.access.requireDeveloper(userId);
    await this.settings.updateOne(
      { key: SETTINGS_KEY },
      which === 'github' ? { $unset: { githubSecret: 1, githubLastEventAt: 1 } } : { $unset: { renderKey: 1, renderServiceId: 1, renderServiceName: 1, renderError: 1, renderLastCheckedAt: 1 } },
    );
    return { disconnected: true };
  }

  /** Saves a Render API key after checking it works, and answers the services it can see. */
  async setRenderKey(userId: string, key: string): Promise<{ services: { id: string; name: string }[] }> {
    this.access.requireDeveloper(userId);
    const services = await this.renderServices(key.trim());
    await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { renderKey: this.seal(key.trim()) }, $unset: { renderError: 1 } }, { upsert: true });
    return { services };
  }
  async renderServiceList(userId: string) {
    this.access.requireDeveloper(userId);
    const key = await this.renderKey();
    if (!key) throw new BadRequestException('Add a Render API key first.');
    return { services: await this.renderServices(key) };
  }
  async setRenderService(userId: string, serviceId: string) {
    this.access.requireDeveloper(userId);
    const key = await this.renderKey();
    if (!key) throw new BadRequestException('Add a Render API key first.');
    const service = (await this.renderServices(key)).find((each) => each.id === serviceId);
    if (!service) throw new BadRequestException('That service is not on this Render account.');
    await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { renderServiceId: service.id, renderServiceName: service.name } });
    void this.pollRender();
    return { serviceId: service.id, serviceName: service.name };
  }

  private async renderServices(key: string): Promise<{ id: string; name: string }[]> {
    const response = await fetch('https://api.render.com/v1/services?limit=50', { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!response) throw new BadRequestException('Render could not be reached. Try again in a minute.');
    if (response.status === 401 || response.status === 403) throw new BadRequestException('Render did not accept that key.');
    if (!response.ok) throw new BadRequestException(`Render answered ${response.status}.`);
    const body = (await response.json()) as { service?: { id: string; name: string } }[];
    return body.flatMap((row) => (row.service ? [{ id: row.service.id, name: row.service.name }] : []));
  }
  private async renderKey(): Promise<string | undefined> {
    const row = await this.settings.findOne({ key: SETTINGS_KEY }).lean();
    return row?.renderKey ? this.open(row.renderKey) : undefined;
  }

  /** LP-379: each commit's deploy as last saved, so a look that finds nothing new saves nothing. */
  private readonly savedDeploys = new Map<string, string>();

  /** Every two minutes: which commits Render has built and which is live. */
  @Cron('0 */2 * * * *', { name: 'team-render-deploys' })
  async pollRender() {
    if (this.config.disableSchedules) return;
    const row = await this.settings.findOne({ key: SETTINGS_KEY }).lean();
    if (!row?.renderKey || !row.renderServiceId) return;
    try {
      const response = await fetch(`https://api.render.com/v1/services/${row.renderServiceId}/deploys?limit=20`, {
        headers: { authorization: `Bearer ${this.open(row.renderKey)}`, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Render answered ${response.status}`);
      const deploys = (await response.json()) as { deploy?: { id?: string; status?: string; commit?: { id?: string; message?: string; createdAt?: string } } }[];
      // Newest first: a commit's newest deploy decides its state.
      const seen = new Map<string, string>();
      const changed: AnyBulkWriteOperation<TeamCommitRecord>[] = [];
      for (const { deploy } of deploys) {
        const sha = deploy?.commit?.id;
        if (!sha || seen.has(sha)) continue;
        const state = renderState(deploy?.status);
        seen.set(sha, `${state}|${deploy?.id}|${row.renderServiceId}`);
        if (!state || this.savedDeploys.get(sha) === seen.get(sha)) continue;
        const message = deploy?.commit?.message ?? '';
        changed.push({ updateOne: {
          filter: { sha },
          update: {
            $set: {
              api: state,
              // LP-174: the deploy's own page in Render's dashboard.
              ...(deploy?.id && /^[\w-]+$/.test(deploy.id) ? { apiUrl: `https://dashboard.render.com/web/${row.renderServiceId}/deploys/${deploy.id}` } : {}),
            },
            $setOnInsert: { message, at: deploy?.commit?.createdAt ? new Date(deploy.commit.createdAt) : new Date(), taskNumbers: taskNumbersIn(message) } },
          upsert: true,
        } });
      }
      if (changed.length) await this.commits.bulkWrite(changed, { ordered: false });
      this.savedDeploys.clear();
      for (const [sha, state] of seen) this.savedDeploys.set(sha, state);
      await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { renderLastCheckedAt: new Date() }, $unset: { renderError: 1 } });
    } catch (error) {
      await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { renderError: (error as Error).message.slice(0, 200), renderLastCheckedAt: new Date() } });
    }
  }

  /**
   * A GitHub webhook delivery, checked against the stored secret: pushes link commits to tasks,
   * workflow runs give a commit its CI state, deployment statuses (Vercel's) its web state.
   */
  async githubEvent(raw: Buffer | undefined, signature: string | undefined, event: string | undefined, payload: Record<string, unknown>) {
    const row = await this.settings.findOne({ key: SETTINGS_KEY }).lean();
    if (!row?.githubSecret || !raw || !signature) throw new UnauthorizedException('Not signed.');
    const expected = `sha256=${createHmac('sha256', this.open(row.githubSecret)).update(raw).digest('hex')}`;
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Bad signature.');
    await this.settings.updateOne({ key: SETTINGS_KEY }, { $set: { githubLastEventAt: new Date() } });
    if (event === 'push') {
      const commits = (payload['commits'] as { id: string; message: string; url?: string; timestamp?: string }[] | undefined) ?? [];
      for (const commit of commits) {
        await this.commits.updateOne(
          { sha: commit.id },
          { $set: { message: commit.message.slice(0, 2000), url: commit.url, taskNumbers: taskNumbersIn(commit.message) }, $setOnInsert: { at: commit.timestamp ? new Date(commit.timestamp) : new Date() } },
          { upsert: true },
        );
      }
    } else if (event === 'workflow_run') {
      const run = payload['workflow_run'] as (WorkflowRunEvent & { head_sha?: string }) | undefined;
      if (run?.head_sha) {
        // LP-174: per workflow, newest run wins, so a re-run or a fix clears a failure. Two
        // deliveries at once could race; the next delivery for the commit puts it right.
        const current = (await this.commits.findOne({ sha: run.head_sha }).select('checks').lean())?.checks ?? [];
        const checks = mergeRun(current, run);
        await this.commits.updateOne(
          { sha: run.head_sha },
          { $set: { checks, ci: ciOf(checks) }, $setOnInsert: { message: '', at: new Date(), taskNumbers: [] } },
          { upsert: true },
        );
      }
    } else if (event === 'deployment_status') {
      const deployment = payload['deployment'] as { sha?: string; environment?: string } | undefined;
      const deploymentStatus = payload['deployment_status'] as { state?: string; target_url?: string; log_url?: string } | undefined;
      const status = deploymentStatus?.state;
      if (deployment?.sha && /production/i.test(deployment.environment ?? '')) {
        const web: TeamTaskCommit['web'] = status === 'success' ? 'ready' : status === 'failure' || status === 'error' ? 'failed' : 'building';
        const webUrl = httpsUrl(deploymentStatus?.log_url) ?? httpsUrl(deploymentStatus?.target_url);
        await this.commits.updateOne({ sha: deployment.sha }, { $set: { web, ...(webUrl ? { webUrl } : {}) }, $setOnInsert: { message: '', at: new Date(), taskNumbers: [] } }, { upsert: true });
      }
    }
    return { ok: true };
  }

  private key() {
    return createHash('sha256').update(`team-integrations:${this.config.jwtSecret}`).digest();
  }
  private seal(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  private open(sealed: string): string {
    const data = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  }

  // ---- assistant tools (the connector): an assistant working on the app logs its work here

  tools(): { name: string; description: string; shape: z.ZodRawShape; run(personId: string, args: Record<string, unknown>): Promise<unknown> }[] {
    const ref = z.string().regex(/^(?:LP-)?\d{1,6}$/i, 'A task like LP-12.');
    const status = z.enum(TEAM_TASK_STATUSES);
    const epicKey = z.string().max(40).optional().describe('An epic key from list_team_board, e.g. "portal".');
    const epicIdOf = async (key: unknown) => {
      if (typeof key !== 'string' || !key) return undefined;
      const epic = await this.epics.findOne({ key: key.toLowerCase() }).lean();
      if (!epic) throw new BadRequestException(`No epic "${key}".`);
      return String(epic._id);
    };
    const brief = (task: TeamTask) => ({
      ref: task.ref,
      title: task.title,
      status: task.status,
      kind: task.kind,
      priority: task.priority,
      ...(task.aiVerdict ? { aiVerdict: task.aiVerdict } : {}),
      ...(task.blockedBy ? { blockedBy: task.blockedBy.ref } : {}),
    });
    const aiVerdict = z
      .enum([...TEAM_AI_VERDICTS, 'none'])
      .optional()
      .describe(
        'How your test of a task in aiTest ended. "tested": you ran its checks and they held; also move it to toTest. "blocked": you could test it with a change to your environment or an answer; leave it in aiTest and comment what you need. "cannot": nothing would let you test it; also move it to toTest. A task that fails gets no verdict: comment what failed and move it to todo. "none" clears it.',
      );
    const blockedBy = z
      .string()
      .regex(/^(?:(?:LP-)?\d{1,6}|none)$/i, 'A task like LP-12, or "none".')
      .optional()
      .describe('The task this one waits for (e.g. the Apple developer account task). Setting it moves the task to blocked; "none" clears it. When that task is done, this one goes back to todo.');
    const blockerIdOf = async (value: unknown) =>
      typeof value !== 'string' || !value ? undefined : value.toLowerCase() === 'none' ? null : String((await this.find(value))._id);
    // A number from 1 to 5; some clients send it as text ("2"), which is accepted the same.
    const priority = z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe('1 urgent, 2 high, 3 normal (the default), 4 low, 5 someday.');
    return [
      {
        name: 'list_team_board',
        description:
          'The team board (Life Portal’s own development): epics, and tasks with their ref (LP-12), status (todo, blocked, inProgress, aiTest, toTest, testing, done), kind, epic, aiVerdict (how an assistant’s test ended: tested, blocked, cannot) and, for a blocked one, the task it waits for (blockedBy). Finished work waits in aiTest for an assistant’s test, then in toTest for a person’s. Only for the developer and the team. Filter by status or epic key.',
        shape: { status: status.optional(), epic: epicKey },
        run: async (personId, args) => {
          const board = await this.board(personId);
          const epicId = await epicIdOf(args['epic']);
          const keyOf = new Map(board.epics.map((epic) => [epic.id, epic.key]));
          return {
            epics: board.epics.map((epic) => ({ key: epic.key, name: epic.name })),
            tasks: board.tasks
              .filter((task) => (!args['status'] || task.status === args['status']) && (!epicId || task.epicId === epicId))
              .map((task) => ({ ref: task.ref, title: task.title, status: task.status, kind: task.kind, priority: task.priority, epic: task.epicId ? keyOf.get(task.epicId) : undefined, assignee: task.assignee?.name, aiVerdict: task.aiVerdict, blockedBy: task.blockedBy?.ref })),
          };
        },
      },
      {
        name: 'create_team_epic',
        description: 'Add an epic (an area of work) to the team board. Answers with its key, for create_team_task’s epic.',
        shape: { name: z.string().min(1).max(60), description: z.string().max(300).optional() },
        run: async (personId, args) => {
          const epic = await this.createEpic(personId, { name: String(args['name']), ...(args['description'] ? { description: String(args['description']) } : {}) } as EpicDto);
          return { key: epic.key, name: epic.name };
        },
      },
      {
        name: 'get_team_task',
        description: 'One task from the team board, with its description, comments, linked bugs and the commits that name it (with CI and deploy state).',
        shape: { ref },
        // The picture itself stays in the app: it can show a member's own records (LP-513).
        run: async (personId, args) => {
          const { screenshot, ...task } = await this.task(personId, String(args['ref']));
          return { ...task, ...(screenshot ? { hasScreenshot: true } : {}) };
        },
      },
      {
        name: 'create_team_task',
        description:
          'Add a task to the team board. Log every piece of work you do on the app: create it when you start (status inProgress), or when it is done (status aiTest, never toTest: an assistant tests it before a person does), with a short title and what to check in the description. Name its ref (LP-n) in the commit messages so the commits link to it.',
        shape: {
          title: z.string().min(1).max(200),
          description: z.string().max(10_000).optional(),
          kind: z.enum(TEAM_TASK_KINDS).optional(),
          priority,
          status: status.optional(),
          epic: epicKey,
          foundIn: ref.optional().describe('For a bug: the task it was found while testing.'),
          blockedBy,
        },
        run: async (personId, args) =>
          brief(
            await this.create(personId, {
              title: String(args['title']),
              ...(args['description'] ? { description: String(args['description']) } : {}),
              ...(args['kind'] ? { kind: args['kind'] as TeamTaskKind } : {}),
              ...(args['priority'] ? { priority: args['priority'] as TeamTaskPriority } : {}),
              ...(args['status'] ? { status: args['status'] as TeamTaskStatus } : {}),
              epicId: await epicIdOf(args['epic']),
              ...(args['foundIn'] ? { foundInId: String((await this.find(String(args['foundIn'])))._id) } : {}),
              ...(args['blockedBy'] && String(args['blockedBy']).toLowerCase() !== 'none' ? { blockedById: (await blockerIdOf(args['blockedBy'])) ?? undefined } : {}),
            }),
          ),
      },
      {
        name: 'update_team_task',
        description: 'Change a task: move it (to aiTest when the work is pushed, never straight to toTest), record how your test of it ended (aiVerdict), set its priority, retitle it, rewrite its description, change its epic, or say what it waits for (blockedBy).',
        shape: { ref, status: status.optional(), aiVerdict, priority, title: z.string().min(1).max(200).optional(), description: z.string().max(10_000).optional(), epic: epicKey, blockedBy },
        run: async (personId, args) =>
          brief(
            await this.update(personId, String(args['ref']), {
              ...(args['status'] ? { status: args['status'] as TeamTaskStatus } : {}),
              ...(args['aiVerdict'] ? { aiVerdict: args['aiVerdict'] === 'none' ? null : (args['aiVerdict'] as TeamAiVerdict) } : {}),
              ...(args['priority'] ? { priority: args['priority'] as TeamTaskPriority } : {}),
              ...(args['title'] ? { title: String(args['title']) } : {}),
              ...(args['description'] !== undefined ? { description: String(args['description']) } : {}),
              ...(args['epic'] ? { epicId: await epicIdOf(args['epic']) } : {}),
              ...(args['blockedBy'] ? { blockedById: await blockerIdOf(args['blockedBy']) } : {}),
            }),
          ),
      },
      {
        name: 'comment_on_team_task',
        description: 'Add a comment to a task: what was done, what to test, or the details a tester needs.',
        shape: { ref, text: z.string().min(1).max(5000) },
        run: async (personId, args) => brief(await this.comment(personId, String(args['ref']), String(args['text']), true)),
      },
    ];
  }

  async call(personId: string, name: string, args: Record<string, unknown>): Promise<{ result: unknown } | undefined> {
    const tool = this.tools().find((candidate) => candidate.name === name);
    if (!tool) return undefined;
    const parsed = z.object(tool.shape).safeParse(args);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
    return { result: await tool.run(personId, parsed.data as Record<string, unknown>) };
  }
}

function renderState(status: string | undefined): TeamTaskCommit['api'] | undefined {
  if (!status) return undefined;
  if (status === 'live' || status === 'deactivated') return 'live';
  if (/failed|canceled/.test(status)) return 'failed';
  if (/progress|created|queued/.test(status)) return 'building';
  return undefined;
}

function epicView(row: TeamEpicRecord & { _id: Types.ObjectId | string }): TeamEpic {
  return { id: String(row._id), key: row.key, name: row.name, ...(row.description ? { description: row.description } : {}), order: row.order };
}
function commitView(row: TeamCommitRecord): TeamTaskCommit {
  return {
    sha: row.sha,
    message: row.message,
    ...(row.url ? { url: row.url } : {}),
    at: isoOf(row.at),
    ...(row.ci ? { ci: row.ci } : {}),
    ...(row.web ? { web: row.web } : {}),
    ...(row.api ? { api: row.api } : {}),
    ...(row.checks?.length ? { checks: row.checks.map(checkView) } : {}),
    ...(row.webUrl ? { webUrl: row.webUrl } : {}),
    ...(row.apiUrl ? { apiUrl: row.apiUrl } : {}),
  };
}
function checkView(check: StoredCheck): TeamCommitCheck {
  return { name: check.name, state: check.state, ...(check.url ? { url: check.url } : {}) };
}
/** Links from a webhook are only kept when they are plain https addresses. */
function httpsUrl(value: string | undefined): string | undefined {
  return value && /^https:\/\/[^\s"<>]+$/.test(value) && value.length < 500 ? value : undefined;
}
function summaryView(
  row: TeamTaskRecord & { _id: Types.ObjectId | string },
  personOf: Map<string, TeamPerson>,
  latest: TeamCommitRecord | undefined,
  commentCount: number,
  blocker?: { _id: Types.ObjectId | string; number: number; title: string; status: TeamTaskStatus },
): TeamTaskSummary {
  return {
    id: String(row._id),
    ref: `LP-${row.number}`,
    number: row.number,
    title: row.title,
    kind: row.kind,
    status: row.status,
    priority: row.priority ?? 3,
    ...(row.aiVerdict ? { aiVerdict: row.aiVerdict } : {}),
    ...(row.epicId ? { epicId: row.epicId } : {}),
    ...(row.assigneeId && personOf.get(row.assigneeId) ? { assignee: personOf.get(row.assigneeId) } : {}),
    updatedAt: isoOf(row.updatedAt),
    ...(latest
      ? {
          latestCommit: {
            sha: latest.sha,
            ...(latest.ci ? { ci: latest.ci } : {}),
            ...(latest.web ? { web: latest.web } : {}),
            ...(latest.api ? { api: latest.api } : {}),
            ...(latest.checks?.length ? { checks: latest.checks.map(checkView) } : {}),
          },
        }
      : {}),
    commentCount,
    ...(blocker ? { blockedBy: { id: String(blocker._id), ref: `LP-${blocker.number}`, title: blocker.title, status: blocker.status } } : {}),
  };
}

// ------------------------------------------------------------------ routes

@AsPerson()
@Controller('team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get('board') @Header('Cache-Control', 'no-store') board(@CurrentUser('userId') userId: string) {
    return this.team.board(userId);
  }
  @Get('tasks/:ref') @Header('Cache-Control', 'no-store') task(@CurrentUser('userId') userId: string, @Param('ref') ref: string) {
    return this.team.task(userId, ref);
  }
  @Post('tasks') create(@CurrentUser('userId') userId: string, @Body() dto: TaskInputDto) {
    if (!dto.title) throw new BadRequestException('A task needs a title.');
    return this.team.create(userId, { ...dto, title: dto.title });
  }
  @Post('tasks/:ref/move') move(@CurrentUser('userId') userId: string, @Param('ref') ref: string, @Body() dto: MoveTaskDto) {
    return this.team.move(userId, ref, dto);
  }
  @Patch('tasks/:ref') update(@CurrentUser('userId') userId: string, @Param('ref') ref: string, @Body() dto: TaskInputDto) {
    return this.team.update(userId, ref, dto);
  }
  @Delete('tasks/:ref') remove(@CurrentUser('userId') userId: string, @Param('ref') ref: string) {
    return this.team.remove(userId, ref);
  }
  @Post('tasks/:ref/comments') comment(@CurrentUser('userId') userId: string, @Param('ref') ref: string, @Body() dto: CommentDto) {
    return this.team.comment(userId, ref, dto.text);
  }
  @Post('bugs') bug(@CurrentUser('userId') userId: string, @Body() dto: BugDto) {
    if (!dto.title) throw new BadRequestException('Say in a few words what went wrong.');
    return this.team.reportBug(userId, { ...dto, title: dto.title });
  }
  @Post('epics') createEpic(@CurrentUser('userId') userId: string, @Body() dto: EpicDto) {
    return this.team.createEpic(userId, dto);
  }
  @Put('epics/:id') updateEpic(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: EpicDto) {
    return this.team.updateEpic(userId, id, dto);
  }

  @Get('integrations') @Header('Cache-Control', 'no-store') integrations(@CurrentUser('userId') userId: string, @Req() req: { protocol: string; get(name: string): string | undefined }) {
    // The API's own host as it was reached (Vercel's rewrite sends the Render host), so GitHub
    // calls Render directly, without the web app's proxy in between.
    return this.team.integrations(userId, `${req.protocol}://${req.get('host') ?? 'localhost'}`);
  }
  @Post('integrations/github') @Header('Cache-Control', 'no-store') connectGithub(@CurrentUser('userId') userId: string) {
    return this.team.connectGithub(userId);
  }
  @Delete('integrations/:which') disconnect(@CurrentUser('userId') userId: string, @Param('which') which: string) {
    if (which !== 'github' && which !== 'render') throw new NotFoundException();
    return this.team.disconnect(userId, which);
  }
  @Put('integrations/render/key') renderKey(@CurrentUser('userId') userId: string, @Body() dto: RenderKeyDto) {
    return this.team.setRenderKey(userId, dto.key);
  }
  @Get('integrations/render/services') @Header('Cache-Control', 'no-store') renderServices(@CurrentUser('userId') userId: string) {
    return this.team.renderServiceList(userId);
  }
  @Put('integrations/render/service') renderService(@CurrentUser('userId') userId: string, @Body() dto: RenderServiceDto) {
    return this.team.setRenderService(userId, dto.serviceId);
  }

  /**
   * GitHub's webhook. Authenticated by its HMAC signature against the stored secret, not by a
   * session: `@TokenAuth()`, never `@Public()`.
   */
  @TokenAuth()
  @Post('github')
  @HttpCode(200)
  github(
    @Req() req: { rawBody?: Buffer },
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.team.githubEvent(req.rawBody, signature, event, body);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TeamEpicRecord.name, schema: TeamEpicSchema },
      { name: TeamTaskRecord.name, schema: TeamTaskSchema },
      { name: TeamCommentRecord.name, schema: TeamCommentSchema },
      { name: TeamCounterRecord.name, schema: TeamCounterSchema },
      { name: TeamCommitRecord.name, schema: TeamCommitSchema },
      { name: TeamSettingsRecord.name, schema: TeamSettingsSchema },
    ]),
  ],
  controllers: [TeamController],
  providers: [TeamService],
  exports: [TeamService],
})
export class TeamModule {}
