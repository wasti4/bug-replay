// Core data types shared by every part of the engine.

/** A source position (1-based line and column). */
export interface Pos {
  line: number;
  col: number;
  endLine: number;
  endCol: number;
}

export class CompileError extends Error {
  constructor(
    message: string,
    public readonly pos: Pos,
  ) {
    super(message);
    this.name = 'CompileError';
  }
}

export interface Diagnostic {
  message: string;
  pos: Pos;
}

// ---------------------------------------------------------------- AST

export type ValueType = 'int' | 'bool';

export type BinOp =
  '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%';

export type Expr =
  | { k: 'num'; value: number; pos: Pos }
  | { k: 'bool'; value: boolean; pos: Pos }
  | { k: 'tid'; pos: Pos }
  | { k: 'var'; name: string; pos: Pos }
  | { k: 'index'; name: string; index: Expr; pos: Pos }
  | { k: 'not'; e: Expr; pos: Pos }
  | { k: 'neg'; e: Expr; pos: Pos }
  | { k: 'bin'; op: BinOp; l: Expr; r: Expr; pos: Pos };

export interface Target {
  name: string;
  index: Expr | null;
  pos: Pos;
}

export type SyncKind = 'wait' | 'signal' | 'lock' | 'unlock';

export type Stmt =
  | { k: 'block'; body: Stmt[]; pos: Pos }
  | { k: 'decl'; decl: VarDeclNode; pos: Pos }
  | { k: 'if'; cond: Expr; then: Stmt; else: Stmt | null; pos: Pos }
  | { k: 'while'; cond: Expr; body: Stmt; pos: Pos }
  | { k: 'repeat'; count: Expr; body: Stmt; pos: Pos }
  | { k: 'atomic'; body: Stmt[]; pos: Pos }
  | { k: 'sync'; op: SyncKind; target: Target; pos: Pos }
  | { k: 'assert'; cond: Expr; text: string; pos: Pos }
  | { k: 'print'; args: (string | Expr)[]; pos: Pos }
  | { k: 'skip'; pos: Pos }
  | { k: 'assign'; target: Target; op: '=' | '+=' | '-='; value: Expr; pos: Pos }
  | { k: 'inc'; target: Target; delta: 1 | -1; pos: Pos };

export interface VarDeclNode {
  type: ValueType;
  name: string;
  size: Expr | null;
  init: Expr | Expr[] | null;
  pos: Pos;
}

export type TopDecl =
  | { k: 'const'; type: ValueType; name: string; value: Expr; pos: Pos }
  | { k: 'var'; decl: VarDeclNode; pos: Pos }
  | { k: 'sem'; name: string; size: Expr | null; init: Expr | Expr[] | null; pos: Pos }
  | { k: 'lock'; name: string; size: Expr | null; pos: Pos }
  | { k: 'thread'; name: string; count: Expr | null; body: Stmt; pos: Pos }
  | { k: 'final'; body: Stmt; pos: Pos };

export interface ProgramAst {
  decls: TopDecl[];
}

// ---------------------------------------------------------------- bytecode

/** Compiled expression: only touches thread-local slots (globals are loaded first). */
export type CExpr =
  | { k: 'const'; value: number }
  | { k: 'tid' }
  | { k: 'local'; slot: number }
  | { k: 'localIdx'; base: number; size: number; index: CExpr; name: string; pos: Pos }
  | { k: 'not'; e: CExpr }
  | { k: 'neg'; e: CExpr }
  | { k: 'bin'; op: BinOp; l: CExpr; r: CExpr; pos: Pos };

/** A reference to an element of a global / semaphore / lock (array or scalar). */
export interface Ref {
  /** index into program.globals / sems / locks */
  id: number;
  index: CExpr | null;
}

