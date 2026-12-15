import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Put,
  ForbiddenException,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  ValidateIf,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  SETUP_STEPS,
  type SetupStep,
  AUDIENCES,
  MODULE_IDS,
  type Audience,
  type ModuleId,
  type PortalPreferences,
  type PortalState,
} from '@life-portal/shared-types';
import {
  migratedSetupSteps,
  privateModuleVisibility,
  selectedAvailableModules,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { NutritionModule } from '../nutrition/nutrition.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { SettingsModule, SettingsService } from '../settings/settings.module';
import { ForPages, NotForPages } from '../auth/acting';

export class VisibilityDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  nutrition?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  money?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  stocks?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  loans?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  items?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  personal?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  projects?: Audience;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(['private'])
  epam?: Audience;
  // Spec 046: Training is shareable on the portal, part by part behind its own switches.
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  training?: Audience;
  // LP-457: who sees the wishlist (and every wish without its own audience).
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(AUDIENCES)
  wishlist?: Audience;
}
export class PortalPreferencesDto implements PortalPreferences {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(32)
  @IsIn(SETUP_STEPS, { each: true })
  completedSetupSteps?: SetupStep[];
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MODULE_IDS.length)
  @IsIn(MODULE_IDS, { each: true })
  selectedModules?: ModuleId[];
  @ValidateIf((_, value: unknown) => value !== undefined)
  @ValidateNested()
  @Type(() => VisibilityDto)
  moduleVisibility?: VisibilityDto;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(64)
  @Matches(/^[a-z0-9]{1,32}(:[a-z0-9_-]{1,64})?$/i, { each: true })
  widgetOrder?: string[];
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(SETUP_STEPS.length - 1)
  setupStep?: number;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  setupCompleted?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  setupDismissed?: boolean;
}
@Injectable()
export class PortalService {
  constructor(
    private readonly settings: SettingsService,
    private readonly access: AccessService,
    private readonly nutrition: NutritionService,
  ) {}
  async get(userId: string): Promise<PortalState> {
    // Spec 040: a page has no modules, widgets or setup, and nothing is stored for it here.
    const who = await this.access.forUser(userId);
    if (who.page) {
      return {
        cohort: who.cohort,
        access: who.access,
        selectedModules: [],
        moduleVisibility: privateModuleVisibility(),
        widgetOrder: [],
        completedSetupSteps: [],
        setupStep: 0,
        setupCompleted: true,
        setupDismissed: true,
        page: true,
      };
    }
    // Owned, idempotent field migration; no history or nutrition facts are rewritten.
    await this.nutrition.ensurePrivateSharing();
    const [settings, identity] = await Promise.all([
      this.settings.get(userId),
      this.access.forUser(userId),
    ]);
    if (settings.selectedModules === undefined) {
      await this.settings.initializeModules(
        userId,
        selectedAvailableModules(undefined, identity.access),
      );
    }
    const completedSetupSteps = migratedSetupSteps(settings);
    if (!settings.completedSetupSteps)
      await this.settings.setPortalPreferences(userId, {
        completedSetupSteps,
        setupDismissed: false,
      });
    const forYou =
      identity.access.forYou && identity.access.social && identity.access.foodPosts && identity.access.nutrition;
    const required = SETUP_STEPS.filter((id) =>
      id.startsWith('interests-')
        ? forYou
        : (!id.startsWith('nutrition-') && !id.startsWith('apple-')) ||
          (identity.access.nutrition &&
            (settings.selectedModules ?? ['nutrition']).includes('nutrition')),
    );
    return {
      completedSetupSteps,
      ...identity,
      selectedModules: selectedAvailableModules(
        settings.selectedModules,
        identity.access,
      ),
      moduleVisibility: {
        ...privateModuleVisibility(),
        ...settings.moduleVisibility,
        epam: 'private',
      },
      widgetOrder: settings.widgetOrder,
      setupStep: settings.setupStep ?? 0,
      setupCompleted: required.every((id) => completedSetupSteps.includes(id)),
      setupDismissed: settings.completedSetupSteps
        ? (settings.setupDismissed ?? false)
        : false,
    };
  }
  async update(userId: string, dto: PortalPreferencesDto) {
    const current = await this.get(userId);
    if (dto.selectedModules?.some((id) => !current.access[id]))
      throw new ForbiddenException('A selected module is not available.');
    const stored = await this.settings.get(userId);
    const patch = {
      ...dto,
      ...(dto.completedSetupSteps
        ? {
            completedSetupSteps: [
              ...new Set([
                ...(current.completedSetupSteps ?? []),
                ...dto.completedSetupSteps,
              ]),
            ],
          }
        : {}),
      ...(dto.selectedModules
        ? {
            selectedModules: [
              ...dto.selectedModules,
              ...(stored.selectedModules ?? []).filter(
                (id) => !current.access[id],
              ),
            ],
          }
        : {}),
      ...(dto.moduleVisibility
        ? {
            moduleVisibility: {
              ...current.moduleVisibility,
              ...dto.moduleVisibility,
            },
          }
        : {}),
    };
    await this.settings.setPortalPreferences(userId, patch);
    return this.get(userId);
  }
}
@ForPages()
@Controller('portal')
class PortalController {
  constructor(private readonly portal: PortalService) {}
  @Get() get(@CurrentUser('userId') userId: string) {
    return this.portal.get(userId);
  }
  @NotForPages()
  @Put() update(
    @CurrentUser('userId') userId: string,
    @Body() dto: PortalPreferencesDto,
  ) {
    return this.portal.update(userId, dto);
  }
}
@Module({
  imports: [SettingsModule, NutritionModule],
  providers: [PortalService],
  controllers: [PortalController],
  exports: [PortalService],
})
export class PortalModule {}
