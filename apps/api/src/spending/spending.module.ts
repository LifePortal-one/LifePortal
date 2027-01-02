import { RequireModule } from '../access/access.module';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import type { Request } from 'express';
import { CurrentUser, TokenAuth } from '../auth/current-user.decorator';
import { Today } from '../common/today';
import { CashflowModule } from '../cashflow/cashflow.module';
import { FxModule } from '../fx/fx.module';
import { NutritionModule } from '../nutrition/nutrition.module';
import { IngestTokenGuard, type IngestContext } from './ingest-token.guard';
import { IngestTokenService } from './ingest-token.service';
import {
  AllowSortingDto,
  AnswerApartDto,
  ApartDto,
  CategoryDto,
  CreateIngestTokenDto,
  CreatePaymentDto,
  ImportMessagesDto,
  IngestDto,
  JoinDto,
  ChangeProjectDto,
  ProjectDto,
  ProjectPickDto,
  ReceiptDto,
  ReceiptPhotoDto,
  SetDecisionDto,
  ShopAnswersDto,
  ShopProjectDto,
  ShopRepeatsDto,
  UpdatePaymentDto,
} from './spending.dto';
import {
  BankText,
  BankTextSchema,
  IngestToken,
  IngestTokenSchema,
  SpendCategoryRow,
  SpendCategoryRowSchema,
  SpendPayment,
  SpendPaymentSchema,
  SpendProjectRow,
  SpendProjectRowSchema,
  SpendReceiptRow,
  SpendReceiptRowSchema,
  SpendShopRow,
  SpendShopRowSchema,
  SpendSortingRow,
  SpendSortingRowSchema,
  SpendSortRun,
  SpendSortRunSchema,
} from './spending.schemas';
import { AiCoreModule } from '../ai/ai-core.module';
import { SpendReceiptsService } from './receipts.service';
import { SpendSortingService } from './sorting.service';
import { SpendingService } from './spending.service';

/**
 * The one route a phone automation calls.
 *
 * Its own controller so the header-authenticated route cannot accidentally acquire a JWT-guarded
 * neighbour, or the reverse.
 */
@RequireModule('money')
@Controller('spending')
export class SpendingIngestController {
  constructor(
    private readonly spending: SpendingService,
    private readonly tokens: IngestTokenService,
  ) {}

  /**
   * Always answers 2xx, even for a message it cannot read.
   *
   * A Shortcut has no error handling: anything other than success means the message is lost for
   * good. An unreadable one is stored verbatim and queued for the owner instead.
   */
  @Post('ingest')
  @TokenAuth()
  @UseGuards(IngestTokenGuard)
  async ingest(@Req() request: Request & { ingest?: IngestContext }, @Body() dto: IngestDto) {
    const { userId, tokenId } = request.ingest as IngestContext;
    const receivedAt = new Date().toISOString();
    const result = await this.spending.ingest(userId, dto, receivedAt);
    // Stamped only once a submission is accepted, so "capture is working" means a message really
    // landed rather than that something once presented a credential.
    if (result.status !== 'ignored') await this.tokens.markUsed(tokenId, receivedAt);
    return result;
  }
}

@RequireModule('money')
@Controller('spending')
export class SpendingController {
  constructor(
    private readonly spending: SpendingService,
    private readonly tokens: IngestTokenService,
    private readonly sorting: SpendSortingService,
    private readonly receipts: SpendReceiptsService,
  ) {}

  @Get('payments')
  payments(
    @CurrentUser('userId') userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    /** LP-380: only the newest so many days that have payments. */
    @Query('days') days?: string,
    /** LP-617: only those one answer covers, by its key. */
    @Query('shop') shop?: string,
  ) {
    const newest = Math.floor(Number(days));
    if (newest >= 1) return this.spending.newestDays(userId, Math.min(newest, 400));
    const found = this.spending.list(userId, from, to, status);
    return shop ? found.then((payments) => payments.filter((payment) => payment.shop === shop)) : found;
  }

  @Get('payments/:id')
  payment(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.spending.one(userId, id);
  }

  @Post('payments')
  create(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.spending.create(userId, today, dto);
  }

  @Patch('payments/:id')
  update(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdatePaymentDto,
  ) {
    return this.spending.update(userId, id, dto);
  }

  @Delete('payments/:id')
  remove(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.spending.remove(userId, id);
  }

  @Put('payments/:id/decision')
  decide(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Today() today: string,
    @Body() dto: SetDecisionDto,
  ) {
    return this.spending.setDecision(userId, id, today, dto);
  }

  // ------------------------------------------------------------ categories and shops (LP-615)

  @Get('categories')
  async categories(@CurrentUser('userId') userId: string) {
    return (await this.spending.sortingBook(userId)).categories;
  }

  @Post('categories')
  addCategory(@CurrentUser('userId') userId: string, @Body() dto: CategoryDto) {
    return this.sorting.addCategory(userId, dto);
  }

  @Patch('categories/:id')
  changeCategory(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: CategoryDto) {
    return this.sorting.changeCategory(userId, id, dto);
  }

  /** `into`: the category its payments go to. Needed when it has any. */
  @Delete('categories/:id')
  removeCategory(@CurrentUser('userId') userId: string, @Param('id') id: string, @Query('into') into?: string) {
    return this.sorting.removeCategory(userId, id, into || undefined);
  }

  /** LP-618: "Infra - Shop" becomes Infra, for the project Shop. */
  @Put('categories/:id/apart')
  takeApart(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ApartDto) {
    return this.sorting.takeApart(userId, id, dto.name, dto);
  }

  // ------------------------------------------------------------ projects and subscriptions (LP-618)

