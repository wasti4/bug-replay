// Global UI state (Zustand). Heavy computation goes to the worker; cheap,
// deterministic replays of short traces run right here on the main thread.
import {
  buildReport,
  compile,
  decodeSchedule,
  detectRaces,
  encodeSchedule,
  randomSeed,
  replay,
  templateExplanation,
  type BugKind,
  type BugReport,
  type Diagnostic,
  type Explanation,
  type Finding,
  type HuntStats,
  type Lang,
  type Program,
  type RaceInfo,
  type StressStats,
  type Trace,
  type TraceAnnotations,
} from '@bugreplay/engine';
import { create } from 'zustand';
import { DEFAULT_EXAMPLE, EXAMPLES, exampleForSource } from './lib/examples.ts';
import { AiUnavailableError, streamExplain } from './lib/explain.ts';
import { decodeShare, encodeShare } from './lib/share.ts';
import { CancelledError, engine } from './worker/client.ts';
import type { HuntResultMsg, RunResult, WhatIfResult } from './worker/protocol.ts';

export const STREAM_LIMIT = 3000;
export const MAX_STATES = 500_000;
export const HUNT_TIMEOUT_MS = 30_000;

export type Origin =
  'run' | 'hunt' | 'whatif' | 'history' | 'node' | 'verify' | 'share' | 'finding';

export interface TraceView {
  key: number;
  origin: Origin;
  label: string;
  program: Program;
  source: string;
  trace: Trace;
  ann: TraceAnnotations | null;
  bugKind: BugKind | null;
  report: BugReport | null;
  races: RaceInfo[];
  /** what-if branches: index of the state the branch started from */
  branchAt: number | null;
}

export interface HistoryItem {
  key: number;
  seed: number;
  choices: number[];
  outcome: string;
  racy: boolean;
  steps: number;
  source: string;
  maxLoop: number;
  time: number;
}

export interface GNode {
  id: number;
  parent: number;
  depth: number;
  kind: number;
  doomed?: boolean;
  survival?: number;
  /** set by the 3D renderer */
  x?: number;
  y?: number;
  z?: number;
}
export interface GLink {
  source: number | GNode;
  target: number | GNode;
  thread: number;
}

/** Mutable graph buffer shared with the Multiverse renderer (avoids copying 3k nodes per frame). */
export const graphData: { nodes: GNode[]; links: GLink[]; byId: Map<number, GNode> } = {
  nodes: [],
  links: [],
  byId: new Map(),
};

export interface Badge {
  tone: 'danger' | 'ok' | 'warn';
  title: string;
  sub: string;
}

export interface ExplainState {
  status: 'idle' | 'streaming' | 'done' | 'error';
  mode: 'ai' | 'template' | null;
  data: Partial<Explanation> | null;
  note: string | null;
  model: string | null;
  viewKey: number | null;
}

export interface VerifyState {
  status: 'idle' | 'running' | 'verified' | 'bounded' | 'failed' | 'error';
  states: number;
  patched: string | null;
  finding: Finding | null;
  message: string | null;
}

type Busy = null | 'run' | 'stress' | 'hunt' | 'verify' | 'whatif';
type Stage = 'multiverse' | 'resources';
type Bottom = 'log' | 'output' | 'explain' | 'history' | 'stress';

interface Progress {
  states: number;
  transitions: number;
  depth: number;
  elapsedMs: number;
}

export interface AppState {
  source: string;
  exampleId: string | null;
  program: Program | null;
  errors: Diagnostic[];
  maxLoop: number;

  busy: Busy;
  progress: Progress | null;
  view: TraceView | null;
  baseView: TraceView | null;
  cursor: number;
  playing: boolean;
  speed: number;
  rewindTick: number;

