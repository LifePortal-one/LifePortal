import { BadRequestException, Body, Controller, Get, HttpException, HttpStatus, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { isValidObjectId, type Model } from 'mongoose';
import { FEEDBACK_KINDS, FEEDBACK_MAX_LENGTH, FEEDBACK_PER_DAY, REPORT_SCREENSHOT_MAX_LENGTH, type BugContext, type FeedbackItem, type FeedbackKind } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { AsPerson } from '../auth/acting';
import { SocialModule, SocialService } from '../social/social.module';
import { StorageService } from '../storage/storage.module';
import { copyScreenshot, keepScreenshot, screenshotView, type StoredScreenshot } from '../team/report-screenshot';
import { TeamModule, TeamService } from '../team/team.module';

/**
 * LP-256 (owner, 2026-12-07): anyone signed in reports a problem or an idea, by shaking the phone
 * or from Menu. Reports go to this inbox, which only the developer reads, never straight onto the
 * team board: the developer turns the ones worth doing into tasks. A report holds what the person
 * wrote, where it was seen (the screen's path, size, theme and browser) and a screenshot if they
 * chose to include one; it is theirs, so it is
 * deleted with their account (ACCOUNT_PLAN: owned).
 */
@Schema({ collection: 'feedback', timestamps: { createdAt: true, updatedAt: false }, versionKey: false })
export class FeedbackRow {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true }) kind!: string;
  @Prop({ required: true }) text!: string;
  @Prop({ type: Object }) context?: BugContext;
  /** LP-513: only when the person chose to include it. */
  @Prop({ type: Object }) screenshot?: StoredScreenshot;
  @Prop() seenAt?: Date;
  @Prop() taskRef?: string;
  createdAt!: Date;
}
export const FeedbackSchema = SchemaFactory.createForClass(FeedbackRow);
FeedbackSchema.index({ createdAt: -1 });

class ContextDto {
  @IsOptional() @IsString() @MaxLength(300) path?: string;
  @IsOptional() @IsString() @MaxLength(40) viewport?: string;
  @IsOptional() @IsString() @MaxLength(40) theme?: string;
  @IsOptional() @IsString() @MaxLength(400) userAgent?: string;
  @IsOptional() @IsBoolean() standalone?: boolean;
}
export class FeedbackDto {
  @IsIn(FEEDBACK_KINDS) kind!: FeedbackKind;
  @IsString() @MinLength(1) @MaxLength(FEEDBACK_MAX_LENGTH) text!: string;
  @IsOptional() @ValidateNested() @Type(() => ContextDto) context?: ContextDto;
  /** A base64 JPEG. */
  @IsOptional() @IsString() @MaxLength(REPORT_SCREENSHOT_MAX_LENGTH) screenshot?: string;
}

/** A path with ids in it says which record someone was looking at: keep the shape, not the ids. */
function scrubPath(path?: string): string | undefined {
  if (!path) return undefined;
  return path.split('?')[0].replace(/[0-9a-f]{24}/gi, ':id').replace(/[0-9a-f-]{32,36}/gi, ':id').slice(0, 300);
}

@Injectable()
export class FeedbackService {
  constructor(
    @InjectModel(FeedbackRow.name) private readonly rows: Model<FeedbackRow>,
    private readonly access: AccessService,
    private readonly social: SocialService,
    private readonly team: TeamService,
    private readonly storage: StorageService,
  ) {}

  async send(userId: string, input: FeedbackDto, now = new Date()): Promise<{ id: string }> {
    const text = input.text.trim();
    if (!text) throw new BadRequestException('Say in a few words what happened.');
    const today = await this.rows.countDocuments({ userId, createdAt: { $gte: new Date(now.getTime() - 86_400_000) } });
    if (today >= FEEDBACK_PER_DAY) throw new HttpException({ code: 'FEEDBACK_LIMIT', message: 'That is a lot of reports for one day. Thank you! Please send the rest tomorrow.' }, HttpStatus.TOO_MANY_REQUESTS);
    const context = input.context ? { ...input.context, ...(input.context.path ? { path: scrubPath(input.context.path) } : {}) } : undefined;
    const screenshot = input.screenshot ? await keepScreenshot(this.storage, userId, input.screenshot) : undefined;
    const row = await this.rows.create({ userId, kind: input.kind, text, ...(context ? { context } : {}), ...(screenshot ? { screenshot } : {}) });
    return { id: String(row._id) };
  }

