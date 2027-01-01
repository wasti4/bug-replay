import { describe, expect, it } from 'vitest';
import {
  blockedOn,
  enabledThreads,
  initialState,
  outcomeOf,
  randomRun,
  replay,
  step,
} from '../src/index.ts';
import { prog } from './helpers.ts';

describe('interpreter semantics', () => {
  it('wait() is only enabled when the semaphore is positive', () => {
    const p = prog('semaphore s = 0; thread A { wait(s); } thread B { signal(s); }');
    const s0 = initialState(p).state;
    expect(enabledThreads(p, s0)).toEqual([1]);
    expect(blockedOn(p, s0, 0)?.obj).toBe('s');
    const s1 = step(p, s0, 1)!.state;
    expect(s1.sems[0]).toBe(1);
    expect(enabledThreads(p, s1)).toEqual([0]);
    const s2 = step(p, s1, 0)!.state;
    expect(s2.sems[0]).toBe(0);
    expect(outcomeOf(p, s2)).toBe('ok');
  });

  it('lock() blocks while another thread owns the lock', () => {
    const p = prog('lock l; thread A { lock(l); unlock(l); } thread B { lock(l); unlock(l); }');
    const s1 = step(p, initialState(p).state, 0)!.state;
    expect(s1.locks[0]).toBe(0);
    expect(enabledThreads(p, s1)).toEqual([0]);
    expect(step(p, s1, 1)).toBeNull();
  });

  it('unlock() of a lock owned by another thread is a runtime error', () => {
    const p = prog('lock l; thread A { lock(l); } thread B { unlock(l); }');
    const t = replay(p, [0, 1]);
    expect(t.outcome).toBe('runtime');
    expect(t.states[2].error?.message).toMatch(/does not own it.*A/);
  });

  it('re-locking an owned lock deadlocks', () => {
    const p = prog('lock l; thread A { lock(l); lock(l); }');
    expect(replay(p, [0]).outcome).toBe('deadlock');
  });

  it('detects deadlock when all live threads are blocked', () => {
    const p = prog(
      'semaphore a = 1; semaphore b = 1; thread X { wait(a); wait(b); } thread Y { wait(b); wait(a); }',
    );
    expect(replay(p, [0, 1]).outcome).toBe('deadlock');
  });

  it('runs the final block after all threads and checks asserts', () => {
    const p = prog('int x; thread A { x = 1; } final { assert(x == 2); }');
    const t = replay(p, [0]);
    expect(t.outcome).toBe('assert');
    expect(t.steps[0].events.some((e) => e.k === 'final' && !e.ok)).toBe(true);
  });

  it('reports out-of-bounds array accesses', () => {
    const p = prog('int a[2]; thread A { a[2] = 1; }');
    expect(replay(p, [0]).outcome).toBe('runtime');
  });

  it('bounds while loops with MAX_LOOP', () => {
    const p = prog('int x; thread A { while (x == 0) { skip; } }');
    const t = randomRun(p, 1);
    expect(t.outcome).toBe('bound');
    expect(t.states.at(-1)!.error?.message).toMatch(/MAX_LOOP/);
  });

  it('atomic blocks run as one step and block as a whole', () => {
    const p = prog(
      'semaphore s = 0; int x; thread A { atomic { x = 1; wait(s); } } thread B { signal(s); }',
    );
    const s0 = initialState(p).state;
    expect(enabledThreads(p, s0)).toEqual([1]);
    const t = replay(p, [1, 0]);
    expect(t.steps[1].events.filter((e) => e.k === 'write' || e.k === 'wait')).toHaveLength(2);
    expect(t.outcome).toBe('ok');
  });

  it('prints formatted values', () => {
    const p = prog('bool f = true; thread A { int v = 7; print("v", v, f); }');
    const t = replay(p, [0]);
    const pr = t.steps[0].events.find((e) => e.k === 'print');
    expect(pr && pr.k === 'print' && pr.text).toBe('v 7 true');
  });

  it('random runs are deterministic for a given seed', () => {
    const p = prog('int c; thread W[3] { c = c + 1; c = c + 1; }');
    const a = randomRun(p, 1234);
    const b = randomRun(p, 1234);
    expect(a.schedule.choices).toEqual(b.schedule.choices);
    const r = replay(p, a.schedule.choices);
    expect(r.states.at(-1)).toEqual(a.states.at(-1));
  });
});