export type Op =
  // ---- local operations (merged into the neighbouring visible step)
  | { op: 'set'; slot: number; e: CExpr; pos: Pos }
  | { op: 'setIdx'; base: number; size: number; name: string; index: CExpr; e: CExpr; pos: Pos }
  | { op: 'clr'; slots: number[]; pos: Pos }
  | { op: 'jmp'; to: number; pos: Pos }
  | { op: 'jz'; e: CExpr; to: number; kill: number[]; pos: Pos }
  | { op: 'loop'; slot: number; pos: Pos }
  | { op: 'assert'; e: CExpr; text: string; pos: Pos }
  | { op: 'print'; args: (string | { e: CExpr; type: ValueType })[]; pos: Pos }
  // ---- visible operations (each one is an atomic scheduling step)
  | { op: 'load'; slot: number; ref: Ref; pos: Pos }
  | { op: 'store'; ref: Ref; e: CExpr; pos: Pos }
  | { op: 'wait'; ref: Ref; pos: Pos }
  | { op: 'signal'; ref: Ref; pos: Pos }
  | { op: 'lock'; ref: Ref; pos: Pos }
  | { op: 'unlock'; ref: Ref; pos: Pos }
  | { op: 'atomic'; end: number; pos: Pos }
  | { op: 'atomicEnd'; pos: Pos };

export const VISIBLE_OPS: ReadonlySet<Op['op']> = new Set([
  'load',
  'store',
  'wait',
  'signal',
  'lock',
  'unlock',
  'atomic',
]);

export interface GlobalVar {
  name: string;
  type: ValueType;
  /** offset in State.globals */
  offset: number;
  /** 0 for scalars */
  size: number;
}

export interface SyncObj {
  name: string;
  offset: number;
  size: number;
  /** initial values (semaphores only) */
  init: number[];
}

export interface LocalInfo {
  name: string;
  type: ValueType;
  slot: number;
  size: number;
  hidden: boolean;
}

export interface ThreadCode {
  /** e.g. "Philosopher[1]" */
  name: string;
  /** e.g. "Philosopher 1" */
  label: string;
  group: string;
  tid: number;
  code: Op[];
  nSlots: number;
  locals: LocalInfo[];
  pos: Pos;
}

export interface Program {
  source: string;
  threads: ThreadCode[];
  final: ThreadCode | null;
  globals: GlobalVar[];
  globalsInit: number[];
  sems: SyncObj[];
  semsInit: number[];
  locks: SyncObj[];
  nLockSlots: number;
  maxLoop: number;
}

// ---------------------------------------------------------------- runtime

export type Phase = 'running' | 'ok' | 'error';

export type ErrorKind = 'assert' | 'runtime' | 'bound';

export interface RuntimeError {
  kind: ErrorKind;
  /** thread index, -1 for the final block */
  thread: number;
  message: string;
  pos: Pos;
}

/** Immutable program state. Never mutate a State you did not just create. */
export interface State {
  /** program counter per thread; === code.length when the thread is done */
  pcs: number[];
  locals: number[][];
  globals: number[];
  sems: number[];
  /** owner thread index per lock slot, -1 when free */
  locks: number[];
  phase: Phase;
  error: RuntimeError | null;
}

export type Ev =
  | { k: 'read'; t: number; loc: string; name: string; value: number; type: ValueType; pos: Pos }
  | {
      k: 'write';
      t: number;
      loc: string;
      name: string;
      value: number;
      old: number;
      type: ValueType;
      pos: Pos;
    }
  | { k: 'wait'; t: number; obj: string; value: number; pos: Pos }
  | { k: 'signal'; t: number; obj: string; value: number; pos: Pos }
  | { k: 'lock'; t: number; obj: string; pos: Pos }
  | { k: 'unlock'; t: number; obj: string; pos: Pos }
  | { k: 'atomic'; t: number; pos: Pos }
  | { k: 'atomicEnd'; t: number; pos: Pos }
  | { k: 'assert'; t: number; ok: boolean; text: string; pos: Pos }
  | { k: 'print'; t: number; text: string; pos: Pos }
  | { k: 'done'; t: number }
  | { k: 'error'; t: number; kind: ErrorKind; message: string; pos: Pos }
  | { k: 'final'; ok: boolean };

/** Icon / colour category of a step on the timeline. */
export type StepKind =
  'read' | 'write' | 'wait' | 'signal' | 'lock' | 'unlock' | 'atomic' | 'error';

export interface TraceStep {
  thread: number;
  kind: StepKind;
  pos: Pos;
  events: Ev[];
}

export type Outcome = 'ok' | 'deadlock' | 'assert' | 'runtime' | 'bound' | 'running';

export interface BlockInfo {
  kind: 'sem' | 'lock';
  obj: string;
  /** offset of the semaphore / lock slot */
  slot: number;
  pos: Pos;
}
