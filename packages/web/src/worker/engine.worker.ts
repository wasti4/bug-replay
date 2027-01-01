/// <reference lib="webworker" />
// All heavy work (exploration, stress) runs here so the UI never freezes.
import {
  analyzeGraph,
  annotateStates,
  compile,
  continueRandom,
  hunt,
  pathTo,
  randomRun,
  replay,
  shortestPathToBug,
  step,
  stress,
  explore,
  type GraphAnalysis,
  type Program,
  type StateGraph,
} from '@bugreplay/engine';
import type {
  HuntResultMsg,
  RunResult,
  WhatIfResult,
  WorkerRequest,
  WorkerResponse,
} from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

const post = (m: WorkerResponse) => self.postMessage(m);

/** Last explored graph, reused to annotate runs / what-if branches. */
let cache: { key: string; graph: StateGraph; analysis: GraphAnalysis } | null = null;

function program(source: string, maxLoop: number): Program {
  const r = compile(source, { maxLoop });
  if (!r.ok) throw new Error(`line ${r.errors[0].pos.line}: ${r.errors[0].message}`);
  return r.program;
}

function cached(p: Program, source: string, maxLoop: number) {
  const key = `${maxLoop}\n${source}`;
  if (cache?.key !== key) {
    const graph = explore(p, { maxStates: 200_000, timeoutMs: 8_000 });
    cache = { key, graph, analysis: analyzeGraph(graph) };
  }
  return cache;
}

function annotate(p: Program, source: string, maxLoop: number, choices: number[]) {
  const c = cached(p, source, maxLoop);
  return annotateStates(c.graph, c.analysis, replay(p, choices).states);
}

function handle(req: WorkerRequest): unknown {
  const p = program(req.source, req.maxLoop);
  switch (req.type) {
    case 'run': {
      const t = randomRun(p, req.seed);
      const res: RunResult = {
        choices: t.schedule.choices,
        seed: req.seed,
        ann: annotate(p, req.source, req.maxLoop, t.schedule.choices),
      };
      return res;
    }
    case 'stress':
      return stress(p, req.runs, req.seed, (stats) =>
        post({ type: 'stress-progress', id: req.id, stats }),
      );
    case 'annotate':
      return annotate(p, req.source, req.maxLoop, req.choices);
    case 'path': {
      const c = cached(p, req.source, req.maxLoop);
      return { choices: pathTo(c.graph, req.node) };
    }
    case 'whatif': {
      const base = replay(p, req.prefix);
      const s = base.states[base.states.length - 1];
      const r = step(p, s, req.thread);
      if (!r) throw new Error('that thread cannot run at this step');
      const prefix = [...req.prefix, req.thread];
      let res: WhatIfResult;
      if (req.mode === 'bug') {
        const path = shortestPathToBug(p, r.state);
        res = path
          ? { choices: [...prefix, ...path], found: true }
          : {
              choices: continueRandom(p, replay(p, prefix), req.seed).schedule.choices,
              found: false,
            };
      } else
        res = {
          choices: continueRandom(p, replay(p, prefix), req.seed).schedule.choices,
          found: true,
        };
      return res;
    }
    case 'hunt': {
      const h = hunt(p, {
        maxStates: req.maxStates,
        timeoutMs: req.timeoutMs,
        streamLimit: req.streamLimit,
        progressIntervalMs: 50,
        onProgress: (pr) => post({ type: 'progress', id: req.id, ...pr }),
      });
      cache = { key: `${req.maxLoop}\n${req.source}`, graph: h.graph, analysis: h.analysis };
      const primary = h.primary ? h.findings.indexOf(h.primary) : -1;
      const ann = h.primary
        ? annotateStates(h.graph, h.analysis, replay(p, h.primary.choices).states)
        : null;
      const n = Math.min(h.graph.count, req.streamLimit);
      const kinds: number[] = [];
      const doomed: number[] = [];
      const survival: number[] = [];
      for (let i = 0; i < n; i++) {
        kinds.push(h.graph.kind[i]);
        doomed.push(h.analysis.canReachGood[i] ? 0 : 1);
        survival.push(h.analysis.survival[i]);
      }
      const extraNodes: HuntResultMsg['extraNodes'] = [];
      for (const id of ann?.ids ?? [])
        if (id >= n) extraNodes.push([id, h.graph.parent[id], h.graph.depth[id], h.graph.kind[id]]);
      const res: HuntResultMsg = {
        stats: h.stats,
        findings: h.findings,
        primary,
        ann,
        kinds,
        doomed,
        survival,
        extraNodes,
      };
      return res;
    }
  }
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    post({ type: 'done', id: req.id, result: handle(req) });
  } catch (err) {
    post({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
