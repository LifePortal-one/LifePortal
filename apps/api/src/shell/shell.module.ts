import { Controller, Get, Header, Injectable, Module, Query } from '@nestjs/common';
import type { FeatureId, ShellAnswer } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { AiCoreModule } from '../ai/ai-core.module';
import { AiCoreService } from '../ai/ai-core';
import { ForPages } from '../auth/acting';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { Today } from '../common/today';
import { MessagesModule } from '../messages/messages.module';
import { MessagesService } from '../messages/messages.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { NutritionModule } from '../nutrition/nutrition.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { PortalModule, PortalService } from '../portal/portal.module';
import { FeedMetricsService } from '../posts/feed-metrics.service';
import { PostsModule } from '../posts/posts.module';
import { SocialModule, SocialService } from '../social/social.module';
import { ThemesModule, ThemesService } from '../themes/themes.module';
import { TrainingModule } from '../training/training.module';
import { TrainingProfileService } from '../training/profile.service';

/**
 * LP-377: the frame of the app in one answer. Opening the app asked for about ten small things
 * (who is signed in, what they may use, the theme, the counters), each its own request with its
 * own sign-in check. Each part here is exactly what its own route answers, under that route's
 * path, so the app can hand it to whoever asks for that path; the routes stay for everything else.
 *
 * A part its own route would refuse (a feature that is off, a page where pages are refused) or
 * that failed is left out: the app then asks its own route, which says why. `shell.integration.ts`
 * compares every part with its route, as a person and as a page. A part added here needs the same
 * checks as its route.
 */
@Injectable()
export class ShellService {
  constructor(
    private readonly access: AccessService,
    private readonly auth: AuthService,
    private readonly portal: PortalService,
    private readonly themes: ThemesService,
    private readonly notifications: NotificationsService,
    private readonly social: SocialService,
    private readonly messages: MessagesService,
    private readonly metrics: FeedMetricsService,
    private readonly ai: AiCoreService,
    private readonly nutrition: NutritionService,
    private readonly training: TrainingProfileService,
  ) {}

  /**
   * `userId` is who is using the app (a page, when acting as one); `actorId` is the person. `only`
   * names the parts wanted, by path; without it, all of them. A name that is no part is ignored.
   */
  async read(userId: string, actorId: string, today: string, only?: Set<string>): Promise<ShellAnswer> {
    const asPage = userId !== actorId;
    const [{ access }, person] = await Promise.all([
      this.access.forUser(userId),
      asPage ? this.access.forUser(actorId) : undefined,
    ]);
    const can = (feature: FeatureId) => access[feature];
    const parts: Record<string, () => Promise<unknown> | false> = {
      // The person's own, whoever they act as.
      '/auth/me': () => this.auth.findById(actorId),
      '/themes/active': () => this.themes.active(),
      '/notifications/config': () => this.notifications.config(actorId),
      '/messages/presence': () => (person?.access ?? access).messages && this.messages.presence(actorId),
      // Whoever is using the app.
      '/portal': () => this.portal.get(userId),
      '/social/me?preview=normal&widgets=none': () => can('social') && this.social.profile(userId, userId, today, 'normal', false),
      '/social/requests/count': () => can('social') && this.social.requestCount(userId),
      '/messages/unread': () => can('messages') && this.messages.unreadCount(userId).then((count) => ({ count })),
      '/notifications/activity/unseen': () => can('push') && this.notifications.unseen(userId),
      '/posts/for-you/metrics': () => can('foodPosts') && this.metrics.status(userId),
      // Never a page's.
      '/ai/plan': () => !asPage && this.ai.plan(userId, today),
      '/nutrition/profile': () => !asPage && can('nutrition') && this.nutrition.profileAndTargets(userId, today),
      '/training/profile': () => !asPage && can('training') && this.training.get(userId),
    };
    const answered = await Promise.all(
      Object.entries(parts).map(async ([path, part]) => {
        if (only && !only.has(path)) return [];
        try {
          const read = part();
          return read ? [[path, await read] as const] : [];
        } catch {
          return [];
        }
      }),
    );
    return { today, parts: Object.fromEntries(answered.flat()) };
  }
}

@ForPages()
@Controller('shell')
export class ShellController {
  constructor(private readonly shell: ShellService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser('userId') userId: string,
    @CurrentUser('actorId') actorId: string | undefined,
    @Today() today: string,
    @Query('parts') parts?: string | string[],
  ) {
    const only = parts ? new Set(String(parts).split(',')) : undefined;
    return this.shell.read(userId, actorId ?? userId, today, only);
  }
}

@Module({
  imports: [AuthModule, PortalModule, ThemesModule, NotificationsModule, SocialModule, MessagesModule, PostsModule, AiCoreModule, NutritionModule, TrainingModule],
  controllers: [ShellController],
  providers: [ShellService],
})
export class ShellModule {}
