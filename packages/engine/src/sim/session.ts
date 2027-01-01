// Pure session logic for the simple mode: run, reset, navigate the recorded
// history, switch scenarios and run "What if?". Every function returns a new
// Session; navigation only moves the cursor over the recorded snapshots and
// never re-runs the simulation.
import { compileOrThrow } from '../compiler/compile.ts';
import { hunt } from '../explore/hunt.ts';
import { scenarioById, type Scenario } from './scenarios.ts';
import {
  simulate,
  type DeadlockInfo,
  type Recording,
  type SimEvent,
  type Snapshot,
} from './simulate.ts';

export interface WhatIfResult {
  scenarioId: string;
  label: string;
  description: string;
  recording: Recording;
  /** exhaustive check of the alternative over every interleaving */
  verification: { states: number; complete: boolean; deadlockFree: boolean };
}

export interface Session {
  scenarioId: string;
  /** null until Run */
  recording: Recording | null;
  whatIf: WhatIfResult | null;
  /** which recording the timeline shows */
  active: 'original' | 'whatif';
  /** index of the selected event in the active recording */
  cursor: number;
}

function scenario(id: string): Scenario {
  const sc = scenarioById(id);
  if (!sc) throw new Error(`unknown scenario: ${id}`);
  return sc;
}

export function newSession(scenarioId: string): Session {
  scenario(scenarioId);
  return { scenarioId, recording: null, whatIf: null, active: 'original', cursor: 0 };
}

/** The recording the timeline currently shows. */
export function activeRecording(s: Session): Recording | null {
  return s.active === 'whatif' ? (s.whatIf?.recording ?? null) : s.recording;
}

export function run(s: Session): Session {
  const recording = simulate(compileOrThrow(scenario(s.scenarioId).source));
  return { ...s, recording, whatIf: null, active: 'original', cursor: 0 };
}

export function reset(s: Session): Session {
  return newSession(s.scenarioId);
}

export function switchScenario(_s: Session, scenarioId: string): Session {
  return newSession(scenarioId);
}

export function select(s: Session, index: number): Session {
  const r = activeRecording(s);
  if (!r) return s;
  return { ...s, cursor: Math.max(0, Math.min(r.events.length - 1, index)) };
}

export const first = (s: Session) => select(s, 0);
export const last = (s: Session) => select(s, Number.MAX_SAFE_INTEGER);
export const next = (s: Session) => select(s, s.cursor + 1);
export const prev = (s: Session) => select(s, s.cursor - 1);

export function current(s: Session): { event: SimEvent; snapshot: Snapshot } | null {
  const r = activeRecording(s);
  if (!r) return null;
  return { event: r.events[s.cursor], snapshot: r.snapshots[s.cursor] };
}

/** The deadlock, but only once the selected event is at or after its detection. */
export function visibleDeadlock(s: Session): DeadlockInfo | null {
  const r = activeRecording(s);
  if (!r || !r.deadlock) return null;
  const at = r.events.findIndex((e) => e.kind === 'deadlock');
  return at >= 0 && s.cursor >= at ? r.deadlock : null;
}

/** Runs the scenario's alternative through the same simulator and verifies it exhaustively. */
export function runWhatIf(s: Session): Session {
  const w = scenario(s.scenarioId).whatIf;
  if (!w) return s;
  const program = compileOrThrow(scenario(w.scenarioId).source);
  const recording = simulate(program);
  const h = hunt(program, { maxStates: 100_000, timeoutMs: 5_000 });
  const whatIf: WhatIfResult = {
    scenarioId: w.scenarioId,
    label: w.label,
    description: w.description,
    recording,
    verification: {
      states: h.stats.states,
      complete: h.stats.complete,
      deadlockFree: h.stats.deadlocks === 0,
    },
  };
  return { ...s, whatIf, active: 'whatif', cursor: 0 };
}

/** Switches the timeline between the original run and the What-if run. */
export function showRun(s: Session, which: 'original' | 'whatif'): Session {
  if (which === 'whatif' && !s.whatIf) return s;
  if (which === 'original' && !s.recording) return s;
  return { ...s, active: which, cursor: 0 };
}
