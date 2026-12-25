import { Inject, Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { anthropicSdk } from './anthropic-sdk';
import type { AiEffort, MealGuessModel, MealGuessProvider } from '@life-portal/shared-types';
import { aiCallCostMicros, meteredTokens } from '@life-portal/shared-domain';
import { CONFIG, type AppConfig } from '../config/configuration';

/**
 * LP-54: one chat turn with tools, the same for both providers. The model may call tools for a
 * few rounds; each call is run by `execute` (which never throws: it answers an error as text)
 * and the final text comes back with what the whole turn cost.
 */
export interface ChatTool {
  name: string;
  description: string;
  /** A strict JSON schema: every property required, no extra ones (OpenAI's rule; Claude accepts it). */
  parameters: Record<string, unknown>;
  /**
   * LP-120: false for a large nested schema. Anthropic compiles every strict tool into one grammar
   * and refuses a request whose grammar is too large ("The compiled grammar is too large"), which
   * the two plan proposals made it. Their input is checked by the service either way.
   */
  strict?: false;
}

export interface ChatTurn {
  /** Fixed instructions, the same for every person and turn (cached where the provider can). */
  system: string;
  /** This person's context for this turn: today, targets, memories. */
  context: string;
  /** `images` (LP-83; several since LP-499): JPEGs, base64, sent with that one message only. */
  history: { role: 'user' | 'assistant'; text: string; images?: string[] }[];
  tools: ChatTool[];
  maxReplyTokens: number;
  /** The tier's chat effort (spec 053). */
  effort: AiEffort;
  /**
   * The most web searches this turn may make (the tier's `webSearchesPerMessage`); 0 or unset
   * sends no search tool. The provider runs them; the model writes the queries.
   */
  webSearches?: number;
  /**
   * LP-516: a tool that ends the turn. When the model calls it nothing else of that round runs, no
   * answer is written, and the result says `ended`: someone else answers.
   */
  endsTurn?: string;
}

/** A page an answer drew on, shown under it. */
export interface ChatSource {
  url: string;
  title: string;
}

export interface ChatTurnResult {
  text: string;
  /** `meteredTokens` (spec 058): the tokens weighted by price, which the monthly meter counts. */
  usage: { inputTokens: number; outputTokens: number; costMicros: number; meteredTokens?: number };
  refused?: true;
  /** The model called the turn's `endsTurn` tool: there is no answer here. */
  ended?: true;
  /** Pages the answer cited, in order, each once. */
  sources?: ChatSource[];
  /** Web searches run, counted in `costMicros` already. */
  searches?: number;
}

/** Both providers charge $10 per 1,000 searches, on top of the tokens the results add. */
export const WEB_SEARCH_MICROS = 10_000;
/**
 * LP-309: Anthropic refuses a request with more strict tools than this ("Too many strict tools"),
 * and the coach's 21st (LP-306) failed every turn with a 400. Past it, a tool goes without strict:
 * every input is checked by the service either way.
 */
export const ANTHROPIC_STRICT_TOOLS = 20;
/** A paused server-side turn is resumed at most this many times. */
const PAUSE_RESUMES = 3;

/** A cited block shorter than this is never taken for a copied passage ("About 26 g" stays). */
const COPIED_PASSAGE_MIN = 40;
const newlines = (whitespace: string) => whitespace.split('\n').length - 1;
const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** Words a sentence leads into a quotation with ("WHO recommends that …"): the block after them is part of it. */
const LEAD_IN = /\b(?:that|the|a|an|to|of|and|or|but|is|are|was|were|be|as|by|from|with|for|in|on|at|than|says|said|states|recommends|advises|suggests|notes|reports|writes)$/i;

/**
 * LP-319: the answer's text blocks, joined. A cited block whose text is the source's own passage
 * (it appears verbatim in one of its citations' `cited_text`) is left out when it stands as a
 * sentence of its own after the coach's: the model sometimes pastes the passage after its own
 * sentence, which read as one glued-on sentence. The page is still listed under the answer.
 * A copied block the coach's sentence leads into ("According to the WHO, …", "says: …",
 * "recommends that …") is part of that sentence and stays, and so does a copied block that opens
 * the answer, and so does one the sentence before announces ("Here is what the WHO says."). The
 * line breaks around a left-out block are kept, so lists and headings stay Markdown, and a line
 * ended by a break (a heading, a list item) never gets a full stop. A copied block the coach's next
 * block carries on (". Aim lower", ", which is …") is the sentence's subject and stays. The answer
 * is never left empty.
 */
export function anthropicAnswerText(content: readonly { type: string; text?: string; citations?: readonly { type: string; cited_text?: string }[] | null }[]): string {
  const blocks = content.filter((block): block is { type: string; text: string; citations?: readonly { type: string; cited_text?: string }[] | null } => block.type === 'text' && typeof block.text === 'string');
  let out = '';
  // The whitespace around blocks left out so far: the break that replaces them.
  let gap: string | undefined;
  blocks.forEach((block, index) => {
    const own = squash(block.text.replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, ''));
    const copied = own.length >= COPIED_PASSAGE_MIN && (block.citations ?? []).some((citation) => typeof citation.cited_text === 'string' && squash(citation.cited_text).includes(own));
    const before = out.trimEnd();
    if (copied && before) {
      const trailing = gap ?? out.slice(before.length);
      const lineEnded = /\n/.test(trailing);
      // "Here is what the WHO says." announces the passage: it is the fact, so it stays.
      const announced = /\b(?:says|said|states|recommends|advises|suggests|notes|reports|writes)[.:]$/i.test(before);
      // The coach's next block carries on this one's sentence on the same line (". Aim lower",
      // ", which is …", " (about 50 g)"): the passage is its subject, so it stays.
      const next = blocks.slice(index + 1).find((later) => later.text.trim())?.text ?? '';
      const continued = /^[ \t]*(?:[.,;:)\]…—–(]|\p{Ll})/u.test(next);
      // A heading or a list line ended by a line break counts as finished: never a full stop on it.
      const ended = lineEnded || /[.!?…]["”’)]*$/u.test(before);
      // No end mark, but the passage starts a new sentence on the same line: the reported glued-on case.
      const unended = !ended && /[\p{L}\p{N})]$/u.test(before) && !LEAD_IN.test(before) && /^["“'‘\s]*\p{Lu}/u.test(block.text);
      if (!announced && !continued && (ended || unended)) {
        out = unended ? `${before}.` : before;
        gap = trailing + (block.text.match(/^\s*/)?.[0] ?? '') + (block.text.match(/\s*$/)?.[0] ?? '');
        return;
      }
    }
    if (gap !== undefined) {
      // A blank block between left-out passages belongs to the gap, so the next one is judged the same way.
      if (!block.text.trim()) {
        gap += block.text;
        return;
      }
      // Keep the widest line break that was around what was left out, else one space.
      const breaks = Math.max(newlines(gap), newlines(block.text.match(/^\s*/)?.[0] ?? ''));
      out += `${breaks ? '\n'.repeat(Math.min(breaks, 2)) : ' '}${block.text.trimStart()}`;
      gap = undefined;
    } else out += block.text;
  });
  const answer = out.trim();
  return answer || blocks.map((block) => block.text).join('').trim();
}

