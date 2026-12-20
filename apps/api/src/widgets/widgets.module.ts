import { Controller, Get, Header, Injectable, Module } from '@nestjs/common';
import type { WidgetSnapshot } from '@life-portal/shared-types';
import { addDays, loggingStreak, nextWorkoutDue } from '@life-portal/shared-domain';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessService } from '../access/access.module';
import { AsPerson } from '../auth/acting';
import { Today } from '../common/today';
import { NutritionModule } from '../nutrition/nutrition.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { TrainingModule } from '../training/training.module';
import { TrainingPortalService } from '../training/portal.service';
import { TrainingSummaryService } from '../training/summary.service';
import { trainingCard } from '../dashboard/dashboard.service';

/** A streak longer than this shows as this (the query looks back a year). */
const STREAK_LOOKBACK_DAYS = 400;
/** Quick-log buttons come from the foods logged in this many days. */
const QUICK_LOG_DAYS = 30;

/**
 * LP-143: the numbers for the phone's widgets, in one small read. Only the person's own figures,
 * only for modules they have on, never cached by the service worker (`/api`). `@AsPerson()`: a
 * widget is the phone owner's, so acting as a page never changes what it shows (and a page has no
 * food or training of its own).
 */
@Injectable()
export class WidgetsService {
  constructor(
    private readonly access: AccessService,
    private readonly nutrition: NutritionService,
    private readonly trainingSummary: TrainingSummaryService,
    private readonly trainingPortal: TrainingPortalService,
  ) {}

  async today(userId: string, today: string): Promise<WidgetSnapshot> {
    const { access } = await this.access.forUser(userId);
    const [food, training, profile] = await Promise.all([
      access.nutrition ? this.food(userId, today) : undefined,
      access.training ? this.training(userId, today) : undefined,
      access.nutrition ? this.nutrition.profile(userId) : undefined,
    ]);
    return { day: today, dayStartHour: profile?.dayStartHour ?? 4, ...(food ? { food } : {}), ...(training ? { training } : {}) };
  }

  private async food(userId: string, today: string): Promise<WidgetSnapshot['food']> {
    const [summary, days, quickLog] = await Promise.all([
      this.nutrition.summary(userId, today),
      this.nutrition.loggedDays(userId, addDays(today, -STREAK_LOOKBACK_DAYS), today),
      this.nutrition.quickLog(userId, addDays(today, -QUICK_LOG_DAYS), today),
    ]);
    const loggedToday = days.includes(today);
    // An empty morning does not break the streak yet: it counts up to yesterday until today is logged.
    const streak = loggingStreak(days, loggedToday ? today : addDays(today, -1)).current;
    return {
      eatenKcal: Math.round(summary.eatenKcal),
      ...(summary.targetKcal ? { targetKcal: Math.round(summary.targetKcal) } : {}),
      proteinEatenG: Math.round(summary.proteinEatenG),
      ...(summary.proteinTargetG ? { proteinTargetG: Math.round(summary.proteinTargetG) } : {}),
      carbEatenG: Math.round(summary.carbEatenG),
      ...(summary.carbTargetG ? { carbTargetG: Math.round(summary.carbTargetG) } : {}),
      fatEatenG: Math.round(summary.fatEatenG),
      ...(summary.fatTargetG ? { fatTargetG: Math.round(summary.fatTargetG) } : {}),
      loggingStreakDays: streak,
      loggedToday,
      quickLog,
    };
  }

  private async training(userId: string, today: string): Promise<WidgetSnapshot['training']> {
    const [summary, streakWeeks, days] = await Promise.all([
      this.trainingSummary.summary(userId, today),
      this.trainingPortal.weekStreak(userId, today),
      this.trainingSummary.workoutDays(userId, today),
    ]);
    const due = nextWorkoutDue(days, today, summary.nextPlanWorkout?.trainingDays);
    return {
      workoutsThisWeek: summary.workoutsThisWeek,
      streakWeeks,
      inProgress: Boolean(summary.openSessionId),
      ...(summary.nextPlanWorkout ? { next: { ...summary.nextPlanWorkout, due } } : {}),
      card: (({ subtitle, stats }) => ({ ...(subtitle ? { subtitle } : {}), stats: stats.map(({ label, value, tone }) => ({ label, value, ...(tone ? { tone } : {}) })) }))(trainingCard(summary)),
    };
  }
}

@AsPerson()
@Controller('widgets')
export class WidgetsController {
  constructor(private readonly widgets: WidgetsService) {}

  @Get('today')
  @Header('Cache-Control', 'no-store')
  today(@CurrentUser('userId') userId: string, @Today() today: string): Promise<WidgetSnapshot> {
    return this.widgets.today(userId, today);
  }
}

@Module({
  imports: [NutritionModule, TrainingModule],
  controllers: [WidgetsController],
  providers: [WidgetsService],
})
export class WidgetsModule {}
