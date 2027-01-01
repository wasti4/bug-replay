// BugReport: the structured, fact-only description of a bug that the UI,
// the template explainer and the LLM prompt are all built from.
import type { TraceAnnotations } from '../explore/analysis.ts';
import type { BugKind, HuntStats } from '../explore/hunt.ts';
import type { Trace } from '../run/run.ts';
import type { Ev, Program, RuntimeError, StepKind } from '../types.ts';
import { formatValue, blockedOn, isDone } from '../vm/vm.ts';
import { detectRaces } from './race.ts';
import { waitForGraph, type WaitForGraph } from './waitfor.ts';

export interface StoryStep {
  /** 1-based step number */
  step: number;
  thread: number;
  threadLabel: string;
  line: number;
  kind: StepKind;
  text: string;
}

export interface RaceAccess {
  thread: number;
  threadLabel: string;
  write: boolean;
  step: number;
  line: number;
}

export interface RaceInfo {
  loc: string;
  first: RaceAccess;
  second: RaceAccess;
}

export interface BlockedThread {
  thread: number;
  threadLabel: string;
  obj: string;
  line: number;
}

export interface BugReport {
  kind: BugKind;
  title: string;
  message: string;
  threads: { index: number; name: string; label: string }[];
  steps: StoryStep[];
  totalSteps: number;
  /** step after which the bug is inevitable (0 = already in the initial state) */
  pointOfNoReturn: { step: number; approximate: boolean; survivalBefore: number | null } | null;
  survival: (number | null)[] | null;
  blocked: BlockedThread[];
  waitFor: WaitForGraph | null;
  races: RaceInfo[];
  error: RuntimeError | null;
  output: string[];
  stats: HuntStats | null;
}

export const BUG_TITLES: Record<BugKind, string> = {
  deadlock: 'Deadlock',
  assert: 'Assertion failure',
  runtime: 'Runtime error',
  race: 'Data race',
};

export function describeEvent(p: Program, e: Ev): string {
  const who = (t: number) => (t < 0 ? 'final' : p.threads[t].label);
  switch (e.k) {
    case 'read':
      return `${who(e.t)} reads ${e.loc} = ${formatValue(e.value, e.type)}`;
    case 'write':
      return `${who(e.t)} writes ${e.loc} = ${formatValue(e.value, e.type)} (was ${formatValue(e.old, e.type)})`;
    case 'wait':
      return `${who(e.t)} passes wait(${e.obj}) → ${e.obj} = ${e.value}`;
    case 'signal':
      return `${who(e.t)} signals ${e.obj} → ${e.obj} = ${e.value}`;
    case 'lock':
      return `${who(e.t)} acquires lock ${e.obj}`;
    case 'unlock':
      return `${who(e.t)} releases lock ${e.obj}`;
    case 'atomic':
      return `${who(e.t)} runs an atomic block`;
    case 'atomicEnd':
      return '';
    case 'assert':
      return e.ok ? '' : `assert(${e.text}) fails`;
    case 'print':
      return `${who(e.t)} prints "${e.text}"`;
    case 'done':
      return `${who(e.t)} finishes`;
    case 'error':
      return `error in ${who(e.t)}: ${e.message}`;
    case 'final':
      return e.ok ? 'final block passes' : 'final block fails';
  }
}

export function describeStep(p: Program, events: Ev[]): string {
  return events
    .map((e) => describeEvent(p, e))
    .filter(Boolean)
    .join('; ');
}

/** Builds a BugReport for a trace that ends in (or contains) a bug. */
export function buildReport(
  p: Program,
  trace: Trace,
  kind: BugKind,
  ann: TraceAnnotations | null,
  stats: HuntStats | null,
): BugReport {
  const last = trace.states[trace.states.length - 1];
  const steps: StoryStep[] = trace.steps.map((s, i) => ({
    step: i + 1,
    thread: s.thread,
    threadLabel: p.threads[s.thread].label,
    line: s.pos.line,
    kind: s.kind,
    text: describeStep(p, s.events),
  }));
  const blocked: BlockedThread[] = [];
  for (let t = 0; t < p.threads.length; t++) {
    if (isDone(p, last, t)) continue;
    const b = blockedOn(p, last, t);
    if (b)
      blocked.push({ thread: t, threadLabel: p.threads[t].label, obj: b.obj, line: b.pos.line });
  }
  const races: RaceInfo[] = detectRaces(p, trace.steps).map((r) => ({
    loc: r.loc,
    first: {
      thread: r.first.thread,
      threadLabel: p.threads[r.first.thread].label,
      write: r.first.write,
      step: r.first.step,
      line: r.first.pos.line,
    },
    second: {
      thread: r.second.thread,
      threadLabel: p.threads[r.second.thread].label,
      write: r.second.write,
      step: r.second.step,
      line: r.second.pos.line,
    },
  }));
  const output: string[] = [];
  for (const e of [...trace.initEvents, ...trace.steps.flatMap((s) => s.events)])
    if (e.k === 'print') output.push(`${e.t < 0 ? 'final' : p.threads[e.t].label}: ${e.text}`);

  let ponr: BugReport['pointOfNoReturn'] = null;
  if (ann && ann.pointOfNoReturn !== null && kind !== 'race') {
    const i = ann.pointOfNoReturn;
    ponr = {
      step: i,
      approximate: ann.approximate,
      survivalBefore: i > 0 ? ann.survival[i - 1] : null,
    };
  }
  const error = last.error;
  let message: string;
  if (kind === 'deadlock') {
    message = blocked.length
      ? `Deadlock: ${blocked.map((b) => `${b.threadLabel} waits for ${b.obj}`).join(', ')}.`
      : 'Deadlock: no thread can make progress.';
  } else if (kind === 'race' && races.length) {
    const r = races[0];
    message = `Data race on ${r.loc}: ${r.first.threadLabel} ${r.first.write ? 'writes' : 'reads'} it (line ${r.first.line}) and ${r.second.threadLabel} ${r.second.write ? 'writes' : 'reads'} it (line ${r.second.line}) with no synchronisation in between.`;
  } else message = error ? `${error.message} (line ${error.pos.line})` : BUG_TITLES[kind];

  return {
    kind,
    title: BUG_TITLES[kind],
    message,
    threads: p.threads.map((t, index) => ({ index, name: t.name, label: t.label })),
    steps,
    totalSteps: steps.length,
    pointOfNoReturn: ponr,
    survival: ann ? ann.survival : null,
    blocked,
    waitFor:
      kind === 'deadlock'
        ? waitForGraph(p, trace.states, trace.steps, trace.states.length - 1)
        : null,
    races,
    error,
    output,
    stats,
  };
}
