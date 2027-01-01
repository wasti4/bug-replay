// Hunt: explicit-state model checking by breadth-first search.
//
// Every reachable state is visited once (canonical state keys in a visited
// set); BFS order guarantees the first bug state found has a shortest path.
import type { Ev, Program, RuntimeError, State } from '../types.ts';
import { enabledThreads, initialState, stateKey, step } from '../vm/vm.ts';

export const NodeKind = {
  inner: 0,
  good: 1,
  deadlock: 2,
  assert: 3,
  runtime: 4,
  bound: 5,
  frontier: 6,
} as const;
export type NodeKindValue = (typeof NodeKind)[keyof typeof NodeKind];

export const DEFAULT_MAX_STATES = 500_000;
export const DEFAULT_TIMEOUT_MS = 30_000;

export interface RaceAt {
  t1: number;
  t2: number;
  loc: string;
}

export interface StateGraph {
  program: Program;
  root: State;
  count: number;
  keys: Map<string, number>;
  parent: number[];
  parentThread: number[];
  depth: number[];
  kind: NodeKindValue[];
  errors: Map<number, RuntimeError>;
  races: Map<number, RaceAt>;
  eFrom: number[];
  eTo: number[];
  eThread: number[];
  complete: boolean;
  stopReason: 'max-states' | 'timeout' | 'cancelled' | 'first-bug' | null;
  timeMs: number;
  maxDepth: number;
}

export interface GraphDelta {
  /** [id, parent, depth, kind] tuples */
  nodes: [number, number, number, number][];
  /** [from, to, thread] tuples */
  links: [number, number, number][];
}

export interface ExploreProgress {
  states: number;
  transitions: number;
  depth: number;
  elapsedMs: number;
  delta: GraphDelta;
}

export interface ExploreOptions {
  maxStates?: number;
  timeoutMs?: number;
  /** start state (defaults to the program's initial state) */
  root?: State;
  stopAtFirstBug?: boolean;
  /** only the first `streamLimit` states are streamed to onProgress (default 0) */
  streamLimit?: number;
  progressIntervalMs?: number;
  onProgress?: (p: ExploreProgress) => void;
  shouldStop?: () => boolean;
}

const now = () => globalThis.performance.now();

function classify(s: State, en: number[]): NodeKindValue {
  if (s.phase === 'ok') return NodeKind.good;
  if (s.phase === 'error') {
    const k = s.error!.kind;
    return k === 'assert' ? NodeKind.assert : k === 'bound' ? NodeKind.bound : NodeKind.runtime;
  }
  return en.length === 0 ? NodeKind.deadlock : NodeKind.inner;
}

export function isBugKind(k: number): boolean {
  return (
    k === NodeKind.deadlock ||
    k === NodeKind.assert ||
    k === NodeKind.runtime ||
    k === NodeKind.bound
  );
}

interface Acc {
  loc: string;
  write: boolean;
}

function accessesOf(events: Ev[]): { acc: Acc[]; atomic: boolean } {
  const acc: Acc[] = [];
  let atomic = false;
  for (const e of events) {
    if (e.k === 'read' || e.k === 'write') acc.push({ loc: e.loc, write: e.k === 'write' });
    else if (e.k === 'atomic') atomic = true;
    else if (e.k === 'wait' || e.k === 'signal' || e.k === 'lock' || e.k === 'unlock') break;
  }
  return { acc, atomic };
}

/** Two co-enabled steps of different threads that conflict on a location. */
function findRace(list: { t: number; acc: Acc[]; atomic: boolean }[]): RaceAt | null {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.atomic && b.atomic) continue; // atomic blocks exclude each other
      for (const x of a.acc)
        for (const y of b.acc)
          if (x.loc === y.loc && (x.write || y.write)) return { t1: a.t, t2: b.t, loc: x.loc };
    }
  }
  return null;
}

