import { perRequest, perRequestCopy } from '../common/request-memo';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import type { Expense as ExpenseDto, IncomeSource as IncomeSourceDto } from '@life-portal/shared-types';
import { addDays, toDay } from '@life-portal/shared-domain';
import { Expense, IncomeSource } from './cashflow.schemas';
import type { UpdateExpenseDto, UpdateIncomeDto, UpsertExpenseDto, UpsertIncomeDto } from './cashflow.dto';

@Injectable()
export class CashflowService {
  constructor(
    @InjectModel(IncomeSource.name) private readonly incomes: Model<IncomeSource>,
    @InjectModel(Expense.name) private readonly expenses: Model<Expense>,
  ) {}

  // ---------------------------------------------------------------- income

  async listIncomes(userId: string): Promise<IncomeSourceDto[]> {
    return perRequestCopy(`incomes:${userId}`, async () => {
      const rows = await this.incomes.find({ userId }).sort({ active: -1, amountCents: -1 });
      return rows.map((r) => r.toJSON() as unknown as IncomeSourceDto);
    });
  }

  async createIncome(userId: string, dto: UpsertIncomeDto): Promise<IncomeSourceDto> {
    const created = await this.incomes.create({ ...dto, userId });
    return created.toJSON() as unknown as IncomeSourceDto;
  }

  async updateIncome(userId: string, id: string, dto: UpdateIncomeDto): Promise<IncomeSourceDto> {
    const updated = await this.incomes.findOneAndUpdate(
      { _id: this.oid(id, 'Income source'), userId },
      { $set: dto },
      { new: true },
    );
    if (!updated) throw new NotFoundException(`Income source ${id} not found`);
    return updated.toJSON() as unknown as IncomeSourceDto;
  }

  async removeIncome(userId: string, id: string) {
    const deleted = await this.incomes.findOneAndDelete({
      _id: this.oid(id, 'Income source'),
      userId,
    });
    if (!deleted) throw new NotFoundException(`Income source ${id} not found`);
    return { id, deleted: true as const };
  }

  // ---------------------------------------------------------------- expenses

  async listExpenses(userId: string): Promise<ExpenseDto[]> {
    return perRequestCopy(`expenses:${userId}`, async () => {
      const rows = await this.expenses.find({ userId }).sort({ active: -1, amountCents: -1 });
      return rows.map((r) => r.toJSON() as unknown as ExpenseDto);
    });
  }

  async createExpense(userId: string, dto: UpsertExpenseDto): Promise<ExpenseDto> {
    const created = await this.expenses.create({ ...dto, userId });
    return created.toJSON() as unknown as ExpenseDto;
  }

  async updateExpense(userId: string, id: string, dto: UpdateExpenseDto): Promise<ExpenseDto> {
    const updated = await this.expenses.findOneAndUpdate(
      { _id: this.oid(id, 'Expense'), userId },
      { $set: dto },
      { new: true },
    );
    if (!updated) throw new NotFoundException(`Expense ${id} not found`);
    return updated.toJSON() as unknown as ExpenseDto;
  }

  async removeExpense(userId: string, id: string) {
    const deleted = await this.expenses.findOneAndDelete({ _id: this.oid(id, 'Expense'), userId });
    if (!deleted) throw new NotFoundException(`Expense ${id} not found`);
    return { id, deleted: true as const };
  }

  /** Amounts of loan-linked expenses, keyed by expense id — the loan engine's source of truth. */
  async linkedExpenseAmounts(userId: string): Promise<Record<string, number>> {
    const rows = (await this.listExpenses(userId)).filter((expense) => expense.linkedLoanId && expense.active);
    return Object.fromEntries(rows.map((expense) => [expense.id, expense.amountCents]));
  }

  /** The active loan-repayment expenses for one loan. */
  async expensesForLoan(userId: string, loanId: string): Promise<ExpenseDto[]> {
    const rows = await this.expenses.find({ userId, linkedLoanId: loanId });
    return rows.map((r) => r.toJSON() as unknown as ExpenseDto);
  }

  /**
   * Creates or updates the one-off expense mirroring a personal-life plan. Keeping this in
   * one method is what makes the plan the single owner of the amount (principle IV).
   */
  async syncPersonalPlanExpense(
    userId: string,
    plan: {
      id: string;
      title: string;
      estimatedCostCents?: number;
      date?: string;
      currency: string;
    },
  ): Promise<string | undefined> {
    const existing = await this.expenses.findOne({ userId, linkedPersonalPlanId: plan.id });

    if (!plan.estimatedCostCents || !plan.date) {
      if (existing) await existing.deleteOne();
      return undefined;
    }

    const payload = {
      userId,
      label: plan.title,
      amountCents: plan.estimatedCostCents,
      currency: plan.currency,
      category: 'personal',
      kind: 'one_off',
      date: toDay(plan.date),
      active: true,
      linkedPersonalPlanId: plan.id,
      note: 'Kept in sync with a personal-life plan',
    };

    if (existing) {
      await this.expenses.updateOne({ _id: existing._id }, { $set: payload });
      return String(existing._id);
    }
    const created = await this.expenses.create(payload);
    return String(created._id);
  }

  async removePersonalPlanExpense(userId: string, planId: string): Promise<void> {
    await this.expenses.deleteOne({ userId, linkedPersonalPlanId: planId });
  }

  private oid(id: string, entity: string): string {
    if (!isValidObjectId(id)) throw new NotFoundException(`${entity} ${id} not found`);
    return id;
  }
}
