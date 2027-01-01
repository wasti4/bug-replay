// Express app: GET /api/health and POST /api/explain (Server-Sent Events).
import type { BugReport, Lang } from '@bugreplay/engine';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { LlmError, type ChatMessage, type LlmProvider } from './llm/provider.ts';
import {
  buildMessages,
  EXPLANATION_JSON_SCHEMA,
  parseExplanation,
  type ExplanationOut,
} from './prompt.ts';

const ExplainBody = z.object({
  source: z.string().min(1).max(50_000),
  report: z.object({ kind: z.string(), steps: z.array(z.unknown()) }).passthrough(),
  lang: z.enum(['en', 'ru', 'zh']).default('en'),
});

type Send = (event: string, data: unknown) => void;

/**
 * Streams the explanation; validates it with zod; on an invalid answer makes
 * one non-streaming retry; otherwise reports an error (the UI then falls back
 * to the deterministic template explanation).
 */
export async function runExplain(
  provider: LlmProvider,
  messages: ChatMessage[],
  send: Send,
  signal?: AbortSignal,
): Promise<ExplanationOut | null> {
  let useSchema = true;
  let text = '';
  const opts = () => ({
    signal,
    jsonSchema: useSchema ? { name: 'explanation', schema: EXPLANATION_JSON_SCHEMA } : undefined,
  });
  try {
    try {
      for await (const d of provider.stream(messages, opts())) {
        text += d;
        send('delta', { text: d });
      }
    } catch (e) {
      if (!(e instanceof LlmError && e.code === 'unsupported')) throw e;
      useSchema = false; // model without structured outputs: rely on the prompt
      text = '';
      send('reset', {});
      for await (const d of provider.stream(messages, opts())) {
        text += d;
        send('delta', { text: d });
      }
    }
    let parsed = parseExplanation(text);
    if (!parsed.ok) {
      const retry: ChatMessage[] = [
        ...messages,
        { role: 'assistant', content: text.slice(0, 8000) },
        {
          role: 'user',
          content: `Your answer was not valid (${parsed.error}). Reply again with ONLY the JSON object in the required format.`,
        },
      ];
      send('reset', {});
      text = await provider.complete(retry, opts());
      send('delta', { text });
      parsed = parseExplanation(text);
    }
    if (!parsed.ok) {
      send('error', {
        code: 'invalid',
        message: `The AI answer was invalid twice (${parsed.error}).`,
      });
      return null;
    }
    send('final', { explanation: parsed.value, model: provider.model });
    return parsed.value;
  } catch (e) {
    const err = e instanceof LlmError ? e : new LlmError('upstream', (e as Error).message);
    send('error', { code: err.code, message: err.message });
    return null;
  }
}

export function createApp(provider: LlmProvider | null) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ai: provider !== null,
      model: provider?.model ?? null,
      provider: provider?.name ?? null,
    });
  });

  app.post('/api/explain', async (req: Request, res: Response) => {
    const body = ExplainBody.safeParse(req.body);
    if (!body.success) {
      res
        .status(400)
        .json({ code: 'bad-request', message: body.error.issues[0]?.message ?? 'invalid request' });
      return;
    }
    if (!provider) {
      res
        .status(503)
        .json({ code: 'no-key', message: 'No OPENROUTER_API_KEY configured on the server.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // send the headers now: reasoning models can think for a while before the first token
    res.flushHeaders();
    res.write(': connected\n\n');
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 10_000);
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    const send: Send = (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const { source, report, lang } = body.data;
    try {
      await runExplain(
        provider,
        buildMessages(source, report as unknown as BugReport, lang as Lang),
        send,
        ctrl.signal,
      );
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  return app;
}
