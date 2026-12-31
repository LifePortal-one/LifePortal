import { MealPlanRecord, MealPlanSchema, MealPlansController, MealPlansService } from './meal-plans';
import {
  HealthDay,
  HealthDaySchema,
  HealthConnection,
  HealthConnectionSchema,
  HealthController,
  HealthKeyGuard,
  HealthService,
} from './health.service';
import { NutritionPublicationService } from './nutrition-publication.service';
import { RequireModule } from '../access/access.module';
import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CurrentUser } from '../auth/current-user.decorator';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { Today } from '../common/today';
import {
  CreateCheatMealDto,
  CreateEntryDto,
  CreateFoodDto,
  CreateSavedMealDto,
  ImportFoodDto,
  LogFoodsDto,
  LogSavedMealDto,
  OrderEntriesDto,
  RepeatMealDto,
  ReorderCheatDto,
  SaveSlotAsMealDto,
  UpdateCheatMealDto,
  UpdateEntryDto,
  UpdateFoodDto,
  UpdateProfileDto,
  UpdateSavedMealDto,
  UpsertWeighInDto,
} from './nutrition.dto';
import {
  CheatMeal,
  CheatMealSchema,
  Food,
  FoodSchema,
  MealEntry,
  MealEntrySchema,
  NutritionProfile,
  NutritionProfileSchema,
  SavedMeal,
  SavedMealSchema,
  WeighIn,
  WeighInSchema,
} from './nutrition.schemas';
import { BrandsController, BrandsService, FoodBrandRow, FoodBrandSchema } from './brands';
import { NutritionService } from './nutrition.service';
import { OpenFoodFactsProvider } from './openfoodfacts.provider';
import { AiCoreModule } from '../ai/ai-core.module';
import { MealScanRow, MealScanSchema, MealScansController, MealScansService } from './meal-scans';
import { AnthropicGuesser, MealGuessController, MealGuessCountRow, MealGuessCountSchema, MealGuessRunRow, MealGuessRunSchema, MealGuessDailyRow, MealGuessDailySchema, MealGuessService, MealGuessSettingsRow, MealGuessSettingsSchema, OpenAiGuesser } from './meal-guess';
import { BarcodeMiss, BarcodeMissSchema, BarcodeScanDaily, BarcodeScanDailySchema, ScanCountsController, ScanCountsService } from './scan-counts';
import { UsFoodRow, UsFoodSchema, UsFoodsService } from './us-foods';
import { WorldFoodImportRow, WorldFoodImportSchema } from './world-food-imports';
import { WorldFoodRow, WorldFoodSchema, WorldFoodsController, WorldFoodsService } from './world-foods';
import { ForPages } from '../auth/acting';

@RequireModule('nutrition')
@Controller('nutrition')
export class NutritionController {
  constructor(
    private readonly nutrition: NutritionService,
    private readonly scans: MealScansService,
  ) {}

  /**
   * Everything the detail page needs in one round trip.
   *
   * `day` is the day being *viewed*, which may not be today — the page has a day navigator so a
   * missed evening can be filled in. `today` still governs the targets, the week and the
   * countdown, and arrives from the browser's clock via `?today=` (see `resolveToday`).
   */
  @Get()
  overview(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Query('day') day?: string,
    /** LP-378: `0` leaves out the foods, recipes and weigh-ins, which `GET /nutrition/library` answers. */
    @Query('library') library?: string,
  ) {
    return this.nutrition.overview(userId, today, day, { library: library !== '0' });
  }

  /** LP-378: the foods, recipes and weigh-ins, apart from the day so a meal does not resend them. */
  @Get('library')
  library(@CurrentUser('userId') userId: string) {
    return this.nutrition.library(userId);
  }

  @Get('summary')
  summary(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.nutrition.summary(userId, today);
  }

  // ---------------------------------------------------------------- foods

  @ForPages()
  @Get('foods')
  listFoods(
    @CurrentUser('userId') userId: string,
    @Query('q') q?: string,
    @Query('favourite') favourite?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.nutrition.listFoods(userId, {
      q,
      favourite: favourite === 'true',
      includeArchived: includeArchived === 'true',
    });
  }

  /** Open Food Facts search. Declared before `foods/:id` so the literal path wins the route. */
  @ForPages()
  @Get('foods/lookup')
  lookup(@Query('q') q?: string) {
    return this.nutrition.searchLookup(q ?? '');
  }

  @ForPages()
  @Get('foods/lookup/barcode/:code')
  lookupBarcode(@Param('code') code: string) {
    return this.nutrition.barcodeLookup(code);
  }

