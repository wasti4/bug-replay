// Prompt construction: the LLM only gets facts extracted from the trace.
import type { BugReport, Lang } from '@bugreplay/engine';
import { z } from 'zod';
import type { ChatMessage } from './llm/provider.ts';

export const ExplanationSchema = z.object({
  summary: z.string().min(1),
  story: z.array(z.object({ step: z.number().int().min(0), text: z.string().min(1) })),
  root_cause: z.string().min(1),
  fix: z.object({ explanation: z.string().min(1), patched_code: z.string() }),
});
export type ExplanationOut = z.infer<typeof ExplanationSchema>;

/** JSON schema for OpenRouter structured outputs (mirrors ExplanationSchema). */
export const EXPLANATION_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'story', 'root_cause', 'fix'],
  properties: {
    summary: { type: 'string', description: '1-2 sentences, plain words' },
    story: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['step', 'text'],
        properties: { step: { type: 'integer' }, text: { type: 'string' } },
      },
    },
    root_cause: { type: 'string' },
    fix: {
      type: 'object',
      additionalProperties: false,
      required: ['explanation', 'patched_code'],
      properties: {
        explanation: { type: 'string' },
        patched_code: { type: 'string', description: 'the full corrected program' },
      },
    },
  },
};

export const LANG_NAMES: Record<Lang, string> = {
  en: 'English',
  ru: 'Russian',
  zh: 'Simplified Chinese',
};

const LANGUAGE_CHEATSHEET = `Mini-language (.thr) summary:
- globals: int x = 0; bool b = false; int a[2] = {1, 2}; const int N = 3;
- semaphore s = 1; semaphore fork[3] = 1; lock m; lock l[2];
- thread Name { ... }  or  thread Name[3] { ... }  (tid = 0..2 inside)
- statements: x = e; x += e; x++; if (c) { } else { }; while (c) { }; repeat (n) { };
  wait(s)/P(s)/down(s); signal(s)/V(s)/up(s); lock(m); unlock(m); atomic { ... };
  assert(c); print("text", x); skip;
- final { ... } runs once after all threads finished (asserts on the final state).
- Every access to a global variable is a separate atomic step; atomic { } is one step.
No functions, no pointers, no other syntax.`;

/** Keeps the prompt small: long traces are cut to the relevant steps. */
export function compactReport(r: BugReport, maxSteps = 40) {
  const keep = new Set<number>();
  if (r.steps.length <= maxSteps) r.steps.forEach((s) => keep.add(s.step));
  else {
    r.steps.slice(0, 5).forEach((s) => keep.add(s.step));
    r.steps.slice(-(maxSteps - 12)).forEach((s) => keep.add(s.step));
    if (r.pointOfNoReturn) for (let d = -2; d <= 2; d++) keep.add(r.pointOfNoReturn.step + d);
    for (const race of r.races) {
      keep.add(race.first.step);
      keep.add(race.second.step);
    }
  }
  const steps = r.steps
    .filter((s) => keep.has(s.step))
    .map((s) => `${s.step}. [${s.threadLabel}, line ${s.line}] ${s.text}`);
  return {
    bug: r.kind,
    title: r.title,
    message: r.message,
    threads: r.threads.map((t) => t.label),
    total_steps: r.totalSteps,
    steps_shown:
      steps.length < r.steps.length
        ? `${steps.length} of ${r.steps.length} (others omitted)`
        : 'all',
    steps,
    point_of_no_return:
      r.pointOfNoReturn === null
        ? 'none'
        : r.pointOfNoReturn.step === 0
          ? 'the bug is inevitable from the initial state'
          : `step ${r.pointOfNoReturn.step}: after this step the bug happens under EVERY possible schedule${r.pointOfNoReturn.approximate ? ' (approximate)' : ''}`,
    blocked_at_end: r.blocked.map((b) => `${b.threadLabel} blocked on ${b.obj} (line ${b.line})`),
    wait_for_cycle: r.waitFor?.cycle.length
      ? r.waitFor.cycle
          .map((id) => r.waitFor!.nodes.find((n) => n.id === id)?.label ?? id)
          .join(' -> ')
      : null,
    data_races: r.races.map(
      (x) =>
        `${x.loc}: ${x.first.threadLabel} ${x.first.write ? 'writes' : 'reads'} (line ${x.first.line}, step ${x.first.step}) vs ${x.second.threadLabel} ${x.second.write ? 'writes' : 'reads'} (line ${x.second.line}, step ${x.second.step})`,
    ),
    runtime_error: r.error ? `${r.error.message} (line ${r.error.pos.line})` : null,
  };
}

function numbered(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l, i) => `${String(i + 1).padStart(3)} | ${l}`)
    .join('\n');
}

export function buildMessages(source: string, report: BugReport, lang: Lang): ChatMessage[] {
  const system = `You are a patient teaching assistant for an Operating Systems course. Students use "Bug Replay", a model checker that found a concurrency bug in their program and produced an exact counterexample trace.

Rules:
- Explain ONLY with the facts given (the trace, the wait-for cycle, races, point of no return). Never invent steps, values or line numbers.
- Refer to steps by their numbers ("step 5") and to code by line numbers.
- Write all text fields in ${LANG_NAMES[lang]}. Keep code identifiers unchanged.
- "summary": 1-2 short sentences a beginner understands.
- "story": the 3-7 key steps of the trace, each {"step": <number>, "text": <one sentence>}.
- "root_cause": why it happens, mention the point of no return if there is one.
- "fix": a minimal, correct fix. "patched_code" must be the COMPLETE corrected program in the same mini-language (keep comments and everything unrelated unchanged). The fix will be checked exhaustively by a model checker, so it must remove the bug in ALL interleavings without introducing a deadlock.
- Answer with a single JSON object only: {"summary": string, "story": [{"step": number, "text": string}], "root_cause": string, "fix": {"explanation": string, "patched_code": string}}. No markdown fences.

${LANGUAGE_CHEATSHEET}`;
  const user = `Program (line numbers added):
${numbered(source)}

Facts from the model checker (JSON):
${JSON.stringify(compactReport(report), null, 2)}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Parses model output that should be JSON (tolerates ```json fences and leading prose). */
export function parseExplanation(
  text: string,
): { ok: true; value: ExplanationOut } | { ok: false; error: string } {
  let t = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end < start) return { ok: false, error: 'no JSON object in the answer' };
  let raw: unknown;
  try {
    raw = JSON.parse(t.slice(start, end + 1));
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${(e as Error).message}` };
  }
  const r = ExplanationSchema.safeParse(raw);
  if (!r.success)
    return {
      ok: false,
      error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  return { ok: true, value: r.data };
}
