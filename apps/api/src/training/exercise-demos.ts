import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, CanActivate, Controller, ExecutionContext, Inject, Injectable, NotFoundException, Post, ServiceUnavailableException, UnauthorizedException, UseGuards } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Model } from 'mongoose';
import { DEMO_FIGURES, DEMO_MODES, type DemoFigure, type DemoMode, type ExerciseDemo } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { TokenAuth } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { NutritionService } from '../nutrition/nutrition.service';
import { StorageService } from '../storage/storage.module';
import { Exercise } from './training.schemas';

/**
 * LP-259 (spec 064): the short clips that show how a catalogue exercise is done. They are made by
 * `tools/exercise-demos`, kept in the private bucket, and only shared rows (`seedKey`) have them.
 *
 * Uploading: someone in the team asks the assistant connector for a key; the upload script turns
 * it into direct-to-storage links. The key opens these two routes only, for 12 hours, is a
 * signature rather than a stored row, and team access is checked again on every use.
 */
const KEY_HOURS = 12;
export const DEMO_MAX_BYTES = 1_500_000;
const VIDEO = 'video/mp4';
const CLIPS = DEMO_FIGURES.flatMap((figure) => DEMO_MODES.map((mode) => ({ figure, mode })));

export const demoKey = (exerciseId: string, version: string, figure: DemoFigure, mode: DemoMode) =>
  `exercise-demos/${exerciseId}/${version}/${figure}-${mode}.mp4`;

@Injectable()
export class DemoUploadKeys {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  private sign(payload: string): string {
    return createHmac('sha256', `${this.config.jwtSecret}:exercise-demos`).update(payload).digest('base64url');
  }

  issue(userId: string, nowMs = Date.now()): string {
    const payload = `d1.${userId}.${Math.floor(nowMs / 1000) + KEY_HOURS * 3600}`;
    return `${payload}.${this.sign(payload)}`;
  }

  /** The person the key was given to, or null when it is not ours or is too old. */
  read(key: string | undefined, nowMs = Date.now()): string | null {
    const parts = (key ?? '').split('.');
    if (parts.length !== 4 || parts[0] !== 'd1') return null;
    const expected = Buffer.from(this.sign(parts.slice(0, 3).join('.')));
    const given = Buffer.from(parts[3]);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return Number(parts[2]) * 1000 > nowMs ? parts[1] : null;
  }
}

@Injectable()
export class DemoUploadGuard implements CanActivate {
  constructor(
    private readonly keys: DemoUploadKeys,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const userId = this.keys.read(req.headers['x-demo-upload-key']);
    if (!userId) throw new UnauthorizedException('This upload key is not valid any more. Ask for a new one.');
    await this.access.requireTeam(userId);
    return true;
  }
}

class DemoClipDto {
  @IsIn(DEMO_FIGURES) figure!: DemoFigure;
  @IsIn(DEMO_MODES) mode!: DemoMode;
  @IsInt() @Min(1) @Max(DEMO_MAX_BYTES) bytes!: number;
}

export class DemoLinksDto {
  /** The catalogue row's seed key, e.g. `fedb:Plank`. */
  @IsString() @MaxLength(160) exercise!: string;
  @IsArray() @ArrayMinSize(CLIPS.length) @ArrayMaxSize(CLIPS.length) @ValidateNested({ each: true }) @Type(() => DemoClipDto) clips!: DemoClipDto[];
}

export class DemoFinishDto {
  @IsString() @MaxLength(160) exercise!: string;
  @Matches(/^[0-9a-f]{16}$/) version!: string;
}

type Row = Exercise & { _id: unknown };

@Injectable()
export class ExerciseDemosService {
  constructor(
    @InjectModel(Exercise.name) private readonly exercises: Model<Exercise>,
    private readonly storage: StorageService,
    private readonly nutrition: NutritionService,
  ) {}

