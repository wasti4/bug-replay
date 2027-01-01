// Deterministic step-by-step simulator for the simple ("Learn") mode.
//
// Runs a program with a fixed round-robin scheduler and records every event
// together with a snapshot of the state right after it, so the UI can replay
// the history without re-running anything. Deadlocks are detected from a
// thread -> thread wait-for graph (A -> B: A waits for a lock held by B).
import { formatValue, initialState, isDone, isEnabled, blockedOn, step } from '../vm/vm.ts';
import type { Ev, Program, State } from '../types.ts';

export type ThreadStatus = 'ready' | 'running' | 'waiting' | 'finished';

export interface ThreadView {
  index: number;
  name: string;
  status: ThreadStatus;
  /** locks this thread owns */
  holds: string[];
  /** the lock / semaphore the thread is waiting for */
  requests: string | null;
  /** source line of the next operation, null when finished */
  line: number | null;
}

export interface ResourceView {
  name: string;
  kind: 'lock' | 'semaphore';
  /** owning thread (locks only) */
  owner: number | null;
  available: boolean;
  /** semaphore counter (semaphores only) */
  value: number | null;
}

/** A -> B: thread `from` waits for `resource`, held by thread `to`. */
export interface WaitEdge {
  from: number;
  to: number;
  resource: string;
}

export interface Snapshot {
  threads: ThreadView[];
  resources: ResourceView[];
  waitFor: WaitEdge[];
  /** threads on a wait-for cycle, in cycle order; null if there is none */
  cycle: number[] | null;
  variables: { name: string; value: string }[];
  output: string[];
}

export type SimEventKind =
  | 'start'
  | 'acquire'
  | 'release'
  | 'request'
  | 'print'
  | 'write'
  | 'read'
  | 'finish'
  | 'completed'
  | 'deadlock'
  | 'stuck'
  | 'error';

export interface SimEvent {
  index: number;
  kind: SimEventKind;
  /** acting thread; null for start / outcome events */
  thread: number | null;
  resource: string | null;
  text: string;
  line: number | null;
}

export type SimOutcome = 'completed' | 'deadlock' | 'stuck' | 'error';

export interface DeadlockInfo {
  /** threads on the cycle, in order */
  threads: number[];
  /** the cycle's edges, in order */
  edges: WaitEdge[];
  explanation: string;
}

export interface Recording {
  events: SimEvent[];
  /** snapshots[i] = state immediately after events[i] */
  snapshots: Snapshot[];
  outcome: SimOutcome;
  deadlock: DeadlockInfo | null;
  /** message for outcome 'error' (or 'stuck') */
  message: string | null;
  /** the thread stepped at each engine step (replayable with `replay`) */
  choices: number[];
}

export interface SimulateOptions {
  /** safety limit; programs in the scenarios need well under 100 events */
  maxEvents?: number;
}

/** Names of every lock / semaphore slot, e.g. "fork[1]". */
function slotNames(objs: Program['locks']): string[] {
  const out: string[] = [];
  for (const o of objs) {
    if (o.size === 0) out[o.offset] = o.name;
    else for (let i = 0; i < o.size; i++) out[o.offset + i] = `${o.name}[${i}]`;
  }
  return out;
}

/** Wait-for edges between threads that are waiting on an owned lock. */
export function waitForEdges(p: Program, s: State, waiting: ReadonlySet<number>): WaitEdge[] {
  const edges: WaitEdge[] = [];
  for (const t of [...waiting].sort((a, b) => a - b)) {
    const b = blockedOn(p, s, t);
    if (!b || b.kind !== 'lock') continue;
    const owner = s.locks[b.slot];
    if (owner >= 0) edges.push({ from: t, to: owner, resource: b.obj });
  }
  return edges;
}

/** Finds a cycle in the wait-for graph; returns its threads in order, or null. */
export function findCycle(edges: WaitEdge[]): number[] | null {
  const next = new Map<number, number[]>();
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  const state = new Map<number, 1 | 2>(); // 1 = on the DFS stack, 2 = finished
  const stack: number[] = [];
  const dfs = (u: number): number[] | null => {
    state.set(u, 1);
    stack.push(u);
    for (const v of next.get(u) ?? []) {
      if (state.get(v) === 1) return stack.slice(stack.indexOf(v));
      if (!state.has(v)) {
        const c = dfs(v);
        if (c) return c;
      }
    }
    stack.pop();
    state.set(u, 2);
    return null;
  };
  for (const u of [...next.keys()].sort((a, b) => a - b)) {
    if (state.has(u)) continue;
    const c = dfs(u);
    if (c) return c;
  }
  return null;
}