  hunt: { stats: HuntStats; findings: Finding[]; primary: number; source: string } | null;
  graphVersion: number;
  graphFinal: boolean;
  graphVerified: boolean;
  stress: StressStats | null;
  history: HistoryItem[];
  explain: ExplainState;
  verify: VerifyState;
  aiAvailable: boolean;
  aiModel: string | null;

  theme: 'dark' | 'light';
  presentation: boolean;
  stage: Stage;
  bottom: Bottom;
  lang: Lang;
  /** 'learn' = the simple deadlock debugger, 'advanced' = the full tool */
  mode: 'learn' | 'advanced';
  splash: boolean;
  badge: Badge | null;
  graph3d: boolean;
  showDiff: boolean;
  toast: string | null;
}

/** Simple mode by default; remembers the user's last choice. */
function initialMode(): 'learn' | 'advanced' {
  try {
    return localStorage.getItem('bugreplay.mode') === 'advanced' ? 'advanced' : 'learn';
  } catch {
    return 'learn';
  }
}

const initialExplain: ExplainState = {
  status: 'idle',
  mode: null,
  data: null,
  note: null,
  model: null,
  viewKey: null,
};
const initialVerify: VerifyState = {
  status: 'idle',
  states: 0,
  patched: null,
  finding: null,
  message: null,
};

let viewCounter = 1;
let explainAbort: AbortController | null = null;
let badgeTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function compileSource(source: string, maxLoop: number) {
  const r = compile(source, { maxLoop });
  return r.ok
    ? { program: r.program, errors: [] as Diagnostic[] }
    : { program: null, errors: r.errors };
}

const first = compileSource(DEFAULT_EXAMPLE.buggy, 20);

export const useApp = create<AppState>(() => ({
  source: DEFAULT_EXAMPLE.buggy,
  exampleId: DEFAULT_EXAMPLE.id,
  program: first.program,
  errors: first.errors,
  maxLoop: 20,
  busy: null,
  progress: null,
  view: null,
  baseView: null,
  cursor: 0,
  playing: false,
  speed: 4,
  rewindTick: 0,
  hunt: null,
  graphVersion: 0,
  graphFinal: false,
  graphVerified: false,
  stress: null,
  history: [],
  explain: initialExplain,
  verify: initialVerify,
  aiAvailable: false,
  aiModel: null,
  theme: 'dark',
  presentation: false,
  stage: 'multiverse',
  bottom: 'log',
  lang: 'en',
  mode: initialMode(),
  splash: true,
  badge: null,
  graph3d: true,
  showDiff: false,
  toast: null,
}));

const set = useApp.setState;
const get = useApp.getState;

// ---------------------------------------------------------------- helpers

function outcomeKind(t: Trace): BugKind | null {
  switch (t.outcome) {
    case 'deadlock':
      return 'deadlock';
    case 'assert':
      return 'assert';
    case 'runtime':
    case 'bound':
      return 'runtime';
    default:
      return null;
  }
}

export function makeView(
  program: Program,
  source: string,
  choices: number[],
  seed: number | null,
  origin: Origin,
  ann: TraceAnnotations | null,
  opts: {
    kindHint?: BugKind;
    label?: string;
    branchAt?: number | null;
    stats?: HuntStats | null;
  } = {},
): TraceView {
  const trace = replay(program, choices, seed);
  let bugKind = outcomeKind(trace);
  if (!bugKind && opts.kindHint === 'race') bugKind = 'race';
  const report = bugKind ? buildReport(program, trace, bugKind, ann, opts.stats ?? null) : null;
  const races: RaceInfo[] =
    report?.races ??
    detectRaces(program, trace.steps).map((r) => ({
      loc: r.loc,
      first: {
        thread: r.first.thread,
        threadLabel: program.threads[r.first.thread].label,
        write: r.first.write,
        step: r.first.step,
        line: r.first.pos.line,
      },
      second: {
        thread: r.second.thread,
        threadLabel: program.threads[r.second.thread].label,
        write: r.second.write,
        step: r.second.step,
        line: r.second.pos.line,
      },
    }));
  return {
    key: viewCounter++,
    origin,
    label: opts.label ?? origin,
    program,
    source,
    trace,
    ann,
    bugKind,
    report,
    races,
    branchAt: opts.branchAt ?? null,
  };
}

