// The interpreter: State x thread -> State + events.
//
// Invariant: after every step each live thread's pc points at a *visible* op
// (load/store/wait/signal/lock/unlock/atomic) or at the end of its code.
// Local ops are executed eagerly right after the visible op ("normalisation").
import { applyBin } from '../compiler/compile.ts';
import type {
  BlockInfo,
  CExpr,
  ErrorKind,
  Ev,
  Op,
  Outcome,
  Pos,
  Program,
  Ref,
  State,
  StepKind,
  SyncObj,
  ThreadCode,
  TraceStep,
} from '../types.ts';
import { VISIBLE_OPS } from '../types.ts';

const EMPTY: number[] = [];
/** Guard against runaway local loops (while loops are bounded by MAX_LOOP anyway). */
const LOCAL_FUEL = 200_000;

class RtError {
  constructor(
    public kind: ErrorKind,
    public message: string,
    public pos: Pos,
  ) {}
}

class Blocked {
  constructor(public info: BlockInfo) {}
}

function evalE(e: CExpr, locals: number[], tid: number): number {
  switch (e.k) {
    case 'const':
      return e.value;
    case 'tid':
      return tid;
    case 'local':
      return locals[e.slot];
    case 'localIdx': {
      const i = evalE(e.index, locals, tid);
      if (i < 0 || i >= e.size)
        throw new RtError('runtime', `index ${i} is out of bounds for ${e.name}[${e.size}]`, e.pos);
      return locals[e.base + i];
    }
    case 'not':
      return evalE(e.e, locals, tid) ? 0 : 1;
    case 'neg':
      return -evalE(e.e, locals, tid) | 0;
    case 'bin': {
      const l = evalE(e.l, locals, tid);
      if (e.op === '&&' && !l) return 0;
      if (e.op === '||' && l) return 1;
      const r = evalE(e.r, locals, tid);
      const v = applyBin(e.op, l, r);
      if (v === null) throw new RtError('runtime', 'division by zero', e.pos);
      return v;
    }
  }
}

function elementName(obj: { name: string; size: number }, i: number): string {
  return obj.size > 0 ? `${obj.name}[${i}]` : obj.name;
}

function resolve(
  obj: { name: string; size: number; offset: number },
  ref: Ref,
  locals: number[],
  tid: number,
  pos: Pos,
): { slot: number; name: string; index: number } {
  if (!ref.index) return { slot: obj.offset, name: obj.name, index: 0 };
  const i = evalE(ref.index, locals, tid);
  if (i < 0 || i >= obj.size)
    throw new RtError('runtime', `index ${i} is out of bounds for ${obj.name}[${obj.size}]`, pos);
  return { slot: obj.offset + i, name: elementName(obj, i), index: i };
}

export function formatValue(v: number, type: 'int' | 'bool'): string {
  return type === 'bool' ? (v ? 'true' : 'false') : String(v);
}

/** Mutable working copy used while executing one step. */
interface Draft extends State {
  ev: Ev[];
}

function cloneState(s: State): Draft {
  return {
    pcs: s.pcs.slice(),
    locals: s.locals.slice(),
    globals: s.globals.slice(),
    sems: s.sems.slice(),
    locks: s.locks.slice(),
    phase: s.phase,
    error: s.error,
    ev: [],
  };
}

function freeze(d: Draft): State {
  return {
    pcs: d.pcs,
    locals: d.locals,
    globals: d.globals,
    sems: d.sems,
    locks: d.locks,
    phase: d.phase,
    error: d.error,
  };
}

/**
 * Executes a single op of `th` for thread index `t` against draft `d`.
 * `locals` is the (already private) locals array of the thread.
 * Returns the next pc.
 */
