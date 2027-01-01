import { PostsModule } from '../posts/posts.module';
import { SocialModule } from '../social/social.module';
import { SocialGraphModule } from '../social-graph/social-graph.module';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { AccountModule } from '../account/account.module';
import { UsageModule } from '../usage/usage.module';
import { ActingGuard, PagesModule } from '../pages/pages.module';
import { FollowsModule } from '../follows/follows.module';
import { ImageCheckModule } from '../moderation/image-checker';
import { KnownMatchesModule } from '../moderation/known-matches';
import { ErrorsModule } from '../errors/errors.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { CreatorsModule } from '../creators/creators.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { RoadmapModule } from '../roadmap/roadmap.module';
import { TeamModule } from '../team/team.module';
import { ThemesModule } from '../themes/themes.module';
import { AccessModule, ModuleAccessGuard } from '../access/access.module';
import { AiCoreModule } from '../ai/ai-core.module';
import { AiChatModule } from '../ai/ai-chat.module';
import { BillingModule } from '../billing/billing';
import { VerificationModule } from '../verification/verification.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MessagesModule } from '../messages/messages.module';
import { PortalModule } from '../portal/portal.module';
import { AuthModule } from '../auth/auth.module';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BoardsModule } from '../boards/boards.module';
import { CashflowModule } from '../cashflow/cashflow.module';
import { ConfigModule } from '../config/config.module';
import { loadConfig } from '../config/configuration';
import { DashboardModule } from '../dashboard/dashboard.module';
import { FxModule } from '../fx/fx.module';
import { ItemsModule } from '../items/items.module';
import { LoansModule } from '../loans/loans.module';
import { McpModule } from '../mcp/mcp.module';
import { NutritionModule } from '../nutrition/nutrition.module';
import { TrainingModule } from '../training/training.module';
import { ProgrammesModule } from '../programmes/programmes.module';
import { WidgetsModule } from '../widgets/widgets.module';
import { ChallengesModule } from '../challenges/challenges.module';
import { BadgesModule } from '../badges/badges.module';
import { TournamentsModule } from '../tournaments/tournaments.module';
import { PersonalModule } from '../personal/personal.module';
import { WishlistModule } from '../wishlist/wishlist.module';
import { SettingsModule } from '../settings/settings.module';
import { MoneyModule } from '../money/money.module';
import { SpendingModule } from '../spending/spending.module';
import { StocksModule } from '../stocks/stocks.module';
import { StorageModule } from '../storage/storage.module';
import { MediaModule } from '../media/media.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { LiveModule } from '../live/live';
import { ShellModule } from '../shell/shell.module';
import { SchemaSync, schemaSyncOn } from './schema-sync';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forRootAsync({
      useFactory: () => ({
        uri: loadConfig().mongoUri,
        // Fail fast on a bad URI rather than hanging the first request for 30 seconds.
        serverSelectionTimeoutMS: 10_000,
        // LP-379: a few connections ready before the first request, and never the driver's 100:
        // one process cannot keep more than these busy, and two run at once during a deploy.
        minPoolSize: 5,
        maxPoolSize: 20,
        // `SchemaSync` builds the indexes there, only when they changed.
        ...(schemaSyncOn() ? { autoIndex: false, autoCreate: false } : {}),
      }),
    }),
    ScheduleModule.forRoot(),
    StorageModule,
    MediaModule,
    ImageCheckModule,
    KnownMatchesModule,
    AuthModule,
    IdempotencyModule,
    LiveModule,
    ShellModule,
    AccessModule,
    SocialGraphModule,
    FollowsModule,
    NotificationsModule,
    SocialModule,
    PostsModule,
    MessagesModule,
    PortalModule,
    SettingsModule,
    FxModule,
    CashflowModule,
    LoansModule,
    ItemsModule,
    StocksModule,
    BoardsModule,
    PersonalModule,
    WishlistModule,
    AiCoreModule,
    AiChatModule,
    BillingModule,
    VerificationModule,
    NutritionModule,
    TrainingModule,
    ProgrammesModule,
    WidgetsModule,
    ChallengesModule,
    BadgesModule,
    TournamentsModule,
    SpendingModule,
    MoneyModule,
    DashboardModule,
    McpModule,
    ThemesModule,
    RoadmapModule,
    TeamModule,
    ErrorsModule,
    FeedbackModule,
    CreatorsModule,
    AnalyticsModule,
    AccountModule,
    UsageModule,
    PagesModule,
  ],
  providers: [
    SchemaSync,
    // Guarding globally means a new controller ships authenticated unless it opts out with
    // `@Public()`, rather than the other way round.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // After authentication, before the feature check: the feature check then sees the page.
    { provide: APP_GUARD, useExisting: ActingGuard },
    { provide: APP_GUARD, useClass: ModuleAccessGuard },
  ],
})
export class AppModule {}