  /**
   * Signed links to an exercise's clips, or undefined when it has none. Keys never leave the API.
   * The figure is the reader's own, from the sex in their Food profile (a page has none).
   */
  async view(userId: string, row: { _id: unknown; seedKey?: string; demo?: { version: string } }): Promise<ExerciseDemo | undefined> {
    if (!row.seedKey || !row.demo || !this.storage.configured) return undefined;
    const { version } = row.demo;
    const link = (figure: DemoFigure, mode: DemoMode) => this.storage.presignGet(demoKey(String(row._id), version, figure, mode));
    const [figure, maleLight, maleDark, femaleLight, femaleDark] = await Promise.all([this.nutrition.sexOf(userId), link('male', 'light'), link('male', 'dark'), link('female', 'light'), link('female', 'dark')]);
    return { male: { light: maleLight, dark: maleDark }, female: { light: femaleLight, dark: femaleDark }, ...(figure ? { figure } : {}) };
  }

  /** One upload link per clip, all four together: an exercise is never shown with a figure missing. */
  async links(dto: DemoLinksDto) {
    const row = await this.shared(dto.exercise);
    if (new Set(dto.clips.map((clip) => `${clip.figure}-${clip.mode}`)).size !== CLIPS.length)
      throw new BadRequestException('Send all four clips: each figure in light and dark.');
    const version = randomBytes(8).toString('hex');
    const links = await Promise.all(
      dto.clips.map(async ({ figure, mode, bytes }) => ({ figure, mode, ...(await this.storage.presignPut(demoKey(String(row._id), version, figure, mode), VIDEO, bytes)) })),
    );
    return { version, links };
  }

  /** Shows the uploaded clips, once all four are really there; the ones they replace are deleted. */
  async finish(dto: DemoFinishDto) {
    const row = await this.shared(dto.exercise);
    const id = String(row._id);
    if (row.demo?.version === dto.version) return { exercise: dto.exercise, name: row.name };
    for (const { figure, mode } of CLIPS) {
      const stored = await this.storage.head(demoKey(id, dto.version, figure, mode));
      if (!stored || stored.contentType !== VIDEO || stored.bytes < 1 || stored.bytes > DEMO_MAX_BYTES)
        throw new BadRequestException(`The ${figure} ${mode} clip is not in storage.`);
    }
    await this.exercises.updateOne({ _id: row._id }, { $set: { demo: { version: dto.version } } });
    const old = row.demo?.version;
    if (old) await Promise.all(CLIPS.map(({ figure, mode }) => this.storage.delete(demoKey(id, old, figure, mode))));
    return { exercise: dto.exercise, name: row.name };
  }

  private async shared(seedKey: string): Promise<Row> {
    if (!this.storage.configured) throw new ServiceUnavailableException('File storage is not set up.');
    const row = await this.exercises.findOne({ seedKey, userId: { $exists: false } }).lean<Row>();
    if (!row) throw new NotFoundException('No such catalogue exercise.');
    return row;
  }
}

/** The assistant connector's one tool for this: it only hands out the key. */
@Injectable()
export class ExerciseDemoTools {
  constructor(
    private readonly keys: DemoUploadKeys,
    private readonly access: AccessService,
  ) {}

  tools() {
    return [
      {
        name: 'get_exercise_demo_upload_key',
        description:
          'For the team, working on Life Portal itself: a key, valid 12 hours, for uploading exercise demo clips with tools/exercise-demos/upload.py. It opens nothing else. Never put it in the repository or a comment.',
        shape: {},
        run: async (personId: string) => {
          await this.access.requireTeam(personId);
          return { key: this.keys.issue(personId), validHours: KEY_HOURS };
        },
      },
    ];
  }
}

@Controller('training/exercise-demos')
@TokenAuth()
@UseGuards(DemoUploadGuard)
export class ExerciseDemosController {
  constructor(private readonly demos: ExerciseDemosService) {}

  @Post('links')
  links(@Body() dto: DemoLinksDto) {
    return this.demos.links(dto);
  }

  @Post('finish')
  finish(@Body() dto: DemoFinishDto) {
    return this.demos.finish(dto);
  }
}
