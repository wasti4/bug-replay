// Compiler: AST -> per-thread bytecode of atomic steps.
//
// Every access to a shared (global) variable becomes its own visible op
// (`load` / `store`), so `counter = counter + 1` turns into
//   load  t0 <- counter        (step 1)
//   store counter <- t0 + 1    (step 2)
// Operations that only touch thread-local slots are "local" ops: the VM
// merges them into the preceding visible step so they never add interleavings.
import { parse } from '../parser/parse.ts';
import type {
  CExpr,
  Diagnostic,
  Expr,
  GlobalVar,
  LocalInfo,
  Op,
  Pos,
  Program,
  ProgramAst,
  Ref,
  Stmt,
  SyncObj,
  Target,
  ThreadCode,
  ValueType,
  VarDeclNode,
} from '../types.ts';
import { CompileError } from '../types.ts';

export const DEFAULT_MAX_LOOP = 20;
export const MAX_THREADS = 16;
export const MAX_ARRAY = 64;

export interface CompileOptions {
  maxLoop?: number;
}

export type CompileResult =
  { ok: true; program: Program; errors: [] } | { ok: false; program: null; errors: Diagnostic[] };

type Sym =
  | { kind: 'const'; value: number; type: ValueType }
  | { kind: 'global'; id: number; g: GlobalVar }
  | { kind: 'sem'; id: number; obj: SyncObj }
  | { kind: 'lock'; id: number; obj: SyncObj };

interface Globals {
  syms: Map<string, Sym>;
  globals: GlobalVar[];
  globalsInit: number[];
  sems: SyncObj[];
  semsInit: number[];
  locks: SyncObj[];
  nLockSlots: number;
}

export function compile(source: string, options: CompileOptions = {}): CompileResult {
  try {
    const ast = parse(source);
    return { ok: true, program: compileAst(ast, source, options), errors: [] };
  } catch (e) {
    if (e instanceof CompileError) {
      return { ok: false, program: null, errors: [{ message: e.message, pos: e.pos }] };
    }
    throw e;
  }
}

/** Like compile() but throws on error. Handy for tests and the CLI. */
export function compileOrThrow(source: string, options: CompileOptions = {}): Program {
  const r = compile(source, options);
  if (!r.ok) {
    const d = r.errors[0];
    throw new CompileError(`line ${d.pos.line}: ${d.message}`, d.pos);
  }
  return r.program;
}

function err(message: string, pos: Pos): never {
  throw new CompileError(message, pos);
}

function evalConst(e: Expr, syms: Map<string, Sym>): number {
  switch (e.k) {
    case 'num':
      return e.value;
    case 'bool':
      return e.value ? 1 : 0;
    case 'var': {
      const s = syms.get(e.name);
      if (s?.kind === 'const') return s.value;
      return err(`'${e.name}' is not a constant; a constant expression is required here`, e.pos);
    }
    case 'not':
      return evalConst(e.e, syms) ? 0 : 1;
    case 'neg':
      return -evalConst(e.e, syms);
    case 'bin': {
      const l = evalConst(e.l, syms);
      const r = evalConst(e.r, syms);
      const v = applyBin(e.op, l, r);
      if (v === null) return err('division by zero in constant expression', e.pos);
      return v;
    }
    default:
      return err('a constant expression is required here', e.pos);
  }
}

/** Integer semantics shared by the compiler (constant folding) and the VM. */
export function applyBin(op: string, l: number, r: number): number | null {
  switch (op) {
    case '+':
      return (l + r) | 0;
    case '-':
      return (l - r) | 0;
    case '*':
      return Math.imul(l, r);
    case '/':
      return r === 0 ? null : Math.trunc(l / r) | 0;
    case '%':
      return r === 0 ? null : (l % r) | 0;
    case '<':
      return l < r ? 1 : 0;
    case '<=':
      return l <= r ? 1 : 0;
    case '>':
      return l > r ? 1 : 0;
    case '>=':
      return l >= r ? 1 : 0;
    case '==':
      return l === r ? 1 : 0;
    case '!=':
      return l !== r ? 1 : 0;
    case '&&':
      return l && r ? 1 : 0;
    case '||':
      return l || r ? 1 : 0;
    default:
      return null;
  }
}

