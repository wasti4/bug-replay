import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { annotateStates, buildReport, compileOrThrow, hunt, replay } from '@bugreplay/engine';
import { describe, expect, it } from 'vitest';
import { createApp, runExplain } from '../src/app.ts';
import { OpenRouterProvider } from '../src/llm/openrouter.ts';
import {
  LlmError,
  type ChatMessage,
  type ChatOptions,
  type LlmProvider,
} from '../src/llm/provider.ts';
import { buildMessages, compactReport, parseExplanation } from '../src/prompt.ts';

const SRC = readFileSync(
  new URL('../../../examples/philosophers-buggy.thr', import.meta.url),
  'utf8',
);
const FIXED = readFileSync(
  new URL('../../../examples/philosophers-fixed.thr', import.meta.url),
  'utf8',
);

function report() {
  const p = compileOrThrow(SRC);
  const h = hunt(p);
  const t = replay(p, h.primary!.choices);
  return buildReport(p, t, 'deadlock', annotateStates(h.graph, h.analysis, t.states), h.stats);
}

const GOOD = JSON.stringify({
  summary: 'All philosophers hold their left fork.',
  story: [{ step: 3, text: 'Philosopher 2 takes fork[2].' }],
  root_cause: 'Circular wait.',
  fix: { explanation: 'Reverse the order for the last philosopher.', patched_code: FIXED },
});

class FakeProvider implements LlmProvider {
  name = 'fake';
  model = 'fake/model';
  calls: { stream: boolean; schema: boolean }[] = [];
  constructor(private answers: (string | LlmError)[]) {}
  private next(): string {
    const a = this.answers.shift() ?? '';
    if (a instanceof LlmError) throw a;
    return a;
  }
  async *stream(_m: ChatMessage[], o: ChatOptions = {}) {
    this.calls.push({ stream: true, schema: !!o.jsonSchema });
    const text = this.next();
    for (let i = 0; i < text.length; i += 17) yield text.slice(i, i + 17);
  }
  async complete(_m: ChatMessage[], o: ChatOptions = {}) {
    this.calls.push({ stream: false, schema: !!o.jsonSchema });
    return this.next();
  }
}

function collect() {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  return {
    events,
    send: (event: string, data: unknown) =>
      events.push({ event, data: data as Record<string, unknown> }),
  };
}

describe('prompt', () => {
  it('contains only trace facts plus the numbered program, in the requested language', () => {
    const msgs = buildMessages(SRC, report(), 'ru');
    expect(msgs[0].content).toMatch(/Russian/);
    expect(msgs[1].content).toMatch(/ 10 \| +wait\(fork\[left\]\);/);
    expect(msgs[1].content).toMatch(/point_of_no_return/);
    expect(msgs[1].content).toMatch(/Philosopher 0 -> fork\[1\]/);
  });

  it('cuts long traces to the relevant steps', () => {
    const r = report();
    const long = {
      ...r,
      steps: Array.from({ length: 200 }, (_, i) => ({ ...r.steps[0], step: i + 1 })),
      totalSteps: 200,
    };
    const c = compactReport(long);
    expect(c.steps.length).toBeLessThanOrEqual(40);
    expect(c.steps_shown).toMatch(/of 200/);
  });

  it('parses and validates model output', () => {
    expect(parseExplanation('```json\n' + GOOD + '\n```').ok).toBe(true);
    expect(parseExplanation('Sure! ' + GOOD).ok).toBe(true);
    const bad = parseExplanation('{"summary": "x"}');
    expect(bad.ok).toBe(false);
    expect(parseExplanation('no json').ok).toBe(false);
  });
});

