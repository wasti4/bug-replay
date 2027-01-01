// Public API of @bugreplay/engine.
export * from './types.ts';
export { parse, grammar } from './parser/parse.ts';
export { compile, compileOrThrow, DEFAULT_MAX_LOOP, MAX_THREADS } from './compiler/compile.ts';
export {
  initialState,
  step,
  enabledThreads,
  isEnabled,
  isDone,
  blockedOn,
  outcomeOf,
  stateKey,
  nextPos,
  formatValue,
} from './vm/vm.ts';
export {
  prng,
  randomSeed,
  replay,
  randomRun,
  continueRandom,
  encodeSchedule,
  decodeSchedule,
  type Schedule,
  type Trace,
} from './run/run.ts';
export {
  explore,
  pathTo,
  NodeKind,
  isBugKind,
  DEFAULT_MAX_STATES,
  DEFAULT_TIMEOUT_MS,
  type StateGraph,
  type ExploreOptions,
  type ExploreProgress,
  type GraphDelta,
  type RaceAt,
} from './explore/explore.ts';
export {
  analyzeGraph,
  annotateStates,
  firstDoomed,
  type GraphAnalysis,
  type TraceAnnotations,
} from './explore/analysis.ts';
export {
  hunt,
  stress,
  emptyStress,
  shortestPathToBug,
  collectFindings,
  type BugKind,
  type Finding,
  type HuntResult,
  type HuntStats,
  type StressStats,
} from './explore/hunt.ts';
export { detectRaces, type Access, type RaceReport } from './analysis/race.ts';
export {
  resourceSnapshot,
  waitForGraph,
  reachableSignals,
  threadNodeId,
  resourceId,
  type Resource,
  type WaitForGraph,
  type WfEdge,
  type WfNode,
} from './analysis/waitfor.ts';
export {
  buildReport,
  describeEvent,
  describeStep,
  BUG_TITLES,
  type BugReport,
  type StoryStep,
  type RaceInfo,
  type BlockedThread,
} from './analysis/report.ts';
export { templateExplanation, PHRASES, type Explanation, type Lang } from './analysis/explain.ts';
export {
  simulate,
  findCycle,
  waitForEdges,
  explainCycle,
  type Recording,
  type SimEvent,
  type SimEventKind,
  type SimOutcome,
  type Snapshot,
  type ThreadView,
  type ThreadStatus,
  type ResourceView,
  type WaitEdge,
  type DeadlockInfo,
  type SimulateOptions,
} from './sim/simulate.ts';
export { SCENARIOS, WHAT_IF_SCENARIOS, scenarioById, type Scenario } from './sim/scenarios.ts';
export * as learn from './sim/session.ts';
export type { Session, WhatIfResult } from './sim/session.ts';
