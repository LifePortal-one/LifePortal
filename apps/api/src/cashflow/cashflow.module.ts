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
import { FxModule, FxService } from '../fx/fx.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { Today } from '../common/today';
import {
  UpdateExpenseDto,
  UpdateIncomeDto,
  UpsertExpenseDto,
  UpsertIncomeDto,
} from './cashflow.dto';
import {
  CashBalance,
  CashBalanceSchema,
  Expense,
  ExpenseSchema,
  IncomeSource,
  IncomeSourceSchema,
} from './cashflow.schemas';
import { CashflowService } from './cashflow.service';

@RequireModule('money')
@Controller('cashflow')
export class CashflowController {
  constructor(
    private readonly cashflow: CashflowService,
    private readonly fx: FxService,
  ) {}

  /** Income and bills, with today's rates to add them up in the display currency. */
  @Get()
  async overview(@CurrentUser('userId') userId: string, @Today() today: string) {
    const [{ currency, fx }, incomes, expenses] = await Promise.all([this.fx.displayFor(userId, today), this.cashflow.listIncomes(userId), this.cashflow.listExpenses(userId)]);
    return { today, currency, incomes, expenses, fx };
  }

  @Get('incomes')
  listIncomes(@CurrentUser('userId') userId: string) {
    return this.cashflow.listIncomes(userId);
  }

  @Post('incomes')
  createIncome(@CurrentUser('userId') userId: string, @Body() dto: UpsertIncomeDto) {
    return this.cashflow.createIncome(userId, dto);
  }

  @Patch('incomes/:id')
  updateIncome(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateIncomeDto,
  ) {
    return this.cashflow.updateIncome(userId, id, dto);
  }

  @Delete('incomes/:id')
  removeIncome(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.cashflow.removeIncome(userId, id);
  }

  @Get('expenses')
  listExpenses(@CurrentUser('userId') userId: string) {
    return this.cashflow.listExpenses(userId);
  }

  @Post('expenses')
  createExpense(@CurrentUser('userId') userId: string, @Body() dto: UpsertExpenseDto) {
    return this.cashflow.createExpense(userId, dto);
  }

  @Patch('expenses/:id')
  updateExpense(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.cashflow.updateExpense(userId, id, dto);
  }

  @Delete('expenses/:id')
  removeExpense(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.cashflow.removeExpense(userId, id);
  }
}

@Module({
  imports: [
    FxModule,
    MongooseModule.forFeature([
      { name: CashBalance.name, schema: CashBalanceSchema },
      { name: IncomeSource.name, schema: IncomeSourceSchema },
      { name: Expense.name, schema: ExpenseSchema },
    ]),
  ],
  controllers: [CashflowController],
  providers: [CashflowService],
  exports: [CashflowService],
})
export class CashflowModule {}
