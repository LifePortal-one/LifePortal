import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import {
  CATEGORIES_SCHEMA, CATEGORIES_SYSTEM, categoriesPrompt, categoryName, fxContext, lineKind, readCategories, readShops, shopLines, shopSplits, SHOPS_SCHEMA, SHOPS_SYSTEM, SHOPS_TOGETHER, shopsPrompt, sortGroups, spentByCategory, SURE_ENOUGH, isSpending,
  type ShopLine, type SortBill,
} from '@life-portal/shared-domain';
import type { CategoryJoin, FxContext, ShopAnswer, SortAnswerInput, SortGroup, SortingView, SpendCategory, SpendSortModel } from '@life-portal/shared-types';
import { AiCoreService } from '../ai/ai-core';
import { CashflowService } from '../cashflow/cashflow.service';
import { FxService } from '../fx/fx.module';
import { AnthropicGuesser } from '../nutrition/meal-guess';
import type { CategoryDto } from './spending.dto';
import { SpendCategoryRow, SpendPayment, SpendShopRow, SpendSortingRow } from './spending.schemas';
import { categoryOf, SpendingService } from './spending.service';

/** Reading a whole history and deciding on categories is the analysis; one new shop is a small job (owner, 2027-01-01). */
const HISTORY_MODEL: SpendSortModel = 'claude-opus-5-6';
const NEW_SHOP_MODEL: SpendSortModel = 'claude-haiku-5-5';
/** This many shops not looked at yet are a history, not a day's shopping. */
const HISTORY_SHOPS = 20;
/** Requests at the same time, each about `SHOPS_TOGETHER` shops. */
const AT_ONCE = 3;
const ANSWER_MS = 240_000;
const ANSWER_TOKENS = 16_000;
/** Looking again costs real money. */
const AGAIN_PER_DAY = 5;

/**
 * LP-615: categories and shops (spec 066). The AI is asked about shops, not payments: each once, and
 * its guess covers every payment there until the person says otherwise. Each answer is kept as soon as
 * it comes, so a restart only means going on with the shops still without one.
 */