export function toast(msg: string) {
  clearTimeout(toastTimer);
  set({ toast: msg });
  toastTimer = setTimeout(() => set({ toast: null }), 3200);
}

function showBadge(b: Badge, ms = 2400) {
  clearTimeout(badgeTimer);
  set({ badge: b });
  badgeTimer = setTimeout(() => set({ badge: null }), ms);
}

function requireProgram(): Program | null {
  const { program, errors } = get();
  if (!program) {
    toast(
      errors[0]
        ? `Fix the compile error first (line ${errors[0].pos.line}: ${errors[0].message})`
        : 'Nothing to run',
    );
    return null;
  }
  return program;
}

function resetGraph() {
  graphData.nodes = [];
  graphData.links = [];
  graphData.byId = new Map();
  set((s) => ({ graphVersion: s.graphVersion + 1, graphFinal: false, graphVerified: false }));
}

function addNode(id: number, parent: number, depth: number, kind: number) {
  if (graphData.byId.has(id)) return;
  const n: GNode = { id, parent, depth, kind };
  graphData.nodes.push(n);
  graphData.byId.set(id, n);
}

function setView(view: TraceView, cursor: number, extra: Partial<AppState> = {}) {
  explainAbort?.abort();
  set({ view, cursor, playing: false, explain: initialExplain, showDiff: false, ...extra });
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtMs = (ms: number) =>
  ms < 1 ? '<1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

// ---------------------------------------------------------------- actions

export const actions = {
  // A trace and verdict belong to an exact (source, loop bound) pair.
  setSource(source: string, exampleId: string | null = null, maxLoop = get().maxLoop) {
    const { program, errors } = compileSource(source, maxLoop);
    engine.cancel();
    explainAbort?.abort();
    resetGraph();
    set({
      source,
      program,
      errors,
      exampleId,
      maxLoop,
      view: null,
      baseView: null,
      cursor: 0,
      playing: false,
      hunt: null,
      stress: null,
      busy: null,
      progress: null,
      explain: initialExplain,
      verify: initialVerify,
      showDiff: false,
      badge: null,
    });
  },

  loadExample(id: string, fixed = false) {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (ex) actions.setSource(fixed ? ex.fixed : ex.buggy, id);
  },

  setMaxLoop(value: number) {
    const maxLoop = Math.max(1, Math.min(500, Math.trunc(value) || 1));
    if (maxLoop !== get().maxLoop) actions.setSource(get().source, get().exampleId, maxLoop);
  },

  cancel() {
    engine.cancel();
    set({ busy: null, progress: null });
    toast('Cancelled');
  },

  async run(fixedSeed?: number) {
    const program = requireProgram();
    if (!program || get().busy) return;
    const { source, maxLoop } = get();
    const seed = fixedSeed ?? randomSeed();
    set({ busy: 'run', splash: false });
    try {
      const r = await engine.call<RunResult>({ type: 'run', source, maxLoop, seed });
      const view = makeView(program, source, r.choices, seed, 'run', r.ann, {
        label: `Run · seed ${seed}`,
        kindHint: undefined,
      });
      const racy = view.races.length > 0;
      const item: HistoryItem = {
        key: view.key,
        seed,
        choices: r.choices,
        outcome: view.trace.outcome,
        racy,
        steps: r.choices.length,
        source,
        maxLoop,
        time: Date.now(),
      };
      setView(view, view.trace.steps.length, {
        baseView: null,
        busy: null,
        history: [item, ...get().history].slice(0, 50),
      });
      const o = view.trace.outcome;
      if (o === 'ok')
        toast(
          racy
            ? 'Finished OK — but a data race was observed'
            : `Finished OK in ${r.choices.length} steps`,
        );
      else
        showBadge(
          {
            tone: 'danger',
            title:
              o === 'deadlock'
                ? 'HANGS · DEADLOCK'
                : o === 'assert'
                  ? 'ASSERTION FAILED'
                  : 'RUNTIME ERROR',
            sub: `this run · seed ${seed}`,
          },
          1800,
        );
    } catch (e) {
      if (!(e instanceof CancelledError)) toast(String((e as Error).message));
      set({ busy: null });
    }
  },

  async stress(runs = 1000) {
    const program = requireProgram();
    if (!program || get().busy) return;
    const { source, maxLoop } = get();
    set({ busy: 'stress', bottom: 'stress', stress: null, splash: false });
    try {
      const st = await engine.call<StressStats>(
        { type: 'stress', source, maxLoop, runs, seed: randomSeed() },
        (m) => {
          if (m.type === 'stress-progress') set({ stress: m.stats });
        },
      );
      set({ stress: st, busy: null });
    } catch (e) {
      if (!(e instanceof CancelledError)) toast(String((e as Error).message));
      set({ busy: null });
    }
  },

  async hunt(opts: { source?: string; purpose?: 'hunt' | 'verify' } = {}) {
    const purpose = opts.purpose ?? 'hunt';
    const source = opts.source ?? get().source;
    const c = compileSource(source, get().maxLoop);
    if (!c.program) {
      if (purpose === 'verify') {
        set({
          verify: {
            ...get().verify,
            status: 'error',
            message: `The patched code does not compile: line ${c.errors[0].pos.line}: ${c.errors[0].message}`,
          },
        });
      } else requireProgram();
      return;
    }
    if (get().busy) return;
    const program = c.program;
    const maxLoop = get().maxLoop;
    resetGraph();
    set({
      busy: purpose,
      progress: { states: 0, transitions: 0, depth: 0, elapsedMs: 0 },
      stage: 'multiverse',
      splash: false,
    });
    let r: HuntResultMsg;
    try {
      r = await engine.call<HuntResultMsg>(
        {
          type: 'hunt',
          source,
          maxLoop,
          maxStates: MAX_STATES,
          timeoutMs: HUNT_TIMEOUT_MS,
          streamLimit: STREAM_LIMIT,
        },
        (m) => {
          if (m.type !== 'progress') return;
          for (const [id, parent, depth, kind] of m.delta.nodes) addNode(id, parent, depth, kind);
          for (const [s, t, th] of m.delta.links)
            graphData.links.push({ source: s, target: t, thread: th });
          set((st) => ({
            progress: {
              states: m.states,
              transitions: m.transitions,
              depth: m.depth,
              elapsedMs: m.elapsedMs,
            },
            graphVersion: st.graphVersion + 1,
          }));
        },
      );
    } catch (e) {
      if (!(e instanceof CancelledError)) toast(String((e as Error).message));
      set({ busy: null, progress: null });
      if (purpose === 'verify') set({ verify: { ...get().verify, status: 'idle' } });
      return;
    }
    // final colours
    for (const n of graphData.nodes) {
      if (n.id < r.kinds.length) {
        n.kind = r.kinds[n.id];
        n.doomed = r.doomed[n.id] === 1;
        n.survival = r.survival[n.id];
      }
    }
    for (const [id, parent, depth, kind] of r.extraNodes) {
      addNode(id, parent, depth, kind);
      graphData.byId.get(id)!.doomed = true;
      if (graphData.byId.has(parent))
        graphData.links.push({ source: parent, target: id, thread: -1 });
    }
    const s = r.stats;
    const primary = r.primary >= 0 ? r.findings[r.primary] : null;
    set((st) => ({
      busy: null,
      progress: {
        states: s.states,
        transitions: s.transitions,
        depth: s.maxDepth,
        elapsedMs: s.timeMs,
      },
      hunt: { stats: s, findings: r.findings, primary: r.primary, source },
      graphVersion: st.graphVersion + 1,
      graphFinal: true,
    }));
    const scope = `${s.states.toLocaleString('en-US')} states · ${fmtMs(s.timeMs)}`;

    if (purpose === 'verify') {
      if (!primary) {
        set({
          graphVerified: s.complete,
          verify: {
            ...get().verify,
            status: s.complete ? 'verified' : 'bounded',
            states: s.states,
            finding: null,
          },
        });
        showBadge(
          {
            tone: s.complete ? 'ok' : 'warn',
            title: s.complete ? 'VERIFIED' : 'NO BUG WITHIN BUDGET',
            sub: scope,
          },
          2600,
        );
      } else {
        set({ verify: { ...get().verify, status: 'failed', states: s.states, finding: primary } });
        showBadge(
          {
            tone: 'danger',
            title: 'FIX FAILED',
            sub: `${primary.kind.toUpperCase()} · ${scope}`,
          },
          2600,
        );
      }
      return;
    }
    if (!primary) {
      setView(makeView(program, source, [], null, 'hunt', null, { label: 'Hunt' }), 0);
      set({ graphVerified: s.complete });
      showBadge(
        s.complete
          ? {
              tone: 'ok',
              title: 'NO BUGS',
              sub: `no deadlock, race or assertion failure in all ${scope}`,
            }
          : {
              tone: 'warn',
              title: 'BOUNDED',
              sub: `explored ${scope}, no bug found within budget`,
            },
        2600,
      );
      return;
    }
    const view = makeView(program, source, primary.choices, null, 'hunt', r.ann, {
      kindHint: primary.kind,
      label: 'Shortest counterexample',
      stats: s,
    });
    setView(view, 0, { baseView: null, bottom: 'explain' });
    const title =
      primary.kind === 'deadlock'
        ? 'DEADLOCK FOUND'
        : primary.kind === 'race'
          ? 'RACE FOUND'
          : primary.kind === 'assert'
            ? 'ASSERTION FAILURE FOUND'
            : 'RUNTIME ERROR FOUND';
    showBadge({ tone: 'danger', title, sub: scope }, 2200);
    void actions.explain();
    setTimeout(() => {
      if (get().view?.key === view.key && get().cursor === 0) set({ playing: true });
    }, 1900);
  },

  showFinding(i: number) {
    const h = get().hunt;
    const program = get().program;
    if (!h || !program || h.source !== get().source) return;
    const f = h.findings[i];
    void engine
      .call<TraceAnnotations>({
        type: 'annotate',
        source: h.source,
        maxLoop: get().maxLoop,
        choices: f.choices,
      })
      .then((ann) => {
        setView(
          makeView(program, h.source, f.choices, null, 'finding', ann, {
            kindHint: f.kind,
            label: f.message,
            stats: h.stats,
          }),
          f.choices.length,
        );
      })
      .catch((error) => {
        if (!(error instanceof CancelledError)) toast('Could not load the counterexample');
      });
  },

  setCursor(c: number) {
    const v = get().view;
    if (!v) return;
    const n = v.trace.steps.length;
    const next = Math.max(0, Math.min(n, c));
    const prev = get().cursor;
    set((s) => ({ cursor: next, rewindTick: prev - next >= 3 ? s.rewindTick + 1 : s.rewindTick }));
  },
  stepBy(d: number) {
    actions.setCursor(get().cursor + d);
    set({ playing: false });
  },
  jumpPonr() {
    const p = get().view?.ann?.pointOfNoReturn;
    if (p !== null && p !== undefined) {
      actions.setCursor(p);
      set({ playing: false, stage: 'resources' });
    }
  },
  jumpBug() {
    const v = get().view;
    if (v) {
      actions.setCursor(v.trace.steps.length);
      set({ playing: false });
    }
  },
  togglePlay() {
    const { view, cursor, playing } = get();
    if (!view) return;
    if (!playing && cursor >= view.trace.steps.length) set({ cursor: 0 });
    set({ playing: !playing });
  },

  async whatIf(thread: number, mode: 'random' | 'bug') {
    const { view, cursor, maxLoop, busy } = get();
    if (!view || busy) return;
    const prefix = view.trace.schedule.choices.slice(0, cursor);
    set({ busy: 'whatif' });
    try {
      const seed = randomSeed();
      const r = await engine.call<WhatIfResult>({
        type: 'whatif',
        source: view.source,
        maxLoop,
        prefix,
        thread,
        mode,
        seed,
      });
      const ann = await engine.call<TraceAnnotations>({
        type: 'annotate',
        source: view.source,
        maxLoop,
        choices: r.choices,
      });
      const nv = makeView(view.program, view.source, r.choices, seed, 'whatif', ann, {
        label: `What if ${view.program.threads[thread].label} ran at step ${cursor + 1}?`,
        branchAt: cursor,
        kindHint: undefined,
      });
      setView(nv, cursor, { baseView: get().baseView ?? view, busy: null, playing: true });
      if (mode === 'bug' && !r.found) toast('No bug is reachable from here — continued randomly');
    } catch (e) {
      if (!(e instanceof CancelledError)) toast(String((e as Error).message));
      set({ busy: null });
    }
  },
  backToOriginal() {
    const b = get().baseView;
    if (b)
      setView(b, get().cursor > b.trace.steps.length ? b.trace.steps.length : get().cursor, {
        baseView: null,
      });
  },

  async openHistory(item: HistoryItem) {
    if (get().busy) return;
    if (item.source !== get().source || item.maxLoop !== get().maxLoop)
      actions.setSource(item.source, exampleForSource(item.source)?.id ?? null, item.maxLoop);
    const program = get().program;
    if (!program) return;
    const ann = await engine
      .call<TraceAnnotations>({
        type: 'annotate',
        source: item.source,
        maxLoop: get().maxLoop,
        choices: item.choices,
      })
      .catch(() => null);
    if (get().program !== program) return;
    setView(
      makeView(program, item.source, item.choices, item.seed, 'history', ann, {
        label: `Run · seed ${item.seed}`,
      }),
      0,
      { baseView: null, playing: true },
    );
  },

  async openNode(node: number) {
    const { program, source, maxLoop, hunt } = get();
    if (!program || !hunt || hunt.source !== source) return;
    try {
      const r = await engine.call<{ choices: number[] }>({ type: 'path', source, maxLoop, node });
      const ann = await engine.call<TraceAnnotations>({
        type: 'annotate',
        source,
        maxLoop,
        choices: r.choices,
      });
      const v = makeView(program, source, r.choices, null, 'node', ann, {
        label: `Shortest path to state #${node}`,
        kindHint: undefined,
      });
      setView(v, v.trace.steps.length, { baseView: get().baseView ?? get().view });
    } catch (error) {
      if (!(error instanceof CancelledError)) toast('Could not load this state');
    }
  },

  // ---------------------------------------------------------- AI

  async explain() {
    const { view, lang } = get();
    if (!view?.report) return;
    explainAbort?.abort();
    const ctrl = new AbortController();
    explainAbort = ctrl;
    const ref = exampleForSource(view.source)?.fixed;
    const template = () => templateExplanation(view.report!, lang, ref);
    set({
      explain: {
        status: 'streaming',
        mode: 'ai',
        data: null,
        note: null,
        model: get().aiModel,
        viewKey: view.key,
      },
      verify: initialVerify,
    });
    try {
      const r = await streamExplain(
        { source: view.source, report: view.report, lang },
        (partial) => {
          if (!ctrl.signal.aborted) set((s) => ({ explain: { ...s.explain, data: partial } }));
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      set({
        explain: {
          status: 'done',
          mode: 'ai',
          data: r.explanation,
          note: null,
          model: r.model,
          viewKey: view.key,
        },
      });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      const note =
        e instanceof AiUnavailableError
          ? e.code === 'no-key'
            ? 'Template mode: no OPENROUTER_API_KEY configured on the server.'
            : `Template mode: ${e.message}`
          : 'Template mode: the AI explanation failed.';
      set({
        explain: {
          status: 'done',
          mode: 'template',
          data: template(),
          note,
          model: null,
          viewKey: view.key,
        },
      });
    }
  },

  setLang(lang: Lang) {
    set({ lang });
    if (get().explain.status !== 'idle') void actions.explain();
  },

  async verifyFix() {
    const patched = get().explain.data?.fix?.patched_code;
    if (!patched) return;
    set({ verify: { status: 'running', states: 0, patched, finding: null, message: null } });
    await actions.hunt({ source: patched, purpose: 'verify' });
  },

  applyFix() {
    const patched = get().explain.data?.fix?.patched_code;
    if (!patched) return;
    actions.setSource(patched, get().exampleId);
    set({ showDiff: false });
    toast('Fix applied to the editor — press Hunt to check it yourself');
  },

  replayVerifyCounterexample() {
    const { verify } = get();
    if (!verify.patched || !verify.finding) return;
    actions.setSource(verify.patched, get().exampleId);
    const program = get().program;
    if (!program) return;
    const f = verify.finding;
    void engine
      .call<TraceAnnotations>({
        type: 'annotate',
        source: verify.patched,
        maxLoop: get().maxLoop,
        choices: f.choices,
      })
      .then((ann) => {
        setView(
          makeView(program, verify.patched!, f.choices, null, 'verify', ann, {
            kindHint: f.kind,
            label: 'Counterexample for the AI fix',
          }),
          0,
          { playing: true },
        );
      })
      .catch((error) => {
        if (!(error instanceof CancelledError)) toast('Could not load the counterexample');
      });
  },

  // ---------------------------------------------------------- misc

  shareLink(): string {
    const { source, view } = get();
    const schedule = view && view.trace.steps.length ? encodeSchedule(view.trace.schedule) : null;
    return (
      location.origin +
      location.pathname +
      encodeShare({ source, schedule, maxLoop: get().maxLoop })
    );
  },

  loadFromHash(): boolean {
    const sh = decodeShare(location.hash);
    if (!sh) return false;
    actions.setMode('advanced'); // share links reproduce an Advanced-mode trace
    actions.setSource(sh.source, exampleForSource(sh.source)?.id ?? null, sh.maxLoop);
    const program = get().program;
    set({ splash: false });
    if (program && sh.schedule) {
      try {
        const sched = decodeSchedule(sh.schedule);
        replay(program, sched.choices); // validate
        void engine
          .call<TraceAnnotations>({
            type: 'annotate',
            source: sh.source,
            maxLoop: get().maxLoop,
            choices: sched.choices,
          })
          .then((ann) => {
            setView(
              makeView(program, sh.source, sched.choices, sched.seed, 'share', ann, {
                label: 'Shared scenario',
              }),
              0,
              { playing: true },
            );
          })
          .catch((error) => {
            if (!(error instanceof CancelledError)) toast('Could not replay the shared schedule');
          });
      } catch {
        toast('The shared schedule does not match this program');
      }
    }
    return true;
  },

  setMode(mode: 'learn' | 'advanced') {
    try {
      localStorage.setItem('bugreplay.mode', mode);
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
    set({ mode });
  },

  setTheme(theme: 'dark' | 'light') {
    // switch the CSS tokens before React renders, so canvas/WebGL views read the new colours
    document.documentElement.dataset.theme = theme;
    set({ theme });
  },
  dismissSplash() {
    set({ splash: false });
  },
};

export { pct, fmtMs };
