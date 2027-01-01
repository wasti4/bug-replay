import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile, parse } from '../src/index.ts';
import { grammarSource } from '../src/parser/grammar.generated.ts';

describe('parser', () => {
  it('parses the language overview program', () => {
    const ast = parse(`
      int counter = 0;
      int balance[2] = {100, 100};
      semaphore mutex = 1;
      semaphore fork[3] = 1;
      lock accA;
      thread Philosopher[3] {
        int left = tid;
        int right = (tid + 1) % 3;
        P(fork[left]); down(fork[right]);
        print("eating", tid);
        V(fork[right]); up(fork[left]);
      }
      thread Worker {
        repeat (2) { lock(accA); counter = counter + 1; unlock(accA); }
        while (counter < 0 && !false) skip;
        atomic { counter++; balance[0] -= 1; }
      }
      final { assert(counter == 2); }`);
    expect(ast.decls.map((d) => d.k)).toEqual([
      'var',
      'var',
      'sem',
      'sem',
      'lock',
      'thread',
      'thread',
      'final',
    ]);
  });

  it('reports syntax errors with line and column', () => {
    expect(() => parse('int x = 0;\nthread T {\n  x = ;\n}')).toThrowError(/Syntax error/);
    const r = compile('int x = 0;\nthread T {\n  x = ;\n}');
    expect(r.ok).toBe(false);
    expect(r.errors[0].pos.line).toBe(3);
  });

  it('supports comments', () => {
    expect(
      compile('// hi\n/* block\n comment */ int x; thread T { x = 1; // trailing\n }').ok,
    ).toBe(true);
  });

  it('keeps grammar.generated.ts in sync with thr.ohm', () => {
    const ohm = readFileSync(
      fileURLToPath(new URL('../src/parser/thr.ohm', import.meta.url)),
      'utf8',
    );
    expect(grammarSource).toBe(ohm.replace(/\r\n/g, '\n'));
  });
});

describe('compile errors', () => {
  const cases: [string, RegExp, number][] = [
    ['thread T {\n y = 1;\n}', /'y' is not declared/, 2],
    ['semaphore s = 1;\nthread T {\n int a = s;\n}', /semaphore/, 3],
    ['int x;\nthread T {\n wait(x);\n}', /expects a semaphore/, 3],
    ['int a[2];\nthread T {\n a = 1;\n}', /is an array/, 3],
    ['int x;\nthread T { x = 1; }\nfinal {\n x = tid;\n}', /'tid' is not available/, 4],
    ['const int N = 2;\nthread T {\n N = 3;\n}', /constant/, 3],
    ['int x;\nint x;\nthread T { x = 1; }', /already declared/, 2],
    ['int x;', /no threads/, 1],
    ['int a[2] = {1, 2, 3};\nthread T { skip; }', /2 elements/, 1],
  ];
  it.each(cases)('%s', (src, msg, line) => {
    const r = compile(src);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(msg);
    expect(r.errors[0].pos.line).toBe(line);
  });
});
