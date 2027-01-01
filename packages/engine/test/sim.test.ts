import { describe, expect, it } from 'vitest';
import { learn, SCENARIOS, scenarioById, simulate, type Recording } from '../src/index.ts';
import { prog } from './helpers.ts';

const runScenario = (id: string) => simulate(prog(scenarioById(id)!.source));
const kinds = (r: Recording) => r.events.map((e) => e.kind);

describe('deterministic simulator', () => {
  it('1. two threads locking in conflicting order deadlock, with the real cycle', () => {
    const r = runScenario('circular-wait');
    expect(r.outcome).toBe('deadlock');
    expect(kinds(r)).toEqual(['start', 'acquire', 'acquire', 'request', 'request', 'deadlock']);
    expect(r.deadlock!.threads).toEqual([0, 1]);
    expect(r.deadlock!.edges).toEqual([
      { from: 0, to: 1, resource: 'accountB' },
      { from: 1, to: 0, resource: 'accountA' },
    ]);
    expect(r.deadlock!.explanation).toContain(
      'TransferAB holds accountA and waits for accountB, held by TransferBA.',
    );
    expect(r.deadlock!.explanation).toContain(
      'TransferBA holds accountB and waits for accountA, held by TransferAB.',
    );
  });

  it('the dining philosophers deadlock: every philosopher holds one fork', () => {
    const r = runScenario('philosophers-deadlock');
    expect(r.outcome).toBe('deadlock');
    expect(r.deadlock!.threads).toEqual([0, 1, 2]);
    const end = r.snapshots[r.snapshots.length - 1];
    expect(end.threads.map((t) => [t.status, t.holds, t.requests])).toEqual([
      ['waiting', ['fork[0]'], 'fork[1]'],
      ['waiting', ['fork[1]'], 'fork[2]'],
      ['waiting', ['fork[2]'], 'fork[0]'],
    ]);
  });

  it('2. a thread that waits temporarily is not a deadlock and later proceeds', () => {
    const r = runScenario('philosophers-ordered');
    expect(r.outcome).toBe('completed');
    const firstWait = r.events.findIndex((e) => e.kind === 'request');
    expect(firstWait).toBeGreaterThan(0);
    const snap = r.snapshots[firstWait];
    expect(snap.threads.some((t) => t.status === 'waiting')).toBe(true);
    expect(snap.cycle).toBeNull();
    // the waiting thread later acquires the resource it asked for
    const waiter = r.events[firstWait];
    expect(
      r.events.some(
        (e, i) =>
          i > firstWait &&
          e.kind === 'acquire' &&
          e.thread === waiter.thread &&
          e.resource === waiter.resource,
      ),
    ).toBe(true);
  });

  it('3. a scenario without contention completes successfully', () => {
    const r = simulate(
      prog(`lock m;
        int x = 0;
        thread T[2] { lock(m); x = x + 1; unlock(m); }
        final { assert(x == 2); }`),
    );
    expect(r.outcome).toBe('completed');
    expect(r.deadlock).toBeNull();
    expect(r.events[r.events.length - 1].text).toBe('All threads finished. No deadlock.');
    const end = r.snapshots[r.snapshots.length - 1];
    expect(end.threads.every((t) => t.status === 'finished')).toBe(true);
    expect(end.resources.every((res) => res.available)).toBe(true);
  });

  it('4a. releasing a lock the thread does not own is a simulation error', () => {
    const r = simulate(
      prog(`lock m;
        thread A { lock(m); }
        thread B { unlock(m); }`),
    );
    expect(r.outcome).toBe('error');
    expect(r.message).toMatch(/unlock\(m\) by a thread that does not own it/);
    expect(r.events[r.events.length - 1].kind).toBe('error');
  });

  it('4b. acquiring a resource that does not exist is a simulation error', () => {
    const r = simulate(prog(`lock fork[2]; thread A { int i = 2; lock(fork[i]); }`));
    expect(r.outcome).toBe('error');
    expect(r.message).toMatch(/out of (range|bounds)/i);
  });

  it('5. resource ownership is correct after every operation', () => {
    for (const sc of SCENARIOS) {
      const r = runScenario(sc.id);
      r.events.forEach((e, i) => {
        const snap = r.snapshots[i];
        for (const res of snap.resources.filter((x) => x.kind === 'lock')) {
          // owner <-> holds are consistent, and available <=> no owner
          expect(res.available).toBe(res.owner === null);
          if (res.owner !== null) expect(snap.threads[res.owner].holds).toContain(res.name);
        }
        for (const t of snap.threads)
          for (const h of t.holds)
            expect(snap.resources.find((x) => x.name === h)!.owner).toBe(t.index);
        if (e.kind === 'acquire')
          expect(snap.resources.find((x) => x.name === e.resource)!.owner).toBe(e.thread);
        if (e.kind === 'release')
          expect(snap.resources.find((x) => x.name === e.resource)!.available).toBe(true);
      });
    }
  });

  it('6. records one snapshot per event, numbered in order, deterministically', () => {
    for (const sc of SCENARIOS) {
      const a = runScenario(sc.id);
      expect(a.snapshots).toHaveLength(a.events.length);
      a.events.forEach((e, i) => expect(e.index).toBe(i));
      expect(a.events[0].kind).toBe('start');
      expect(a.snapshots[0].resources.every((res) => res.available)).toBe(true);
      expect(runScenario(sc.id)).toEqual(a); // same scenario, same trace
    }
  });

  it('a thread blocked on a semaphore nobody signals is "stuck", not a cycle', () => {
    const r = simulate(prog(`semaphore s = 0; thread A { wait(s); }`));
    expect(r.outcome).toBe('stuck');
    expect(r.deadlock).toBeNull();
    expect(r.message).toContain('A waits for s');
  });

  it('a thread re-locking its own lock is a one-thread cycle', () => {
    const r = simulate(prog(`lock m; thread A { lock(m); lock(m); }`));
    expect(r.outcome).toBe('deadlock');
    expect(r.deadlock!.threads).toEqual([0]);
    expect(r.deadlock!.explanation).toContain('a lock it already holds');
  });
});

