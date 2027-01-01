// High-level modes built on the explorer: Hunt, Stress and "what-if" bug search.
import { detectRaces } from '../analysis/race.ts';
import { quickRun, randomSeed, replay } from '../run/run.ts';
import type { Outcome, Program, State } from '../types.ts';
import { isEnabled, step } from '../vm/vm.ts';
import { analyzeGraph, type GraphAnalysis } from './analysis.ts';
import {
  explore,
  isBugKind,
  NodeKind,
  pathTo,
  type ExploreOptions,
  type RaceAt,
  type StateGraph,
} from './explore.ts';

export type BugKind = 'deadlock' | 'assert' | 'runtime' | 'race';

export interface Finding {
  kind: BugKind;
  stateId: number;
  depth: number;
  /** shortest schedule reproducing the bug */
  choices: number[];
  message: string;
  race?: RaceAt;
}

export interface HuntStats {
  states: number;
  transitions: number;
  maxDepth: number;
  timeMs: number;
  complete: boolean;
  stopReason: StateGraph['stopReason'];
  goodEnds: number;
  deadlocks: number;
  assertFailures: number;
  runtimeErrors: number;
  raceStates: number;
  doomedStates: number;
}

export interface HuntResult {
  graph: StateGraph;
  analysis: GraphAnalysis;
  findings: Finding[];
  /** the bug to show first: shortest deadlock/assert/runtime error, else a race */
  primary: Finding | null;
  stats: HuntStats;
}

function kindOf(k: number): BugKind | null {
  if (k === NodeKind.deadlock) return 'deadlock';
  if (k === NodeKind.assert) return 'assert';
  if (k === NodeKind.runtime || k === NodeKind.bound) return 'runtime';
  return null;
}

export function collectFindings(g: StateGraph): Finding[] {
  const p = g.program;
  const out: Finding[] = [];
  const seen = new Set<BugKind>();
  for (let id = 0; id < g.count; id++) {
    const kind = kindOf(g.kind[id]);
    if (!kind || seen.has(kind)) continue;
    seen.add(kind);
    const err = g.errors.get(id);
    out.push({
      kind,
      stateId: id,
      depth: g.depth[id],
      choices: pathTo(g, id),
      message: err ? err.message : 'deadlock: every unfinished thread is blocked',
    });
  }
  // Races: the shallowest state where two conflicting accesses are co-enabled.
  let raceId = -1;
  for (const id of g.races.keys())
    if (
      raceId < 0 ||
      g.depth[id] < g.depth[raceId] ||
      (g.depth[id] === g.depth[raceId] && id < raceId)
    )
      raceId = id;
  if (raceId >= 0) {
    const race = g.races.get(raceId)!;
    const choices = pathTo(g, raceId);
    // extend with both conflicting steps so the vector-clock analysis sees them
    const tr = replay(p, choices);
    const s1 = step(p, tr.states[tr.states.length - 1], race.t1);
    choices.push(race.t1);
    if (s1 && isEnabled(p, s1.state, race.t2)) choices.push(race.t2);
    out.push({
      kind: 'race',
      stateId: raceId,
      depth: g.depth[raceId],
      choices,
      message: `data race on ${race.loc} between ${p.threads[race.t1].label} and ${p.threads[race.t2].label}`,
      race,
    });
  }
  return out;
}

export function huntStats(g: StateGraph, a: GraphAnalysis): HuntStats {
  let goodEnds = 0;
  let deadlocks = 0;
  let assertFailures = 0;
  let runtimeErrors = 0;
  for (let i = 0; i < g.count; i++) {
    const k = g.kind[i];
    if (k === NodeKind.good) goodEnds++;
    else if (k === NodeKind.deadlock) deadlocks++;
    else if (k === NodeKind.assert) assertFailures++;
    else if (k === NodeKind.runtime || k === NodeKind.bound) runtimeErrors++;
  }
  return {
    states: g.count,
    transitions: g.eFrom.length,
    maxDepth: g.maxDepth,
    timeMs: g.timeMs,
    complete: g.complete,
    stopReason: g.stopReason,
    goodEnds,
    deadlocks,
    assertFailures,
    runtimeErrors,
    raceStates: g.races.size,
    doomedStates: a.doomedCount,
  };
}

/** Exhaustively explores every interleaving and reports the shortest counterexamples. */
export function hunt(p: Program, opts: ExploreOptions = {}): HuntResult {
  const graph = explore(p, opts);
  const analysis = analyzeGraph(graph);
  const findings = collectFindings(graph);
  const primary =
    findings.find((f) => f.kind !== 'race') ?? findings.find((f) => f.kind === 'race') ?? null;
  return { graph, analysis, findings, primary, stats: huntStats(graph, analysis) };
}

/** Shortest continuation from `from` that ends in a deadlock / failed assert / error. */
export function shortestPathToBug(p: Program, from: State, maxStates = 200_000): number[] | null {
  const g = explore(p, { root: from, stopAtFirstBug: true, maxStates });
  for (let id = 0; id < g.count; id++) if (isBugKind(g.kind[id])) return pathTo(g, id);
  return null;
}

// ---------------------------------------------------------------- stress

export interface StressStats {
  runs: number;
  ok: number;
  deadlock: number;
  assert: number;
  runtime: number;
  /** runs in which the vector-clock detector saw a data race */
  races: number;
  avgSteps: number;
  /** first seed producing each outcome, so it can be replayed */
  firstSeed: Partial<Record<Outcome | 'race', number>>;
  baseSeed: number;
}

export function emptyStress(baseSeed: number): StressStats {
  return {
    runs: 0,
    ok: 0,
    deadlock: 0,
    assert: 0,
    runtime: 0,
    races: 0,
    avgSteps: 0,
    firstSeed: {},
    baseSeed,
  };
}

/** N random runs: shows why a concurrency bug "does not reproduce". */
export function stress(
  p: Program,
  runs = 1000,
  baseSeed = randomSeed(),
  onProgress?: (s: StressStats) => void,
): StressStats {
  const st = emptyStress(baseSeed);
  let totalSteps = 0;
  for (let i = 0; i < runs; i++) {
    const seed = (baseSeed + i) >>> 0;
    const r = quickRun(p, seed);
    st.runs++;
    totalSteps += r.steps.length;
    const o = r.outcome === 'bound' ? 'runtime' : r.outcome;
    if (o === 'ok' || o === 'deadlock' || o === 'assert' || o === 'runtime') st[o]++;
    st.firstSeed[o] ??= seed;
    if (detectRaces(p, r.steps).length > 0) {
      st.races++;
      st.firstSeed.race ??= seed;
    }
    st.avgSteps = totalSteps / st.runs;
    if (onProgress && (i + 1) % 50 === 0) onProgress({ ...st, firstSeed: { ...st.firstSeed } });
  }
  return st;
}