describe('explain pipeline', () => {
  const msgs = () => buildMessages(SRC, report(), 'en');

  it('streams deltas and finishes with a validated explanation', async () => {
    const fake = new FakeProvider([GOOD]);
    const c = collect();
    const r = await runExplain(fake, msgs(), c.send);
    expect(r?.summary).toMatch(/left fork/);
    expect(c.events.filter((e) => e.event === 'delta').length).toBeGreaterThan(3);
    expect(c.events.at(-1)?.event).toBe('final');
    expect(fake.calls[0]).toEqual({ stream: true, schema: true });
  });

  it('retries once on an invalid answer', async () => {
    const fake = new FakeProvider(['{"oops": 1}', GOOD]);
    const c = collect();
    expect(await runExplain(fake, msgs(), c.send)).not.toBeNull();
    expect(fake.calls.map((x) => x.stream)).toEqual([true, false]);
    expect(c.events.some((e) => e.event === 'reset')).toBe(true);
  });

  it('gives up after the second invalid answer', async () => {
    const c = collect();
    expect(await runExplain(new FakeProvider(['nope', 'still nope']), msgs(), c.send)).toBeNull();
    expect(c.events.at(-1)).toMatchObject({ event: 'error', data: { code: 'invalid' } });
  });

  it('falls back to prompt-only JSON when structured output is unsupported', async () => {
    const fake = new FakeProvider([new LlmError('unsupported', 'no'), GOOD]);
    expect(await runExplain(fake, msgs(), collect().send)).not.toBeNull();
    expect(fake.calls.map((x) => x.schema)).toEqual([true, false]);
  });

  it('reports provider errors with a code', async () => {
    const c = collect();
    await runExplain(new FakeProvider([new LlmError('credits', 'out of credits')]), msgs(), c.send);
    expect(c.events.at(-1)).toMatchObject({ event: 'error', data: { code: 'credits' } });
  });
});

describe('OpenRouter provider', () => {
  it('sends the key, headers and json_schema, and parses the SSE stream', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const sse = [
      ': OPENROUTER PROCESSING\n\n',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n',
    ];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(
        new ReadableStream({
          start: (c) => {
            sse.forEach((s) => c.enqueue(new TextEncoder().encode(s)));
            c.close();
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const p = new OpenRouterProvider({ apiKey: 'sk-test', model: 'x/y', fetchImpl });
    let out = '';
    for await (const d of p.stream([{ role: 'user', content: 'hi' }], {
      jsonSchema: { name: 'e', schema: {} },
    }))
      out += d;
    expect(out).toBe('Hello');
    const headers = seen!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-test');
    expect(headers['X-Title']).toBe('Bug Replay');
    expect(headers['HTTP-Referer']).toBeTruthy();
    const body = JSON.parse(String(seen!.init.body));
    expect(body.model).toBe('x/y');
    expect(body.response_format.type).toBe('json_schema');
  });

  it('reports a stream cut mid-answer as an upstream error', async () => {
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream({
          start: (c) => {
            c.enqueue(
              new TextEncoder().encode('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'),
            );
            c.error(new TypeError('terminated'));
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const p = new OpenRouterProvider({ apiKey: 'k', fetchImpl });
    const read = async () => {
      for await (const d of p.stream([{ role: 'user', content: 'x' }])) void d;
    };
    await expect(read()).rejects.toMatchObject({
      code: 'upstream',
      message: expect.stringContaining('cut mid-answer'),
    });
  });

  it.each([
    [401, 'auth'],
    [402, 'credits'],
    [429, 'rate'],
    [500, 'upstream'],
  ])('maps HTTP %i to %s', async (status, code) => {
    const fetchImpl = (async () => new Response('err', { status })) as unknown as typeof fetch;
    const p = new OpenRouterProvider({ apiKey: 'k', fetchImpl });
    await expect(p.complete([{ role: 'user', content: 'x' }])).rejects.toMatchObject({ code });
  });
});

describe('HTTP API', () => {
  async function withServer<T>(provider: LlmProvider | null, fn: (base: string) => Promise<T>) {
    const server = createApp(provider).listen(0);
    await new Promise((r) => server.once('listening', r));
    try {
      return await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      server.close();
    }
  }

  it('reports health and refuses to explain without a key', async () => {
    await withServer(null, async (base) => {
      expect(await (await fetch(base + '/api/health')).json()).toMatchObject({ ai: false });
      const r = await fetch(base + '/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: SRC, report: report(), lang: 'en' }),
      });
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'no-key' });
    });
  });

  it('streams Server-Sent Events', async () => {
    await withServer(new FakeProvider([GOOD]), async (base) => {
      const r = await fetch(base + '/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: SRC, report: report(), lang: 'zh' }),
      });
      expect(r.headers.get('content-type')).toMatch(/event-stream/);
      const text = await r.text();
      expect(text).toMatch(/event: delta/);
      expect(text).toMatch(/event: final/);
    });
  });

  it('validates the request body', async () => {
    await withServer(null, async (base) => {
      const r = await fetch(base + '/api/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(r.status).toBe(400);
    });
  });
});
