import { randomUUID } from 'node:crypto';
import { ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { earlierAnswered, isSpending, readSpendSort, sameShopAnswer, scoreSpendSort, sortGroups, spendSortLevels, spendSortPrompt, SPEND_SORT_SCHEMA, SPEND_SORT_SYSTEM, formatCents, type SortLine, type SortPayment } from '@life-portal/shared-domain';
import { SPEND_SORT_MODELS, type Expense, type SpendPayment, type SpendSortAnswer, type SpendSortCase, type SpendSortModel, type SpendSortReport, type SpendSortView } from '@life-portal/shared-types';
import { AiCoreService } from '../ai/ai-core';
import { CashflowService } from '../cashflow/cashflow.service';
import { baseSchemaOptions } from '../common/mongoose';
import { AnthropicGuesser } from '../nutrition/meal-guess';
import { NutritionService } from '../nutrition/nutrition.service';
import { SpendingService } from './spending.service';

/** Newest confirmed payments a test asks about; everything before them is what the AI learns from. */
const TEST_PAYMENTS = 100;
/** Fewer earlier answers than this and the AI has nothing to go by. */
const LEARN_FROM = 10;
/** Requests at the same time, each about `SORT_TOGETHER` payments. */
const AT_ONCE = 3;
/** Twenty answers take longer to write than one. */
const ANSWER_MS = 120_000;
const ANSWER_TOKENS = 16_000;
/** A test costs real money: this many started per person and day. */
const TESTS_PER_DAY = 10;
/** No word from a running test for this long: the server restarted under it. */
const SILENT_MS = 6 * 60_000;
/** A payment without a usable answer is a case; this many requests failing in a row is an outage. */
const FAILURES_IN_A_ROW = 4;

/** What the AI said of one payment. How it scored is worked out on read, never stored. */
export interface SortedRow {
  paymentId: string;
  answer?: SpendSortAnswer;
  confidence?: number;
}

/**
 * LP-577: one test of the AI on payments the owner had already answered. Holds only what the AI
 * said: the payments and the owner's answers stay where they are.
 */
@Schema({ ...baseSchemaOptions, collection: 'spend_sort_runs' })
export class SpendSortRun {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true, enum: SPEND_SORT_MODELS }) model!: string;
  @Prop({ required: true, enum: ['running', 'done', 'stopped'] }) status!: string;
  @Prop({ type: [String], required: true }) paymentIds!: string[];
  @Prop({ type: Array, default: [] }) rows!: SortedRow[];
  @Prop({ required: true, default: 0 }) costMicros!: number;
  @Prop() problem?: string;
  /** Which worker holds it, so one that was replaced stops writing. */
  @Prop() worker?: string;
}
export const SpendSortRunSchema = SchemaFactory.createForClass(SpendSortRun);
SpendSortRunSchema.index({ userId: 1, createdAt: -1 });

type RunRow = SpendSortRun & { _id: unknown; createdAt: Date; updatedAt: Date };

interface Book {
  lines: SortLine[];
  payments: SortPayment[];
  /** Whose answers can be tested, newest first. */
  testable: SortPayment[];
}

@Injectable()
export class SpendSortService {
  private readonly logger = new Logger(SpendSortService.name);
  constructor(
    @InjectModel(SpendSortRun.name) private readonly runs: Model<SpendSortRun>,
    private readonly spending: SpendingService,
    private readonly cashflow: CashflowService,
    private readonly nutrition: NutritionService,
    private readonly ai: AiCoreService,
    private readonly claude: AnthropicGuesser,
  ) {}

  async view(userId: string): Promise<SpendSortView> {
    const [book, rows] = await Promise.all([this.book(userId), this.runs.find({ userId }).sort({ createdAt: -1 }).limit(30).lean<RunRow[]>()]);
    const newest = SPEND_SORT_MODELS.flatMap((model) => rows.find((row) => row.model === model) ?? []).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return { payments: Math.min(book.testable.length, TEST_PAYMENTS), available: this.claude.available, tests: newest.map((row) => report(row, book)) };
  }