function execOp(
  p: Program,
  d: Draft,
  t: number,
  th: ThreadCode,
  locals: number[],
  pc: number,
): number {
  const op: Op = th.code[pc];
  const tid = th.tid;
  switch (op.op) {
    case 'set':
      locals[op.slot] = evalE(op.e, locals, tid);
      return pc + 1;
    case 'setIdx': {
      const i = evalE(op.index, locals, tid);
      if (i < 0 || i >= op.size)
        throw new RtError(
          'runtime',
          `index ${i} is out of bounds for ${op.name}[${op.size}]`,
          op.pos,
        );
      locals[op.base + i] = evalE(op.e, locals, tid);
      return pc + 1;
    }
    case 'clr':
      for (const s of op.slots) locals[s] = 0;
      return pc + 1;
    case 'jmp':
      return op.to;
    case 'jz': {
      const v = evalE(op.e, locals, tid);
      for (const s of op.kill) locals[s] = 0;
      return v ? pc + 1 : op.to;
    }
    case 'loop':
      locals[op.slot] += 1;
      if (locals[op.slot] > p.maxLoop)
        throw new RtError(
          'bound',
          `while loop exceeded MAX_LOOP = ${p.maxLoop} iterations (possible livelock or starvation; raise MAX_LOOP if this is expected)`,
          op.pos,
        );
      return pc + 1;
    case 'assert': {
      const ok = !!evalE(op.e, locals, tid);
      d.ev.push({ k: 'assert', t, ok, text: op.text, pos: op.pos });
      if (!ok) throw new RtError('assert', `assertion failed: ${op.text}`, op.pos);
      return pc + 1;
    }
    case 'print': {
      const text = op.args
        .map((a) => (typeof a === 'string' ? a : formatValue(evalE(a.e, locals, tid), a.type)))
        .join(' ');
      d.ev.push({ k: 'print', t, text, pos: op.pos });
      return pc + 1;
    }
    case 'load': {
      const g = p.globals[op.ref.id];
      const r = resolve(g, op.ref, locals, tid, op.pos);
      const value = d.globals[r.slot];
      locals[op.slot] = value;
      d.ev.push({ k: 'read', t, loc: r.name, name: g.name, value, type: g.type, pos: op.pos });
      return pc + 1;
    }
    case 'store': {
      const g = p.globals[op.ref.id];
      const r = resolve(g, op.ref, locals, tid, op.pos);
      let value = evalE(op.e, locals, tid);
      if (g.type === 'bool') value = value ? 1 : 0;
      const old = d.globals[r.slot];
      d.globals[r.slot] = value;
      d.ev.push({
        k: 'write',
        t,
        loc: r.name,
        name: g.name,
        value,
        old,
        type: g.type,
        pos: op.pos,
      });
      return pc + 1;
    }
    case 'wait': {
      const s = p.sems[op.ref.id];
      const r = resolve(s, op.ref, locals, tid, op.pos);
      if (d.sems[r.slot] <= 0)
        throw new Blocked({ kind: 'sem', obj: r.name, slot: r.slot, pos: op.pos });
      d.sems[r.slot] -= 1;
      d.ev.push({ k: 'wait', t, obj: r.name, value: d.sems[r.slot], pos: op.pos });
      return pc + 1;
    }
    case 'signal': {
      const s = p.sems[op.ref.id];
      const r = resolve(s, op.ref, locals, tid, op.pos);
      d.sems[r.slot] += 1;
      d.ev.push({ k: 'signal', t, obj: r.name, value: d.sems[r.slot], pos: op.pos });
      return pc + 1;
    }
    case 'lock': {
      const l = p.locks[op.ref.id];
      const r = resolve(l, op.ref, locals, tid, op.pos);
      if (d.locks[r.slot] !== -1)
        throw new Blocked({ kind: 'lock', obj: r.name, slot: r.slot, pos: op.pos });
      d.locks[r.slot] = t;
      d.ev.push({ k: 'lock', t, obj: r.name, pos: op.pos });
      return pc + 1;
    }
    case 'unlock': {
      const l = p.locks[op.ref.id];
      const r = resolve(l, op.ref, locals, tid, op.pos);
      const owner = d.locks[r.slot];
      if (owner !== t) {
        const who =
          owner === -1
            ? 'nobody holds it'
            : `it is held by ${owner < 0 ? 'final' : p.threads[owner].label}`;
        throw new RtError(
          'runtime',
          `unlock(${r.name}) by a thread that does not own it: ${who}`,
          op.pos,
        );
      }
      d.locks[r.slot] = -1;
      d.ev.push({ k: 'unlock', t, obj: r.name, pos: op.pos });
      return pc + 1;
    }
    case 'atomic':
      d.ev.push({ k: 'atomic', t, pos: op.pos });
      return pc + 1;
    case 'atomicEnd':
      d.ev.push({ k: 'atomicEnd', t, pos: op.pos });
      return pc + 1;
  }
}