  /** LP-427: the camera's scan: looked up and added in one request. */
  @Post('foods/scan')
  scanFood(@CurrentUser('userId') userId: string, @Body() dto: ImportFoodDto) {
    return this.nutrition.scanFood(userId, dto.code);
  }

  /** Spec 050: a world catalogue product added to one's foods (or the food already made from it). */
  @ForPages()
  @Post('foods/world/:id')
  addWorldFood(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.nutrition.addWorldFood(userId, id);
  }

  @ForPages()
  @Post('foods/import')
  importFood(
    @CurrentUser('userId') userId: string,
    @Body() dto: ImportFoodDto,
  ) {
    return this.nutrition.importFood(userId, dto.code);
  }

  // ---------------------------------------------------------------- public foods (sharing)

  @ForPages()
  @Get('foods/public')
  listPublicFoods(
    @CurrentUser('userId') userId: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('skip') skip?: string,
  ) {
    return this.nutrition.listPublicFoods(userId, {
      q,
      limit: limit ? parseInt(limit, 10) : undefined,
      skip: skip ? parseInt(skip, 10) : undefined,
    });
  }

  @ForPages()
  @Post('foods/import-public/:id')
  importPublicFood(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
  ) {
    return this.nutrition.importPublicFood(userId, id);
  }

  @ForPages()
  @Post('foods')
  createFood(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateFoodDto,
  ) {
    return this.nutrition.createFood(userId, dto);
  }

  @ForPages()
  @Patch('foods/:id')
  updateFood(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateFoodDto,
  ) {
    return this.nutrition.updateFood(userId, id, dto);
  }

  @ForPages()
  @Delete('foods/:id')
  removeFood(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.nutrition.removeFood(userId, id);
  }

  // ---------------------------------------------------------------- entries

  @Get('entries')
  listEntries(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Query('day') day?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.nutrition.entriesFor(userId, { day, from, to }, today);
  }

  @Post('entries')
  createEntry(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateEntryDto,
  ) {
    return this.nutrition.createEntry(userId, dto);
  }

  /** LP-426: a photographed plate, or an earlier meal again: all of its foods or none. */
  @Post('entries/batch')
  async logFoods(@CurrentUser('userId') userId: string, @Body() dto: LogFoodsDto) {
    const logged = await this.nutrition.logFoods(userId, dto);
    if (dto.scan) await this.scans.loggedWithMeals(userId, dto.scan.id, dto.scan.items, logged.entries.map((entry) => ({ id: entry.id, amount: entry.amount, kcal: entry.totals.energyKcal })));
    return logged;
  }

  /** As the app did before LP-427, for the versions still installed. */
  @Post('entries/repeat')
  repeatMeal(
    @CurrentUser('userId') userId: string,
    @Body() dto: RepeatMealDto,
  ) {
    return this.nutrition.repeatMeal(userId, dto);
  }

  /** LP-470: the foods of one meal in the order shown. Safe to send again. */
  @Post('entries/order')
  orderEntries(@CurrentUser('userId') userId: string, @Body() dto: OrderEntriesDto) {
    return this.nutrition.orderEntries(userId, dto);
  }

  @Patch('entries/:id')
  updateEntry(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateEntryDto,
  ) {
    return this.nutrition.updateEntry(userId, id, dto);
  }

  @Delete('entries/:id')
  removeEntry(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.nutrition.removeEntry(userId, id);
  }

  // ---------------------------------------------------------------- saved meals

  @ForPages()
  @Get('meals')
  listMeals(@CurrentUser('userId') userId: string) {
    return this.nutrition.listSavedMeals(userId);
  }

  @ForPages()
  @Post('meals')
  createMeal(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateSavedMealDto,
  ) {
    return this.nutrition.createSavedMeal(userId, dto);
  }

  @Post('meals/from-day')
  saveSlotAsMeal(
    @CurrentUser('userId') userId: string,
    @Body() dto: SaveSlotAsMealDto,
  ) {
    return this.nutrition.saveSlotAsMeal(userId, dto);
  }

  @ForPages()
  @Patch('meals/:id')
  updateMeal(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateSavedMealDto,
  ) {
    return this.nutrition.updateSavedMeal(userId, id, dto);
  }

  @ForPages()
  @Delete('meals/:id')
  removeMeal(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.nutrition.removeSavedMeal(userId, id);
  }

  @Post('meals/:id/log')
  logMeal(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: LogSavedMealDto,
  ) {
    return this.nutrition.logSavedMeal(userId, id, dto);
  }