  /** Starts a test, or carries on the one a restart cut off. Answers at once; the work goes on. */
  async start(userId: string, today: string, modelId: SpendSortModel): Promise<SpendSortView> {
    const model = await this.ai.grantSpending(today, modelId);
    const book = await this.book(userId);
    const last = await this.runs.findOne({ userId }).sort({ createdAt: -1 }).lean<RunRow>();
    if (last && isRunning(last)) throw new ConflictException('A test is already running.');
    const worker = randomUUID();

    let id: string;
    if (last && last.model === modelId && last.status !== 'done') {
      id = String(last._id);
      const taken = await this.runs.updateOne({ _id: last._id, userId, updatedAt: last.updatedAt }, { $set: { status: 'running', worker }, $unset: { problem: '' } });
      if (!taken.modifiedCount) throw new ConflictException('A test is already running.');
    } else {
      const since = new Date(Date.now() - 24 * 3_600_000);
      if ((await this.runs.countDocuments({ userId, createdAt: { $gte: since } })) >= TESTS_PER_DAY) throw new HttpException('That is enough tests for one day. Try again tomorrow.', HttpStatus.TOO_MANY_REQUESTS);
      const paymentIds = book.testable.slice(0, TEST_PAYMENTS).map((payment) => payment.id);
      if (!paymentIds.length) throw new BadRequestException(`Confirm more than ${LEARN_FROM} payments first: the AI learns from them.`);
      id = String((await this.runs.create({ userId, model: modelId, status: 'running', paymentIds, worker }))._id);
    }
    void this.work(id, userId, today, worker, model, book).catch((error) => this.logger.warn(`A sorting test stopped: ${error instanceof Error ? error.message : String(error)}`));
    return this.view(userId);
  }

  async stop(userId: string, id: string): Promise<SpendSortView> {
    if (!isValidObjectId(id)) throw new NotFoundException('Test not found');
    const { matchedCount } = await this.runs.updateOne({ _id: id, userId }, [{ $set: { status: { $cond: [{ $eq: ['$status', 'running'] }, 'stopped', '$status'] } } }], { updatePipeline: true });
    if (!matchedCount) throw new NotFoundException('Test not found');
    return this.view(userId);
  }

  private async work(id: string, userId: string, today: string, worker: string, model: Awaited<ReturnType<AiCoreService['grantSpending']>>, book: Book): Promise<void> {
    const mine = { _id: id, userId, worker, status: 'running' };
    const run = await this.runs.findOne(mine).lean<RunRow>();
    if (!run) return;
    const done = new Set(run.rows.map((row) => row.paymentId));
    const byId = new Map(book.testable.map((payment) => [payment.id, payment]));
    const queue = sortGroups(run.paymentIds.flatMap((paymentId) => (done.has(paymentId) ? [] : (byId.get(paymentId) ?? []))));
    let failures = 0;
    let going = true;
    let problem: string | undefined;

    const one = async () => {
      for (let group = queue.shift(); group && going; group = queue.shift()) {
        try {
          const { json, usage } = await this.claude.ask(model, [], { name: 'payments', timeoutMs: ANSWER_MS, maxTokens: ANSWER_TOKENS, system: SPEND_SORT_SYSTEM, prompt: spendSortPrompt(group, book.payments, book.lines), schema: SPEND_SORT_SCHEMA as unknown as Record<string, unknown> });
          void this.ai.recordDaily(today, model, 'spending', usage);
          const read = readSpendSort(json, group, book.lines);
          const rows: SortedRow[] = read ? group.map((target) => ({ paymentId: target.id, ...read.get(target.id) })) : [];
          const saved = await this.runs.updateOne(mine, { $push: { rows: { $each: rows } }, $inc: { costMicros: usage.costMicros } });
          if (!saved.matchedCount) going = false;
          else if (!read) throw new Error('The AI gave no usable answer.');
          else failures = 0;
        } catch (error) {
          failures += 1;
          problem = error instanceof Error ? error.message : 'The AI could not be reached.';
          queue.push(group);
          if (failures >= FAILURES_IN_A_ROW) going = false;
          else await new Promise((resolve) => setTimeout(resolve, 2000 * failures));
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, one));
    // Stopped by the person, or taken over: the row is no longer this worker's to finish.
    await this.runs.updateOne(mine, { $set: going ? { status: 'done' } : { status: 'stopped', ...(problem ? { problem } : {}) } });
  }

  /** LP-605: what each of these payments was most likely for, kept beside it until the person answers. */
  async suggest(userId: string, today: string, modelId: SpendSortModel, paymentIds: readonly string[]): Promise<void> {
    const model = await this.ai.grantSpending(today, modelId);
    const book = await this.book(userId);
    const wanted = new Set(paymentIds);
    for (const group of sortGroups(book.payments.filter((payment) => wanted.has(payment.id)))) {
      const { json, usage } = await this.claude.ask(model, [], { name: 'payments', timeoutMs: ANSWER_MS, maxTokens: ANSWER_TOKENS, system: SPEND_SORT_SYSTEM, prompt: spendSortPrompt(group, book.payments, book.lines), schema: SPEND_SORT_SCHEMA as unknown as Record<string, unknown> });
      void this.ai.recordDaily(today, model, 'spending', usage);
      const read = readSpendSort(json, group, book.lines);
      if (!read) throw new Error('The AI gave no usable answer.');
      await this.spending.suggest(userId, new Map([...read].map(([id, { answer, confidence }]) => [id, { ...answer, confidence }])));
    }
  }

  /** The payments with the owner's answers, and the budget lines they point at. */
  private async book(userId: string): Promise<Book> {
    const [all, expenses, profile] = await Promise.all([this.spending.list(userId), this.cashflow.listExpenses(userId), this.nutrition.profile(userId)]);
    const known = new Set(expenses.map((expense) => expense.id));
    const payments = all.filter((payment) => isSpending(payment)).map((payment) => sortPayment(payment, known, profile.timeZone));
    const used = new Set(payments.flatMap((payment) => payment.answer?.allocations?.map((part) => part.expenseId) ?? []));
    const lines = expenses.filter((expense) => expense.active !== false || used.has(expense.id)).map(sortLine);
    const testable = payments
      .filter((payment) => payment.answer && earlierAnswered(payment, payments).length >= LEARN_FROM)
      .sort((a, b) => b.day.localeCompare(a.day) || (b.time ?? '').localeCompare(a.time ?? '') || b.id.localeCompare(a.id));
    return { lines, payments, testable };
  }
}

const isRunning = (row: RunRow) => row.status === 'running' && Date.now() - row.updatedAt.getTime() < SILENT_MS;

function sortLine(expense: Expense): SortLine {
  return { id: expense.id, label: expense.label, budgetCents: expense.amountCents, currency: expense.currency, cadence: expense.kind === 'recurring' ? (expense.recurrence?.cadence ?? 'monthly') : 'once', ...(expense.kind === 'one_off' && expense.date ? { date: expense.date } : {}) };
}

function sortPayment(payment: SpendPayment, lines: Set<string>, timeZone: string | undefined): SortPayment {
  const { decision } = payment;
  const parts = decision?.allocations ?? [];
  // An answer that names a line since deleted teaches nothing and cannot be scored.
  const usable = decision && (decision.kind === 'custom' ? !!decision.purpose : parts.length > 0 && parts.every((part) => lines.has(part.expenseId)));
  return {
    id: payment.id,
    day: payment.day,
    time: clockOf(payment.at, timeZone) ?? clockOf(payment.rawReceivedAt, timeZone),
    merchant: payment.merchant,
    amountCents: payment.amountCents,
    notReallySpentCents: payment.notReallySpentCents,
    currency: payment.currency,
    ...(usable ? { answer: { kind: decision.kind, ...(decision.kind === 'custom' ? { purpose: decision.purpose } : { allocations: parts }) } } : {}),
  };
}

/** The clock a stamp shows: its own when it carries one, the owner's zone when it is in UTC. */
function clockOf(stamp: string | undefined, timeZone: string | undefined): string | undefined {
  const clock = /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/.exec(stamp ?? '')?.[1];
  if (!clock || !stamp) return undefined;
  if (!stamp.endsWith('Z')) return clock;
  if (!timeZone) return undefined;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(stamp));
  } catch {
    return undefined;
  }
}