  @Get('projects')
  async projects(@CurrentUser('userId') userId: string) {
    return (await this.spending.sortingBook(userId)).projects;
  }

  @Post('projects')
  addProject(@CurrentUser('userId') userId: string, @Body() dto: ProjectDto) {
    return this.spending.newProject(userId, dto);
  }

  @Patch('projects/:id')
  changeProject(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ChangeProjectDto) {
    return this.sorting.changeProject(userId, id, dto);
  }

  @Delete('projects/:id')
  removeProject(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.sorting.removeProject(userId, id);
  }

  /** The project of one payment alone. */
  @Put('payments/:id/project')
  setProject(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ProjectPickDto) {
    return this.spending.setProject(userId, id, dto);
  }

  /** The project of every payment at a shop, or of those of about one amount. */
  @Put('sorting/projects')
  answerProject(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: ShopProjectDto) {
    return this.sorting.answerProject(userId, today, dto);
  }

  @Put('sorting/repeats')
  setRepeats(@CurrentUser('userId') userId: string, @Body() dto: ShopRepeatsDto) {
    return this.sorting.setRepeats(userId, dto.key, dto.repeats ?? null);
  }

  @Put('sorting/apart')
  answerApart(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: AnswerApartDto) {
    return this.sorting.answerApart(userId, today, dto.categoryId, dto.apart);
  }

  @Get('sorting')
  sortingView(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.sorting.view(userId, today);
  }

  /** Lets the AI sort, or takes that back. Allowed, it starts at once. */
  @Put('sorting/allowed')
  allowSorting(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: AllowSortingDto) {
    return this.sorting.allow(userId, today, dto.allowed);
  }

  /** Looks again at what it was not sure of, with the answers given since. */
  @Post('sorting/again')
  sortAgain(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.sorting.again(userId, today);
  }

  @Put('sorting/answers')
  answerShops(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: ShopAnswersDto) {
    return this.sorting.answer(userId, today, dto.answers);
  }

  @Put('sorting/joins')
  answerJoin(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: JoinDto) {
    return this.sorting.answerJoin(userId, today, dto.of, dto.join, dto.group);
  }

  // ------------------------------------------------------------ other bank texts

  /** LP-575: what the banks said that is no payment. Counts towards nothing. */
  @Get('texts')
  bankTexts(@CurrentUser('userId') userId: string) {
    return this.spending.bankTexts(userId);
  }

  @Delete('texts/:id')
  removeBankText(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.spending.removeBankText(userId, id);
  }

  /** LP-578: many older messages at once. `save: false` only shows what it would add. */
  @Post('import')
  importMessages(@CurrentUser('userId') userId: string, @Body() dto: ImportMessagesDto) {
    return this.spending.importMessages(userId, dto.text, dto.save);
  }

  // ---------------------------------------------------------------- receipts (LP-623)

  @Get('payments/:id/receipt')
  @Header('Cache-Control', 'no-store')
  receipt(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.receipts.view(userId, id);
  }

  @Put('payments/:id/receipt')
  saveReceipt(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ReceiptDto) {
    return this.receipts.save(userId, id, dto);
  }

  @Delete('payments/:id/receipt')
  removeReceipt(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.receipts.remove(userId, id);
  }

  @Post('payments/:id/receipt/photos')
  addReceiptPhoto(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ReceiptPhotoDto) {
    return this.receipts.addPhoto(userId, id, dto.photo);
  }

  @Post('payments/:id/receipt/read')
  readReceipt(@CurrentUser('userId') userId: string, @Today() today: string, @Param('id') id: string) {
    return this.receipts.readPhotos(userId, today, id);
  }

  @Put('receipts/allowed')
  allowReceipts(@CurrentUser('userId') userId: string, @Body() dto: AllowSortingDto) {
    return this.receipts.allow(userId, dto.allowed);
  }

  @Get('receipts/products')
  products(@CurrentUser('userId') userId: string, @Query('q') q?: string) {
    return this.receipts.products(userId, String(q ?? '').slice(0, 80));
  }

  // ---------------------------------------------------------------- tokens

  @Get('tokens')
  listTokens(@CurrentUser('userId') userId: string) {
    return this.tokens.list(userId);
  }

  /** The only response that ever carries a plain token value. */
  @Post('tokens')
  createToken(@CurrentUser('userId') userId: string, @Body() dto: CreateIngestTokenDto) {
    return this.tokens.create(userId, dto.label, dto.expiresAt);
  }

  @Delete('tokens/:id')
  revokeToken(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Today() today: string,
  ) {
    return this.tokens.revoke(userId, id, today);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SpendPayment.name, schema: SpendPaymentSchema },
      { name: BankText.name, schema: BankTextSchema },
      { name: IngestToken.name, schema: IngestTokenSchema },
      { name: SpendCategoryRow.name, schema: SpendCategoryRowSchema },
      { name: SpendProjectRow.name, schema: SpendProjectRowSchema },
      { name: SpendReceiptRow.name, schema: SpendReceiptRowSchema },
      { name: SpendShopRow.name, schema: SpendShopRowSchema },
      { name: SpendSortingRow.name, schema: SpendSortingRowSchema },
      { name: SpendSortRun.name, schema: SpendSortRunSchema },
    ]),
    CashflowModule,
    FxModule,
    NutritionModule,
    AiCoreModule,
  ],
  controllers: [SpendingIngestController, SpendingController],
  providers: [SpendingService, SpendSortingService, SpendReceiptsService, IngestTokenService, IngestTokenGuard],
  exports: [SpendingService, SpendSortingService],
})
export class SpendingModule {}
