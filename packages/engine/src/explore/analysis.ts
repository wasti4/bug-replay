// Analyses on the explored state graph:
//  * doomed states via backward reachability from good terminal states,
//  * the point of no return on a trace,
//  * survival probability under a uniformly random scheduler (value iteration).
import type { State } from '../types.ts';
import { stateKey } from '../vm/vm.ts';
import { NodeKind, type StateGraph } from './explore.ts';

export interface GraphAnalysis {
  /** 1 if a good terminal state is reachable from the state */
  canReachGood: Uint8Array;
  /** P(reach a good end | uniformly random scheduler) */
  survival: Float64Array;
  /** true when exploration was incomplete: unexplored states are assumed to be fine */
  approximate: boolean;
  /** number of doomed states */
  doomedCount: number;
}

interface Csr {
  start: Int32Array;
  adj: Int32Array;
}

function buildCsr(n: number, from: number[], to: number[]): Csr {
  const start = new Int32Array(n + 1);
  for (const f of from) start[f + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const adj = new Int32Array(from.length);
  for (let e = 0; e < from.length; e++) adj[fill[from[e]]++] = to[e];
  return { start, adj };
}

export function analyzeGraph(g: StateGraph, maxSweeps = 2000): GraphAnalysis {
  const n = g.count;
  const approximate = !g.complete;
  const optimistic = (k: number) => k === NodeKind.good || k === NodeKind.frontier;

  // Backward reachability from good (and, if incomplete, unknown) states.
  const rev = buildCsr(n, g.eTo, g.eFrom);
  const canReachGood = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qt = 0;
  for (let i = 0; i < n; i++)
    if (optimistic(g.kind[i])) {
      canReachGood[i] = 1;
      queue[qt++] = i;
    }
  for (let qh = 0; qh < qt; qh++) {
    const v = queue[qh];
    for (let e = rev.start[v]; e < rev.start[v + 1]; e++) {
      const u = rev.adj[e];
      if (!canReachGood[u]) {
        canReachGood[u] = 1;
        queue[qt++] = u;
      }
    }
  }
  let doomedCount = 0;
  for (let i = 0; i < n; i++) if (!canReachGood[i]) doomedCount++;

  // Survival: P(s) = mean of P(successors); good = 1, bad = 0. Gauss-Seidel
  // sweeps in reverse BFS order converge in one sweep on acyclic graphs.
  const fwd = buildCsr(n, g.eFrom, g.eTo);
  const P = new Float64Array(n);
  for (let i = 0; i < n; i++) P[i] = optimistic(g.kind[i]) ? 1 : 0;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let delta = 0;
    for (let v = n - 1; v >= 0; v--) {
      if (g.kind[v] !== NodeKind.inner) continue;
      const a = fwd.start[v];
      const b = fwd.start[v + 1];
      if (b === a) continue;
      if (!canReachGood[v]) continue; // doomed: exactly 0
      let sum = 0;
      for (let e = a; e < b; e++) sum += P[fwd.adj[e]];
      const nv = sum / (b - a);
      const d = Math.abs(nv - P[v]);
      if (d > delta) delta = d;
      P[v] = nv;
    }
    if (delta < 1e-12) break;
  }
  return { canReachGood, survival: P, approximate, doomedCount };
}

export interface TraceAnnotations {
  /** graph node id of each trace state (-1 if not in the graph) */
  ids: number[];
  doomed: (boolean | null)[];
  survival: (number | null)[];
  /** index of the first doomed state (0 = the initial state), null if none */
  pointOfNoReturn: number | null;
  approximate: boolean;
}

export function annotateStates(g: StateGraph, a: GraphAnalysis, states: State[]): TraceAnnotations {
  const ids = states.map((s) => g.keys.get(stateKey(s)) ?? -1);
  const doomed = ids.map((id) => (id < 0 ? null : !a.canReachGood[id]));
  const survival = ids.map((id) => (id < 0 ? null : a.survival[id]));
  const pointOfNoReturn = firstDoomed(doomed);
  return { ids, doomed, survival, pointOfNoReturn, approximate: a.approximate };
}

/** The first doomed state on a trace: after it the bug is inevitable. */
export function firstDoomed(doomed: (boolean | null)[]): number | null {
  const i = doomed.findIndex((d) => d === true);
  return i < 0 ? null : i;
}
