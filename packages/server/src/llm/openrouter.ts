// OpenRouter (OpenAI-compatible chat completions) implementation of LlmProvider.
import { Agent, fetch as undiciFetch } from 'undici';
import { LlmError, type ChatMessage, type ChatOptions, type LlmProvider } from './provider.ts';

// HTTP/2 when the server offers it: some antivirus / VPN / proxy setups cut long
// HTTP/1.1 TLS streams mid-response, while HTTP/2 streams go through fine.
const h2Agent = new Agent({ allowH2: true });
const h2Fetch = ((url: string, init?: RequestInit) =>
  undiciFetch(url, {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: h2Agent,
  })) as unknown as typeof fetch;

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const DEFAULT_MODEL = 'anthropic/claude-sonnet-5.5';

export interface OpenRouterConfig {
  apiKey: string;
  model?: string;
  referer?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function errorFor(status: number, body: string): LlmError {
  const detail = body.slice(0, 300);
  if (status === 401 || status === 403)
    return new LlmError('auth', 'OpenRouter rejected the API key (401). Check OPENROUTER_API_KEY.');
  if (status === 402)
    return new LlmError(
      'credits',
      'OpenRouter: out of credits (402). Add credits or use a free model.',
    );
  if (status === 429)
    return new LlmError('rate', 'OpenRouter rate limit reached (429). Try again in a moment.');
  if (status === 400 && /response_format|json_schema|structured/i.test(body))
    return new LlmError('unsupported', 'The model does not support structured output.');
  return new LlmError('upstream', `OpenRouter error ${status}: ${detail}`);
}

export class OpenRouterProvider implements LlmProvider {
  readonly name = 'openrouter';
  readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: OpenRouterConfig) {
    this.model = cfg.model || DEFAULT_MODEL;
    this.fetchImpl = cfg.fetchImpl ?? h2Fetch;
  }

  private async request(
    messages: ChatMessage[],
    opts: ChatOptions,
    stream: boolean,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(this.cfg.timeoutMs ?? 90_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      stream,
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.maxTokens ?? 4000,
    };
    if (opts.jsonSchema)
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: opts.jsonSchema.name, strict: true, schema: opts.jsonSchema.schema },
      };
    let res: Response;
    try {
      res = await this.fetchImpl(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': this.cfg.referer ?? 'http://localhost:5173',
          'X-Title': 'Bug Replay',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (timeout.aborted) throw new LlmError('timeout', 'The AI did not answer in time.');
      throw new LlmError('upstream', `Cannot reach OpenRouter: ${(e as Error).message}`);
    }
    if (!res.ok) throw errorFor(res.status, await res.text().catch(() => ''));
    return res;
  }

  async complete(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
    const res = await this.request(messages, opts, false);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      error?: { message?: string };
    };
    if (json.error) throw new LlmError('upstream', json.error.message ?? 'OpenRouter error');
    return json.choices?.[0]?.message?.content ?? '';
  }

  async *stream(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    const res = await this.request(messages, opts, true);
    if (!res.body) throw new LlmError('upstream', 'Empty response from OpenRouter');
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      let read: Awaited<ReturnType<typeof reader.read>>;
      try {
        read = await reader.read();
      } catch (e) {
        if (opts.signal?.aborted) throw e;
        throw new LlmError(
          'upstream',
          `The connection to OpenRouter was cut mid-answer (${(e as Error).message}). A proxy, VPN or antivirus may be interrupting streams.`,
        );
      }
      const { value, done } = read;
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue; // comments like ": OPENROUTER PROCESSING"
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        let chunk: {
          choices?: { delta?: { content?: string } }[];
          error?: { message?: string; code?: number };
        };
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error)
          throw errorFor(chunk.error.code ?? 500, chunk.error.message ?? 'stream error');
        const text = chunk.choices?.[0]?.delta?.content;
        if (text) yield text;
      }
    }
  }
}
