// Resource snapshot + wait-for graph for a state on a trace.
//
// Lock owners are exact. Semaphores have no owner, so two clearly labelled
// heuristics are used:
//  * a semaphore element that starts at 1 is treated as a mutex: its
//    "holders" are threads that did wait() on it and have not signal()ed yet;
//  * otherwise a waiter depends on every unfinished thread that can still
//    reach a signal() of that semaphore in its code ("may signal").
import type { Program, State, TraceStep } from '../types.ts';
import { blockedOn, isDone } from '../vm/vm.ts';

export interface Resource {
  id: string;
  kind: 'sem' | 'lock';
  name: string;
  /** semaphore value, or 1/0 for free/held locks */
  value: number;
  init: number;
  /** exact owner for locks, heuristic holders for mutex-like semaphores */
  holders: number[];
  holdersHeuristic: boolean;
  waiters: number[];
}

export interface WfNode {
  id: string;
  kind: 'thread' | 'resource';
  label: string;
  thread?: number;
}

export interface WfEdge {
  from: string;
  to: string;
  kind: 'waits' | 'holds' | 'may-signal';
  heuristic: boolean;
}

export interface WaitForGraph {
  nodes: WfNode[];
  edges: WfEdge[];
  /** node ids of a circular wait, in order (empty if none) */
  cycle: string[];
}

export const threadNodeId = (t: number) => `t${t}`;
export const resourceId = (kind: 'sem' | 'lock', name: string) => `${kind}:${name}`;

/** All semaphore and lock elements with their current value, holders and waiters. */
export function resourceSnapshot(
  p: Program,
  states: State[],
  steps: TraceStep[],
  i: number,
): Resource[] {
  const s = states[i];
  const out: Resource[] = [];
  const byId = new Map<string, Resource>();
  for (const sem of p.sems) {
    for (let k = 0; k < Math.max(sem.size, 1); k++) {
      const name = sem.size > 0 ? `${sem.name}[${k}]` : sem.name;
      const r: Resource = {
        id: resourceId('sem', name),
        kind: 'sem',
        name,
        value: s.sems[sem.offset + k],
        init: sem.init[k],
        holders: [],
        holdersHeuristic: true,
        waiters: [],
      };
      out.push(r);
      byId.set(r.id, r);
    }
  }
  for (const l of p.locks) {
    for (let k = 0; k < Math.max(l.size, 1); k++) {
      const name = l.size > 0 ? `${l.name}[${k}]` : l.name;
      const owner = s.locks[l.offset + k];
      const r: Resource = {
        id: resourceId('lock', name),
        kind: 'lock',
        name,
        value: owner === -1 ? 1 : 0,
        init: 1,
        holders: owner >= 0 ? [owner] : [],
        holdersHeuristic: false,
        waiters: [],
      };
      out.push(r);
      byId.set(r.id, r);
    }
  }
  // mutex-like semaphores: who did wait() without a matching signal()
  const count = new Map<string, number[]>();
  for (let k = 0; k < i && k < steps.length; k++) {
    for (const e of steps[k].events) {
      if ((e.k === 'wait' || e.k === 'signal') && e.t >= 0) {
        const c = count.get(e.obj) ?? new Array<number>(p.threads.length).fill(0);
        c[e.t] = Math.max(0, c[e.t] + (e.k === 'wait' ? 1 : -1));
        count.set(e.obj, c);
      }
    }
  }
  for (const r of out) {
    if (r.kind !== 'sem' || r.init !== 1) continue;
    const c = count.get(r.name);
    if (c) r.holders = c.flatMap((n, t) => (n > 0 && !isDone(p, s, t) ? [t] : []));
  }
  for (let t = 0; t < p.threads.length; t++) {
    const b = blockedOn(p, s, t);
    if (b) byId.get(resourceId(b.kind, b.obj))?.waiters.push(t);
  }
  return out;
}

/** Semaphore ids (program.sems index) that thread t can still signal from its pc. */
export function reachableSignals(p: Program, s: State, t: number): Set<number> {
  const code = p.threads[t].code;
  const out = new Set<number>();
  const seen = new Uint8Array(code.length + 1);
  const stack = [s.pcs[t]];
  while (stack.length) {
    const pc = stack.pop()!;
    if (pc >= code.length || seen[pc]) continue;
    seen[pc] = 1;
    const op = code[pc];
    if (op.op === 'signal') out.add(op.ref.id);
    if (op.op === 'jmp') stack.push(op.to);
    else if (op.op === 'jz') stack.push(pc + 1, op.to);
    else stack.push(pc + 1);
  }
  return out;
}

export function waitForGraph(
  p: Program,
  states: State[],
  steps: TraceStep[],
  i: number,
): WaitForGraph {
  const s = states[i];
  const res = resourceSnapshot(p, states, steps, i);
  const nodes: WfNode[] = [];
  const edges: WfEdge[] = [];
  const used = new Set<string>();
  const semIdByName = new Map<string, number>();
  p.sems.forEach((sem, id) => {
    for (let k = 0; k < Math.max(sem.size, 1); k++)
      semIdByName.set(sem.size > 0 ? `${sem.name}[${k}]` : sem.name, id);
  });
  for (const r of res) {
    if (r.waiters.length === 0 && r.holders.length === 0) continue;
    used.add(r.id);
    for (const w of r.waiters)
      edges.push({ from: threadNodeId(w), to: r.id, kind: 'waits', heuristic: false });
    for (const h of r.holders)
      edges.push({ from: r.id, to: threadNodeId(h), kind: 'holds', heuristic: r.holdersHeuristic });
    if (r.kind === 'sem' && r.waiters.length > 0 && r.holders.length === 0) {
      const semId = semIdByName.get(r.name)!;
      for (let t = 0; t < p.threads.length; t++) {
        if (isDone(p, s, t) || r.waiters.includes(t)) continue;
        if (reachableSignals(p, s, t).has(semId))
          edges.push({ from: r.id, to: threadNodeId(t), kind: 'may-signal', heuristic: true });
      }
    }
  }
  const threadsUsed = new Set<number>();
  for (const e of edges) {
    for (const id of [e.from, e.to]) if (id.startsWith('t')) threadsUsed.add(Number(id.slice(1)));
  }
  for (const t of [...threadsUsed].sort((a, b) => a - b))
    nodes.push({ id: threadNodeId(t), kind: 'thread', label: p.threads[t].label, thread: t });
  for (const r of res)
    if (used.has(r.id)) nodes.push({ id: r.id, kind: 'resource', label: r.name });
  return { nodes, edges, cycle: findCycle(nodes, edges) };
}

function findCycle(nodes: WfNode[], edges: WfEdge[]): string[] {
  const adj = new Map<string, string[]>();
  for (const e of edges) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
  const color = new Map<string, number>();
  const stack: string[] = [];
  let found: string[] = [];
  const dfs = (v: string): boolean => {
    color.set(v, 1);
    stack.push(v);
    for (const w of adj.get(v) ?? []) {
      const c = color.get(w) ?? 0;
      if (c === 1) {
        found = stack.slice(stack.indexOf(w));
        return true;
      }
      if (c === 0 && dfs(w)) return true;
    }
    stack.pop();
    color.set(v, 2);
    return false;
  };
  for (const n of nodes) if (n.kind === 'thread' && !color.get(n.id) && dfs(n.id)) break;
  return found;
}