function snapshot(
  p: Program,
  s: State,
  waiting: ReadonlySet<number>,
  running: number | null,
  output: string[],
): Snapshot {
  const lockNames = slotNames(p.locks);
  const semNames = slotNames(p.sems);
  const threads: ThreadView[] = p.threads.map((th, t) => {
    const done = isDone(p, s, t);
    const b = done ? null : blockedOn(p, s, t);
    const isWaiting = !done && waiting.has(t) && b !== null;
    const code = th.code[s.pcs[t]];
    return {
      index: t,
      name: th.label,
      status: done ? 'finished' : isWaiting ? 'waiting' : t === running ? 'running' : 'ready',
      holds: lockNames.filter((_, slot) => s.locks[slot] === t),
      requests: isWaiting ? b.obj : null,
      line: done || !code ? null : code.pos.line,
    };
  });
  const resources: ResourceView[] = [
    ...lockNames.map((name, slot) => ({
      name,
      kind: 'lock' as const,
      owner: s.locks[slot] >= 0 ? s.locks[slot] : null,
      available: s.locks[slot] === -1,
      value: null,
    })),
    ...semNames.map((name, slot) => ({
      name,
      kind: 'semaphore' as const,
      owner: null,
      available: s.sems[slot] > 0,
      value: s.sems[slot],
    })),
  ];
  const variables = p.globals.flatMap((g) =>
    g.size === 0
      ? [{ name: g.name, value: formatValue(s.globals[g.offset], g.type) }]
      : Array.from({ length: g.size }, (_, i) => ({
          name: `${g.name}[${i}]`,
          value: formatValue(s.globals[g.offset + i], g.type),
        })),
  );
  const waitFor = waitForEdges(p, s, waiting);
  return { threads, resources, waitFor, cycle: findCycle(waitFor), variables, output: [...output] };
}

/** Plain-language explanation of a wait-for cycle, built from the actual state. */
export function explainCycle(p: Program, snap: Snapshot, cycle: number[]): DeadlockInfo {
  const edges = cycle.map((t) => snap.waitFor.find((e) => e.from === t)!);
  const name = (t: number) => p.threads[t].label;
  const parts = edges.map((e) => {
    const held = snap.threads[e.from].holds;
    const holds = held.length ? `holds ${held.join(' and ')} and ` : '';
    return `${name(e.from)} ${holds}waits for ${e.resource}, held by ${name(e.to)}.`;
  });
  const explanation =
    cycle.length === 1
      ? `${parts[0]} A thread is waiting for a lock it already holds, so it can never continue.`
      : `${parts.join(' ')} None of these threads can proceed: each one waits for a lock held by the next one in the cycle, and no lock will ever be released.`;
  return { threads: cycle, edges, explanation };
}

function describe(p: Program, ev: Ev, wasWaiting: boolean): Omit<SimEvent, 'index'> | null {
  const who = (t: number) => p.threads[t]?.label ?? 'final';
  const again = wasWaiting ? ' (it was waiting)' : '';
  switch (ev.k) {
    case 'lock':
      return {
        kind: 'acquire',
        thread: ev.t,
        resource: ev.obj,
        text: `${who(ev.t)} acquires ${ev.obj}${again}.`,
        line: ev.pos.line,
      };
    case 'wait':
      return {
        kind: 'acquire',
        thread: ev.t,
        resource: ev.obj,
        text: `${who(ev.t)} passes wait(${ev.obj})${again}; ${ev.obj} is now ${ev.value}.`,
        line: ev.pos.line,
      };
    case 'unlock':
      return {
        kind: 'release',
        thread: ev.t,
        resource: ev.obj,
        text: `${who(ev.t)} releases ${ev.obj}.`,
        line: ev.pos.line,
      };
    case 'signal':
      return {
        kind: 'release',
        thread: ev.t,
        resource: ev.obj,
        text: `${who(ev.t)} signals ${ev.obj}; ${ev.obj} is now ${ev.value}.`,
        line: ev.pos.line,
      };
    case 'print':
      return {
        kind: 'print',
        thread: ev.t,
        resource: null,
        text: `${who(ev.t)} prints "${ev.text}".`,
        line: ev.pos.line,
      };
    case 'write':
      return {
        kind: 'write',
        thread: ev.t,
        resource: null,
        text: `${who(ev.t)} sets ${ev.loc} = ${formatValue(ev.value, ev.type)}.`,
        line: ev.pos.line,
      };
    case 'read':
      return {
        kind: 'read',
        thread: ev.t,
        resource: null,
        text: `${who(ev.t)} reads ${ev.loc} = ${formatValue(ev.value, ev.type)}.`,
        line: ev.pos.line,
      };
    case 'error':
      return {
        kind: 'error',
        thread: ev.t,
        resource: null,
        text: `Error in ${who(ev.t)}: ${ev.message}.`,
        line: ev.pos.line,
      };
    case 'assert':
      return ev.ok
        ? null
        : {
            kind: 'error',
            thread: ev.t >= 0 ? ev.t : null,
            resource: null,
            text: `Assertion failed: ${ev.text}.`,
            line: ev.pos.line,
          };
    default:
      return null;
  }
}

