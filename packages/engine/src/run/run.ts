// Random runs, deterministic replays and schedule encoding.
import type { Ev, Outcome, Program, State, TraceStep } from '../types.ts';
import { enabledThreads, initialState, makeStep, outcomeOf, step } from '../vm/vm.ts';

/** Small, fast, seedable PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed(): number {
  return (Math.random() * 0x7fffffff) >>> 0;
}

/** A schedule fully determines an execution: the thread chosen at every step. */
export interface Schedule {
  /** seed that generated the random part (null for schedules found by Hunt) */
  seed: number | null;
  choices: number[];
}

export interface Trace {
  /** states[0] is the initial state; states[i] is the state after step i */
  states: State[];
  steps: TraceStep[];
  initEvents: Ev[];
  outcome: Outcome;
  schedule: Schedule;
}

export const MAX_RUN_STEPS = 20_000;

/** Deterministically re-executes a list of choices. Throws if a choice is not enabled. */
export function replay(p: Program, choices: number[], seed: number | null = null): Trace {
  const init = initialState(p);
  const states: State[] = [init.state];
  const steps: TraceStep[] = [];
  let s = init.state;
  for (let i = 0; i < choices.length; i++) {
    const t = choices[i];
    const r = t >= 0 && t < p.threads.length ? step(p, s, t) : null;
    if (!r)
      throw new Error(
        `schedule is not valid for this program: thread ${t} cannot run at step ${i + 1}`,
      );
    steps.push(makeStep(p, s, t, r.events));
    s = r.state;
    states.push(s);
  }
  return {
    states,
    steps,
    initEvents: init.events,
    outcome: outcomeOf(p, s),
    schedule: { seed, choices: choices.slice() },
  };
}

/** Continues a trace with uniformly random choices until the program stops. */
export function continueRandom(
  p: Program,
  trace: Trace,
  seed: number,
  maxSteps = MAX_RUN_STEPS,
): Trace {
  const rnd = prng(seed);
  const states = trace.states.slice();
  const steps = trace.steps.slice();
  const choices = trace.schedule.choices.slice();
  let s = states[states.length - 1];
  while (steps.length < maxSteps) {
    const en = enabledThreads(p, s);
    if (en.length === 0) break;
    const t = en[Math.floor(rnd() * en.length)];
    const r = step(p, s, t)!;
    steps.push(makeStep(p, s, t, r.events));
    choices.push(t);
    s = r.state;
    states.push(s);
  }
  return {
    states,
    steps,
    initEvents: trace.initEvents,
    outcome: outcomeOf(p, s),
    schedule: { seed, choices },
  };
}

/** "Run": executes the program once with a random scheduler. */
export function randomRun(p: Program, seed: number): Trace {
  return continueRandom(p, replay(p, [], seed), seed);
}

/** Fast random run that only reports the outcome and choices (used by Stress). */
export function quickRun(
  p: Program,
  seed: number,
): { outcome: Outcome; choices: number[]; steps: TraceStep[] } {
  const t = randomRun(p, seed);
  return { outcome: t.outcome, choices: t.schedule.choices, steps: t.steps };
}

// ---------------------------------------------------------------- encoding

/**
 * Compact, URL-safe encoding: `<seed base36 | x>_<choices>` where choices are
 * base-36 thread ids and runs of 3+ equal ids are written as `<id>*<count>.`
 * Example: {seed: 42, choices: [0,0,0,0,1,2]} -> "16_0*4.12".
 */
export function encodeSchedule(s: Schedule): string {
  // Base-36 seed 33 is 'x', also the historic marker for an unseeded trace.
  let out = (s.seed === null ? 'x' : s.seed === 33 ? '0x' : s.seed.toString(36)) + '_';
  const c = s.choices;
  for (let i = 0; i < c.length;) {
    let j = i;
    while (j < c.length && c[j] === c[i]) j++;
    const ch = c[i].toString(36);
    const n = j - i;
    out += n >= 3 ? `${ch}*${n}.` : ch.repeat(n);
    i = j;
  }
  return out;
}

export function decodeSchedule(text: string): Schedule {
  const m = /^([0-9a-z]+|x)_([0-9a-z*.]*)$/.exec(text.trim());
  if (!m) throw new Error('invalid schedule string');
  const seed = m[1] === 'x' ? null : parseInt(m[1], 36);
  const choices: number[] = [];
  const body = m[2];
  for (let i = 0; i < body.length;) {
    // Cap expansion at the default state-space budget before allocating a run.
    if (choices.length >= 500_000) throw new Error('schedule too long');
    const t = parseInt(body[i], 36);
    if (Number.isNaN(t)) throw new Error('invalid schedule string');
    i++;
    if (body[i] === '*') {
      const end = body.indexOf('.', i);
      if (end < 0) throw new Error('invalid schedule string');
      const count = body.slice(i + 1, end);
      if (!/^[1-9][0-9]*$/.test(count)) throw new Error('invalid schedule string');
      const n = Number(count);
      if (n > 500_000 - choices.length) throw new Error('schedule too long');
      for (let k = 0; k < n; k++) choices.push(t);
      i = end + 1;
    } else choices.push(t);
  }
  return { seed, choices };
}