describe('session: run, navigate, reset, switch, what if', () => {
  it('7. Previous / Next / First / Last move over the recorded snapshots only', () => {
    let s = learn.run(learn.newSession('philosophers-deadlock'));
    const rec = s.recording!;
    expect(s.cursor).toBe(0);
    s = learn.next(learn.next(s));
    expect(learn.current(s)!.snapshot).toBe(rec.snapshots[2]);
    expect(learn.current(s)!.event.text).toBe('Philosopher 1 acquires fork[1].');
    s = learn.prev(s);
    expect(learn.current(s)!.snapshot).toBe(rec.snapshots[1]);
    s = learn.last(s);
    expect(s.cursor).toBe(rec.events.length - 1);
    expect(learn.next(s).cursor).toBe(s.cursor); // clamped
    s = learn.first(s);
    expect(s.cursor).toBe(0);
    expect(learn.prev(s).cursor).toBe(0);
    expect(s.recording).toBe(rec); // navigation never re-runs
  });

  it('the deadlock explanation appears only once the deadlock event is reached', () => {
    let s = learn.run(learn.newSession('philosophers-deadlock'));
    expect(learn.visibleDeadlock(s)).toBeNull();
    s = learn.select(s, 6);
    expect(learn.visibleDeadlock(s)).toBeNull();
    s = learn.last(s);
    expect(learn.visibleDeadlock(s)!.threads).toEqual([0, 1, 2]);
  });

  it('8. Reset clears the recorded history; running again gives the same result', () => {
    const ran = learn.last(learn.run(learn.newSession('philosophers-deadlock')));
    const s = learn.reset(ran);
    expect(s.recording).toBeNull();
    expect(s.cursor).toBe(0);
    expect(learn.current(s)).toBeNull();
    expect(s.scenarioId).toBe('philosophers-deadlock');
    expect(learn.run(s).recording).toEqual(ran.recording);
  });

  it('9. switching scenarios drops stale events, what-if and deadlock info', () => {
    let s = learn.runWhatIf(learn.last(learn.run(learn.newSession('philosophers-deadlock'))));
    s = learn.switchScenario(s, 'philosophers-ordered');
    expect(s).toEqual(learn.newSession('philosophers-ordered'));
    expect(learn.visibleDeadlock(s)).toBeNull();
  });

  it('10. What if? runs the ordered alternative, which avoids the deadlock in every interleaving', () => {
    for (const id of ['philosophers-deadlock', 'circular-wait']) {
      const s = learn.runWhatIf(learn.run(learn.newSession(id)));
      expect(s.recording!.outcome).toBe('deadlock');
      expect(s.whatIf!.recording.outcome).toBe('completed');
      expect(s.whatIf!.verification).toMatchObject({ complete: true, deadlockFree: true });
      expect(s.active).toBe('whatif');
      expect(learn.showRun(s, 'original').cursor).toBe(0);
    }
  });

  it('the original scenarios really can deadlock (exhaustive check agrees)', async () => {
    const { hunt } = await import('../src/explore/hunt.ts');
    expect(
      hunt(prog(scenarioById('philosophers-deadlock')!.source)).stats.deadlocks,
    ).toBeGreaterThan(0);
    expect(hunt(prog(scenarioById('philosophers-ordered')!.source)).stats.deadlocks).toBe(0);
  });
});