export function explore(p: Program, opts: ExploreOptions = {}): StateGraph {
  const maxStates = opts.maxStates ?? DEFAULT_MAX_STATES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const streamLimit = opts.streamLimit ?? 0;
  const interval = opts.progressIntervalMs ?? 60;
  const t0 = now();
  const root = opts.root ?? initialState(p).state;
  const g: StateGraph = {
    program: p,
    root,
    count: 0,
    keys: new Map(),
    parent: [],
    parentThread: [],
    depth: [],
    kind: [],
    errors: new Map(),
    races: new Map(),
    eFrom: [],
    eTo: [],
    eThread: [],
    complete: true,
    stopReason: null,
    timeMs: 0,
    maxDepth: 0,
  };
  let delta: GraphDelta = { nodes: [], links: [] };
  let firstBug = false;
  const queue: ({ s: State; id: number; en: number[] } | undefined)[] = [];

  const add = (s: State, parent: number, th: number, depth: number): number => {
    const key = stateKey(s);
    const existing = g.keys.get(key);
    if (existing !== undefined) return existing;
    const id = g.count++;
    g.keys.set(key, id);
    const en = s.phase === 'running' ? enabledThreads(p, s) : [];
    const kind = classify(s, en);
    g.parent.push(parent);
    g.parentThread.push(th);
    g.depth.push(depth);
    g.kind.push(kind);
    if (depth > g.maxDepth) g.maxDepth = depth;
    if (s.error) g.errors.set(id, s.error);
    if (kind === NodeKind.inner) queue.push({ s, id, en });
    else if (isBugKind(kind)) firstBug = true;
    if (id < streamLimit) delta.nodes.push([id, parent, depth, kind]);
    return id;
  };

  const flush = () => {
    if (!opts.onProgress) return;
    opts.onProgress({
      states: g.count,
      transitions: g.eFrom.length,
      depth: g.maxDepth,
      elapsedMs: now() - t0,
      delta,
    });
    delta = { nodes: [], links: [] };
  };

  add(root, -1, -1, 0);
  let head = 0;
  let lastFlush = now();
  let iter = 0;
  while (head < queue.length) {
    if (opts.stopAtFirstBug && firstBug) {
      g.stopReason = 'first-bug';
      break;
    }
    if (g.count >= maxStates) {
      g.stopReason = 'max-states';
      break;
    }
    if ((++iter & 127) === 0) {
      const t = now();
      if (t - t0 > timeoutMs) {
        g.stopReason = 'timeout';
        break;
      }
      if (opts.shouldStop?.()) {
        g.stopReason = 'cancelled';
        break;
      }
      if (t - lastFlush >= interval) {
        lastFlush = t;
        flush();
      }
    }
    const item = queue[head]!;
    queue[head++] = undefined;
    const accs: { t: number; acc: Acc[]; atomic: boolean }[] = [];
    for (const t of item.en) {
      const r = step(p, item.s, t);
      if (!r) continue;
      const nid = add(r.state, item.id, t, g.depth[item.id] + 1);
      g.eFrom.push(item.id);
      g.eTo.push(nid);
      g.eThread.push(t);
      if (item.id < streamLimit && nid < streamLimit) delta.links.push([item.id, nid, t]);
      accs.push({ t, ...accessesOf(r.events) });
    }
    if (accs.length > 1) {
      const race = findRace(accs);
      if (race) g.races.set(item.id, race);
    }
  }
  if (head < queue.length) {
    g.complete = false;
    for (let i = head; i < queue.length; i++) g.kind[queue[i]!.id] = NodeKind.frontier;
  }
  g.timeMs = now() - t0;
  flush();
  return g;
}

/** Thread choices leading from the root to state `id` (shortest, thanks to BFS). */
export function pathTo(g: StateGraph, id: number): number[] {
  const out: number[] = [];
  for (let v = id; g.parent[v] >= 0; v = g.parent[v]) out.push(g.parentThread[v]);
  return out.reverse();
}
