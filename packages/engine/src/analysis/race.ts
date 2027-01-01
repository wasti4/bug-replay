// Data-race detection along a trace with vector clocks (DJIT+ style).
//
// Happens-before edges: signal(s) -> later wait(s), unlock(l) -> later lock(l),
// and the end of an atomic block -> the start of a later one. Two accesses to
// the same location race if they come from different threads, at least one is
// a write, and neither happens-before the other.
import type { Pos, Program, TraceStep } from '../types.ts';

export interface Access {
  thread: number;
  loc: string;
  write: boolean;
  /** 1-based step number in the trace */
  step: number;
  pos: Pos;
  value: number;
}

export interface RaceReport {
  loc: string;
  first: Access;
  second: Access;
}

export function detectRaces(p: Program, steps: TraceStep[]): RaceReport[] {
  const n = p.threads.length;
  const C: number[][] = Array.from({ length: n }, (_, t) => {
    const c = new Array<number>(n).fill(0);
    c[t] = 1;
    return c;
  });
  const syncClock = new Map<string, number[]>();
  const lastWrite = new Map<string, { acc: Access; epoch: number }>();
  const reads = new Map<string, Map<number, { acc: Access; epoch: number }>>();
  const races: RaceReport[] = [];
  const seen = new Set<string>();

  const acquire = (t: number, key: string) => {
    const l = syncClock.get(key);
    if (!l) return;
    const c = C[t];
    for (let i = 0; i < n; i++) if (l[i] > c[i]) c[i] = l[i];
  };
  const release = (t: number, key: string) => {
    const l = syncClock.get(key) ?? new Array<number>(n).fill(0);
    const c = C[t];
    for (let i = 0; i < n; i++) if (c[i] > l[i]) l[i] = c[i];
    syncClock.set(key, l);
    c[t]++;
  };
  const report = (a: Access, b: Access) => {
    const key = `${a.loc}|${a.pos.line}:${a.write}|${b.pos.line}:${b.write}`;
    if (seen.has(key)) return;
    seen.add(key);
    races.push({ loc: a.loc, first: a, second: b });
  };
  const hb = (epochThread: number, epoch: number, t: number) => C[t][epochThread] >= epoch;

  steps.forEach((s, i) => {
    for (const e of s.events) {
      if (!('t' in e) || e.t < 0) continue; // the final block runs after every thread: ordered
      const t = e.t;
      switch (e.k) {
        case 'wait':
          acquire(t, 'sem:' + e.obj);
          break;
        case 'signal':
          release(t, 'sem:' + e.obj);
          break;
        case 'lock':
          acquire(t, 'lock:' + e.obj);
          break;
        case 'unlock':
          release(t, 'lock:' + e.obj);
          break;
        case 'atomic':
          acquire(t, '$atomic');
          break;
        case 'atomicEnd':
          release(t, '$atomic');
          break;
        case 'read':
        case 'write': {
          const acc: Access = {
            thread: t,
            loc: e.loc,
            write: e.k === 'write',
            step: i + 1,
            pos: e.pos,
            value: e.value,
          };
          const w = lastWrite.get(e.loc);
          if (w && w.acc.thread !== t && !hb(w.acc.thread, w.epoch, t)) report(w.acc, acc);
          let rs = reads.get(e.loc);
          if (!rs) reads.set(e.loc, (rs = new Map()));
          if (acc.write) {
            for (const [u, r] of rs) if (u !== t && !hb(u, r.epoch, t)) report(r.acc, acc);
            lastWrite.set(e.loc, { acc, epoch: C[t][t] });
          } else rs.set(t, { acc, epoch: C[t][t] });
          break;
        }
      }
    }
  });
  return races;
}
