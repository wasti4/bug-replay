// Client for POST /api/explain (Server-Sent Events) with incremental JSON parsing,
// so the explanation can be shown while the LLM is still writing it.
import type { BugReport, Explanation, Lang } from '@bugreplay/engine';
import { parse as parsePartial, Allow } from 'partial-json';

export class AiUnavailableError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export interface AiHealth {
  ai: boolean;
  model: string | null;
}

export async function aiHealth(): Promise<AiHealth> {
  try {
    const r = await fetch('/api/health');
    if (!r.ok) return { ai: false, model: null };
    return (await r.json()) as AiHealth;
  } catch {
    return { ai: false, model: null };
  }
}

export interface ExplainRequest {
  source: string;
  report: BugReport;
  lang: Lang;
}

export async function streamExplain(
  req: ExplainRequest,
  onPartial: (p: Partial<Explanation>) => void,
  signal?: AbortSignal,
): Promise<{ explanation: Explanation; model: string }> {
  let res: Response;
  // the server answers right away (headers first), so a silent server means it is down
  const connect = new AbortController();
  const timer = setTimeout(() => connect.abort(), 15_000);
  signal?.addEventListener('abort', () => connect.abort());
  try {
    res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal: connect.signal,
    });
  } catch {
    throw new AiUnavailableError('The AI server is not reachable.', 'offline');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !res.body) {
    let msg = `AI server error (${res.status})`;
    let code = 'http';
    try {
      const j = (await res.json()) as { message?: string; code?: string };
      msg = j.message ?? msg;
      code = j.code ?? code;
    } catch {
      /* not JSON */
    }
    throw new AiUnavailableError(msg, code);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1] ?? 'message';
      const data = raw
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      if (!data) continue;
      const payload = JSON.parse(data) as Record<string, unknown>;
      if (event === 'delta') {
        text += String(payload.text ?? '');
        try {
          const partial = parsePartial(text, Allow.ALL) as Partial<Explanation>;
          if (partial && typeof partial === 'object') onPartial(partial);
        } catch {
          /* wait for more text */
        }
      } else if (event === 'reset') {
        text = '';
      } else if (event === 'final') {
        return {
          explanation: payload.explanation as Explanation,
          model: String(payload.model ?? ''),
        };
      } else if (event === 'error') {
        throw new AiUnavailableError(
          String(payload.message ?? 'AI error'),
          String(payload.code ?? 'error'),
        );
      }
    }
  }
  throw new AiUnavailableError('The AI response ended unexpectedly.', 'incomplete');
}