@Injectable()
export class SpendSortingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SpendSortingService.name);
  /** Who is being sorted for now, whether more came meanwhile, and what went wrong last. In memory. */
  private readonly working = new Map<string, { more: boolean }>();
  private readonly problems = new Map<string, string>();

  constructor(
    @InjectModel(SpendCategoryRow.name) private readonly categories: Model<SpendCategoryRow>,
    @InjectModel(SpendShopRow.name) private readonly shops: Model<SpendShopRow>,
    @InjectModel(SpendSortingRow.name) private readonly rows: Model<SpendSortingRow>,
    @InjectModel(SpendPayment.name) private readonly payments: Model<SpendPayment>,
    private readonly spending: SpendingService,
    private readonly cashflow: CashflowService,
    private readonly fx: FxService,
    private readonly ai: AiCoreService,
    private readonly claude: AnthropicGuesser,
  ) {}

  onApplicationBootstrap(): void {
    this.spending.whenNew((userId) => void this.sortNew(userId));
    if (this.claude.available) void this.rows.distinct('userId', { allowedAt: { $exists: true } }).then((people) => people.forEach((userId) => void this.sortNew(userId))).catch(() => undefined);
  }

  get available(): boolean {
    return this.claude.available;
  }

  async allowed(userId: string): Promise<boolean> {
    return !!(await this.rows.exists({ userId, allowedAt: { $exists: true } }));
  }

  isWorking(userId: string): boolean {
    return this.working.has(userId);
  }

  problem(userId: string): string | undefined {
    return this.problems.get(userId);
  }

  // ------------------------------------------------------------------ the view

  async view(userId: string, today: string): Promise<SortingView> {
    // Before anything is read: "not working" must never come with a list from before it finished.
    const working = this.working.has(userId);
    const [payments, book, row, display, archive] = await Promise.all([this.spending.listWithPairs(userId), this.spending.sortingBook(userId), this.rows.findOne({ userId }).lean(), this.fx.displayFor(userId, today), this.fx.archive()]);
    const into = (day: string) => fxContext(archive, day, display.currency);
    const groups = sortGroups(payments, book.rules, book.known, into);
    const spent = spentByCategory(payments.filter(isSpending), into);
    const sure = (group: SortGroup) => !!group.guess?.categoryId && group.guess.confidence >= SURE_ENOUGH;
    const shops = groups.filter((group) => group.kind === 'shop');
    const problem = this.problems.get(userId);
    return {
      available: this.claude.available,
      allowed: !!row?.allowedAt,
      working,
      ...(problem && !working ? { problem } : {}),
      looked: shops.filter((group) => group.guess || group.answer).length,
      shops: shops.length,
      currency: display.currency,
      categories: book.categories.map((category) => ({ ...category, count: 0, cents: 0, ...spent.get(category.id) })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name)),
      joins: openJoins(row?.joins, book.categories),
      splits: shopSplits(payments, book.known),
      // One the AI is about to look at is not asked about yet.
      questions: groups.filter((group) => !group.answer && !sure(group) && !(working && group.kind === 'shop' && !group.guess)),
      sure: groups.filter((group) => !group.answer && sure(group)),
      answered: groups.filter((group) => group.answer).sort((a, b) => b.last.localeCompare(a.last)),
    };
  }

  // ------------------------------------------------------------------ what the person says

  async allow(userId: string, today: string, allowed: boolean): Promise<SortingView> {
    await this.rows.updateOne({ userId }, allowed ? { $set: { allowedAt: new Date() } } : { $unset: { allowedAt: '', joins: '' } }, { upsert: true });
    if (allowed) await this.sortNew(userId);
    else this.problems.delete(userId);
    return this.view(userId, today);
  }

  async again(userId: string, today: string): Promise<SortingView> {
    if (!(await this.allowed(userId))) throw new ForbiddenException('Let the AI sort your payments first.');
    if (this.working.has(userId)) return this.view(userId, today);
    await this.ai.grantSpending(today, HISTORY_MODEL);
    const row = await this.rows.findOne({ userId }).lean();
    if (row?.runsDay === today && (row.runs ?? 0) >= AGAIN_PER_DAY) throw new HttpException('That is enough for one day. Try again tomorrow.', HttpStatus.TOO_MANY_REQUESTS);
    await this.rows.updateOne({ userId }, { $set: { runsDay: today, runs: row?.runsDay === today ? (row.runs ?? 0) + 1 : 1 } });
    this.start(userId, true);
    return this.view(userId, today);
  }

  /** Many shops at once. Each answer covers every payment there, past and to come. */
  async answer(userId: string, today: string, answers: readonly SortAnswerInput[]): Promise<SortingView> {
    const { known } = await this.spending.sortingBook(userId);
    const made = new Map<string, string>();
    const writes: { key: string; answer?: ShopAnswer }[] = [];
    for (const each of answers) {
      const said = [each.categoryId, each.newCategory, each.differs, each.notSpending, each.clear].filter(Boolean).length;
      if (said !== 1) throw new BadRequestException('Say one thing for each shop');
      if (each.categoryId && !known.has(each.categoryId)) throw new NotFoundException('That category is gone');
      if (each.clear) {
        writes.push({ key: each.key });
        continue;
      }
      let { categoryId } = each;
      if (each.newCategory) {
        const name = categoryName(each.newCategory).toLowerCase();
        categoryId = made.get(name) ?? (await this.spending.newCategory(userId, each.newCategory, each.groupId)).id;
        made.set(name, categoryId);
      }
      // Transfers alike only in their amount: the next one may be for something else.
      const through = each.key.startsWith('sum:') ? await this.newest(userId, each.key, today) : undefined;
      writes.push({ key: each.key, answer: { ...(categoryId ? { categoryId } : {}), ...(each.differs ? { differs: true as const } : {}), ...(each.notSpending ? { notSpending: true as const } : {}), ...(through ? { through } : {}) } });
    }
    if (writes.length) {
      await this.shops.bulkWrite(writes.map(({ key, answer }) => ({ updateOne: { filter: { userId, key }, update: answer ? { $set: { answer } } : { $unset: { answer: '' } }, upsert: true } })));
    }
    return this.view(userId, today);
  }

  /** The newest day of transfers of this amount: a bank may date one tomorrow. */
  private async newest(userId: string, key: string, today: string): Promise<string> {
    const [, currency, cents] = key.split(':');
    const row = await this.payments.findOne({ userId, currency, amountCents: Number(cents) || 0, kind: 'transfer', direction: 'out' }).sort({ day: -1 }).select('day').lean();
    return row && row.day > today ? row.day : today;
  }

  async answerJoin(userId: string, today: string, of: readonly string[], join: boolean, group?: boolean): Promise<SortingView> {
    const row = await this.rows.findOne({ userId }).lean();
    const same = (each: CategoryJoin) => !!each.group === !!group && of.length > 0 && of.every((id) => each.of.includes(id));
    const asked = row?.joins?.find(same);
    if (!asked) throw new NotFoundException('That question is gone');
    if (join && asked.group) {
      const into = await this.spending.categoryNamed(userId, asked.name);
      for (const id of of) if (id !== into.id) await this.changeCategory(userId, id, { groupId: into.id });
    } else if (join) {
      const { known, categories } = await this.spending.sortingBook(userId);
      const ids = asked.of.filter((id) => known.has(id));
      const wanted = asked.name.toLowerCase();
      // One already called that stays, even when it was not among them.
      const into = categories.find((each) => each.name.toLowerCase() === wanted)?.id ?? ids[0];
      if (into) {
        for (const id of ids) if (id !== into) await this.move(userId, id, into);
        await this.categories.updateOne({ _id: into, userId }, { $set: { name: asked.name, key: wanted } });
      }
    }
    await this.rows.updateOne({ userId }, { $set: { joins: (row?.joins ?? []).filter((each) => !same(each)) } });
    return this.view(userId, today);
  }

  // ------------------------------------------------------------------ categories

  async addCategory(userId: string, dto: CategoryDto): Promise<SpendCategory> {
    return this.spending.newCategory(userId, dto.name ?? '', dto.groupId ?? undefined, await this.ownLines(userId, dto.lineIds));
  }

  async changeCategory(userId: string, id: string, dto: CategoryDto): Promise<SpendCategory> {
    const name = dto.name === undefined ? undefined : categoryName(dto.name);
    if (name === '') throw new BadRequestException('A category needs a name');
    if (name && (await this.categories.exists({ userId, key: name.toLowerCase(), _id: { $ne: mine(id) } }))) throw new ConflictException('You have a category with that name. Join them instead.');
    const lineIds = await this.ownLines(userId, dto.lineIds);
    if (dto.groupId) {
      if (dto.groupId === id) throw new BadRequestException('A category cannot be inside itself');
      await this.spending.assertGroup(userId, dto.groupId);
      if (await this.categories.exists({ userId, groupId: id })) throw new BadRequestException('It holds other categories, so it cannot go in a group. Take them out first.');
    }
    const row = await this.categories.findOneAndUpdate({ _id: mine(id), userId }, { $set: { ...(name ? { name, key: name.toLowerCase() } : {}), ...(lineIds ? { lineIds } : {}), ...(dto.groupId ? { groupId: dto.groupId } : {}) }, ...(dto.groupId === null ? { $unset: { groupId: '' } } : {}) }, { new: true }).lean();
    if (!row) throw new NotFoundException('That category is gone');
    return categoryOf(row);
  }

  async removeCategory(userId: string, id: string, into?: string): Promise<{ deleted: true }> {
    const { known } = await this.spending.sortingBook(userId);
    if (!known.has(id) || (into && !known.has(into)) || into === id) throw new NotFoundException('That category is gone');
    if (into) {
      await this.move(userId, id, into);
      return { deleted: true };
    }
    const used = (await this.payments.exists({ userId, 'decision.parts.categoryId': id })) ?? (await this.shops.exists({ userId, 'answer.categoryId': id }));
    if (used) throw new ConflictException('Choose the category its payments go to.');
    await this.shops.updateMany({ userId, 'guess.categoryId': id }, { $unset: { guess: '' } });
    // What was inside it stands alone.
    await this.categories.updateMany({ userId, groupId: id }, { $unset: { groupId: '' } });
    await this.categories.deleteOne({ _id: id, userId });
    return { deleted: true };
  }

  private async ownLines(userId: string, lineIds: string[] | undefined): Promise<string[] | undefined> {
    if (!lineIds) return undefined;
    const own = new Set((await this.cashflow.listExpenses(userId)).map((line) => line.id));
    if (lineIds.some((id) => !own.has(id))) throw new NotFoundException('That bill is gone');
    return lineIds;
  }

  /** Everything in one category becomes the other's; then it is gone. Safe to run again. */
  private async move(userId: string, from: string, into: string): Promise<void> {
    for (const row of await this.payments.find({ userId, 'decision.parts.categoryId': from }).select('decision').lean()) {
      const parts: { categoryId: string; amountCents?: number }[] = [];
      for (const part of row.decision?.parts ?? []) {
        const categoryId = part.categoryId === from ? into : part.categoryId;
        const before = parts.find((each) => each.categoryId === categoryId);
        if (!before) parts.push({ categoryId, ...(part.amountCents ? { amountCents: part.amountCents } : {}) });
        // The first part is what the others leave, so it grows by itself.
        else if (before.amountCents) before.amountCents += part.amountCents ?? 0;
      }
      await this.payments.updateOne({ _id: row._id, userId }, { $set: { 'decision.parts': parts } });
    }
    for (const field of ['answer.categoryId', 'guess.categoryId', 'guess.otherId']) await this.shops.updateMany({ userId, [field]: from }, { $set: { [field]: into } });
    const target = await this.categories.findOne({ _id: into, userId }).select('groupId').lean();
    // What was inside goes along: into it, or into its group when it has one.
    const group = target?.groupId && target.groupId !== from ? target.groupId : into;
    if (target?.groupId === from) await this.categories.updateOne({ _id: into, userId }, { $unset: { groupId: '' } });
    await this.categories.updateMany({ userId, groupId: from, _id: { $ne: into } }, { $set: { groupId: group } });
    const gone = await this.categories.findOneAndDelete({ _id: from, userId }).lean();
    if (gone?.lineIds?.length) await this.categories.updateOne({ _id: into, userId }, { $addToSet: { lineIds: { $each: gone.lineIds } } });
  }

  // ------------------------------------------------------------------ the AI

  /** Sorts the shops nobody has looked at, when the person allowed it. Never throws: no one waits for it. */
  async sortNew(userId: string): Promise<void> {
    try {
      if (!this.claude.available || !(await this.allowed(userId))) return;
      const now = this.working.get(userId);
      if (now) now.more = true;
      else this.start(userId, false);
    } catch (error) {
      this.logger.warn(`Shops were not sorted: ${said(error)}`);
    }
  }

  private start(userId: string, again: boolean): void {
    const state = { more: false };
    this.working.set(userId, state);
    this.problems.delete(userId);
    void (async () => {
      try {
        await this.work(userId, again);
        while (state.more) {
          state.more = false;
          await this.work(userId, false);
        }
      } catch (error) {
        this.problems.set(userId, error instanceof HttpException ? error.message : 'The AI could not be reached. Try again in a while.');
        this.logger.warn(`Sorting stopped: ${said(error)}`);
      } finally {
        this.working.delete(userId);
      }
    })();
  }

  private async work(userId: string, again: boolean): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const [payments, book, expenses, { currency }, archive] = await Promise.all([this.spending.list(userId), this.spending.sortingBook(userId), this.cashflow.listExpenses(userId), this.fx.displayFor(userId, today), this.fx.archive()]);
    const into = (day: string): FxContext => fxContext(archive, day, currency);
    const all = shopLines(payments, book.rules, into);
    // Asked again: what it was not sure of, and where nobody has answered since.
    const asked = all.filter((shop) => {
      const rule = book.rules.get(shop.key);
      if (rule?.answer && !rule.answer.differs) return false;
      return !rule?.guess || (again && rule.guess.confidence < SURE_ENOUGH);
    });
    if (!asked.length) return;
    const bills: SortBill[] = expenses.filter((line) => line.active && lineKind(line) === 'bill').map((line) => ({ id: line.id, label: line.label }));
    const history = again || asked.length >= HISTORY_SHOPS || !book.categories.length;
    const model = await this.ai.grantSpending(today, history ? HISTORY_MODEL : NEW_SHOP_MODEL);
    const ask = async (name: string, system: string, prompt: string, schema: object) => {
      const { json, usage } = await this.claude.ask(model, [], { name, timeoutMs: ANSWER_MS, maxTokens: ANSWER_TOKENS, system, prompt, schema: schema as Record<string, unknown> });
      void this.ai.recordDaily(today, model, 'spending', usage);
      return json;
    };

    let { categories } = book;
    if (history) {
      const read = readCategories(await ask('categories', CATEGORIES_SYSTEM, categoriesPrompt(all, categories, bills), CATEGORIES_SCHEMA), categories, bills);
      if (!read) throw new Error('No usable categories');
      const made = new Map(categories.map((category) => [category.name.toLowerCase(), category.id]));
      // Groups come first, so what goes in them finds them.
      for (const { name, lineId, group } of read.add) made.set(name.toLowerCase(), (await this.spending.categoryNamed(userId, name, lineId ? [lineId] : undefined, group && made.get(group.toLowerCase()))).id);
      await this.rows.updateOne({ userId }, { $set: { joins: read.joins } });
      ({ categories } = await this.spending.sortingBook(userId));
    }

    const queue = Array.from({ length: Math.ceil(asked.length / SHOPS_TOGETHER) }, (_, index) => asked.slice(index * SHOPS_TOGETHER, (index + 1) * SHOPS_TOGETHER));
    const sort = async (shops: ShopLine[]) => {
      const guesses = readShops(await ask('shops', SHOPS_SYSTEM, shopsPrompt(shops, all, categories, bills), SHOPS_SCHEMA), shops, categories);
      if (!guesses) throw new Error('No usable answer');
      // Taken back meanwhile: nothing more is kept.
      if (!(await this.allowed(userId))) return;
      await this.shops.bulkWrite([...guesses].map(([key, guess]) => ({ updateOne: { filter: { userId, key }, update: { $set: { guess } }, upsert: true } })));
    };
    const failed: unknown[] = [];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let shops = queue.shift(); shops && !failed.length; shops = queue.shift()) {
          const mineNow = shops;
          // One more try: a single answer may be cut off or unreadable.
          await sort(mineNow).catch(() => sort(mineNow)).catch((error) => failed.push(error));
        }
      }),
    );
    if (failed.length) throw failed[0];
  }
}

/** Joins whose categories are all still there. */
function openJoins(joins: readonly CategoryJoin[] | undefined, categories: readonly SpendCategory[]): CategoryJoin[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const holds = new Set(categories.map((category) => category.groupId));
  return (joins ?? []).flatMap((join) => {
    if (!join.group) {
      const of = join.of.filter((id) => byId.has(id));
      return of.length > 1 ? [{ name: join.name, of }] : [];
    }
    // Moved by hand meanwhile, or the group became a part of another: nothing left to ask.
    const group = categories.find((category) => category.name.toLowerCase() === join.name.toLowerCase());
    const of = join.of.filter((id) => byId.has(id) && !byId.get(id)?.groupId && !holds.has(id) && id !== group?.id);
    return of.length && !group?.groupId ? [{ name: join.name, of, group: true as const }] : [];
  });
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

function mine(id: string): string {
  if (!isValidObjectId(id)) throw new NotFoundException('That category is gone');
  return id;
}
