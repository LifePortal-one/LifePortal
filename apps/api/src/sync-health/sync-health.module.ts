import { applyDecorators, Body, Controller, Get, HttpCode, Module, Post, Query } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { IsDefined, IsIn, IsInt, IsObject, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { SYNC_HEALTH_RANGES } from '@life-portal/shared-types';
import { CurrentUser } from '../auth/current-user.decorator';
import { STORAGE_EVENTS_MAX, SyncHealthDaily, SyncHealthDailySchema, SyncHealthService } from './sync-health.service';
import { AsPerson } from '../auth/acting';

export class SyncHealthReportDto {
  @Type(() => Number) @IsIn(SYNC_HEALTH_RANGES) range = 7;
}

const eventCount = () => applyDecorators(IsOptional(), IsInt(), Min(1), Max(STORAGE_EVENTS_MAX));

/** LP-359: one key per `STORAGE_EVENTS` entry; anything else is a 400 (whitelist). */
export class StorageEventCountsDto {
  @eventCount() stall?: number;
  @eventCount() direct?: number;
  @eventCount() reload?: number;
  @eventCount() stuckAfterReload?: number;
}

export class StorageEventsDto {
  /** Required, and one object: `@ValidateNested()` alone lets a missing value or a list through (LP-360). */
  @IsDefined() @IsObject() @ValidateNested() @Type(() => StorageEventCountsDto) storage!: StorageEventCountsDto;
}

/**
 * Issue #22: content-free sync counters. Written by the idempotency interceptor, and by devices
 * for what their own storage did (LP-359).
 */
@AsPerson()
@Controller('sync-health')
export class SyncHealthController {
  constructor(private readonly health: SyncHealthService) {}

  /** Developer only: daily counts, never per account. */
  @Get() report(@CurrentUser('userId') userId: string, @Query() query: SyncHealthReportDto) {
    return this.health.report(userId, query.range);
  }

  /**
   * LP-359: any signed-in device adds its storage events to the day's counters. The account is
   * needed to reach the route and is not kept: the counters hold a day, an event and a count.
   */
  @Post('device') @HttpCode(204) device(@Body() body: StorageEventsDto): void {
    this.health.recordStorage(body.storage);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: SyncHealthDaily.name, schema: SyncHealthDailySchema }])],
  controllers: [SyncHealthController],
  providers: [SyncHealthService],
  exports: [SyncHealthService],
})
export class SyncHealthModule {}