/** Runs local ops of thread t until its next visible op (or its end). */
function normalize(p: Program, d: Draft, t: number, locals: number[]): void {
  const th = p.threads[t];
  let pc = d.pcs[t];
  let fuel = LOCAL_FUEL;
  while (pc < th.code.length && !VISIBLE_OPS.has(th.code[pc].op)) {
    pc = execOp(p, d, t, th, locals, pc);
    if (--fuel <= 0)
      throw new RtError(
        'bound',
        'thread ran too long without a shared step',
        th.code[pc]?.pos ?? th.pos,
      );
  }
  d.pcs[t] = pc;
  if (pc >= th.code.length) {
    d.locals[t] = EMPTY; // dead thread: drop its locals so equal states hash equally
    d.ev.push({ k: 'done', t });
  }
}

function allDone(p: Program, d: State): boolean {
  for (let t = 0; t < p.threads.length; t++) if (d.pcs[t] < p.threads[t].code.length) return false;
  return true;
}

/** Runs the final block atomically once every thread has finished. */
function runFinal(p: Program, d: Draft): void {
  if (!p.final) {
    d.phase = 'ok';
    return;
  }
  const f = p.final;
  const locals = new Array<number>(f.nSlots).fill(0);
  let pc = 0;
  let fuel = LOCAL_FUEL;
  try {
    while (pc < f.code.length) {
      pc = execOp(p, d, -1, f, locals, pc);
      if (--fuel <= 0) throw new RtError('bound', 'final block ran too long', f.pos);
    }
  } catch (e) {
    if (e instanceof Blocked)
      throw new RtError('runtime', `the final block would block on ${e.info.obj}`, e.info.pos);
    throw e;
  }
  d.phase = 'ok';
  d.ev.push({ k: 'final', ok: true });
}

function fail(d: Draft, t: number, e: RtError): void {
  d.phase = 'error';
  d.error = { kind: e.kind, thread: t, message: e.message, pos: e.pos };
  d.ev.push({ k: 'error', t, kind: e.kind, message: e.message, pos: e.pos });
  if (t === -1) d.ev.push({ k: 'final', ok: false });
}

function afterThreads(p: Program, d: Draft): void {
  if (d.phase === 'running' && allDone(p, d)) {
    try {
      runFinal(p, d);
    } catch (e) {
      if (e instanceof RtError) fail(d, -1, e);
      else throw e;
    }
  }
}

export interface StepResult {
  state: State;
  events: Ev[];
}

export function initialState(p: Program): StepResult {
  const d: Draft = {
    pcs: p.threads.map(() => 0),
    locals: p.threads.map((th) => new Array<number>(th.nSlots).fill(0)),
    globals: p.globalsInit.slice(),
    sems: p.semsInit.slice(),
    locks: new Array<number>(p.nLockSlots).fill(-1),
    phase: 'running',
    error: null,
    ev: [],
  };
  for (let t = 0; t < p.threads.length; t++) {
    try {
      normalize(p, d, t, d.locals[t]);
    } catch (e) {
      if (e instanceof RtError) {
        fail(d, t, e);
        return { state: freeze(d), events: d.ev };
      }
      throw e;
    }
  }
  afterThreads(p, d);
  return { state: freeze(d), events: d.ev };
}

/**
 * Executes one atomic step of thread t. Returns null when t is not enabled
 * (finished, blocked, or the program already stopped).
 */