  /** The developer's inbox: newest first, the unseen ones only unless `all`. */
  async list(developerId: string, all: boolean): Promise<FeedbackItem[]> {
    this.access.requireDeveloper(developerId);
    const rows = await this.rows.find(all ? {} : { seenAt: { $exists: false } }).sort({ createdAt: -1 }).limit(200).lean();
    const names = await this.social.displayNames(rows.map((row) => row.userId));
    const screenshots = await Promise.all(rows.map((row) => screenshotView(this.storage, row.screenshot)));
    return rows.map((row, index) => ({
      id: String(row._id),
      kind: row.kind as FeedbackKind,
      text: row.text,
      ...(row.context ? { context: row.context } : {}),
      ...(screenshots[index] ? { screenshot: screenshots[index] } : {}),
      from: { userId: row.userId, ...(names.get(row.userId) ? { name: names.get(row.userId) } : {}) },
      createdAt: row.createdAt.toISOString(),
      ...(row.seenAt ? { seenAt: row.seenAt.toISOString() } : {}),
      ...(row.taskRef ? { taskRef: row.taskRef } : {}),
    }));
  }

  async unseen(developerId: string): Promise<{ count: number }> {
    this.access.requireDeveloper(developerId);
    return { count: await this.rows.countDocuments({ seenAt: { $exists: false } }) };
  }

  private async row(id: string) {
    const row = isValidObjectId(id) ? await this.rows.findById(id) : null;
    if (!row) throw new NotFoundException('Report not found.');
    return row;
  }

  async markSeen(developerId: string, id: string, seen: boolean): Promise<{ ok: true }> {
    this.access.requireDeveloper(developerId);
    const row = await this.row(id);
    await this.rows.updateOne({ _id: row._id }, seen ? { $set: { seenAt: new Date() } } : { $unset: { seenAt: 1 } });
    return { ok: true };
  }

  /** A report worth doing becomes a bug on the board, with where it was seen; it is then seen. */
  async toTask(developerId: string, id: string): Promise<{ ref: string }> {
    this.access.requireDeveloper(developerId);
    const row = await this.row(id);
    if (row.taskRef) return { ref: row.taskRef };
    const first = row.text.split('\n')[0].trim();
    const title = first.length > 120 ? `${first.slice(0, 117)}…` : first;
    const screenshot = row.screenshot ? await copyScreenshot(this.storage, row.screenshot) : undefined;
    const task = await this.team.create(developerId, {
      title: `${row.kind === 'idea' ? 'Idea' : 'Report'}: ${title}`,
      description: `From a member's report (feedback inbox, ${row.createdAt.toISOString().slice(0, 10)}):\n\n${row.text}`,
      kind: row.kind === 'idea' ? 'feature' : 'bug',
      status: 'todo',
      ...(row.context ? { context: row.context } : {}),
    }, screenshot);
    await this.rows.updateOne({ _id: row._id }, { $set: { taskRef: task.ref, seenAt: row.seenAt ?? new Date() } });
    return { ref: task.ref };
  }
}

class SeenDto {
  @IsBoolean() seen!: boolean;
}

@AsPerson()
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}
  @Post() send(@CurrentUser('userId') userId: string, @Body() dto: FeedbackDto) {
    return this.feedback.send(userId, dto);
  }
  @Get() list(@CurrentUser('userId') userId: string, @Query('all') all?: string) {
    return this.feedback.list(userId, all === '1');
  }
  @Get('unseen') unseen(@CurrentUser('userId') userId: string) {
    return this.feedback.unseen(userId);
  }
  @Post(':id/seen') seen(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: SeenDto) {
    return this.feedback.markSeen(userId, id, dto.seen);
  }
  @Post(':id/task') task(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.feedback.toTask(userId, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: FeedbackRow.name, schema: FeedbackSchema }]), SocialModule, TeamModule],
  controllers: [FeedbackController],
  providers: [FeedbackService],
})
export class FeedbackModule {}