  // ---------------------------------------------------------------- profile

  @Get('profile')
  profile(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.nutrition.profileAndTargets(userId, today);
  }

  @Put('profile')
  async updateProfile(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Body() dto: UpdateProfileDto,
  ) {
    const profile = await this.nutrition.updateProfile(userId, dto);
    // The new targets ship with the write, so the settings panel shows them without a refetch.
    return { profile, targets: await this.nutrition.targets(userId, today) };
  }

  @Get('weigh-ins')
  listWeighIns(@CurrentUser('userId') userId: string) {
    return this.nutrition.listWeighIns(userId);
  }

  @Put('weigh-ins')
  upsertWeighIn(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Body() dto: UpsertWeighInDto,
  ) {
    return this.nutrition.upsertWeighIn(userId, today, dto);
  }

  @Delete('weigh-ins/:id')
  removeWeighIn(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
  ) {
    return this.nutrition.removeWeighIn(userId, id);
  }

  // ---------------------------------------------------------------- cheat day

  @Get('cheat')
  cheat(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.nutrition.cheatInfo(userId, today);
  }

  @Post('cheat')
  createCheat(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Body() dto: CreateCheatMealDto,
  ) {
    return this.nutrition.createCheatMeal(userId, today, dto);
  }

  /** The full id array, as `POST /api/boards/:key/tasks/order` takes. */
  @Post('cheat/order')
  reorderCheat(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Body() dto: ReorderCheatDto,
  ) {
    return this.nutrition.reorderCheatMeals(userId, today, dto.order);
  }

  @Patch('cheat/:id')
  updateCheat(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Today() today: string,
    @Body() dto: UpdateCheatMealDto,
  ) {
    return this.nutrition.updateCheatMeal(userId, id, today, dto);
  }

  @Delete('cheat/:id')
  removeCheat(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.nutrition.removeCheatMeal(userId, id);
  }

  @Post('cheat/:id/log')
  logCheat(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: LogSavedMealDto,
  ) {
    return this.nutrition.logCheatMeal(userId, id, dto);
  }
}

@Module({
  imports: [
    AiCoreModule,
    MongooseModule.forFeature([
      { name: HealthConnection.name, schema: HealthConnectionSchema },
      { name: HealthDay.name, schema: HealthDaySchema },
      { name: Food.name, schema: FoodSchema },
      { name: FoodBrandRow.name, schema: FoodBrandSchema },
      { name: MealEntry.name, schema: MealEntrySchema },
      { name: SavedMeal.name, schema: SavedMealSchema },
      { name: MealPlanRecord.name, schema: MealPlanSchema },
      { name: NutritionProfile.name, schema: NutritionProfileSchema },
      { name: WeighIn.name, schema: WeighInSchema },
      { name: CheatMeal.name, schema: CheatMealSchema },
      { name: User.name, schema: UserSchema },
      { name: WorldFoodRow.name, schema: WorldFoodSchema },
      { name: WorldFoodImportRow.name, schema: WorldFoodImportSchema },
      { name: UsFoodRow.name, schema: UsFoodSchema },
      { name: BarcodeScanDaily.name, schema: BarcodeScanDailySchema },
      { name: BarcodeMiss.name, schema: BarcodeMissSchema },
      { name: MealGuessSettingsRow.name, schema: MealGuessSettingsSchema },
      { name: MealGuessDailyRow.name, schema: MealGuessDailySchema },
      { name: MealGuessCountRow.name, schema: MealGuessCountSchema },
      { name: MealGuessRunRow.name, schema: MealGuessRunSchema },
      { name: MealScanRow.name, schema: MealScanSchema },
    ]),
  ],
  controllers: [
    // Before the main controller, so `nutrition/brands` is never read as one of its `:id` routes.
    BrandsController,
    // Before the main controller for the same reason.
    MealPlansController,
    ScanCountsController,
    WorldFoodsController,
    MealGuessController,
    MealScansController,
    NutritionController,
    HealthController,
  ],
  providers: [
    HealthService,
    HealthKeyGuard,
    NutritionService,
    BrandsService,
    OpenFoodFactsProvider,
    WorldFoodsService,
    UsFoodsService,
    ScanCountsService,
    MealGuessService,
    MealScansService,
    AnthropicGuesser,
    OpenAiGuesser,
    NutritionPublicationService,
    MealPlansService,
  ],
  exports: [NutritionService, NutritionPublicationService, MealPlansService, WorldFoodsService, MealScansService, MealGuessService, AnthropicGuesser],
})
export class NutritionModule {}
