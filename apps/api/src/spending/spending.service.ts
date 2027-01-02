import { perRequest, perRequestCopy } from '../common/request-memo';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { StorageService } from '../storage/storage.module';
import { plainRow } from '../common/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import type {
  Currency,
  BankImportResult,
  BankText as BankTextDto,
  FxContext,
  SpendBank,
  SpendCategory,
  SpendProject,
  ProjectAnswer,
  SpendPayment as SpendPaymentDto,
  SpendMoveAnswer,
} from '@life-portal/shared-types';
import {
  addDays,
  bankNamed,
  bankTextToKeep,
  categoryName,
  fxContext,
  INVESTMENT_SIGN_IN_NOTE,
  isInvestmentSignIn,
  isShareOrder,
  likelyPairs,
  lineKind,
  newBankMessages,
  oldAnswer,
  parseBankMessage,
  readPaymentNotification,
  samePayment,
  SAME_PAYMENT_WINDOW_MS,
  projectReader,
  sortedOf,
  chargedCents,
  splitBankMessages,
  toDay,
  toDisplayCents,
  wallClockDay,
  type OldDecision,
  type ParsedMessage,
  type ShopRule,
} from '@life-portal/shared-domain';
import { FOREIGN_CURRENCIES } from '@life-portal/shared-types';
import { CashflowService } from '../cashflow/cashflow.service';
import { FxService } from '../fx/fx.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { BankText, SpendCategoryRow, SpendPayment, SpendProjectRow, SpendReceiptRow, SpendShopRow } from './spending.schemas';
import type {
  CreatePaymentDto,
  IngestDto,
  ProjectPickDto,
  SetDecisionDto,
  UpdatePaymentDto,
} from './spending.dto';

/**
 * How close two identical messages must be to count as the same one.
 *
 * A content hash alone would be wrong here, and the owner's own data shows why: a BOG message
 * carries **no time**, so two ₾4.00 coffees at the same shop on the same day are byte-identical.
 * Discarding the second would under-report spending — precisely the failure this feature exists
 * to prevent. A retried automation fires seconds apart; a real second coffee does not.
 */
const DUPLICATE_WINDOW_MS = 120_000;

/** The schema's defaults, for a row read with `lean()` (`plainRow`). */
const PAYMENT_DEFAULTS: Partial<SpendPaymentDto> = { currency: 'GEL', direction: 'out', source: 'manual', status: 'recorded' };

/** What is known of a person's shops and categories, which every payment is read through. */
export interface SortingBook {
  categories: SpendCategory[];
  known: Set<string>;
  rules: Map<string, ShopRule>;
  projects: SpendProject[];
}

/** LP-624: what money in pays back, by the payment it is for, each in its own currency. */
interface PaidBack {
  by: Map<string, { id: string; day: string; cents: number; currency: Currency }[]>;
  fxOn: (day: string, into: Currency) => FxContext;
}
type PaysBack = Pick<SpendPaymentDto, 'id' | 'day' | 'currency' | 'move' | 'status'>;

/** What the Money module, which imports this one, does when a movement arrives or its answer goes. */
export interface SpendingWatcher {
  recorded(userId: string, payment: SpendPaymentDto): Promise<void>;
  undone(userId: string, paymentId: string): Promise<void>;
}

export interface IngestResult {
  /** A new row was made. */
  recorded: boolean;
  /** Already known: the same text again, or the other source's telling of the same payment. */
  duplicate: boolean;
  /** `recorded`, `unparsed`, `kept` (a bank's text that is no payment) or `ignored` (not stored). */
  status: string;
  paymentId?: string;
  day?: string;
}

/** What a read text says of the money, as it is stored. */
function factsOf(parsed: ParsedMessage) {
  return {
    amountCents: parsed.amountCents ?? 0,
    currency: parsed.currency ?? 'GEL',
    direction: parsed.direction,
    kind: parsed.kind,
    exchangedCents: parsed.exchangedCents,
    exchangedCurrency: parsed.exchangedCurrency,
    merchant: parsed.merchant?.slice(0, 200),
    cardLast4: parsed.cardLast4,
    reportedBalanceCents: parsed.reportedBalanceCents,
    reportedBalanceCurrency: parsed.reportedBalanceCurrency,
    cashbackCents: parsed.cashbackCents,
  };
}

/** LP-622: a payment for nobody else is for them, so "Me" is never a name of its own. */
export const isMe = (name: string) => name.toLowerCase() === 'me';
export const ME_TAKEN = '“Me” is there already: every payment is for you unless you say otherwise.';