function sizeOf(e: Expr | null, syms: Map<string, Sym>, what: string): number {
  if (!e) return 0;
  const n = evalConst(e, syms);
  if (n < 1 || n > MAX_ARRAY)
    err(`${what} size must be between 1 and ${MAX_ARRAY}, got ${n}`, e.pos);
  return n;
}

function initValues(
  init: Expr | Expr[] | null,
  size: number,
  syms: Map<string, Sym>,
  pos: Pos,
  name: string,
): number[] {
  const n = Math.max(size, 1);
  if (init === null) return new Array<number>(n).fill(0);
  if (Array.isArray(init)) {
    if (size === 0) err(`'${name}' is not an array, it cannot be initialised with { ... }`, pos);
    if (init.length !== size)
      err(`'${name}' has ${size} elements but ${init.length} initial values were given`, pos);
    return init.map((e) => evalConst(e, syms));
  }
  return new Array<number>(n).fill(evalConst(init, syms));
}

function compileAst(ast: ProgramAst, source: string, options: CompileOptions): Program {
  const maxLoop = options.maxLoop ?? DEFAULT_MAX_LOOP;
  const G: Globals = {
    syms: new Map(),
    globals: [],
    globalsInit: [],
    sems: [],
    semsInit: [],
    locks: [],
    nLockSlots: 0,
  };
  const declare = (name: string, sym: Sym, pos: Pos) => {
    if (G.syms.has(name)) err(`'${name}' is already declared`, pos);
    if (name === 'tid') err(`'tid' is reserved`, pos);
    G.syms.set(name, sym);
  };

  // Pass 1: globals, semaphores, locks, constants.
  for (const d of ast.decls) {
    if (d.k === 'const') {
      declare(d.name, { kind: 'const', value: evalConst(d.value, G.syms), type: d.type }, d.pos);
    } else if (d.k === 'var') {
      const v = d.decl;
      const size = sizeOf(v.size, G.syms, 'array');
      const g: GlobalVar = { name: v.name, type: v.type, offset: G.globalsInit.length, size };
      G.globalsInit.push(...initValues(v.init, size, G.syms, v.pos, v.name));
      declare(v.name, { kind: 'global', id: G.globals.length, g }, v.pos);
      G.globals.push(g);
    } else if (d.k === 'sem') {
      const size = sizeOf(d.size, G.syms, 'semaphore array');
      const init = initValues(d.init, size, G.syms, d.pos, d.name);
      if (init.some((x) => x < 0)) err(`semaphore '${d.name}' cannot start negative`, d.pos);
      const obj: SyncObj = { name: d.name, offset: G.semsInit.length, size, init };
      G.semsInit.push(...init);
      declare(d.name, { kind: 'sem', id: G.sems.length, obj }, d.pos);
      G.sems.push(obj);
    } else if (d.k === 'lock') {
      const size = sizeOf(d.size, G.syms, 'lock array');
      const obj: SyncObj = { name: d.name, offset: G.nLockSlots, size, init: [] };
      G.nLockSlots += Math.max(size, 1);
      declare(d.name, { kind: 'lock', id: G.locks.length, obj }, d.pos);
      G.locks.push(obj);
    }
  }

  // Pass 2: threads and the final block.
  const threads: ThreadCode[] = [];
  let final: ThreadCode | null = null;
  for (const d of ast.decls) {
    if (d.k === 'thread') {
      const count = d.count ? evalConst(d.count, G.syms) : 1;
      if (count < 1 || count > MAX_THREADS)
        err(`thread count must be between 1 and ${MAX_THREADS}`, d.pos);
      if (threads.some((t) => t.group === d.name))
        err(`thread '${d.name}' is declared twice`, d.pos);
      const ctx = new ThreadCompiler(G, maxLoop, false);
      ctx.stmt(d.body);
      const code = ctx.finish();
      for (let i = 0; i < count; i++) {
        threads.push({
          name: d.count ? `${d.name}[${i}]` : d.name,
          label: d.count ? `${d.name} ${i}` : d.name,
          group: d.name,
          tid: i,
          code,
          nSlots: ctx.nSlots,
          locals: ctx.locals,
          pos: d.pos,
        });
      }
    } else if (d.k === 'final') {
      if (final) err('only one final block is allowed', d.pos);
      const ctx = new ThreadCompiler(G, maxLoop, true);
      ctx.stmt(d.body);
      final = {
        name: 'final',
        label: 'final',
        group: 'final',
        tid: 0,
        code: ctx.finish(),
        nSlots: ctx.nSlots,
        locals: ctx.locals,
        pos: d.pos,
      };
    }
  }
  if (threads.length === 0)
    err('the program declares no threads', { line: 1, col: 1, endLine: 1, endCol: 2 });
  if (threads.length > MAX_THREADS)
    err(`at most ${MAX_THREADS} threads are supported`, threads[MAX_THREADS].pos);

  return {
    source,
    threads,
    final,
    globals: G.globals,
    globalsInit: G.globalsInit,
    sems: G.sems,
    semsInit: G.semsInit,
    locks: G.locks,
    nLockSlots: G.nLockSlots,
    maxLoop,
  };
}

