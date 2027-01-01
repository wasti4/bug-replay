import { describe, expect, it } from 'vitest';
import { VISIBLE_OPS } from '../src/index.ts';
import { prog } from './helpers.ts';

const visible = (src: string, t = 0) =>
  prog(src)
    .threads[t].code.filter((o) => VISIBLE_OPS.has(o.op))
    .map((o) => o.op);

describe('compiler: atomic steps', () => {
  it('splits counter = counter + 1 into a load and a store', () => {
    expect(visible('int counter = 0; thread T { counter = counter + 1; }')).toEqual([
      'load',
      'store',
    ]);
  });

  it('local-only statements produce no visible steps', () => {
    expect(visible('thread T { int a = 1; int b = a * 2; a = b + tid; print(a); }')).toEqual([]);
  });

  it('every global access is its own step', () => {
    expect(visible('int x; int y; thread T { x = y + y; }')).toEqual(['load', 'load', 'store']);
  });

  it('compound assignment and ++ read then write', () => {
    expect(visible('int x; thread T { x += 2; x++; }')).toEqual(['load', 'store', 'load', 'store']);
  });

  it('atomic { } is a single visible op', () => {
    expect(visible('int x; thread T { atomic { x = x + 1; x = x * 2; } }')[0]).toBe('atomic');
    const code = prog('int x; thread T { atomic { x = x + 1; } }').threads[0].code;
    expect(code[0].op).toBe('atomic');
  });

  it('short-circuit && only loads the right side when needed', () => {
    const code = prog('int a[2]; thread T { int i = 5; if (i < 2 && a[i] > 0) skip; }').threads[0]
      .code;
    const jz = code.findIndex((o) => o.op === 'jz');
    const load = code.findIndex((o) => o.op === 'load');
    expect(jz).toBeGreaterThanOrEqual(0);
    expect(load).toBeGreaterThan(jz);
  });

  it('keeps source positions on every op', () => {
    const code = prog('int x;\nthread T {\n  x = 1;\n}').threads[0].code;
    expect(code[0].pos.line).toBe(3);
  });

  it('expands thread arrays with tid and labels', () => {
    const p = prog('thread P[3] { skip; }');
    expect(p.threads.map((t) => [t.name, t.label, t.tid])).toEqual([
      ['P[0]', 'P 0', 0],
      ['P[1]', 'P 1', 1],
      ['P[2]', 'P 2', 2],
    ]);
  });
});