@Injectable()
export class SpendingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SpendingService.name);
  /**
   * LP-570: one submission at a time per person. A bank message and Wallet's notification of the
   * same payment can arrive in the same second, and each must see what the other wrote.
   */
  private readonly ingesting = new Map<string, Promise<unknown>>();
  private watcher?: SpendingWatcher;
  private onNew?: (userId: string) => void;

  constructor(
    @InjectModel(SpendPayment.name) private readonly payments: Model<SpendPayment>,
    @InjectModel(BankText.name) private readonly texts: Model<BankText>,
    private readonly cashflow: CashflowService,
    private readonly nutrition: NutritionService,
    private readonly fx: FxService,
    @InjectModel(SpendCategoryRow.name) private readonly categoryRows: Model<SpendCategoryRow>,
    @InjectModel(SpendProjectRow.name) private readonly projects: Model<SpendProjectRow>,
    @InjectModel(SpendShopRow.name) private readonly shops: Model<SpendShopRow>,
    @InjectModel(SpendReceiptRow.name) private readonly receipts: Model<SpendReceiptRow>,
    private readonly storage: StorageService,
  ) {}

  /**
   * LP-576: texts that waited as unread are read again after a release that can read them. The day
   * stays as it was stored, and a row is taken only while it still waits.
   */
  onApplicationBootstrap(): void {
    void this.moveOldAnswers().catch((error) => this.logger.warn(`Answers from before categories were not moved: ${error instanceof Error ? error.message : String(error)}`));
    void this.readWaiting()
      .catch((error) => this.logger.warn(`Waiting bank texts were not read again: ${error instanceof Error ? error.message : String(error)}`))
      .then(() => this.ratesSoon());
  }

  /**
   * LP-615: answers given before there were categories named a budget line or held a few words. Each
   * becomes a category of that name, once; the answer as it was stays in `decidedBefore`.
   */
  async moveOldAnswers(): Promise<number> {
    const old = { 'decision.kind': { $in: ['confirmed', 'custom'] } };
    let moved = 0;
    for (const userId of await this.payments.distinct('userId', old)) {
      const lines = new Map((await this.cashflow.listExpenses(userId)).map((line) => [line.id, line]));
      for (const row of await this.payments.find({ ...old, userId }).select('decision').lean()) {
        const before = row.decision as unknown as OldDecision & { decidedAt?: string };
        const parts: { categoryId: string; amountCents?: number }[] = [];
        for (const part of oldAnswer(before, (id) => lines.get(id)?.label)) {
          const line = part.lineId ? lines.get(part.lineId) : undefined;
          const { id } = await this.categoryNamed(userId, part.name, line && lineKind(line) !== 'life' ? [line.id] : undefined);
          parts.push({ categoryId: id, ...(part.amountCents ? { amountCents: part.amountCents } : {}) });
        }
        const set = parts.length ? { $set: { decision: { kind: 'sorted', parts, decidedAt: before.decidedAt ?? new Date().toISOString().slice(0, 10) }, decidedBefore: before } } : { $set: { decidedBefore: before }, $unset: { decision: '' as const } };
        moved += (await this.payments.updateOne({ _id: row._id, userId, ...old }, set)).modifiedCount;
      }
    }
    return moved;
  }

  /** LP-614: rates for the days and currencies payments were made in, where the archive has none. */
  async readRates(userId?: string): Promise<void> {
    const rows = await this.payments.aggregate<{ _id: { day: string; currency: string } }>([
      { $match: { ...(userId ? { userId } : {}), status: 'recorded', currency: { $ne: 'GEL' } } },
      { $group: { _id: { day: '$day', currency: '$currency' } } },
    ]);
    const { asked, failed } = await this.fx.ensureFor(rows.map((row) => row._id));
    if (asked) this.logger.log(`Rates for payments: ${asked} day(s) asked for, ${failed} failed`);
  }

  /** Detached: nobody waits for an outside service, and the next start asks again for what failed. */
  private ratesSoon(userId?: string): void {
    void this.readRates(userId).catch((error) => this.logger.warn(`Rates for payments were not read: ${error instanceof Error ? error.message : String(error)}`));
  }

  async readWaiting(): Promise<number> {
    const waiting = await this.payments.find({ status: 'unparsed', raw: { $ne: null } }).select('userId raw bank source at').lean();
    let read = 0;
    for (const row of waiting) {
      const reading = row.source === 'notification' ? readPaymentNotification(row.raw as string) : undefined;
      const parsed = reading ? (reading.kind === 'payment' ? reading.parsed : null) : parseBankMessage(row.raw as string, row.bank as SpendBank | undefined);
      // Only what could not be read before: anything else stays the owner's to complete.
      const foreign = FOREIGN_CURRENCIES.some((each) => each === parsed?.currency);
      if (!parsed || (!parsed.kind && !foreign) || parsed.amountCents == null) continue;
      const { modifiedCount } = await this.payments.updateOne({ _id: row._id, userId: row.userId, status: 'unparsed' }, { $set: { ...factsOf(parsed), ...(reading?.kind === 'payment' && reading.bank ? { bank: reading.bank } : {}), ...(reading ? { source: 'sms' } : {}), at: parsed.statedAt ?? row.at, status: 'recorded' } });
      read += modifiedCount;
    }
    return read;
  }

  /** LP-587: one watcher, set at boot. There is no event bus, and the import runs the other way. */
  watch(watcher: SpendingWatcher): void {
    this.watcher = watcher;
  }

  /** LP-615: told when payments were added, so a shop never seen is sorted. */
  whenNew(tell: (userId: string) => void): void {
    this.onNew = tell;
  }

  /** Every read funnels through here, so the owner clause can never be omitted. */
  private scoped(userId: string, extra: Record<string, unknown> = {}) {
    return { userId, ...extra };
  }

  /**
   * Which day a payment belongs to.
   *
   * Unlike meals — where the browser decides and sends `?today=` — the server applies the rule
   * here, because a phone automation cannot read the owner's profile. It can only report the
   * moment; `dayStartHour` lives on the server, so this is the only place the two can meet.
   */
  private async dayFor(userId: string, ...candidates: (string | undefined)[]): Promise<string> {
    const profile = await this.nutrition.profile(userId);
    const dayStartHour = profile.dayStartHour ?? 4;
    // The day comes from a timestamp's own wall clock, never from `new Date().getHours()` —
    // that answers in the *server's* timezone, and on a UTC host it filed every early-morning
    // payment a day early. Candidates are tried in order of how much they know about the
    // owner's clock; the last one (server receipt time) always parses.
    for (const candidate of candidates) {
      const day = wallClockDay(candidate, dayStartHour);
      if (day) return day;
    }
    return wallClockDay(new Date().toISOString(), dayStartHour) as string;
  }

  // ---------------------------------------------------------------- ingest

  /**
   * Records a submitted bank message.
   *
   * Answers success even when the message cannot be read. A Shortcut has no way to handle an
   * error, so any non-2xx means the message is gone for good — an unreadable one is therefore
   * stored verbatim and queued rather than rejected.
   *
   * A notification (LP-570) is the exception to "stored verbatim": the automation sees everything
   * the app says. What is no payment is kept apart when a bank said it (`kept`, LP-575); a sign-in
   * code, or anything not from a bank, answers `ignored` and is not stored.
   */
  ingest(userId: string, dto: IngestDto, receivedAt: string): Promise<IngestResult> {
    return this.inTurn(userId, () => this.ingestOne(userId, dto, receivedAt));
  }

  private inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const before = this.ingesting.get(userId) ?? Promise.resolve();
    const run = before.catch(() => undefined).then(work);
    this.ingesting.set(userId, run);
    const done = () => {
      if (this.ingesting.get(userId) === run) this.ingesting.delete(userId);
    };
    run.then(done, done);
    return run;
  }

  private async ingestOne(userId: string, dto: IngestDto, receivedAt: string): Promise<IngestResult> {
    // Whatever an unconfigured iOS date variable sent — locale prose included — must never
    // reject the request: a Shortcut cannot handle an error, so a 400 here loses the message
    // for good. An unusable `at` simply falls back to the arrival time, which for a live
    // automation is seconds away from the truth anyway.
    const at = dto.at && !Number.isNaN(Date.parse(dto.at)) ? dto.at : receivedAt;

    const duplicate = await this.findRecentDuplicate(userId, dto.raw, receivedAt);
    if (duplicate) {
      return {
        recorded: false,
        duplicate: true,
        status: duplicate.status,
        paymentId: duplicate.id,
        day: duplicate.day,
      };
    }

    const reading = dto.source === 'notification' ? readPaymentNotification(dto.raw) : undefined;
    if (reading?.kind === 'ignored' && reading.why === 'code' && isInvestmentSignIn(dto.raw)) return this.noteSignIn(userId, dto, receivedAt);
    if (reading?.kind === 'ignored') return this.keepText(userId, reading.why === 'code' || reading.why === 'ad' ? null : bankTextToKeep(dto.raw), dto, receivedAt);
    const parsed = reading
      ? reading.kind === 'payment' ? reading.parsed : null
      : parseBankMessage(dto.raw, dto.bank as SpendBank | undefined);

    // A message nobody can read is kept word for word, so never one with a code in it, nor an ad.
    if (!reading && !parsed) {
      const text = readPaymentNotification(dto.raw);
      if (text.kind === 'ignored' && text.why === 'code' && isInvestmentSignIn(dto.raw)) return this.noteSignIn(userId, dto, receivedAt);
      if (text.kind === 'ignored' && (text.why === 'code' || text.why === 'ad')) return { recorded: false, duplicate: false, status: 'ignored' };
    }

    const bank = dto.bank ?? (reading?.kind === 'payment' ? reading.bank : undefined);
    // The phone's action may be handed a bank message too: it is then the message, and pairs as one.
    const source = reading?.kind === 'payment' && reading.isMessage ? 'sms' : (dto.source ?? 'sms');
    const told = parsed && (await this.joinTwin(userId, { ...dto, source, bank }, parsed, receivedAt));
    if (told) return { recorded: false, duplicate: true, status: told.status, paymentId: told.id, day: told.day };

    // Candidates in order of how much they know about the owner's clock. A bank's printed
    // *date* cannot say that a 01:00 payment belongs to yesterday, so any timestamp carrying a
    // clock — TBC's own, or the phone's — outranks BOG's date-only stamp.
    const statedWithClock =
      parsed?.statedAt && parsed.statedAt.length > 10 ? parsed.statedAt : undefined;
    const day = await this.dayFor(userId, statedWithClock, dto.at, parsed?.statedAt, at, receivedAt);

    const created = await this.payments.create({
      userId,
      // An unparsed row keeps its text and nothing else; it counts towards no figure until the
      // owner completes it, which is safer than recording a guessed amount.
      amountCents: 0,
      currency: 'GEL',
      direction: 'out',
      ...(parsed ? factsOf(parsed) : {}),
      at: parsed?.statedAt ?? at,
      day,
      source,
      bank,
      raw: dto.raw,
      rawReceivedAt: receivedAt,
      status: parsed && parsed.amountCents != null ? 'recorded' : 'unparsed',
    });

    const row = created.toJSON() as unknown as SpendPaymentDto;
    await this.watcher?.recorded(userId, row);
    if (row.currency !== 'GEL') this.ratesSoon(userId);
    if (row.status === 'recorded') this.onNew?.(userId);
    return {
      recorded: true,
      duplicate: false,
      status: row.status,
      paymentId: row.id,
      day: row.day,
    };
  }

  /**
   * LP-590: a sign-in to the investment account often comes just before money is sent there. That one
   * came is noted; the text and its code are not (spec 065, FR-013).
   */
  private async noteSignIn(userId: string, dto: IngestDto, receivedAt: string): Promise<IngestResult> {
    const bank = (dto.bank as SpendBank | undefined) ?? bankNamed(dto.raw);
    return this.keepText(userId, bank ?? null, { ...dto, raw: INVESTMENT_SIGN_IN_NOTE }, receivedAt);
  }

  /** Days a bank spoke of a share order, or sent a sign-in code for the investment account. */
  async shareDays(userId: string): Promise<string[]> {
    const [texts, unread] = await Promise.all([this.texts.find(this.scoped(userId)).select('raw day').lean(), this.payments.find(this.scoped(userId, { status: 'unparsed' })).select('raw day').lean()]);
    return [...texts, ...unread].filter((row) => row.raw && (row.raw === INVESTMENT_SIGN_IN_NOTE || isShareOrder(row.raw))).map((row) => row.day);
  }

  /** LP-575: a bank's text that is no payment, kept where no figure reads it. */
  private async keepText(userId: string, bank: SpendBank | null, dto: IngestDto, receivedAt: string): Promise<IngestResult> {
    if (!bank) return { recorded: false, duplicate: false, status: 'ignored' };
    const since = new Date(Date.parse(receivedAt) - DUPLICATE_WINDOW_MS).toISOString();
    if (await this.texts.exists(this.scoped(userId, { raw: dto.raw, receivedAt: { $gte: since } }))) {
      return { recorded: false, duplicate: true, status: 'kept' };
    }
    const day = await this.dayFor(userId, dto.at, receivedAt);
    await this.texts.create({ userId, bank, raw: dto.raw, receivedAt, day });
    return { recorded: true, duplicate: false, status: 'kept', day };
  }

  /**
   * LP-578: older bank messages, pasted together. With `save` off it only says what it would do.
   *
   * Saved without `rawReceivedAt`: it arrived now but happened long ago, and a payment captured in
   * the next minutes must never be taken for its twin or its repeat. In line with captures, so a
   * message arriving meanwhile is not missed.
   */
  importMessages(userId: string, text: string, save: boolean): Promise<BankImportResult> {
    return this.inTurn(userId, async () => {
      const { dayStartHour } = await this.nutrition.profile(userId);
      const { messages, unread, skipped } = splitBankMessages(text, dayStartHour ?? 4);
      const days = messages.map((message) => message.day).sort();
      const known = days.length ? await this.payments.find(this.scoped(userId, { status: 'recorded', day: { $gte: days[0], $lte: days[days.length - 1] } })).lean() : [];
      const { fresh, already } = newBankMessages(messages, known as unknown as SpendPaymentDto[]);
      if (save && fresh.length) {
        await this.payments.insertMany(
          fresh.map(({ bank, raw, parsed, day }) => ({
            userId,
            ...factsOf(parsed),
            at: parsed.statedAt,
            day,
            source: 'sms',
            bank,
            raw,
            status: 'recorded',
          })),
        );
        this.ratesSoon(userId);
        this.onNew?.(userId);
      }
      return {
        found: messages.length,
        already,
        fresh: fresh.map(({ parsed, day }) => ({ day, merchant: parsed.merchant, amountCents: parsed.amountCents as number, currency: parsed.currency as Currency, direction: parsed.direction, ...(parsed.kind ? { kind: parsed.kind } : {}) })),
        unread,
        skipped,
        saved: save ? fresh.length : 0,
      };
    });
  }

  /** The newest of them, for the person to see what is kept. */
  async bankTexts(userId: string): Promise<BankTextDto[]> {
    const rows = await this.texts.find(this.scoped(userId)).sort({ receivedAt: -1 }).limit(200);
    return rows.map((row) => row.toJSON() as unknown as BankTextDto);
  }

  async removeBankText(userId: string, id: string): Promise<{ deleted: true }> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Text ${id} not found`);
    const { deletedCount } = await this.texts.deleteOne(this.scoped(userId, { _id: id }));
    if (!deletedCount) throw new NotFoundException(`Text ${id} not found`);
    return { deleted: true };
  }

  /**
   * The same text arriving twice within the window is one payment.
   *
   * Compared on the raw text *and* the arrival time, never on content alone — see
   * `DUPLICATE_WINDOW_MS`.
   */
  private async findRecentDuplicate(
    userId: string,
    raw: string,
    receivedAt: string,
  ): Promise<SpendPaymentDto | null> {
    const since = new Date(new Date(receivedAt).getTime() - DUPLICATE_WINDOW_MS).toISOString();
    const found = await this.payments
      .findOne(
        this.scoped(userId, {
          $or: [
            { raw, rawReceivedAt: { $gte: since } },
            { 'twin.raw': raw, 'twin.receivedAt': { $gte: since } },
          ],
        }),
      )
      .sort({ rawReceivedAt: -1 });
    return found ? (found.toJSON() as unknown as SpendPaymentDto) : null;
  }

  /**
   * LP-570: when the other source has already told this payment, adds what this one knows to that
   * row instead of making a second. Each row takes one partner, so two equal coffees stay two.
   */
  private async joinTwin(
    userId: string,
    dto: IngestDto,
    parsed: ParsedMessage,
    receivedAt: string,
  ): Promise<SpendPaymentDto | null> {
    const source = dto.source ?? 'sms';
    // Only a purchase is told twice: Wallet knows nothing of transfers (LP-576).
    if (parsed.kind || source === 'manual' || parsed.amountCents == null || !parsed.currency) return null;
    const other = source === 'notification' ? 'sms' : 'notification';
    const since = new Date(Date.parse(receivedAt) - SAME_PAYMENT_WINDOW_MS).toISOString();
    const rows = await this.payments.find(
      this.scoped(userId, { source: other, status: 'recorded', kind: null, amountCents: parsed.amountCents, twin: { $exists: false }, rawReceivedAt: { $gte: since } }),
    );
    const match = samePayment(
      { amountCents: parsed.amountCents, currency: parsed.currency, direction: parsed.direction, cardLast4: parsed.cardLast4, bank: dto.bank, receivedAt },
      rows.map((row) => ({ row, amountCents: row.amountCents, currency: row.currency, direction: row.direction, cardLast4: row.cardLast4, bank: row.bank, receivedAt: row.rawReceivedAt as string })),
    );
    if (!match) return null;

    const { row } = match;
    row.twin = { source, raw: dto.raw, receivedAt };
    row.cardLast4 ??= parsed.cardLast4;
    row.merchant ??= parsed.merchant;
    row.bank ??= dto.bank;
    if (source === 'sms') {
      row.reportedBalanceCents ??= parsed.reportedBalanceCents;
      row.reportedBalanceCurrency ??= parsed.reportedBalanceCurrency;
      row.cashbackCents ??= parsed.cashbackCents;
      // The moment the bank printed is the better one. `day` is never moved.
      if (parsed.statedAt && parsed.statedAt.length > 10) row.at = parsed.statedAt;
    }
    return (await row.save()).toJSON() as unknown as SpendPaymentDto;
  }

  // ---------------------------------------------------------------- payments

  async list(
    userId: string,
    from?: string,
    to?: string,
    status?: string,
  ): Promise<SpendPaymentDto[]> {
    return perRequestCopy(`payments:${userId}:${from ?? ''}:${to ?? ''}:${status ?? ''}`, async () => {
      const filter: Record<string, unknown> = {};
      if (from || to) {
        filter['day'] = {
          ...(from ? { $gte: toDay(from) } : {}),
          ...(to ? { $lte: toDay(to) } : {}),
        };
      }
      if (status) filter['status'] = status;
      const [rows, book] = await Promise.all([this.payments.find(this.scoped(userId, filter)).select('-decidedBefore').sort({ at: -1 }).batchSize(1000).lean(), this.sortingBook(userId)]);
      const found = rows.map((r) => plainRow<SpendPaymentDto>(r, PAYMENT_DEFAULTS));
      // With every payment here, those that pay something back are among them: no read of their own.
      return found.map(reader(book, await this.paidBack(userId, from || to || status ? undefined : found)));
    });
  }

  private async paidBack(userId: string, every?: readonly PaysBack[]): Promise<PaidBack> {
    const rows = every ?? (await this.payments.find({ userId, 'move.to': 'repaid' }).select('move day currency status').lean()).map((row) => plainRow<PaysBack>(row, {}));
    const by: PaidBack['by'] = new Map();
    for (const { id, day, currency, move, status } of rows) {
      if (move?.to !== 'repaid' || status !== 'recorded') continue;
      for (const { paymentId, cents } of move.for ?? []) by.set(paymentId, [...(by.get(paymentId) ?? []), { id, day, cents, currency }].sort((a, b) => a.day.localeCompare(b.day)));
    }
    const archive = by.size ? await this.fx.archive() : null;
    return { by, fxOn: (day, into) => fxContext(archive, day, into) };
  }

  /** LP-615: the person's categories and what is known of each shop. */
  sortingBook(userId: string): Promise<SortingBook> {
    return perRequest(`spend-sorting:${userId}`, async () => {
      const [categories, shops, projects] = await Promise.all([this.categoryRows.find({ userId }).sort({ name: 1 }).lean(), this.shops.find({ userId }).lean(), this.projects.find({ userId }).sort({ name: 1 }).lean()]);
      const known = new Set(categories.map((row) => String(row._id)));
      const groups = new Set(categories.filter((row) => !row.groupId).map((row) => String(row._id)));
      return {
        // A group that is gone, or went into another, holds nothing.
        categories: categories.map((row) => ({ ...categoryOf(row), ...(row.groupId && !groups.has(row.groupId) ? { groupId: undefined } : {}) })),
        known,
        rules: new Map(shops.map((row) => [row.key, { ...(row.answer ? { answer: row.answer } : {}), ...(row.guess ? { guess: row.guess } : {}), ...(row.project ? { project: row.project } : {}), ...(typeof row.repeats === 'boolean' ? { repeats: row.repeats } : {}) }])),
        projects: projects.map((row) => projectOf(row)),
      };
    });
  }

  /** The category of that name, made when there is none. `lineIds` are added to what it pays. */
  async categoryNamed(userId: string, name: string, lineIds?: string[], groupId?: string): Promise<SpendCategory> {
    const clean = categoryName(name);
    if (!clean) throw new BadRequestException('A category needs a name');
    const key = clean.toLowerCase();
    const make = () => this.categoryRows.findOneAndUpdate({ userId, key }, { $setOnInsert: { name: clean, ...(groupId ? { groupId } : {}) }, ...(lineIds?.length ? { $addToSet: { lineIds: { $each: lineIds } } } : {}) }, { upsert: true, new: true }).lean();
    // Two at once: the second finds what the first made.
    const row = await make().catch((error: { code?: number }) => (error.code === 11000 ? make() : Promise.reject(error)));
    return categoryOf(row);
  }

  /** LP-617: a category a person asked for, in a group when they chose one. */
  async newCategory(userId: string, name: string, groupId?: string, lineIds?: string[]): Promise<SpendCategory> {
    if (groupId) await this.assertGroup(userId, groupId);
    const made = await this.categoryNamed(userId, name, lineIds, groupId);
    if (groupId && made.groupId !== groupId) throw new ConflictException(`You already have ${made.name}, in another place. Give this one its own name, or move that one.`);
    return made;
  }

  /** Two levels, never more: a group is a category that is in no group itself. */
  async assertGroup(userId: string, groupId: string): Promise<void> {
    const group = await this.categoryRows.findOne({ _id: groupId, userId }).lean();
    if (!group) throw new NotFoundException('That group is gone');
    if (group.groupId) throw new BadRequestException(`${group.name} is inside a group already, so nothing can go in it.`);
  }

  /**
   * LP-380: the payments of the newest `days` days that have any, for a list read day by day. A
   * day holding only messages that could not be read does not count: the list does not show those,
   * so counting it would come up a day short and look like the end.
   */
  async newestDays(userId: string, days: number): Promise<SpendPaymentDto[]> {
    const [oldest] = await this.payments.aggregate<{ _id: string }>([
      { $match: this.scoped(userId, { status: { $ne: 'unparsed' } }) },
      { $group: { _id: '$day' } },
      { $sort: { _id: -1 } },
      { $limit: days },
      { $sort: { _id: 1 } },
      { $limit: 1 },
    ]);
    return oldest ? this.withPairs(await this.list(userId, oldest._id)) : [];
  }

  /** Every payment, transfers paired, for the Money module's figures. */
  async listWithPairs(userId: string): Promise<SpendPaymentDto[]> {
    return this.withPairs(await this.list(userId));
  }

  async one(userId: string, id: string): Promise<SpendPaymentDto> {
    return this.byId(userId, id);
  }

  /**
   * LP-587: what a movement was, or which account it touched. `move: null` takes the answer back.
   * A movement is a move or spending, never both, so a move removes a decision.
   */
  async setMove(userId: string, id: string, change: { move?: SpendMoveAnswer | null; accountId?: string }): Promise<SpendPaymentDto> {
    const set = { ...(change.move ? { move: change.move } : {}), ...(change.accountId ? { accountId: change.accountId } : {}) };
    const unset = { ...(change.move === null ? { move: '' as const } : {}), ...(change.move ? { decision: '' as const } : {}) };
    const updated = await this.payments.findOneAndUpdate(this.scoped(userId, { _id: id }), { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true });
    if (!updated) throw new NotFoundException(`Payment ${id} not found`);
    if (change.move) await this.askAgainWhatRepaid(userId, id);
    return this.read(userId, updated);
  }

  /** LP-624: a payment that is gone, or was no spending after all, is paid back by nothing: what came in is asked about again. */
  private async askAgainWhatRepaid(userId: string, paymentId: string): Promise<void> {
    await this.payments.updateMany({ userId, 'move.to': 'repaid', 'move.for.paymentId': paymentId }, { $unset: { move: '' } });
  }

  /** Who has a payment from these days that nobody has explained. Ids only, for the evening reminder. */
  async withUnsorted(since: string): Promise<string[]> {
    return this.payments.distinct('userId', { day: { $gte: since }, status: 'recorded', direction: 'out', decision: { $exists: false }, move: { $exists: false } });
  }

  /** Marks the transfers that look like two halves of one move. Derived, never stored. */
  private async withPairs(payments: SpendPaymentDto[]): Promise<SpendPaymentDto[]> {
    if (!payments.some((payment) => payment.kind === 'transfer' && payment.direction === 'in')) return payments;
    const archive = await this.fx.archive();
    const found = likelyPairs(payments, (day, into) => fxContext(archive, day, into));
    return payments.map((payment) => (found.has(payment.id) ? { ...payment, likelyPair: found.get(payment.id) } : payment));
  }

  async create(userId: string, today: string, dto: CreatePaymentDto): Promise<SpendPaymentDto> {
    const at = dto.at ?? new Date().toISOString();
    const day = dto.day ? toDay(dto.day) : await this.dayFor(userId, at);
    this.assertNotOverRefunded(dto.amountCents, dto.notReallySpentCents);
    const created = await this.payments.create({
      ...dto,
      kind: dto.kind === 'payment' ? undefined : dto.kind,
      userId,
      at,
      day,
      currency: dto.currency ?? 'GEL',
      source: 'manual',
      status: 'recorded',
    });
    this.onNew?.(userId);
    return this.read(userId, created);
  }

  /** Also how an `unparsed` row is completed: supplying an amount records it. */
  async update(userId: string, id: string, dto: UpdatePaymentDto): Promise<SpendPaymentDto> {
    const existing = await this.byId(userId, id);
    const amountCents = dto.amountCents ?? existing.amountCents;
    const notReallySpent = dto.notReallySpentCents ?? existing.notReallySpentCents;
    this.assertNotOverRefunded(amountCents, notReallySpent);

    // The first part takes what the others leave, so only the others can claim more than there is.
    const claimed = (existing.decision?.parts ?? []).slice(1).reduce((sum, part) => sum + (part.amountCents ?? 0), 0);
    if (claimed && claimed >= amountCents - (notReallySpent ?? 0)) throw new BadRequestException('This payment is split for more than the new amount. Change the split first.');

    const patch: Record<string, unknown> = { ...dto };
    if (dto.day) patch['day'] = toDay(dto.day);
    if (dto.amountCents != null && existing.status === 'unparsed') patch['status'] = 'recorded';

    // An empty string means "no card", which is an $unset, not a value — the schema's four-digit
    // match would reject '' and a null would still occupy the field.
    const update: Record<string, unknown> = { $set: patch };
    const unset: Record<string, ''> = {};
    if (dto.cardLast4 === '') {
      delete patch['cardLast4'];
      unset['cardLast4'] = '';
    }
    if (dto.kind === 'payment') {
      delete patch['kind'];
      unset['kind'] = '';
    }
    // What an answer did elsewhere (a pot's money, a debt's payment) was this amount on this day.
    const moved = (key: 'amountCents' | 'currency' | 'day' | 'direction') => dto[key] !== undefined && dto[key] !== existing[key];
    const asksAgain = !!existing.move && (dto.kind === 'payment' || moved('amountCents') || moved('currency') || moved('day') || moved('direction'));
    if (asksAgain) unset['move'] = '';
    if (Object.keys(unset).length) update['$unset'] = unset;

    const updated = await this.payments.findOneAndUpdate(
      this.scoped(userId, { _id: id }),
      update,
      { new: true },
    );
    if (!updated) throw new NotFoundException(`Payment ${id} not found`);
    if (asksAgain) await this.watcher?.undone(userId, id);
    if (updated.direction === 'in' || updated.kind === 'own' || updated.kind === 'exchange') await this.askAgainWhatRepaid(userId, id);
    return this.read(userId, updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    const deleted = await this.payments.findOneAndDelete(this.scoped(userId, { _id: id }));
    if (!deleted) throw new NotFoundException(`Payment ${id} not found`);
    if (deleted.move) await this.watcher?.undone(userId, id);
    await this.askAgainWhatRepaid(userId, id);
    await this.dropReceipt(userId, id);
  }

  /** LP-623: a payment's receipt with its photos, files first. A file that stays is logged by the storage. */
  async dropReceipt(userId: string, paymentId: string): Promise<void> {
    const row = await this.receipts.findOne({ userId, paymentId }).select('photos').lean();
    if (!row) return;
    if (this.storage.configured) await Promise.all(row.photos.map(({ key }) => this.storage.delete(key)));
    await this.receipts.deleteOne({ userId, paymentId });
  }

  /**
   * LP-615: the person's answer for this one payment, whatever is said of its shop. A movement is a
   * move or spending, never both, so the answer removes a move and what it did elsewhere.
   */
  async setDecision(userId: string, id: string, today: string, dto: SetDecisionDto): Promise<SpendPaymentDto> {
    const existing = await this.byId(userId, id);
    if (dto.kind === 'none') {
      const cleared = await this.payments.findOneAndUpdate(this.scoped(userId, { _id: id }), { $unset: { decision: '' } }, { new: true });
      if (!cleared) throw new NotFoundException(`Payment ${id} not found`);
      return this.read(userId, cleared);
    }
    const parts: { categoryId: string; amountCents?: number; projectId?: string }[] = [];
    const { known, projects } = await this.sortingBook(userId);
    for (const [index, part] of (dto.parts ?? []).entries()) {
      if (!part.categoryId && !part.newCategory) throw new BadRequestException('Each part needs a category');
      if (part.categoryId && !known.has(part.categoryId)) throw new NotFoundException('That category is gone');
      if (index && !part.amountCents) throw new BadRequestException('Each part after the first needs an amount');
      const categoryId = part.categoryId ?? (await this.newCategory(userId, part.newCategory as string, part.groupId)).id;
      if (part.projectId && !projects.some((each) => each.id === part.projectId)) throw new NotFoundException('That name is gone');
      if (parts.some((each) => each.categoryId === categoryId && each.projectId === part.projectId)) throw new BadRequestException('Each category can be used once for each person or thing in a split');
      parts.push({ categoryId, ...(index ? { amountCents: part.amountCents } : {}), ...(part.projectId ? { projectId: part.projectId } : {}) });
    }
    if (!parts.length) throw new BadRequestException('Say what it was for');
    const claimed = parts.reduce((sum, part) => sum + (part.amountCents ?? 0), 0);
    if (claimed && claimed >= chargedCents(existing)) throw new BadRequestException('The parts come to more than the payment');

    const updated = await this.payments.findOneAndUpdate(this.scoped(userId, { _id: id }), { $set: { decision: { kind: 'sorted', parts, decidedAt: today } }, $unset: { move: '' } }, { new: true });
    if (!updated) throw new NotFoundException(`Payment ${id} not found`);
    await this.watcher?.undone(userId, id);
    return this.read(userId, updated);
  }

  // ---------------------------------------------------------------- projects (LP-618)

  /** The project of that name, made when there is none. */
  async newProject(userId: string, { name, group, groupId }: { name: string; group?: true; groupId?: string }): Promise<SpendProject> {
    if (group && groupId) throw new BadRequestException('A group cannot go in another.');
    if (groupId) await this.assertNameGroup(userId, groupId);
    const made = await this.projectNamed(userId, name, groupId);
    if (groupId && made.groupId !== groupId) throw new ConflictException(`You already have ${made.name}, in another place. Give this one its own name, or move that one.`);
    if (!group || made.group) return made;
    if (made.groupId) throw new ConflictException(`${made.name} is in a group already. Take it out first.`);
    await this.projects.updateOne({ _id: made.id, userId }, { $set: { group: true } });
    return { ...made, group: true };
  }

  /** LP-626: two levels, never more. */
  async assertNameGroup(userId: string, groupId: string): Promise<void> {
    if (!(await this.projects.exists({ _id: groupId, userId, group: true }))) throw new NotFoundException('That group is gone');
  }

  async projectNamed(userId: string, name: string, groupId?: string): Promise<SpendProject> {
    const clean = categoryName(name);
    if (!clean) throw new BadRequestException('It needs a name');
    if (isMe(clean)) throw new ConflictException(ME_TAKEN);
    const key = clean.toLowerCase();
    const make = () => this.projects.findOneAndUpdate({ userId, key }, { $setOnInsert: { name: clean, ...(groupId ? { groupId } : {}) } }, { upsert: true, new: true }).lean();
    const row = await make().catch((error: { code?: number }) => (error.code === 11000 ? make() : Promise.reject(error)));
    return projectOf(row);
  }

  /** What they picked; undefined when they took their answer back. */
  async pickedProject(userId: string, pick: ProjectPickDto): Promise<ProjectAnswer | undefined> {
    if ([pick.projectId, pick.newProject, pick.none, pick.clear].filter(Boolean).length !== 1) throw new BadRequestException('Say one thing');
    if (pick.clear) return undefined;
    if (pick.none) return { none: true };
    if (pick.newProject) return { projectId: (await this.newProject(userId, { name: pick.newProject, groupId: pick.groupId })).id };
    if (!(await this.projects.exists({ _id: pick.projectId, userId }))) throw new NotFoundException('That name is gone');
    return { projectId: pick.projectId };
  }

  /** The project of this one payment, whatever is said of its shop. All of it, however it is split. */
  async setProject(userId: string, id: string, pick: ProjectPickDto): Promise<SpendPaymentDto> {
    const existing = await this.byId(userId, id);
    const answer = await this.pickedProject(userId, pick);
    const unset = { ...(answer ? {} : { projectAnswer: '' }), ...(existing.decision ? { 'decision.parts.$[].projectId': '' } : {}) };
    const updated = await this.payments.findOneAndUpdate(this.scoped(userId, { _id: id }), { ...(answer ? { $set: { projectAnswer: answer } } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true });
    if (!updated) throw new NotFoundException(`Payment ${id} not found`);
    return this.read(userId, updated);
  }

  // ---------------------------------------------------------------- helpers

  private async byId(userId: string, id: string): Promise<SpendPaymentDto> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Payment ${id} not found`);
    const found = await this.payments.findOne(this.scoped(userId, { _id: id }));
    if (!found) throw new NotFoundException(`Payment ${id} not found`);
    return this.read(userId, found);
  }

  /** One row as the lists show it. */
  private async read(userId: string, row: { toJSON(): unknown }): Promise<SpendPaymentDto> {
    const { decidedBefore: _, ...payment } = row.toJSON() as SpendPaymentDto & { decidedBefore?: unknown };
    return reader(await this.sortingBook(userId), await this.paidBack(userId))(payment);
  }

  private assertNotOverRefunded(amountCents: number, notReallySpentCents?: number): void {
    if (notReallySpentCents != null && notReallySpentCents > amountCents) {
      throw new BadRequestException('More cannot be paid back than was spent');
    }
  }

}

