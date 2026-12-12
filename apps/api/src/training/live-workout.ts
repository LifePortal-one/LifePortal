import { createHmac, timingSafeEqual } from 'node:crypto';
import { Body, CanActivate, Controller, ExecutionContext, Inject, Injectable, Optional, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { IsMongoId } from 'class-validator';
import type { SetInput } from '@life-portal/shared-types';
import { AccessService, RequireModule } from '../access/access.module';
import { CurrentUser, TokenAuth } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { LiveHub } from '../live/live';
import { SessionsService } from './sessions.service';
import { CreateSetDto } from './training.dto';

/**
 * LP-135/136: the lock screen's Set done. While the phone is locked the page is asleep (iOS
 * pauses it), so the phone logs the set itself, with a key the page asked for when the workout
 * was on screen. A key opens exactly one thing: adding a set to that one open workout of that one
 * person, for 12 hours. It is a signature, not a stored row, so nothing is kept for it; it is not
 * a session and opens no other route (`@TokenAuth()`, never `@Public()`).
 */
const KEY_HOURS = 12;

@Injectable()
export class LiveWorkoutKeys {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  private sign(payload: string): string {
    return createHmac('sha256', `${this.config.jwtSecret}:live-workout`).update(payload).digest('base64url');
  }

  issue(userId: string, sessionId: string, nowMs = Date.now()): string {
    const payload = `v1.${userId}.${sessionId}.${Math.floor(nowMs / 1000) + KEY_HOURS * 3600}`;
    return `${payload}.${this.sign(payload)}`;
  }

  read(key: string | undefined, nowMs = Date.now()): { userId: string; sessionId: string } | null {
    const parts = (key ?? '').split('.');
    if (parts.length !== 5 || parts[0] !== 'v1') return null;
    const [, userId, sessionId, exp, signature] = parts;
    const expected = Buffer.from(this.sign(parts.slice(0, 4).join('.')));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    if (!(Number(exp) * 1000 > nowMs)) return null;
    return { userId, sessionId };
  }
}

@Injectable()
export class LiveWorkoutKeyGuard implements CanActivate {
  constructor(
    private readonly keys: LiveWorkoutKeys,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; liveWorkout?: { userId: string; sessionId: string } }>();
    const owner = this.keys.read(req.headers['x-live-workout-key']);
    if (!owner) throw new UnauthorizedException('This lock-screen key is not valid. Open LifePortal to renew it.');
    await this.access.require(owner.userId, 'training');
    req.liveWorkout = owner;
    return true;
  }
}

class SessionRefDto {
  @IsMongoId() sessionId!: string;
}

class LiveSetDto extends CreateSetDto {
  @IsMongoId() workoutExerciseId!: string;
}

@Controller('training/live-workout')
export class LiveWorkoutController {
  constructor(
    private readonly keys: LiveWorkoutKeys,
    private readonly sessions: SessionsService,
    @Optional() private readonly live?: LiveHub,
  ) {}

  /** The page asks for its open workout's key and hands it to the phone. Closed to pages. */
  @RequireModule('training')
  @Post('key')
  async key(@CurrentUser('userId') userId: string, @Body() dto: SessionRefDto) {
    await this.sessions.assertOpen(userId, dto.sessionId);
    return { key: this.keys.issue(userId, dto.sessionId) };
  }

  /** Set done on the lock screen: the same write as the app's, idempotent by `requestId`. */
  @TokenAuth()
  @UseGuards(LiveWorkoutKeyGuard)
  @Post('sets')
  async set(@Req() req: { liveWorkout: { userId: string; sessionId: string } }, @Body() dto: LiveSetDto) {
    const { workoutExerciseId, ...input } = dto;
    const { userId, sessionId } = req.liveWorkout;
    await this.sessions.assertOpen(userId, sessionId);
    const result = await this.sessions.addSet(userId, sessionId, workoutExerciseId, input as SetInput);
    // Logged by the phone, not by the page: the app reads the workout again when it is looked at.
    this.live?.publish([userId], { type: 'training' });
    return { id: result.set.id };
  }
}
