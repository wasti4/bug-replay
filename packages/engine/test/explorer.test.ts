import { describe, expect, it } from 'vitest';
import {
  annotateStates,
  buildReport,
  decodeSchedule,
  encodeSchedule,
  hunt,
  randomRun,
  replay,
  shortestPathToBug,
  stress,
  templateExplanation,
} from '../src/index.ts';
import { example, exampleNames, prog } from './helpers.ts';

const EXPECTED: Record<string, string> = {
  'philosophers-buggy.thr': 'deadlock',
  'philosophers5-buggy.thr': 'deadlock',
  'bank-transfer-buggy.thr': 'deadlock',
  'producer-consumer-buggy.thr': 'deadlock',
  'lost-update-buggy.thr': 'assert',
  'check-then-act-buggy.thr': 'assert',
  'lost-wakeup-buggy.thr': 'deadlock',
};

describe('example gallery regression', () => {
  const names = exampleNames();
  it('has a buggy and a fixed version of every example', () => {
    for (const n of names.filter((x) => x.endsWith('-buggy.thr')))
      expect(names).toContain(n.replace('-buggy', '-fixed'));
    expect(Object.keys(EXPECTED).every((n) => names.includes(n))).toBe(true);
  });

  for (const name of names.filter((n) => n.endsWith('-buggy.thr'))) {
    it(`${name}: Hunt finds the expected bug with a point of no return`, () => {
      const p = example(name);
      const h = hunt(p);
      expect(h.stats.complete).toBe(true);
      expect(h.primary?.kind).toBe(EXPECTED[name]);
      const tr = replay(p, h.primary!.choices);
      expect(tr.outcome).toBe(EXPECTED[name]);
      const ann = annotateStates(h.graph, h.analysis, tr.states);
      const ponr = ann.pointOfNoReturn;
      expect(ponr).not.toBeNull();
      expect(ponr!).toBeGreaterThan(0);
      expect(ponr!).toBeLessThanOrEqual(tr.steps.length);
      expect(ann.survival[ponr!]).toBe(0);
      expect(ann.survival[ponr! - 1]!).toBeGreaterThan(0);
      expect(ann.doomed.at(-1)).toBe(true);
      const rep = buildReport(p, tr, h.primary!.kind, ann, h.stats);
      expect(rep.pointOfNoReturn?.step).toBe(ponr);
      const ex = templateExplanation(rep, 'en');
      expect(ex.summary.length).toBeGreaterThan(10);
      expect(ex.story.length).toBeGreaterThan(0);
    });
  }

  for (const name of names.filter((n) => n.endsWith('-fixed.thr'))) {
    it(`${name}: Hunt explores everything and finds no bug`, () => {
      const h = hunt(example(name));
      expect(h.stats.complete).toBe(true);
      expect(h.findings).toEqual([]);
      expect(h.stats.goodEnds).toBeGreaterThan(0);
      expect(h.analysis.doomedCount).toBe(0);
    });
  }

  it('lost update reports the race on counter', () => {
    const p = example('lost-update-buggy.thr');
    const h = hunt(p);
    expect(h.findings.map((f) => f.kind)).toContain('race');
    const rep = buildReport(p, replay(p, h.primary!.choices), 'assert', null, null);
    expect(rep.races[0].loc).toBe('counter');
  });

  it('philosophers deadlock: wait-for cycle through all three forks, PoNR at the 3rd left fork', () => {
    const p = example('philosophers-buggy.thr');
    const h = hunt(p);
    const tr = replay(p, h.primary!.choices);
    const ann = annotateStates(h.graph, h.analysis, tr.states);
    const rep = buildReport(p, tr, 'deadlock', ann, h.stats);
    expect(rep.totalSteps).toBe(3);
    expect(rep.pointOfNoReturn?.step).toBe(3);
    expect(rep.waitFor!.cycle.filter((id) => id.startsWith('t'))).toHaveLength(3);
    expect(templateExplanation(rep, 'en').root_cause).toMatch(/circular wait/);
    expect(templateExplanation(rep, 'ru').root_cause).toMatch(/циклическое/);
    expect(templateExplanation(rep, 'zh').root_cause).toMatch(/循环等待/);
  });
});

describe('hunt budget and helpers', () => {
  it('reports a bounded (incomplete) search honestly', () => {
    const h = hunt(example('philosophers5-buggy.thr'), { maxStates: 500 });
    expect(h.stats.complete).toBe(false);
    expect(h.stats.stopReason).toBe('max-states');
    expect(h.analysis.approximate).toBe(true);
  });

  it('finds the shortest path to a bug from an intermediate state', () => {
    const p = example('philosophers-buggy.thr');
    const t = replay(p, [0]);
    const path = shortestPathToBug(p, t.states[1]);
    expect(path).toHaveLength(2);
    expect(replay(p, [0, ...path!]).outcome).toBe('deadlock');
  });

  it('stress statistics agree with the survival probability', () => {
    const p = example('bank-transfer-buggy.thr');
    const h = hunt(p);
    const st = stress(p, 2000, 7);
    expect(st.runs).toBe(2000);
    expect(Math.abs(st.ok / st.runs - h.analysis.survival[0])).toBeLessThan(0.05);
  });
});

describe('schedule encoding', () => {
  it('round-trips seeds and run-length encoded choices', () => {
    const cases = [
      { seed: 42, choices: [0, 0, 0, 0, 1, 2] },
      { seed: null, choices: [] },
      { seed: 33, choices: [0] },
      { seed: 0, choices: [15, 15, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 0, 1] },
    ];
    for (const c of cases) expect(decodeSchedule(encodeSchedule(c))).toEqual(c);
    expect(encodeSchedule({ seed: 42, choices: [0, 0, 0, 0, 1, 2] })).toBe('16_0*4.12');
    expect(() => decodeSchedule('nope')).toThrow();
  });

  it('rejects malformed and oversized repeat counts before expansion', () => {
    expect(() => decodeSchedule('x_0*3a.')).toThrow('invalid schedule');
    expect(() => decodeSchedule('x_10*500000.')).toThrow('schedule too long');
  });

  it('a decoded schedule replays to the identical trace', () => {
    const p = prog('int c; thread W[3] { c = c + 1; }');
    const run = randomRun(p, 99);
    const back = decodeSchedule(encodeSchedule(run.schedule));
    expect(replay(p, back.choices).steps).toEqual(run.steps);
  });
});
