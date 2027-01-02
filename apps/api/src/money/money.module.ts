import { Body, Controller, Delete, Get, Module, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RequireModule } from '../access/access.module';
import { AiCoreModule } from '../ai/ai-core.module';
import { AnthropicChat } from '../ai/chat-providers';
import { CurrentUser } from '../auth/current-user.decorator';
import { CashflowModule } from '../cashflow/cashflow.module';
import { Today } from '../common/today';
import { FxModule } from '../fx/fx.module';
import { LoansModule } from '../loans/loans.module';
import { SettingsModule } from '../settings/settings.module';
import { SpendingModule } from '../spending/spending.module';
import { StocksModule } from '../stocks/stocks.module';
import { AnswerDto, ApproveDto, AskCoachDto, CoachConsentDto, CreateAccountDto, FigureDto, MovePotMoneyDto, PotDto, SetLifeDto, SetPlanDto, UpdateAccountDto, UpdatePotDto } from './money.dto';
import { NotificationsModule } from '../notifications/notifications.module';
import { NutritionModule } from '../nutrition/nutrition.module';
import { MoneyReviewService } from './money-review';
import { MoneyCoachService, MoneyMessageRow, MoneyMessageSchema } from './money-coach';
import { MoneyAccount, MoneyAccountSchema, PaydayPlanRow, PaydayPlanSchema, PotMove, PotMoveSchema, SavingsPot, SavingsPotSchema } from './money.schemas';
import { MoneyService } from './money.service';

/** A whole number of cents from a query, or nothing. */
const centsOf = (value?: string) => {
  const cents = Number(value);
  return value !== undefined && Number.isInteger(cents) && cents >= 0 && cents <= 1e11 ? cents : undefined;
};

/** Spec 065: the four places money can be, and what to do with the next salary. */
@RequireModule('money')
@Controller('money')
export class MoneyController {
  constructor(private readonly money: MoneyService, private readonly coach: MoneyCoachService, private readonly evening: MoneyReviewService) {}

  @Get()
  overview(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.money.overview(userId, today);
  }

  @Get('questions')
  questions(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.money.allQuestions(userId, today);
  }

  @Get('savings')
  savings(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.money.savings(userId, today);
  }

  /** `{ payday: null }` without an income to plan. */
  @Get('payday')
  async payday(@CurrentUser('userId') userId: string, @Today() today: string) {
    return { payday: await this.money.payday(userId, today) };
  }

  @Get('future')
  future(@CurrentUser('userId') userId: string, @Today() today: string, @Query('life') life?: string, @Query('extra') extra?: string) {
    const lifeCents = centsOf(life);
    const extraDebtCents = centsOf(extra);
    return this.money.future(userId, today, { ...(lifeCents === undefined ? {} : { lifeCents }), ...(extraDebtCents === undefined ? {} : { extraDebtCents }) });
  }

  @Post('accounts')
  createAccount(@CurrentUser('userId') userId: string, @Body() dto: CreateAccountDto) {
    return this.money.createAccount(userId, dto);
  }

  @Patch('accounts/:id')
  updateAccount(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: UpdateAccountDto) {
    return this.money.updateAccount(userId, id, dto);
  }

  @Put('accounts/:id/figure')
  setFigure(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: FigureDto) {
    return this.money.setFigure(userId, id, dto);
  }

  @Delete('accounts/:id')
  removeAccount(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.money.removeAccount(userId, id);
  }

  @Post('pots')
  createPot(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: PotDto) {
    return this.money.createPot(userId, today, dto);
  }

  @Post('pots/move')
  movePotMoney(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: MovePotMoneyDto) {
    return this.money.movePotMoney(userId, today, dto);
  }

  @Patch('pots/:id')
  updatePot(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: UpdatePotDto) {
    return this.money.updatePot(userId, id, dto);
  }

  @Delete('pots/:id')
  removePot(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.money.removePot(userId, id);
  }

  /** LP-615: where a month's money went. */
  @Get('spending')
  spendingOf(@CurrentUser('userId') userId: string, @Today() today: string, @Query('month') month?: string, @Query('project') project?: string, @Query('repeats') repeats?: string) {
    return this.money.spendingOf(userId, today, { month, project, repeats });
  }

  /** LP-618: what comes back every week, month or year. */
  @Get('subscriptions')
  subscriptions(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.money.subscriptions(userId, today);
  }

  @Put('life')
  async setLife(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: SetLifeDto) {
    return { payday: await this.money.setLife(userId, today, dto.cents) };
  }

  @Put('plan')
  async setPlan(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: SetPlanDto) {
    return { payday: await this.money.setPlan(userId, today, dto) };
  }

  /** Back to the app's own plan. */
  @Delete('plan')
  async resetPlan(@CurrentUser('userId') userId: string, @Today() today: string) {
    return { payday: await this.money.resetPlan(userId, today) };
  }

  /** LP-624: what this money in may pay back, or what may pay this payment back. */
  @Get('repaid/:paymentId')
  repaid(@CurrentUser('userId') userId: string, @Param('paymentId') paymentId: string) {
    return this.money.repaidOptions(userId, paymentId);
  }

  @Put('answers/:paymentId')
  answer(@CurrentUser('userId') userId: string, @Today() today: string, @Param('paymentId') paymentId: string, @Body() dto: AnswerDto) {
    return this.money.answer(userId, today, paymentId, dto);
  }

  @Get('review')
  review(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.evening.view(userId, today);
  }

  @Post('review/sort')
  sortDay(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.evening.sort(userId, today);
  }

  @Post('review/approve')
  approve(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: ApproveDto) {
    return this.evening.approve(userId, today, dto.ids);
  }

  @Get('coach')
  coachView(@CurrentUser('userId') userId: string) {
    return this.coach.view(userId);
  }

  @Post('coach')
  ask(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: AskCoachDto) {
    return this.coach.ask(userId, today, dto.text, dto.model);
  }

  @Put('coach/consent')
  consent(@CurrentUser('userId') userId: string, @Body() dto: CoachConsentDto) {
    return this.coach.consent(userId, dto.given);
  }

  @Post('coach/:messageId/cards/:cardId')
  applyCard(@CurrentUser('userId') userId: string, @Today() today: string, @Param('messageId') messageId: string, @Param('cardId') cardId: string) {
    return this.coach.apply(userId, today, messageId, cardId);
  }

  @Delete('coach')
  clearCoach(@CurrentUser('userId') userId: string) {
    return this.coach.clear(userId);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MoneyAccount.name, schema: MoneyAccountSchema },
      { name: SavingsPot.name, schema: SavingsPotSchema },
      { name: PotMove.name, schema: PotMoveSchema },
      { name: PaydayPlanRow.name, schema: PaydayPlanSchema },
      { name: MoneyMessageRow.name, schema: MoneyMessageSchema },
    ]),
    AiCoreModule,
    SpendingModule,
    CashflowModule,
    LoansModule,
    StocksModule,
    SettingsModule,
    FxModule,
    NotificationsModule,
    NutritionModule,
  ],
  controllers: [MoneyController],
  providers: [MoneyService, MoneyCoachService, MoneyReviewService, AnthropicChat],
  exports: [MoneyService],
})
export class MoneyModule {}