/** Scored against the owner's answers as they are now, so correcting one corrects the result. */
function report(row: RunRow, book: Book): SpendSortReport {
  const byId = new Map(book.payments.map((payment) => [payment.id, payment]));
  const label = new Map(book.lines.map((line) => [line.id, line.label]));
  const sameShop = { answered: 0, right: 0 };
  const cases = row.rows.flatMap((said): SpendSortCase[] => {
    const payment = byId.get(said.paymentId);
    if (!payment?.answer) return [];
    const simple = sameShopAnswer(payment, book.payments);
    if (simple) {
      sameShop.answered += 1;
      if (scoreSpendSort(simple, payment.answer, payment) === 'right') sameShop.right += 1;
    }
    return [{ paymentId: payment.id, day: payment.day, merchant: payment.merchant, amountCents: payment.amountCents, currency: payment.currency, confidence: said.confidence, verdict: scoreSpendSort(said.answer, payment.answer, payment), said: said.answer ? inWords(said.answer, payment, label) : 'No usable answer', was: inWords(payment.answer, payment, label) }];
  });
  const status = row.status === 'running' && !isRunning(row) ? 'stopped' : row.status;
  return {
    id: String(row._id),
    model: row.model as SpendSortModel,
    status: status as SpendSortReport['status'],
    total: row.paymentIds.length,
    done: row.rows.length,
    costMicros: row.costMicros,
    startedAt: row.createdAt.toISOString(),
    ...(row.problem ? { problem: row.problem } : {}),
    levels: spendSortLevels(cases),
    sameShop,
    cases: cases.sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1)),
  };
}

export function inWords(answer: SpendSortAnswer, payment: Pick<SortPayment, 'day' | 'currency'>, label: Map<string, string>): string {
  if (answer.kind === 'custom') return `Something else: ${answer.purpose}`;
  return (answer.allocations ?? [])
    .map((part) => {
      const first = part.forDay ?? payment.day;
      const last = part.throughDay ?? first;
      const days = first === payment.day && last === first ? '' : last === first ? `, for ${first}` : `, ${first} to ${last}`;
      return `${label.get(part.expenseId) ?? 'A removed line'} ${formatCents(part.amountCents, payment.currency)}${days}`;
    })
    .join(' + ');
}