/** Only http(s) links, each once, at most 8, with a title (the host when there is none). */
export function chatSources(found: { url?: string | null; title?: string | null }[]): ChatSource[] | undefined {
  const out: ChatSource[] = [];
  for (const each of found) {
    if (!each.url || out.length >= 8 || out.some((source) => source.url === each.url)) continue;
    let host: string;
    try {
      const url = new URL(each.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      host = url.hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    out.push({ url: each.url.slice(0, 2000), title: (each.title?.trim() || host).slice(0, 200) });
  }
  return out.length ? out : undefined;
}

export type ToolExecutor = (name: string, input: unknown) => Promise<string>;

export interface ChatProvider {
  provider: MealGuessProvider;
  available: boolean;
  turn(model: MealGuessModel, turn: ChatTurn, execute: ToolExecutor): Promise<ChatTurnResult>;
}

/** At most this many rounds of tool calls; on the last the tools stay defined but may not be used. */
/** LP-120: a plan is looked up, then proposed; five rounds ran out before the card was made. */
export const CHAT_TOOL_ROUNDS = 8;

const parseArgs = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

/**
 * Spec 058: the messages with a cache breakpoint on the newest one, when it is the person's turn
 * (their message or the tool results). Everything up to it is then read from the cache in the next
 * round. A copy: the stored history is never changed. An assistant turn (a paused search) is left
 * alone, since server-tool blocks take no breakpoint.
 */
export function withCacheBreakpoint(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') return messages;
  const blocks: Anthropic.ContentBlockParam[] = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content];
  const end = blocks[blocks.length - 1];
  if (!end) return messages;
  blocks[blocks.length - 1] = { ...end, cache_control: { type: 'ephemeral' } } as Anthropic.ContentBlockParam;
  return [...messages.slice(0, -1), { role: 'user', content: blocks }];
}

@Injectable()
export class AnthropicChat implements ChatProvider {
  readonly provider = 'anthropic' as const;
  private client?: Anthropic;
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}
  get available() {
    return !!this.config.anthropicApiKey || this.config.anthropicFederation;
  }

  async turn(model: MealGuessModel, turn: ChatTurn, execute: ToolExecutor): Promise<ChatTurnResult> {
    this.client ??= new (anthropicSdk())({ ...(this.config.anthropicApiKey ? { apiKey: this.config.anthropicApiKey } : {}), timeout: 60_000, maxRetries: 1 });
    let strictLeft = ANTHROPIC_STRICT_TOOLS;
    const tools: Anthropic.ToolUnion[] = turn.tools.map((tool) => {
      const strict = (tool.strict ?? true) && strictLeft > 0;
      if (strict) strictLeft -= 1;
      return { name: tool.name, description: tool.description, input_schema: tool.parameters as Anthropic.Tool.InputSchema, strict };
    });
    // Run by Anthropic, not by `execute`; capped per turn.
    if (turn.webSearches) tools.push({ type: 'web_search_20260318', name: 'web_search', max_uses: turn.webSearches });
    const messages: Anthropic.MessageParam[] = turn.history.map((entry) =>
      entry.images?.length && entry.role === 'user'
        ? { role: 'user', content: [...entry.images.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data } })), { type: 'text', text: entry.text }] }
        : { role: entry.role, content: entry.text },
    );
    const usage = { inputTokens: 0, outputTokens: 0, costMicros: 0, meteredTokens: 0 };
    // LP-126: priced by kind (the fixed brief is cached); `inputTokens` stays every input token.
    const kinds = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    let searches = 0;
    let resumes = 0;
    // The search's filtering runs in a container; a resumed turn must keep the same one.
    let container: string | undefined;
    const cited: { url?: string | null; title?: string | null }[] = [];
    const done = (text: string) => ({ text, usage, ...(searches ? { searches } : {}), ...(chatSources(cited) ? { sources: chatSources(cited) } : {}) });
    let schemaRetried = false;
    try {
      for (let round = 0; ; round += 1) {
        const last = round >= CHAT_TOOL_ROUNDS;
        const response = await this.client.messages.create({
          ...(container ? { container } : {}),
          model: model.id,
          // LP-120: room for a plan card's tool call (the answer itself is kept short by the brief).
          max_tokens: turn.maxReplyTokens + 3000,
          output_config: { effort: turn.effort },
          // The fixed part first and cached; the person's context after the breakpoint.
          system: [
            { type: 'text', text: turn.system, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: turn.context },
          ],
          // A history with tool calls must keep the tools defined; the last round only forbids using them.
          // No tools at all (a summary) sends none.
          ...(tools.length ? { tools, ...(last ? { tool_choice: { type: 'none' as const } } : {}) } : {}),
          // Spec 058: the conversation so far is cached too, so each tool round re-reads it at the
          // cache price instead of in full.
          messages: withCacheBreakpoint(messages),
        });
        kinds.inputTokens += response.usage.input_tokens;
        kinds.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;
        kinds.cacheWriteTokens += response.usage.cache_creation_input_tokens ?? 0;
        kinds.outputTokens += response.usage.output_tokens;
        usage.inputTokens = kinds.inputTokens + kinds.cacheReadTokens + kinds.cacheWriteTokens;
        usage.outputTokens = kinds.outputTokens;
        searches += response.usage.server_tool_use?.web_search_requests ?? 0;
        usage.costMicros = aiCallCostMicros(model, kinds) + searches * WEB_SEARCH_MICROS;
        usage.meteredTokens = meteredTokens(model, kinds);
        if (response.container?.id) container = response.container.id;
        if (response.stop_reason === 'refusal') return { text: '', usage, refused: true };
        // LP-492: with a 5.6 model a strict tool call that never matched its schema stops here, half
        // written: nothing of it runs and the same request goes again, once.
        if ((response.stop_reason as string) === 'schema_enforcement_failed' && !schemaRetried) {
          schemaRetried = true;
          continue;
        }
        for (const block of response.content) {
          if (block.type !== 'text') continue;
          for (const citation of block.citations ?? []) if (citation.type === 'web_search_result_location') cited.push(citation);
        }
        // A long server-side search pauses: send it back unchanged and the server carries on.
        if (response.stop_reason === 'pause_turn' && resumes < PAUSE_RESUMES) {
          resumes += 1;
          messages.push({ role: 'assistant', content: response.content });
          continue;
        }
        const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use');
        const text = anthropicAnswerText(response.content);
        if (response.stop_reason !== 'tool_use' || calls.length === 0) return done(text);
        if (turn.endsTurn && calls.some((call) => call.name === turn.endsTurn)) return { ...done(''), ended: true };
        messages.push({ role: 'assistant', content: response.content });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const call of calls) results.push({ type: 'tool_result', tool_use_id: call.id, content: await execute(call.name, call.input) });
        messages.push({ role: 'user', content: results });
      }
    } catch (error) {
      if (error instanceof anthropicSdk().RateLimitError) throw new Error('Anthropic is rate-limiting us. Try again in a minute.');
      if (error instanceof anthropicSdk().AuthenticationError) throw new Error('Anthropic refused the credentials.');
      if (error instanceof anthropicSdk().APIError) {
        // The detail is for whoever runs the server; the person sees the short form.
        new Logger('AnthropicChat').warn(`Anthropic ${error.status}: ${error.message.slice(0, 300)}`);
        throw new Error(`Anthropic answered ${error.status ?? 'with an error'}.`);
      }
      throw error instanceof Error ? error : new Error('Anthropic could not be reached.');
    }
  }
}