type JzOp = Extract<Op, { op: 'jz' }>;
type JmpOp = Extract<Op, { op: 'jmp' }>;

interface Label {
  at: number;
  patches: { op: { to: number } }[];
}

class ThreadCompiler {
  code: Op[] = [];
  nSlots = 0;
  locals: LocalInfo[] = [];
  private scopes: Map<string, LocalInfo>[] = [new Map()];
  private freeTemps: number[] = [];
  private stmtTemps: number[] = [];
  private atomicDepth = 0;

  constructor(
    private G: Globals,
    private maxLoop: number,
    private isFinal: boolean,
  ) {}

  finish(): Op[] {
    void this.maxLoop;
    return this.code;
  }

  // ------------------------------------------------------------ slots

  private allocSlots(name: string, type: ValueType, size: number, hidden: boolean): LocalInfo {
    const info: LocalInfo = { name, type, slot: this.nSlots, size, hidden };
    this.nSlots += Math.max(size, 1);
    this.locals.push(info);
    return info;
  }

  private temp(): number {
    const slot = this.freeTemps.pop() ?? this.allocSlots(`$t${this.nSlots}`, 'int', 0, true).slot;
    this.stmtTemps.push(slot);
    return slot;
  }

  /** A hidden slot that lives across nested statements (loop counters). */
  private hiddenSlot(): number {
    return this.freeTemps.pop() ?? this.allocSlots(`$c${this.nSlots}`, 'int', 0, true).slot;
  }

  private takeTemps(): number[] {
    const t = this.stmtTemps;
    this.stmtTemps = [];
    return t;
  }

  private releaseTemps(temps: number[]) {
    this.freeTemps.push(...temps);
  }

  /** Clears temporaries of a finished statement so equal states hash equally. */
  private endStmt(pos: Pos) {
    const temps = this.takeTemps();
    if (temps.length) {
      this.emit({ op: 'clr', slots: temps, pos });
      this.releaseTemps(temps);
    }
  }