/** A category as everyone reads it. */
export const projectOf = (row: { _id: unknown; name: string; group?: boolean; groupId?: string }): SpendProject => ({
  id: String(row._id), name: row.name, ...(row.group ? { group: true as const } : {}), ...(row.groupId ? { groupId: row.groupId } : {}),
});

export const categoryOf = (row: { _id: unknown; name: string; groupId?: string; projectId?: string; lineIds?: string[] }): SpendCategory => ({
  id: String(row._id), name: row.name, ...(row.groupId ? { groupId: row.groupId } : {}), ...(row.projectId ? { projectId: row.projectId } : {}), ...(row.lineIds?.length ? { lineIds: row.lineIds } : {}),
});

/** What each payment was for, and for which project, as read now. */
function reader(book: SortingBook, paid: PaidBack): (payment: SpendPaymentDto) => SpendPaymentDto {
  const forWhat = projectReader(book.rules, book);
  return (row) => {
    const back = paid.by.get(row.id);
    const payment = back ? { ...row, repaid: back.map(({ currency, ...each }) => ({ ...each, cents: currency === row.currency ? each.cents : toDisplayCents(each.cents, currency, paid.fxOn(each.day, row.currency)).cents })) } : row;
    return forWhat({ ...payment, ...sortedOf(payment, book.rules, book.known) });
  };
}
