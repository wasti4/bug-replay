// Ohm-based parser: source text -> AST (see thr.ohm for the grammar).
import * as ohm from 'ohm-js';
import { grammarSource } from './grammar.generated.ts';
import type {
  BinOp,
  Expr,
  Pos,
  ProgramAst,
  Stmt,
  SyncKind,
  Target,
  TopDecl,
  ValueType,
  VarDeclNode,
} from '../types.ts';
import { CompileError } from '../types.ts';

export const grammar = ohm.grammar(grammarSource);

type N = ohm.Node;

function posOf(node: N): Pos {
  const src = node.source;
  const start = src.getLineAndColumn();
  const end = src.collapsedRight().getLineAndColumn();
  return { line: start.lineNum, col: start.colNum, endLine: end.lineNum, endCol: end.colNum };
}

// Ohm semantic operations are untyped; these helpers keep the casts in one place.
function ast<T>(node: N): T {
  return (node as unknown as { ast(): T }).ast();
}
function opt<T>(node: N): T | null {
  return node.numChildren === 0 ? null : ast<T>(node.child(0));
}
function list<T>(node: N): T[] {
  return node.children.map((c: N) => ast<T>(c));
}

const SYNC_ALIASES: Record<string, SyncKind> = {
  wait: 'wait',
  P: 'wait',
  down: 'wait',
  signal: 'signal',
  V: 'signal',
  up: 'signal',
  lock: 'lock',
  unlock: 'unlock',
};