export function step(p: Program, s: State, t: number): StepResult | null {
  if (s.phase !== 'running') return null;
  const th = p.threads[t];
  const pc0 = s.pcs[t];
  if (pc0 >= th.code.length) return null;
  const d = cloneState(s);
  const locals = s.locals[t].slice();
  d.locals[t] = locals;
  try {
    const op = th.code[pc0];
    let pc = execOp(p, d, t, th, locals, pc0);
    if (op.op === 'atomic') {
      while (pc <= op.end) pc = execOp(p, d, t, th, locals, pc);
    }
    d.pcs[t] = pc;
    normalize(p, d, t, locals);
  } catch (e) {
    if (e instanceof Blocked) return null;
    if (e instanceof RtError) {
      fail(d, t, e);
      return { state: freeze(d), events: d.ev };
    }
    throw e;
  }
  afterThreads(p, d);
  return { state: freeze(d), events: d.ev };
}

/** If thread t is blocked, tells on what. Null if enabled, done or not running. */
export function blockedOn(p: Program, s: State, t: number): BlockInfo | null {
  if (s.phase !== 'running') return null;
  const th = p.threads[t];
  const pc = s.pcs[t];
  if (pc >= th.code.length) return null;
  const op = th.code[pc];
  const d = cloneState(s);
  const locals = s.locals[t].slice();
  try {
    if (op.op === 'wait' || op.op === 'lock') {
      execOp(p, d, t, th, locals, pc);
      return null;
    }
    if (op.op === 'atomic') {
      let q = execOp(p, d, t, th, locals, pc);
      while (q <= op.end) q = execOp(p, d, t, th, locals, q);
    }
    return null;
  } catch (e) {
    if (e instanceof Blocked) return e.info;
    return null;
  }
}

export function isEnabled(p: Program, s: State, t: number): boolean {
  if (s.phase !== 'running') return false;
  const th = p.threads[t];
  const pc = s.pcs[t];
  if (pc >= th.code.length) return false;
  const op = th.code[pc];
  if (op.op === 'wait' || op.op === 'lock') {
    const obj: SyncObj = op.op === 'wait' ? p.sems[op.ref.id] : p.locks[op.ref.id];
    let slot: number;
    try {
      slot = resolve(obj, op.ref, s.locals[t], th.tid, op.pos).slot;
    } catch {
      return true; // stepping will report the runtime error
    }
    return op.op === 'wait' ? s.sems[slot] > 0 : s.locks[slot] === -1;
  }
  if (op.op === 'atomic') return blockedOn(p, s, t) === null;
  return true;
}

export function enabledThreads(p: Program, s: State): number[] {
  const out: number[] = [];
  for (let t = 0; t < p.threads.length; t++) if (isEnabled(p, s, t)) out.push(t);
  return out;
}

export function isDone(p: Program, s: State, t: number): boolean {
  return s.pcs[t] >= p.threads[t].code.length;
}

export function outcomeOf(p: Program, s: State): Outcome {
  if (s.phase === 'ok') return 'ok';
  if (s.phase === 'error') return s.error!.kind;
  for (let t = 0; t < p.threads.length; t++) if (isEnabled(p, s, t)) return 'running';
  return 'deadlock';
}

/** Canonical serialisation: equal keys <=> equal states. */
export function stateKey(s: State): string {
  let k = s.pcs.join(',') + '|';
  for (const l of s.locals) k += l.join(',') + ';';
  k += '|' + s.globals.join(',') + '|' + s.sems.join(',') + '|' + s.locks.join(',') + '|' + s.phase;
  if (s.error) k += `|${s.error.thread}:${s.error.kind}:${s.error.pos.line}:${s.error.pos.col}`;
  return k;
}

/** The op a thread will execute next (for the editor highlight). */
export function nextPos(p: Program, s: State, t: number): Pos | null {
  const th = p.threads[t];
  const pc = s.pcs[t];
  return pc < th.code.length ? th.code[pc].pos : null;
}

export function stepKind(events: Ev[]): StepKind {
  for (const e of events) {
    if (e.k === 'error') return 'error';
  }
  for (const e of events) {
    switch (e.k) {
      case 'read':
      case 'write':
      case 'wait':
      case 'signal':
      case 'lock':
      case 'unlock':
      case 'atomic':
        return e.k;
    }
  }
  return 'read';
}

export function makeStep(p: Program, s: State, t: number, events: Ev[]): TraceStep {
  return { thread: t, kind: stepKind(events), pos: p.threads[t].code[s.pcs[t]].pos, events };
}
