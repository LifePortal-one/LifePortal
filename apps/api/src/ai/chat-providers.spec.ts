import Anthropic from '@anthropic-ai/sdk';
import { MEAL_GUESS_MODELS } from '@life-portal/shared-types';
import type { AppConfig } from '../config/configuration';
import { ANTHROPIC_STRICT_TOOLS, AnthropicChat, anthropicAnswerText, CHAT_TOOL_ROUNDS, chatSources, OpenAiChat, WEB_SEARCH_MICROS, withCacheBreakpoint, type ChatTurn } from './chat-providers';

const haiku = MEAL_GUESS_MODELS.find((model) => model.id === 'claude-haiku-5-5')!;
const luna = MEAL_GUESS_MODELS.find((model) => model.id === 'gpt-6-luna')!;
const turn: ChatTurn = {
  system: 'fixed',
  context: 'today',
  history: [{ role: 'user', text: 'How much protein today?' }],
  tools: [
    { name: 'get_day', description: 'd', parameters: { type: 'object', properties: { day: { type: 'string' } }, required: ['day'], additionalProperties: false } },
    // LP-120: a large nested tool is sent without strict, or Anthropic's grammar gets too large.
    { name: 'propose_workout_plan', description: 'p', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }, strict: false },
  ],
  maxReplyTokens: 400,
  effort: 'low',
};

