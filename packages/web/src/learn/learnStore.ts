// State of the simple ("Learn") mode: one session of the deterministic
// simulator, auto-play after Run, and an optional AI explanation on request.
import {
  analyzeGraph,
  annotateStates,
  buildReport,
  compileOrThrow,
  explore,
  learn,
  replay,
  SCENARIOS,
  scenarioById,
  type Explanation,
  type Lang,
  type Session,
} from '@bugreplay/engine';
import { create } from 'zustand';
import { streamExplain } from '../lib/explain.ts';

export interface AiState {
  status: 'idle' | 'streaming' | 'done' | 'error';
  text: Partial<Explanation> | null;
  model: string | null;
  error: string | null;
}

interface LearnState {
  session: Session;
  playing: boolean;
  lang: Lang;
  ai: AiState;
}

const idleAi: AiState = { status: 'idle', text: null, model: null, error: null };

export const useLearn = create<LearnState>(() => ({
  session: learn.newSession(SCENARIOS[0].id),
  playing: false,
  lang: 'en',
  ai: idleAi,
}));

const get = useLearn.getState;
const set = useLearn.setState;

let playTimer: ReturnType<typeof setInterval> | null = null;
let aiAbort: AbortController | null = null;

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function stopPlay() {
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  if (get().playing) set({ playing: false });
}

function stopAi() {
  aiAbort?.abort();
  aiAbort = null;
  set({ ai: idleAi });
}

/** Walks the cursor through the recorded events, like watching the run happen. */
function play() {
  stopPlay();
  if (reducedMotion()) {
    set({ session: learn.last(get().session) });
    return;
  }
  set({ playing: true });
  playTimer = setInterval(() => {
    const s = get().session;
    const n = learn.activeRecording(s)?.events.length ?? 0;
    if (s.cursor >= n - 1) return stopPlay();
    set({ session: learn.next(s) });
  }, 420);
}

/** Source of the scenario whose recording the timeline shows. */
export function activeScenarioSource(s: Session): string {
  const id = s.active === 'whatif' && s.whatIf ? s.whatIf.scenarioId : s.scenarioId;
  return scenarioById(id)!.source;
}

export const learnActions = {
  setScenario(id: string) {
    stopPlay();
    stopAi();
    set({ session: learn.switchScenario(get().session, id) });
  },
  run() {
    stopPlay();
    stopAi();
    set({ session: learn.run(get().session) });
    play();
  },
  reset() {
    stopPlay();
    stopAi();
    set({ session: learn.reset(get().session) });
  },
  whatIf() {
    stopPlay();
    stopAi();
    // the comparison needs the original run too
    const s = get().session.recording ? get().session : learn.run(get().session);
    set({ session: learn.runWhatIf(s) });
    play();
  },
  showRun(which: 'original' | 'whatif') {
    stopPlay();
    stopAi();
    set({ session: learn.last(learn.showRun(get().session, which)) });
  },
  select(i: number) {
    stopPlay();
    set({ session: learn.select(get().session, i) });
  },
  first: () => learnActions.nav(learn.first),
  prev: () => learnActions.nav(learn.prev),
  next: () => learnActions.nav(learn.next),
  last: () => learnActions.nav(learn.last),
  nav(f: (s: Session) => Session) {
    stopPlay();
    set({ session: f(get().session) });
  },
  setLang(lang: Lang) {
    set({ lang });
    if (get().ai.status !== 'idle') void learnActions.explainWithAi();
  },

  /** Asks the AI to explain the active run's deadlock (the template text stays visible). */
  async explainWithAi() {
    stopAi();
    const s = get().session;
    const rec = learn.activeRecording(s);
    if (!rec || rec.outcome !== 'deadlock') return;
    const source = activeScenarioSource(s);
    const program = compileOrThrow(source);
    // the scenarios are tiny: annotate the run (point of no return) from the full state graph
    const trace = replay(program, rec.choices);
    const graph = explore(program, { maxStates: 100_000, timeoutMs: 3_000 });
    const ann = annotateStates(graph, analyzeGraph(graph), trace.states);
    const report = buildReport(program, trace, 'deadlock', ann, null);
    const ctrl = new AbortController();
    aiAbort = ctrl;
    set({ ai: { status: 'streaming', text: null, model: null, error: null } });
    try {
      const res = await streamExplain(
        { source, report, lang: get().lang },
        (partial) => {
          if (aiAbort === ctrl) set({ ai: { ...get().ai, text: partial } });
        },
        ctrl.signal,
      );
      if (aiAbort === ctrl)
        set({ ai: { status: 'done', text: res.explanation, model: res.model, error: null } });
    } catch (e) {
      if (aiAbort === ctrl)
        set({
          ai: { status: 'error', text: null, model: null, error: (e as Error).message },
        });
    }
  },
};