interface OpenAiItem {
  type?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type?: string; text?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
}

/** OpenAI's Responses API by HTTP; nothing stored there (`store: false`). */
@Injectable()
export class OpenAiChat implements ChatProvider {
  readonly provider = 'openai' as const;
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}
  get available() {
    return !!this.config.openaiApiKey;
  }

  async turn(model: MealGuessModel, turn: ChatTurn, execute: ToolExecutor): Promise<ChatTurnResult> {
    const tools: Record<string, unknown>[] = turn.tools.map((tool) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters, strict: tool.strict ?? true }));
    // Run by OpenAI; `max_tool_calls` caps built-in tool calls, which is only this one.
    if (turn.webSearches) tools.push({ type: 'web_search' });
    let searches = 0;
    const cited: { url?: string; title?: string }[] = [];
    const input: unknown[] = [
      { role: 'developer', content: turn.context },
      ...turn.history.map((entry) =>
        entry.images?.length && entry.role === 'user'
          ? { role: 'user', content: [{ type: 'input_text', text: entry.text }, ...entry.images.map((data) => ({ type: 'input_image', image_url: `data:image/jpeg;base64,${data}`, detail: 'auto' }))] }
          : { role: entry.role, content: entry.text },
      ),
    ];
    const usage = { inputTokens: 0, outputTokens: 0, costMicros: 0, meteredTokens: 0 };
    const openai = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    for (let round = 0; ; round += 1) {
      const last = round >= CHAT_TOOL_ROUNDS;
      let response: Response;
      try {
        response = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { authorization: `Bearer ${this.config.openaiApiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: model.id,
            instructions: turn.system,
            input,
            ...(tools.length ? { tools, ...(last ? { tool_choice: 'none' } : {}) } : {}),
            ...(turn.webSearches ? { max_tool_calls: turn.webSearches } : {}),
            reasoning: { effort: turn.effort },
            // Reasoning is passed back between tool rounds without storing anything at OpenAI.
            include: ['reasoning.encrypted_content'],
            max_output_tokens: turn.maxReplyTokens + 3000,
            store: false,
          }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new Error('OpenAI could not be reached.');
      }
      const body = (await response.json().catch(() => ({}))) as {
        output?: OpenAiItem[];
        usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } };
        error?: { message?: string };
      };
      if (response.status === 429) throw new Error('OpenAI is rate-limiting us, or the account has no credit left.');
      if (!response.ok) {
        new Logger('OpenAiChat').warn(`OpenAI ${response.status}: ${(body.error?.message ?? '').slice(0, 300)}`);
        throw new Error(`OpenAI answered ${response.status}.`);
      }
      // OpenAI counts cached input inside `input_tokens`; it is priced at the cached rate (LP-126).
      const cached = body.usage?.input_tokens_details?.cached_tokens ?? 0;
      const written = body.usage?.input_tokens_details?.cache_write_tokens ?? 0;
      openai.inputTokens += Math.max(0, (body.usage?.input_tokens ?? 0) - cached - written);
      openai.cacheReadTokens += cached;
      openai.cacheWriteTokens += written;
      openai.outputTokens += body.usage?.output_tokens ?? 0;
      usage.inputTokens = openai.inputTokens + openai.cacheReadTokens + openai.cacheWriteTokens;
      usage.outputTokens = openai.outputTokens;
      const output = body.output ?? [];
      searches += output.filter((item) => item.type === 'web_search_call').length;
      usage.costMicros = aiCallCostMicros(model, openai) + searches * WEB_SEARCH_MICROS;
      usage.meteredTokens = meteredTokens(model, openai);
      const parts = output.flatMap((item) => (item.type === 'message' ? (item.content ?? []) : []));
      if (parts.some((part) => part.type === 'refusal')) return { text: '', usage, refused: true };
      for (const part of parts) for (const note of part.annotations ?? []) if (note.type === 'url_citation') cited.push(note);
      const calls = output.filter((item) => item.type === 'function_call');
      const text = parts.filter((part) => part.type === 'output_text').map((part) => part.text ?? '').join('').trim();
      if (calls.length === 0) {
        const sources = chatSources(cited);
        return { text, usage, ...(searches ? { searches } : {}), ...(sources ? { sources } : {}) };
      }
      if (turn.endsTurn && calls.some((call) => call.name === turn.endsTurn)) return { text: '', usage, ...(searches ? { searches } : {}), ended: true };
      input.push(...output);
      for (const call of calls) input.push({ type: 'function_call_output', call_id: call.call_id, output: await execute(call.name ?? '', parseArgs(call.arguments ?? '{}')) });
    }
  }
}
