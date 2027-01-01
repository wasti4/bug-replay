import { describe, expect, it } from 'vitest';
import {
  analyzeGraph,
  detectRaces,
  firstDoomed,
  NodeKind,
  randomRun,
  replay,
  type StateGraph,
} from '../src/index.ts';
import { prog } from './helpers.ts';

/** Builds a minimal StateGraph from kinds and edges for analysis tests. */
function graph(kinds: number[], edges: [number, number][], complete = true): StateGraph {
  return {
    count: kinds.length,
    kind: kinds,
    eFrom: edges.map((e) => e[0]),
    eTo: edges.map((e) => e[1]),
    eThread: edges.map(() => 0),
    complete,
  } as unknown as StateGraph;
}
const { inner: I, good: G, deadlock: D } = NodeKind;

describe('point of no return and survival on hand-made graphs', () => {
  it('diamond: one branch doomed', () => {
    // 0 -> 1 -> 3(good); 0 -> 2 -> 4(deadlock)
    const a = analyzeGraph(
      graph(
        [I, I, I, G, D],
        [
          [0, 1],
          [0, 2],
          [1, 3],
          [2, 4],
        ],
      ),
    );
    expect([...a.canReachGood]).toEqual([1, 1, 0, 1, 0]);
    expect(a.survival[0]).toBeCloseTo(0.5);
    expect(a.survival[2]).toBe(0);
    expect(firstDoomed([false, false, true, true])).toBe(2);
    expect(firstDoomed([false, false])).toBeNull();
  });

  it('averages over successors (uniform random scheduler)', () => {
    // 0 -> {1, 2, 3}; 1 good, 2 deadlock, 3 -> {4 good, 5 deadlock}
    const a = analyzeGraph(
      graph(
        [I, G, D, I, G, D],
        [
          [0, 1],
          [0, 2],
          [0, 3],
          [3, 4],
          [3, 5],
        ],
      ),
    );
    expect(a.survival[3]).toBeCloseTo(0.5);
    expect(a.survival[0]).toBeCloseTo((1 + 0 + 0.5) / 3);
  });

  it('converges on graphs with cycles', () => {
    // 0 <-> 1, 0 -> 2(good), 1 -> 3(deadlock): P0 = (P1+1)/2, P1 = P0/2  =>  P0 = 2/3
    const a = analyzeGraph(
      graph(
        [I, I, G, D],
        [
          [0, 1],
          [0, 2],
          [1, 0],
          [1, 3],
        ],
      ),
    );
    expect(a.survival[0]).toBeCloseTo(2 / 3, 9);
    expect(a.survival[1]).toBeCloseTo(1 / 3, 9);
  });

  it('treats unexplored states optimistically and flags the result as approximate', () => {
    const a = analyzeGraph(
      graph(
        [I, NodeKind.frontier, D],
        [
          [0, 1],
          [0, 2],
        ],
        false,
      ),
    );
    expect(a.approximate).toBe(true);
    expect(a.canReachGood[0]).toBe(1);
  });
});

describe('vector-clock race detection', () => {
  it('flags unsynchronised read/write pairs', () => {
    const p = prog('int c; thread W[2] { c = c + 1; }');
    const races = detectRaces(p, replay(p, [0, 1, 0, 1]).steps);
    expect(races.length).toBeGreaterThan(0);
    expect(races[0].loc).toBe('c');
  });

  it('lock -> unlock orders accesses (no race)', () => {
    const p = prog('int c; lock m; thread W[2] { lock(m); c = c + 1; unlock(m); }');
    for (let seed = 0; seed < 30; seed++)
      expect(detectRaces(p, randomRun(p, seed).steps)).toEqual([]);
  });

  it('signal -> wait creates happens-before', () => {
    const p = prog(
      'int data; semaphore ready = 0; thread A { data = 42; signal(ready); } thread B { wait(ready); print(data); }',
    );
    expect(detectRaces(p, replay(p, [0, 0, 1, 1]).steps)).toEqual([]);
  });

  it('read/read is not a race', () => {
    const p = prog('int c; thread W[2] { int x = c; print(x); }');
    expect(detectRaces(p, replay(p, [0, 1]).steps)).toEqual([]);
  });

  it('accesses inside atomic blocks are ordered', () => {
    const p = prog('int c; thread W[2] { atomic { c = c + 1; } }');
    expect(detectRaces(p, replay(p, [0, 1]).steps)).toEqual([]);
  });

  it('distinguishes array elements', () => {
    const p = prog('int a[2]; thread W[2] { a[tid] = 1; }');
    expect(detectRaces(p, replay(p, [0, 1]).steps)).toEqual([]);
  });
});