const semantics = grammar.createSemantics().addOperation<unknown>('ast', {
  Program(decls: N): ProgramAst {
    return { decls: list<TopDecl>(decls) };
  },
  ConstDecl(_k: N, type: N, name: N, _eq: N, value: N, _semi: N): TopDecl {
    return {
      k: 'const',
      type: ast<ValueType>(type),
      name: name.sourceString,
      value: ast<Expr>(value),
      pos: posOf(name),
    };
  },
  VarDecl(type: N, name: N, size: N, init: N, _semi: N): VarDeclNode {
    return {
      type: ast<ValueType>(type),
      name: name.sourceString,
      size: opt<Expr>(size),
      init: opt<Expr | Expr[]>(init),
      pos: posOf(this as unknown as N),
    };
  },
  TopDecl(d: N): TopDecl {
    const v = ast<TopDecl | VarDeclNode>(d);
    if ('k' in v) return v;
    return { k: 'var', decl: v, pos: v.pos };
  },
  SemDecl(_k: N, name: N, size: N, init: N, _semi: N): TopDecl {
    return {
      k: 'sem',
      name: name.sourceString,
      size: opt<Expr>(size),
      init: opt<Expr | Expr[]>(init),
      pos: posOf(name),
    };
  },
  LockDecl(_k: N, name: N, size: N, _semi: N): TopDecl {
    return { k: 'lock', name: name.sourceString, size: opt<Expr>(size), pos: posOf(name) };
  },
  ThreadDecl(_k: N, name: N, count: N, body: N): TopDecl {
    return {
      k: 'thread',
      name: name.sourceString,
      count: opt<Expr>(count),
      body: ast<Stmt>(body),
      pos: posOf(name),
    };
  },
  FinalDecl(k: N, body: N): TopDecl {
    return { k: 'final', body: ast<Stmt>(body), pos: posOf(k) };
  },
  ArraySize(_o: N, e: N, _c: N): Expr {
    return ast<Expr>(e);
  },
  Init(_eq: N, v: N): Expr | Expr[] {
    return ast<Expr | Expr[]>(v);
  },
  ArrayLit(_o: N, items: N, _c: N): Expr[] {
    return items.asIteration().children.map((c: N) => ast<Expr>(c));
  },
  Type(t: N): ValueType {
    return t.sourceString as ValueType;
  },
  Block(_o: N, body: N, _c: N): Stmt {
    return { k: 'block', body: list<Stmt>(body), pos: posOf(this as unknown as N) };
  },
  Stmt(s: N): Stmt {
    const v = ast<Stmt | VarDeclNode>(s);
    if ('k' in v) return v;
    return { k: 'decl', decl: v, pos: v.pos };
  },
  Stmt_empty(_s: N): Stmt {
    return { k: 'skip', pos: posOf(this as unknown as N) };
  },
  IfStmt(_k: N, _o: N, cond: N, _c: N, then: N, els: N): Stmt {
    return {
      k: 'if',
      cond: ast<Expr>(cond),
      then: ast<Stmt>(then),
      else: opt<Stmt>(els),
      pos: posOf(cond),
    };
  },
  ElseClause(_k: N, s: N): Stmt {
    return ast<Stmt>(s);
  },
  WhileStmt(_k: N, _o: N, cond: N, _c: N, body: N): Stmt {
    return { k: 'while', cond: ast<Expr>(cond), body: ast<Stmt>(body), pos: posOf(cond) };
  },
  RepeatStmt(_k: N, _o: N, count: N, _c: N, body: N): Stmt {
    return { k: 'repeat', count: ast<Expr>(count), body: ast<Stmt>(body), pos: posOf(count) };
  },
  AtomicStmt(k: N, body: N): Stmt {
    const b = ast<Stmt>(body);
    return { k: 'atomic', body: b.k === 'block' ? b.body : [b], pos: posOf(k) };
  },
  SyncStmt(op: N, _o: N, target: N, _c: N, _semi: N): Stmt {
    return {
      k: 'sync',
      op: SYNC_ALIASES[op.sourceString],
      target: ast<Target>(target),
      pos: posOf(this as unknown as N),
    };
  },
  AssertStmt(_k: N, _o: N, cond: N, _c: N, _semi: N): Stmt {
    return {
      k: 'assert',
      cond: ast<Expr>(cond),
      text: cond.sourceString,
      pos: posOf(this as unknown as N),
    };
  },
  PrintStmt(_k: N, _o: N, args: N, _c: N, _semi: N): Stmt {
    return {
      k: 'print',
      args: args.asIteration().children.map((c: N) => ast<string | Expr>(c)),
      pos: posOf(this as unknown as N),
    };
  },
  SkipStmt(_k: N, _semi: N): Stmt {
    return { k: 'skip', pos: posOf(this as unknown as N) };
  },
  IncStmt(target: N, op: N, _semi: N): Stmt {
    return {
      k: 'inc',
      target: ast<Target>(target),
      delta: op.sourceString === '++' ? 1 : -1,
      pos: posOf(this as unknown as N),
    };
  },
  AssignStmt(target: N, op: N, value: N, _semi: N): Stmt {
    return {
      k: 'assign',
      target: ast<Target>(target),
      op: op.sourceString as '=' | '+=' | '-=',
      value: ast<Expr>(value),
      pos: posOf(this as unknown as N),
    };
  },
  Target_index(name: N, _o: N, index: N, _c: N): Target {
    return { name: name.sourceString, index: ast<Expr>(index), pos: posOf(this as unknown as N) };
  },
  Target_plain(name: N): Target {
    return { name: name.sourceString, index: null, pos: posOf(name) };
  },
  PrintArg(a: N): string | Expr {
    return ast<string | Expr>(a);
  },
  string(_o: N, chars: N, _c: N): string {
    return chars.sourceString;
  },
  OrExp_bin: bin,
  AndExp_bin: bin,
  EqExp_bin: bin,
  RelExp_bin: bin,
  AddExp_bin: bin,
  MulExp_bin: bin,
  UnExp_not(_op: N, e: N): Expr {
    return { k: 'not', e: ast<Expr>(e), pos: posOf(this as unknown as N) };
  },
  UnExp_neg(_op: N, e: N): Expr {
    return { k: 'neg', e: ast<Expr>(e), pos: posOf(this as unknown as N) };
  },
  PriExp_paren(_o: N, e: N, _c: N): Expr {
    return ast<Expr>(e);
  },
  PriExp_true(_k: N): Expr {
    return { k: 'bool', value: true, pos: posOf(this as unknown as N) };
  },
  PriExp_false(_k: N): Expr {
    return { k: 'bool', value: false, pos: posOf(this as unknown as N) };
  },
  PriExp_tid(_k: N): Expr {
    return { k: 'tid', pos: posOf(this as unknown as N) };
  },
  PriExp_index(name: N, _o: N, index: N, _c: N): Expr {
    return {
      k: 'index',
      name: name.sourceString,
      index: ast<Expr>(index),
      pos: posOf(this as unknown as N),
    };
  },
  PriExp_var(name: N): Expr {
    return { k: 'var', name: name.sourceString, pos: posOf(name) };
  },
  number(_d: N): Expr {
    return {
      k: 'num',
      value: parseInt(this.sourceString, 10),
      pos: posOf(this as unknown as N),
    };
  },
  _iter(...children: N[]): unknown[] {
    return children.map((c) => ast<unknown>(c));
  },
});

function bin(this: ohm.NonterminalNode, l: N, op: N, r: N): Expr {
  return {
    k: 'bin',
    op: op.sourceString as BinOp,
    l: ast<Expr>(l),
    r: ast<Expr>(r),
    pos: posOf(this as unknown as N),
  };
}

function lineCol(source: string, index: number): { line: number; col: number } {
  let line = 1;
  let col = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') {
      line++;
      col = 1;
    } else col++;
  }
  return { line, col };
}

/** Parses source text. Throws CompileError with a precise position on syntax errors. */
export function parse(source: string): ProgramAst {
  const m = grammar.match(source);
  if (m.failed()) {
    const idx = m.getRightmostFailurePosition();
    const { line, col } = lineCol(source, idx);
    const expected = m.getExpectedText();
    const near = source.slice(idx).match(/^\S{1,12}/)?.[0];
    const msg = `Syntax error: expected ${expected}${near ? ` before '${near}'` : ' at end of file'}`;
    throw new CompileError(msg, { line, col, endLine: line, endCol: col + (near?.length ?? 1) });
  }
  return ast<ProgramAst>(semantics(m) as unknown as N);
}