  private lookupLocal(name: string): LocalInfo | null {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const v = this.scopes[i].get(name);
      if (v) return v;
    }
    return null;
  }

  // ------------------------------------------------------------ emit helpers

  private emit(op: Op): number {
    this.code.push(op);
    return this.code.length - 1;
  }

  private label(): Label {
    return { at: -1, patches: [] };
  }

  private jumpTo(l: Label, op: { to: number }) {
    if (l.at >= 0) op.to = l.at;
    else l.patches.push({ op });
  }

  private place(l: Label) {
    l.at = this.code.length;
    for (const p of l.patches) p.op.to = l.at;
  }

  // ------------------------------------------------------------ expressions

  typeOf(e: Expr): ValueType {
    switch (e.k) {
      case 'bool':
      case 'not':
        return 'bool';
      case 'bin':
        return ['+', '-', '*', '/', '%'].includes(e.op) ? 'int' : 'bool';
      case 'var':
      case 'index': {
        const l = this.lookupLocal(e.name);
        if (l) return l.type;
        const s = this.G.syms.get(e.name);
        if (s?.kind === 'global') return s.g.type;
        if (s?.kind === 'const') return s.type;
        return 'int';
      }
      default:
        return 'int';
    }
  }

  private needsLoads(e: Expr): boolean {
    switch (e.k) {
      case 'var':
      case 'index': {
        if (this.lookupLocal(e.name)) return e.k === 'index' && this.needsLoads(e.index);
        return (
          this.G.syms.get(e.name)?.kind === 'global' ||
          (e.k === 'index' && this.needsLoads(e.index))
        );
      }
      case 'not':
      case 'neg':
        return this.needsLoads(e.e);
      case 'bin':
        return this.needsLoads(e.l) || this.needsLoads(e.r);
      default:
        return false;
    }
  }

  private globalRef(name: string, index: Expr | null, pos: Pos): { sym: Sym; ref: Ref } | null {
    const s = this.G.syms.get(name);
    if (!s) return err(`'${name}' is not declared`, pos);
    if (s.kind === 'const') return null;
    const size = s.kind === 'global' ? s.g.size : s.obj.size;
    if (size > 0 && !index) err(`'${name}' is an array; use ${name}[index]`, pos);
    if (size === 0 && index) err(`'${name}' is not an array`, pos);
    return { sym: s, ref: { id: s.id, index: index ? this.lower(index) : null } };
  }

  /** Lowers an expression, emitting `load`s for every global read. */
  lower(e: Expr): CExpr {
    switch (e.k) {
      case 'num':
        return { k: 'const', value: e.value | 0 };
      case 'bool':
        return { k: 'const', value: e.value ? 1 : 0 };
      case 'tid':
        if (this.isFinal) err(`'tid' is not available in the final block`, e.pos);
        return { k: 'tid' };
      case 'var': {
        const l = this.lookupLocal(e.name);
        if (l) {
          if (l.size > 0) err(`'${e.name}' is an array; use ${e.name}[index]`, e.pos);
          return { k: 'local', slot: l.slot };
        }
        const s = this.G.syms.get(e.name);
        if (!s) return err(`'${e.name}' is not declared`, e.pos);
        if (s.kind === 'const') return { k: 'const', value: s.value };
        if (s.kind !== 'global')
          return err(
            `'${e.name}' is a ${s.kind === 'sem' ? 'semaphore' : 'lock'}; it can only be used with ${s.kind === 'sem' ? 'wait/signal' : 'lock/unlock'}`,
            e.pos,
          );
        const g = this.globalRef(e.name, null, e.pos);
        const slot = this.temp();
        this.emit({ op: 'load', slot, ref: g!.ref, pos: e.pos });
        return { k: 'local', slot };
      }
      case 'index': {
        const l = this.lookupLocal(e.name);
        if (l) {
          if (l.size === 0) err(`'${e.name}' is not an array`, e.pos);
          return {
            k: 'localIdx',
            base: l.slot,
            size: l.size,
            index: this.lower(e.index),
            name: e.name,
            pos: e.pos,
          };
        }
        const s = this.G.syms.get(e.name);
        if (s && s.kind !== 'global' && s.kind !== 'const')
          err(
            `'${e.name}' is a ${s.kind === 'sem' ? 'semaphore' : 'lock'} and cannot be read`,
            e.pos,
          );
        const g = this.globalRef(e.name, e.index, e.pos);
        if (!g) return err(`'${e.name}' is not an array`, e.pos);
        const slot = this.temp();
        this.emit({ op: 'load', slot, ref: g.ref, pos: e.pos });
        return { k: 'local', slot };
      }
      case 'not':
        return { k: 'not', e: this.lower(e.e) };
      case 'neg':
        return { k: 'neg', e: this.lower(e.e) };
      case 'bin': {
        if ((e.op === '&&' || e.op === '||') && this.needsLoads(e.r)) {
          // Short-circuit: only read the right operand's globals when needed.
          const t = this.temp();
          const l = this.lower(e.l);
          this.emit({
            op: 'set',
            slot: t,
            e: { k: 'bin', op: '!=', l, r: { k: 'const', value: 0 }, pos: e.pos },
            pos: e.pos,
          });
          const done = this.label();
          const cond: CExpr =
            e.op === '&&' ? { k: 'local', slot: t } : { k: 'not', e: { k: 'local', slot: t } };
          const jz: JzOp = { op: 'jz', e: cond, to: -1, kill: [], pos: e.pos };
          this.emit(jz);
          this.jumpTo(done, jz);
          const r = this.lower(e.r);
          this.emit({
            op: 'set',
            slot: t,
            e: { k: 'bin', op: '!=', l: r, r: { k: 'const', value: 0 }, pos: e.pos },
            pos: e.pos,
          });
          this.place(done);
          return { k: 'local', slot: t };
        }
        const l = this.lower(e.l);
        const r = this.lower(e.r);
        if (l.k === 'const' && r.k === 'const') {
          const v = applyBin(e.op, l.value, r.value);
          if (v !== null) return { k: 'const', value: v };
        }
        return { k: 'bin', op: e.op, l, r, pos: e.pos };
      }
    }
  }

  // ------------------------------------------------------------ statements

  stmt(s: Stmt): void {
    switch (s.k) {
      case 'block': {
        this.scopes.push(new Map());
        for (const b of s.body) this.stmt(b);
        const scope = this.scopes.pop()!;
        const slots: number[] = [];
        for (const v of scope.values())
          for (let i = 0; i < Math.max(v.size, 1); i++) slots.push(v.slot + i);
        if (slots.length) this.emit({ op: 'clr', slots, pos: s.pos });
        return;
      }
      case 'decl':
        return this.decl(s.decl);
      case 'skip':
        return;
      case 'assign':
      case 'inc':
        return this.assign(s);
      case 'if': {
        const c = this.lower(s.cond);
        const kill = this.takeTemps();
        const jz: JzOp = { op: 'jz', e: c, to: -1, kill, pos: s.cond.pos };
        this.emit(jz);
        this.releaseTemps(kill);
        const elseL = this.label();
        this.jumpTo(elseL, jz);
        this.stmt(s.then);
        if (s.else) {
          const end = this.label();
          const j: JmpOp = { op: 'jmp', to: -1, pos: s.pos };
          this.emit(j);
          this.jumpTo(end, j);
          this.place(elseL);
          this.stmt(s.else);
          this.place(end);
        } else this.place(elseL);
        return;
      }
      case 'while': {
        const cnt = this.hiddenSlot();
        this.emit({ op: 'set', slot: cnt, e: { k: 'const', value: 0 }, pos: s.pos });
        const head = this.code.length;
        const c = this.lower(s.cond);
        const kill = this.takeTemps();
        const exit = this.label();
        const jz: JzOp = { op: 'jz', e: c, to: -1, kill, pos: s.cond.pos };
        this.emit(jz);
        this.releaseTemps(kill);
        this.jumpTo(exit, jz);
        this.emit({ op: 'loop', slot: cnt, pos: s.cond.pos });
        this.stmt(s.body);
        this.emit({ op: 'jmp', to: head, pos: s.pos });
        this.place(exit);
        this.emit({ op: 'clr', slots: [cnt], pos: s.pos });
        this.freeTemps.push(cnt);
        return;
      }
      case 'repeat': {
        const cnt = this.hiddenSlot();
        const n = this.lower(s.count);
        this.emit({ op: 'set', slot: cnt, e: n, pos: s.pos });
        this.endStmt(s.pos);
        const head = this.code.length;
        const exit = this.label();
        const jz: JzOp = {
          op: 'jz',
          e: {
            k: 'bin',
            op: '>',
            l: { k: 'local', slot: cnt },
            r: { k: 'const', value: 0 },
            pos: s.pos,
          },
          to: -1,
          kill: [],
          pos: s.pos,
        };
        this.emit(jz);
        this.jumpTo(exit, jz);
        this.stmt(s.body);
        this.emit({
          op: 'set',
          slot: cnt,
          e: {
            k: 'bin',
            op: '-',
            l: { k: 'local', slot: cnt },
            r: { k: 'const', value: 1 },
            pos: s.pos,
          },
          pos: s.pos,
        });
        this.emit({ op: 'jmp', to: head, pos: s.pos });
        this.place(exit);
        this.emit({ op: 'clr', slots: [cnt], pos: s.pos });
        this.freeTemps.push(cnt);
        return;
      }
      case 'atomic': {
        const block: Stmt = { k: 'block', body: s.body, pos: s.pos };
        if (this.isFinal || this.atomicDepth > 0) return this.stmt(block);
        const begin: Op = { op: 'atomic', end: -1, pos: s.pos };
        this.emit(begin);
        this.atomicDepth++;
        this.stmt(block);
        this.atomicDepth--;
        begin.end = this.emit({ op: 'atomicEnd', pos: s.pos });
        return;
      }
      case 'sync': {
        const { target, op } = s;
        const sym = this.G.syms.get(target.name);
        const wantSem = op === 'wait' || op === 'signal';
        if (!sym || (wantSem && sym.kind !== 'sem') || (!wantSem && sym.kind !== 'lock')) {
          const what = wantSem ? 'semaphore' : 'lock';
          if (!sym && !this.lookupLocal(target.name))
            err(`'${target.name}' is not declared`, target.pos);
          err(`${op}() expects a ${what}, but '${target.name}' is not a ${what}`, target.pos);
        }
        const g = this.globalRef(target.name, target.index, target.pos)!;
        this.emit({ op, ref: g.ref, pos: s.pos });
        this.endStmt(s.pos);
        return;
      }
      case 'assert': {
        const c = this.lower(s.cond);
        this.emit({ op: 'assert', e: c, text: s.text, pos: s.pos });
        this.endStmt(s.pos);
        return;
      }
      case 'print': {
        const args = s.args.map((a) =>
          typeof a === 'string' ? a : { e: this.lower(a), type: this.typeOf(a) },
        );
        this.emit({ op: 'print', args, pos: s.pos });
        this.endStmt(s.pos);
        return;
      }
    }
  }

  private decl(d: VarDeclNode) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(d.name)) err(`'${d.name}' is already declared in this block`, d.pos);
    if (d.name === 'tid') err(`'tid' is reserved`, d.pos);
    const sym = this.G.syms.get(d.name);
    if (sym && sym.kind !== 'global' && sym.kind !== 'const')
      err(
        `'${d.name}' is already declared as a ${sym.kind === 'sem' ? 'semaphore' : 'lock'}`,
        d.pos,
      );
    const size = sizeOf(d.size, this.G.syms, 'array');
    const info = this.allocSlots(d.name, d.type, size, false);
    if (Array.isArray(d.init)) {
      if (size === 0)
        err(`'${d.name}' is not an array, it cannot be initialised with { ... }`, d.pos);
      if (d.init.length !== size)
        err(
          `'${d.name}' has ${size} elements but ${d.init.length} initial values were given`,
          d.pos,
        );
      d.init.forEach((e, i) =>
        this.emit({ op: 'set', slot: info.slot + i, e: this.lower(e), pos: d.pos }),
      );
    } else if (d.init) {
      const v = this.lower(d.init);
      if (size === 0) this.emit({ op: 'set', slot: info.slot, e: v, pos: d.pos });
      else
        for (let i = 0; i < size; i++)
          this.emit({ op: 'set', slot: info.slot + i, e: v, pos: d.pos });
    } else {
      // re-executed declarations (inside loops) start from zero again
      this.emit({
        op: 'clr',
        slots: Array.from({ length: Math.max(size, 1) }, (_, i) => info.slot + i),
        pos: d.pos,
      });
    }
    scope.set(d.name, info);
    this.endStmt(d.pos);
  }

  private assign(s: Extract<Stmt, { k: 'assign' } | { k: 'inc' }>) {
    const t: Target = s.target;
    const compound: '+' | '-' | null =
      s.k === 'inc' ? (s.delta > 0 ? '+' : '-') : s.op === '=' ? null : s.op === '+=' ? '+' : '-';
    const rhsExpr: Expr = s.k === 'inc' ? { k: 'num', value: 1, pos: s.pos } : s.value;
    const local = this.lookupLocal(t.name);
    if (local) {
      if (local.size > 0 && !t.index) err(`'${t.name}' is an array; use ${t.name}[index]`, t.pos);
      if (local.size === 0 && t.index) err(`'${t.name}' is not an array`, t.pos);
      if (local.size === 0) {
        const cur: CExpr = { k: 'local', slot: local.slot };
        const v = this.lower(rhsExpr);
        const e: CExpr = compound ? { k: 'bin', op: compound, l: cur, r: v, pos: s.pos } : v;
        this.emit({ op: 'set', slot: local.slot, e, pos: s.pos });
      } else {
        const idx = this.lower(t.index!);
        // keep the index stable even if the RHS changes locals: copy it to a temp
        const it = this.temp();
        this.emit({ op: 'set', slot: it, e: idx, pos: s.pos });
        const iref: CExpr = { k: 'local', slot: it };
        const v = this.lower(rhsExpr);
        const cur: CExpr = {
          k: 'localIdx',
          base: local.slot,
          size: local.size,
          index: iref,
          name: t.name,
          pos: t.pos,
        };
        const e: CExpr = compound ? { k: 'bin', op: compound, l: cur, r: v, pos: s.pos } : v;
        this.emit({
          op: 'setIdx',
          base: local.slot,
          size: local.size,
          name: t.name,
          index: iref,
          e,
          pos: s.pos,
        });
      }
      this.endStmt(s.pos);
      return;
    }
    const sym = this.G.syms.get(t.name);
    if (!sym) err(`'${t.name}' is not declared`, t.pos);
    if (sym.kind === 'const') err(`'${t.name}' is a constant and cannot be assigned`, t.pos);
    if (sym.kind !== 'global')
      err(
        `'${t.name}' is a ${sym.kind === 'sem' ? 'semaphore' : 'lock'}; use ${sym.kind === 'sem' ? 'wait/signal' : 'lock/unlock'}`,
        t.pos,
      );
    const g = this.globalRef(t.name, t.index, t.pos)!;
    let value: CExpr;
    if (compound) {
      const cur = this.temp();
      this.emit({ op: 'load', slot: cur, ref: g.ref, pos: t.pos });
      const v = this.lower(rhsExpr);
      value = { k: 'bin', op: compound, l: { k: 'local', slot: cur }, r: v, pos: s.pos };
    } else value = this.lower(rhsExpr);
    this.emit({ op: 'store', ref: g.ref, e: value, pos: s.pos });
    this.endStmt(s.pos);
  }
}