describe('the AI coach’s providers (LP-54)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('Anthropic: runs a tool, sends its result back, caches the fixed part and sums the cost', async () => {
    const requests: Anthropic.MessageCreateParams[] = [];
    const answers = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'get_day', input: { day: '2026-12-01' } }], usage: { input_tokens: 1000, output_tokens: 40 } },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: '92 g so far.' }], usage: { input_tokens: 1100, output_tokens: 20, cache_read_input_tokens: 500 } },
    ];
    jest.spyOn(Anthropic.Messages.prototype, 'create').mockImplementation(((params: Anthropic.MessageCreateParams) => {
      requests.push(structuredClone(params));
      return Promise.resolve(answers.shift());
    }) as never);
    const chat = new AnthropicChat({ anthropicApiKey: 'k', anthropicFederation: false } as AppConfig);
    const executed: unknown[] = [];
    const result = await chat.turn(haiku, turn, async (name, input) => {
      executed.push([name, input]);
      return 'protein 92 g';
    });
    expect(result.text).toBe('92 g so far.');
    expect(executed).toEqual([['get_day', { day: '2026-12-01' }]]);
    expect(requests[0].system).toEqual([{ type: 'text', text: 'fixed', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'today' }]);
    expect(requests[0].tools?.[0]).toMatchObject({ name: 'get_day', strict: true });
    expect(requests[0].tools?.[1]).toMatchObject({ name: 'propose_workout_plan', strict: false });
    // Spec 058: the newest turn carries a cache breakpoint, so the next round re-reads it cheaply.
    expect(requests[0].messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'text', text: 'How much protein today?', cache_control: { type: 'ephemeral' } }] });
    expect(requests[1].messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'protein 92 g', cache_control: { type: 'ephemeral' } }] });
    // Every input token is counted (2,600), but the 500 read from the cache cost a tenth (LP-126);
    // the meter weighs them the same way, output at five times input (spec 058).
    expect(result.usage).toEqual({ inputTokens: 2600, outputTokens: 60, costMicros: Math.round(0.1 * (2100 + 500 * 0.1) + 0.5 * 60), meteredTokens: 2100 + 50 + 300 });
  });

  it('both: a call to the tool that ends the turn stops there, runs nothing and keeps the cost (LP-516)', async () => {
    const ending: ChatTurn = { ...turn, endsTurn: 'ask_head_coach', tools: [...turn.tools, { ...turn.tools[1], name: 'ask_head_coach' }] };
    const execute = jest.fn(async () => 'never');
    const create = jest.spyOn(Anthropic.Messages.prototype, 'create').mockResolvedValue({
      stop_reason: 'tool_use',
      content: [{ type: 'text', text: 'One moment.' }, { type: 'tool_use', id: 't1', name: 'get_day', input: { day: '2026-12-01' } }, { type: 'tool_use', id: 't2', name: 'ask_head_coach', input: {} }],
      usage: { input_tokens: 1000, output_tokens: 40 },
    } as never);
    const claude = await new AnthropicChat({ anthropicApiKey: 'k', anthropicFederation: false } as AppConfig).turn(haiku, ending, execute);
    expect(claude).toMatchObject({ text: '', ended: true, usage: { inputTokens: 1000, outputTokens: 40, costMicros: 120 } });
    expect(create).toHaveBeenCalledTimes(1);

    const fetched = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'c1', name: 'ask_head_coach', arguments: '{}' }], usage: { input_tokens: 1000, output_tokens: 40 } }), { status: 200 }),
    );
    const gpt = await new OpenAiChat({ openaiApiKey: 'k' } as AppConfig).turn(luna, ending, execute);
    expect(gpt).toMatchObject({ text: '', ended: true, usage: { costMicros: 120 } });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it('Anthropic: sends at most 20 tools as strict, the rest without (LP-309)', async () => {
    const requests: Anthropic.MessageCreateParams[] = [];
    jest.spyOn(Anthropic.Messages.prototype, 'create').mockImplementation(((params: Anthropic.MessageCreateParams) => {
      requests.push(structuredClone(params));
      return Promise.resolve({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } });
    }) as never);
    const many = Array.from({ length: 25 }, (_, index) => ({ ...turn.tools[0], name: `tool_${index}` }));
    const chat = new AnthropicChat({ anthropicApiKey: 'k', anthropicFederation: false } as AppConfig);
    await chat.turn(haiku, { ...turn, tools: [turn.tools[1], ...many] }, async () => '');
    const sent = requests[0].tools as { name: string; strict?: boolean }[];
    expect(sent.filter((tool) => tool.strict)).toHaveLength(ANTHROPIC_STRICT_TOOLS);
    expect(sent[0]).toMatchObject({ name: 'propose_workout_plan', strict: false });
    expect(sent[20]).toMatchObject({ name: 'tool_19', strict: true });
    expect(sent[21]).toMatchObject({ name: 'tool_20', strict: false });
  });

  it('Anthropic: on the last round the tools stay defined but may not be used', async () => {
    const requests: Anthropic.MessageCreateParams[] = [];
    jest.spyOn(Anthropic.Messages.prototype, 'create').mockImplementation(((params: Anthropic.MessageCreateParams) => {
      requests.push(structuredClone(params));
      const last = requests.length > CHAT_TOOL_ROUNDS;
      return Promise.resolve(
        last
          ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 10, output_tokens: 1 } }
          : { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `t${requests.length}`, name: 'get_day', input: {} }], usage: { input_tokens: 10, output_tokens: 1 } },
      );
    }) as never);
    const chat = new AnthropicChat({ anthropicApiKey: 'k', anthropicFederation: false } as AppConfig);
    expect((await chat.turn(haiku, turn, async () => 'x')).text).toBe('done');
    expect(requests).toHaveLength(CHAT_TOOL_ROUNDS + 1);
    expect(requests.at(-1)).toMatchObject({ tool_choice: { type: 'none' } });
    expect(requests.at(-1)!.tools).toHaveLength(turn.tools.length);
    expect(requests[0]).not.toHaveProperty('tool_choice');
  });

  it('OpenAI: passes function calls and their outputs back, stores nothing', async () => {
    const bodies: Record<string, unknown>[] = [];
    const answers = [
      { output: [{ type: 'reasoning', encrypted_content: 'r' }, { type: 'function_call', call_id: 'c1', name: 'get_day', arguments: '{"day":"2026-12-01"}' }], usage: { input_tokens: 900, output_tokens: 30 } },
      { output: [{ type: 'message', content: [{ type: 'output_text', text: '92 g.' }] }], usage: { input_tokens: 950, output_tokens: 10 } },
    ];
    jest.spyOn(globalThis, 'fetch').mockImplementation((async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify(answers.shift()), { status: 200 });
    }) as never);
    const chat = new OpenAiChat({ openaiApiKey: 'k' } as AppConfig);
    const result = await chat.turn(luna, turn, async () => 'protein 92 g');
    expect(result.text).toBe('92 g.');
    expect(bodies[0]).toMatchObject({ model: 'gpt-6-luna', instructions: 'fixed', store: false, include: ['reasoning.encrypted_content'] });
    expect((bodies[0]['tools'] as unknown[])[0]).toMatchObject({ type: 'function', name: 'get_day', strict: true });
    expect((bodies[1]['input'] as unknown[]).slice(-3)).toEqual([
      { type: 'reasoning', encrypted_content: 'r' },
      { type: 'function_call', call_id: 'c1', name: 'get_day', arguments: '{"day":"2026-12-01"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'protein 92 g' },
    ]);
    expect(result.usage.inputTokens).toBe(1850);
  });

  it('Anthropic: searches the web when the tier allows, resumes a paused turn in its container, cites and charges', async () => {
    const requests: Anthropic.MessageCreateParams[] = [];
    const answers = [
      { stop_reason: 'pause_turn', container: { id: 'box1' }, content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'big mac protein' } }], usage: { input_tokens: 100, output_tokens: 10, server_tool_use: { web_search_requests: 1 } } },
      {
        stop_reason: 'end_turn',
        container: null,
        content: [
          { type: 'text', text: 'About 26 g', citations: [{ type: 'web_search_result_location', url: 'https://www.mcdonalds.com/nutrition', title: 'Nutrition', cited_text: '', encrypted_index: '' }] },
          { type: 'text', text: ' of protein.', citations: [{ type: 'web_search_result_location', url: 'https://www.mcdonalds.com/nutrition', title: 'Nutrition', cited_text: '', encrypted_index: '' }] },
        ],
        usage: { input_tokens: 200, output_tokens: 20, server_tool_use: { web_search_requests: 1 } },
      },
    ];
    jest.spyOn(Anthropic.Messages.prototype, 'create').mockImplementation(((params: Anthropic.MessageCreateParams) => {
      requests.push(structuredClone(params));
      return Promise.resolve(answers.shift());
    }) as never);
    const chat = new AnthropicChat({ anthropicApiKey: 'k', anthropicFederation: false } as AppConfig);
    const result = await chat.turn(haiku, { ...turn, webSearches: 3 }, async () => 'x');
    expect(requests[0].tools?.at(-1)).toEqual({ type: 'web_search_20260318', name: 'web_search', max_uses: 3 });
    expect(requests[0]).not.toHaveProperty('container');
    // Resumed with the paused content as it was, no extra user message, in the same container.
    expect(requests[1]).toMatchObject({ container: 'box1' });
    expect(requests[1].messages.at(-1)).toMatchObject({ role: 'assistant', content: [{ type: 'server_tool_use', id: 's1' }] });
    expect(result.text).toBe('About 26 g of protein.');
    expect(result.sources).toEqual([{ url: 'https://www.mcdonalds.com/nutrition', title: 'Nutrition' }]);
    expect(result.searches).toBe(2);
    expect(result.usage.costMicros).toBe(Math.round(0.1 * 300 + 0.5 * 30) + 2 * WEB_SEARCH_MICROS);
    // No search tool without the tier's allowance.
    jest.spyOn(Anthropic.Messages.prototype, 'create').mockImplementation(((params: Anthropic.MessageCreateParams) => {
      requests.push(structuredClone(params));
      return Promise.resolve({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } });
    }) as never);
    await chat.turn(haiku, turn, async () => 'x');
    expect(requests.at(-1)!.tools?.some((tool) => 'type' in tool && tool.type === 'web_search_20260318')).toBe(false);
  });

  it('OpenAI: adds the web search tool with a cap, counts searches and keeps the cited pages', async () => {
    const bodies: Record<string, unknown>[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation((async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify({
          output: [
            { type: 'web_search_call', status: 'completed' },
            { type: 'message', content: [{ type: 'output_text', text: 'About 26 g.', annotations: [{ type: 'url_citation', url: 'https://example.com/a', title: 'A' }, { type: 'url_citation', url: 'javascript:alert(1)', title: 'bad' }] }] },
          ],
          usage: { input_tokens: 100, output_tokens: 10 },
        }),
        { status: 200 },
      );
    }) as never);
    const result = await new OpenAiChat({ openaiApiKey: 'k' } as AppConfig).turn(luna, { ...turn, webSearches: 2 }, async () => 'x');
    expect((bodies[0]['tools'] as unknown[]).at(-1)).toEqual({ type: 'web_search' });
    expect(bodies[0]['max_tool_calls']).toBe(2);
    expect(result.searches).toBe(1);
    expect(result.sources).toEqual([{ url: 'https://example.com/a', title: 'A' }]);
    expect(result.usage.costMicros).toBeGreaterThanOrEqual(WEB_SEARCH_MICROS);
  });

  it('Anthropic: leaves out a cited block that copies its source passage, keeps short and quoted ones (LP-319)', () => {
    const who = (cited: string) => [{ type: 'web_search_result_location', cited_text: cited }];
    const passage = 'A further reduction to below 5% of total energy intake would provide additional health benefits.';
    expect(
      anthropicAnswerText([
        { type: 'text', text: 'WHO says adults should keep free sugars under 10% of energy, and going below 5% would bring further benefit', citations: who(`WHO recommends 10%. ${passage}`) },
        { type: 'text', text: passage, citations: who(`Free sugars should be under 10%. ${passage} Free sugars include…`) },
        { type: 'text', text: ' Free sugars are those added to food plus honey and juices.' },
      ]),
    ).toBe('WHO says adults should keep free sugars under 10% of energy, and going below 5% would bring further benefit. Free sugars are those added to food plus honey and juices.');
    // Short claims stay even when the source says the same words.
    expect(anthropicAnswerText([{ type: 'text', text: 'About 26 g', citations: who('About 26 g') }, { type: 'text', text: ' of protein.' }])).toBe('About 26 g of protein.');
    // A passage the coach introduced as a quote stays.
    expect(anthropicAnswerText([{ type: 'text', text: 'The guideline says: ' }, { type: 'text', text: passage, citations: who(passage) }])).toBe(`The guideline says: ${passage}`);
    // Its own words, cited, stay.
    expect(anthropicAnswerText([{ type: 'text', text: 'Below 5% of your energy from free sugars brings more benefit.', citations: who(passage) }])).toBe('Below 5% of your energy from free sugars brings more benefit.');
    // A copied passage after a finished sentence is left out.
    expect(anthropicAnswerText([{ type: 'text', text: 'Keep free sugars under 10% of energy. ' }, { type: 'text', text: passage, citations: who(passage) }, { type: 'text', text: ' Less is better.' }])).toBe('Keep free sugars under 10% of energy. Less is better.');
  });

  it('Anthropic: keeps a copied block the coach leads into, and never answers empty (LP-319)', () => {
    const claim = 'adults and children reduce their daily intake of free sugars to less than 10% of their total energy intake';
    const cited = [{ type: 'web_search_result_location', cited_text: `WHO recommends that ${claim}.` }];
    expect(anthropicAnswerText([{ type: 'text', text: 'According to the WHO, ' }, { type: 'text', text: claim, citations: cited }, { type: 'text', text: '. A further cut helps more.' }])).toBe(
      `According to the WHO, ${claim}. A further cut helps more.`,
    );
    expect(anthropicAnswerText([{ type: 'text', text: 'WHO recommends that ' }, { type: 'text', text: claim, citations: cited }, { type: 'text', text: '.' }])).toBe(`WHO recommends that ${claim}.`);
    // Capitalised after a lead-in word ("that") is still part of the sentence.
    const capital = 'Adults should limit free sugars to less than 10% of their energy';
    expect(anthropicAnswerText([{ type: 'text', text: 'The WHO says that ' }, { type: 'text', text: capital, citations: [{ type: 'web_search_result_location', cited_text: capital }] }])).toBe(`The WHO says that ${capital}`);
    // An answer that is only the copied block keeps it.
    expect(anthropicAnswerText([{ type: 'text', text: claim, citations: cited }])).toBe(claim);
  });

  it('Anthropic: keeps the line breaks around a left-out passage, and a passage the coach announces (LP-319)', () => {
    const passage = 'A further reduction to below 5% of total energy intake would provide additional health benefits.';
    const who = [{ type: 'web_search_result_location', cited_text: passage }];
    expect(anthropicAnswerText([{ type: 'text', text: 'Keep free sugars under 10% of energy.\n\n' }, { type: 'text', text: passage, citations: who }, { type: 'text', text: '\n\n- **Tip:** read labels.' }])).toBe(
      'Keep free sugars under 10% of energy.\n\n- **Tip:** read labels.',
    );
    // A heading ended by a line break gets no full stop, and the next heading keeps its own line.
    expect(anthropicAnswerText([{ type: 'text', text: '## WHO guidance\n\n' }, { type: 'text', text: passage, citations: who }, { type: 'text', text: '\n\n## Next' }])).toBe('## WHO guidance\n\n## Next');
    // One break before and none after still keeps the break.
    expect(anthropicAnswerText([{ type: 'text', text: '- Under 10% of energy\n' }, { type: 'text', text: passage, citations: who }, { type: 'text', text: '- Less is better' }])).toBe('- Under 10% of energy\n- Less is better');
    // On the same line it is still one space.
    expect(anthropicAnswerText([{ type: 'text', text: 'Keep it under 10%. ' }, { type: 'text', text: passage, citations: who }, { type: 'text', text: ' Less is better.' }])).toBe('Keep it under 10%. Less is better.');
    // The sentence before only announces it: the passage is the fact, so it stays.
    expect(anthropicAnswerText([{ type: 'text', text: 'Here is what the WHO says. ' }, { type: 'text', text: passage, citations: who }, { type: 'text', text: ' So aim lower.' }])).toBe(
      `Here is what the WHO says. ${passage} So aim lower.`,
    );
  });

  it('Anthropic: keeps a copied block the next block carries on, and drops passages in a row alike (LP-319)', () => {
    const claim = 'The WHO recommends adults limit free sugars to less than 10% of total energy intake';
    const who = [{ type: 'web_search_result_location', cited_text: `${claim}.` }];
    expect(anthropicAnswerText([{ type: 'text', text: 'Sugar matters. ' }, { type: 'text', text: claim, citations: who }, { type: 'text', text: '. Aim lower if you can.' }])).toBe(`Sugar matters. ${claim}. Aim lower if you can.`);
    expect(anthropicAnswerText([{ type: 'text', text: 'Sugar matters for weight. ' }, { type: 'text', text: claim, citations: who }, { type: 'text', text: ', which is about 50 g a day for most adults.' }])).toBe(
      `Sugar matters for weight. ${claim}, which is about 50 g a day for most adults.`,
    );
    expect(anthropicAnswerText([{ type: 'text', text: 'Sugar matters.\n\n' }, { type: 'text', text: claim, citations: who }, { type: 'text', text: ' (about 50 g a day).' }])).toBe(`Sugar matters.\n\n${claim} (about 50 g a day).`);
    // A list item on the next line is not a continuation.
    const passage = 'A further reduction to below 5% of total energy intake would provide additional health benefits.';
    const cited = [{ type: 'web_search_result_location', cited_text: `${passage} ${claim}.` }];
    expect(anthropicAnswerText([{ type: 'text', text: 'Keep it low.\n\n' }, { type: 'text', text: passage, citations: cited }, { type: 'text', text: '\n\n- Read labels.' }])).toBe('Keep it low.\n\n- Read labels.');
    // Two copied passages separated by a blank block are both left out.
    expect(anthropicAnswerText([{ type: 'text', text: 'Keep it low.\n\n' }, { type: 'text', text: passage, citations: cited }, { type: 'text', text: ' ' }, { type: 'text', text: `${claim}.`, citations: cited }, { type: 'text', text: '\n\n- Read labels.' }])).toBe(
      'Keep it low.\n\n- Read labels.',
    );
  });

  it('keeps only web links, each once, titled by host when untitled', () => {
    expect(chatSources([{ url: 'https://www.a.com/x' }, { url: 'https://www.a.com/x', title: 'again' }, { url: 'ftp://b' }, { url: 'nope' }])).toEqual([{ url: 'https://www.a.com/x', title: 'a.com' }]);
    expect(chatSources([])).toBeUndefined();
  });
});

describe('withCacheBreakpoint (spec 058)', () => {
  it('marks only the last block of the newest user turn, and changes nothing it was given', () => {
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] },
    ];
    const marked = withCacheBreakpoint(messages);
    expect(marked[2]).toEqual({ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b', cache_control: { type: 'ephemeral' } }] });
    expect(marked[0]).toBe(messages[0]);
    expect(messages[2]).toEqual({ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] });
  });

  it('leaves an assistant turn (a paused search) alone', () => {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'searching' }];
    expect(withCacheBreakpoint(messages)).toBe(messages);
  });
});