/**
 * Runs the program with a deterministic round-robin scheduler: threads take
 * turns, one atomic operation per turn. A thread whose next operation cannot
 * proceed records a "request … waits" event once and is skipped until the
 * resource becomes available. The run ends when every thread finished, an
 * error occurred, or no thread can make progress (deadlock / stuck).
 */
export function simulate(p: Program, opts: SimulateOptions = {}): Recording {
  const maxEvents = opts.maxEvents ?? 2000;
  const n = p.threads.length;
  const events: SimEvent[] = [];
  const snapshots: Snapshot[] = [];
  const output: string[] = [];
  const waiting = new Set<number>();
  let s = initialState(p).state;
  let running: number | null = null;
  const choices: number[] = [];

  const push = (e: Omit<SimEvent, 'index'>) => {
    events.push({ ...e, index: events.length });
    snapshots.push(snapshot(p, s, waiting, running, output));
  };
  const nRes =
    p.locks.reduce((a, o) => a + Math.max(o.size, 1), 0) +
    p.sems.reduce((a, o) => a + Math.max(o.size, 1), 0);
  push({
    kind: 'start',
    thread: null,
    resource: null,
    text: `Simulation starts: ${n} thread${n === 1 ? '' : 's'}, ${nRes} resource${nRes === 1 ? '' : 's'}, all resources free.`,
    line: null,
  });

  let rr = 0; // next thread to get a turn
  for (;;) {
    if (s.phase === 'error') {
      const msg = s.error!.message;
      if (events[events.length - 1].kind !== 'error')
        push({ kind: 'error', thread: null, resource: null, text: `Error: ${msg}.`, line: null });
      return { events, snapshots, outcome: 'error', deadlock: null, message: msg, choices };
    }
    if (s.phase === 'ok') {
      running = null;
      push({
        kind: 'completed',
        thread: null,
        resource: null,
        text: 'All threads finished. No deadlock.',
        line: null,
      });
      return { events, snapshots, outcome: 'completed', deadlock: null, message: null, choices };
    }
    if (events.length >= maxEvents) {
      const msg = `stopped after ${maxEvents} events`;
      push({ kind: 'stuck', thread: null, resource: null, text: `Simulation ${msg}.`, line: null });
      return { events, snapshots, outcome: 'stuck', deadlock: null, message: msg, choices };
    }

    let acted = false;
    for (let k = 0; k < n && !acted; k++) {
      const t = (rr + k) % n;
      if (isDone(p, s, t)) continue;
      if (isEnabled(p, s, t)) {
        const wasWaiting = waiting.delete(t);
        const r = step(p, s, t)!;
        s = r.state;
        choices.push(t);
        running = t;
        const described = r.events
          .map((ev) => describe(p, ev, wasWaiting))
          .filter((x): x is Omit<SimEvent, 'index'> => x !== null);
        for (const ev of r.events) if (ev.k === 'print') output.push(ev.text);
        // one event per operation; a step that only touched local state is still shown
        if (described.length === 0)
          described.push({
            kind: 'read',
            thread: t,
            resource: null,
            text: `${p.threads[t].label} continues.`,
            line: null,
          });
        for (const d of described) push(d);
        if (isDone(p, s, t) && s.phase !== 'error') {
          running = null;
          push({
            kind: 'finish',
            thread: t,
            resource: null,
            text: `${p.threads[t].label} finishes.`,
            line: null,
          });
        }
        rr = t + 1;
        acted = true;
      } else if (!waiting.has(t)) {
        const b = blockedOn(p, s, t);
        if (!b) continue;
        waiting.add(t);
        running = null;
        const owner = b.kind === 'lock' ? s.locks[b.slot] : -1;
        const heldBy = owner >= 0 ? `, held by ${p.threads[owner].label}` : '';
        push({
          kind: 'request',
          thread: t,
          resource: b.obj,
          text: `${p.threads[t].label} requests ${b.obj} and waits${heldBy}.`,
          line: b.pos.line,
        });
        rr = t + 1;
        acted = true;
      }
    }
    if (acted) continue;

    // nobody can run and every blocked thread has announced its request
    running = null;
    const snap = snapshot(p, s, waiting, null, output);
    if (snap.cycle) {
      const info = explainCycle(p, snap, snap.cycle);
      const names = info.threads.map((t) => p.threads[t].label);
      push({
        kind: 'deadlock',
        thread: null,
        resource: null,
        text: `Deadlock detected: ${names.join(' → ')} → ${names[0]}.`,
        line: null,
      });
      return { events, snapshots, outcome: 'deadlock', deadlock: info, message: null, choices };
    }
    const blocked = snap.threads.filter((t) => t.status === 'waiting');
    const msg = `${blocked.map((t) => `${t.name} waits for ${t.requests}`).join('; ')}, and no running thread can release it`;
    push({
      kind: 'stuck',
      thread: null,
      resource: null,
      text: `No thread can proceed: ${msg}.`,
      line: null,
    });
    return { events, snapshots, outcome: 'stuck', deadlock: null, message: msg, choices };
  }
}
