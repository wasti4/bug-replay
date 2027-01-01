// Messages between the UI thread and the engine Web Worker.
import type {
  Finding,
  GraphDelta,
  HuntStats,
  StressStats,
  TraceAnnotations,
} from '@bugreplay/engine';

interface Base {
  id: number;
  source: string;
  maxLoop: number;
}

export type WorkerRequest =
  | (Base & { type: 'run'; seed: number })
  | (Base & { type: 'stress'; runs: number; seed: number })
  | (Base & { type: 'hunt'; maxStates: number; timeoutMs: number; streamLimit: number })
  | (Base & { type: 'annotate'; choices: number[] })
  | (Base & {
      type: 'whatif';
      prefix: number[];
      thread: number;
      mode: 'random' | 'bug';
      seed: number;
    })
  | (Base & { type: 'path'; node: number });

export interface RunResult {
  choices: number[];
  seed: number;
  ann: TraceAnnotations | null;
}

export interface HuntResultMsg {
  stats: HuntStats;
  findings: Finding[];
  primary: number;
  ann: TraceAnnotations | null;
  /** final kind / doomed / survival for every streamed node (index = node id) */
  kinds: number[];
  doomed: number[];
  survival: number[];
  /** counterexample states beyond the streamed set: [id, parent, depth, kind] */
  extraNodes: [number, number, number, number][];
}

export interface WhatIfResult {
  choices: number[];
  found: boolean;
}

export type WorkerResponse =
  | {
      type: 'progress';
      id: number;
      states: number;
      transitions: number;
      depth: number;
      elapsedMs: number;
      delta: GraphDelta;
    }
  | { type: 'stress-progress'; id: number; stats: StressStats }
  | { type: 'done'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string };
