# Architecture

Bug Replay is an npm-workspaces monorepo with three packages. The **engine** is
plain TypeScript with no DOM dependency, so the same code runs in Vitest, in
the CLI, in the browser and inside a Web Worker.

```mermaid
flowchart LR
  subgraph Browser
    ED["Monaco editor<br/>(.thr language, markers,<br/>thread-coloured decorations)"]
    UI["React UI · Zustand store<br/>Timeline · Inspector · Explain<br/>Multiverse (3D/2D) · Resource view"]
    subgraph Worker["Web Worker"]
      ENG["@bugreplay/engine"]
    end
  end
  subgraph Engine["packages/engine"]
    P["Parser<br/>(Ohm grammar thr.ohm)"] --> C["Compiler<br/>atomic steps / bytecode"]
    C --> VM["Interpreter<br/>step(state, thread)"]
    VM --> RUN["Run / Replay / Stress<br/>seeded PRNG, schedules"]
    VM --> EX["Explorer (Hunt)<br/>BFS + visited set"]
    EX --> AN["Analysis<br/>doomed states · point of no return<br/>survival · vector clocks · wait-for"]
    AN --> REP["BugReport + template explanation"]
  end
  subgraph Server["packages/server (Express)"]
    API["/api/explain (SSE)<br/>/api/health"] --> PR["LlmProvider interface"]
    PR --> OR["OpenRouterProvider"]
  end
  OR -->|HTTPS| LLM[("OpenRouter LLM")]

  ED -->|source| UI
  UI -->|run / hunt / stress / what-if| Worker
  Worker -->|progress batches, graph deltas,<br/>schedules, annotations| UI
  UI -->|source + BugReport + language| API
  API -->|streamed JSON explanation + patched_code| UI
  UI -->|"Verify fix: Hunt(patched_code)"| Worker
```

## Release modes

The packaged demo uses demo.mjs on loopback. It serves the built client,
reports AI as unavailable and returns a no-key response for explanations.
The source setup uses Express and the optional provider described below.
History records and new URL fragments include the loop bound. Source or
bound changes invalidate the active trace and any pending analysis.

## Data flow

1. **Editor → compiler.** Every edit is compiled on the main thread (it takes
   microseconds); errors become Monaco markers.
2. **Run / Stress / Hunt** are sent to the Web Worker. The worker streams
   progress (state counts and, for Hunt, batches of new graph nodes/edges);
   _Cancel_ terminates the worker and starts a fresh one.
3. The worker returns **schedules** (lists of thread choices), never big
   objects. The UI replays a schedule deterministically on the main thread to
   get the full trace (states, steps, events) for scrubbing.
4. For every trace the worker also returns **annotations** from the explored
   state graph: per-state "doomed" flags, survival probabilities and the point
   of no return.
5. **Explain** posts the source and the `BugReport` to the server, which
   builds a fact-only prompt, calls OpenRouter with structured output, streams
   the JSON back as Server-Sent Events and validates it with zod (one retry).
   Without a key — or on any error — the UI uses the deterministic template
   explanation built from the same `BugReport`.
6. **Verify fix** runs a full Hunt on `patched_code`: a complete clean search verifies the model, a finding gives a counterexample and a bounded clean search remains inconclusive.

## Engine modules

| Module        | File                                   | Responsibility                                                                                         |
| ------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Grammar       | `src/parser/thr.ohm`                   | Ohm grammar (embedded by `npm run gen:grammar`)                                                        |
| Parser        | `src/parser/parse.ts`                  | source → AST, syntax errors with line/column                                                           |
| Compiler      | `src/compiler/compile.ts`              | name resolution, constant folding, lowering to atomic steps                                            |
| Interpreter   | `src/vm/vm.ts`                         | immutable `State`, `step(state, thread) → {state, events}`, enabledness, blocking, canonical state key |
| Runs          | `src/run/run.ts`                       | seeded random runs, deterministic replay, schedule encoding                                            |
| Explorer      | `src/explore/explore.ts`               | BFS state-space exploration with budget, streaming                                                     |
| Analysis      | `src/explore/analysis.ts`              | backward reachability, point of no return, survival value iteration                                    |
| Hunt / Stress | `src/explore/hunt.ts`                  | findings, shortest counterexamples, statistics                                                         |
| Races         | `src/analysis/race.ts`                 | vector-clock data-race detection on a trace                                                            |
| Wait-for      | `src/analysis/waitfor.ts`              | resource snapshot, wait-for graph, cycle                                                               |
| Report        | `src/analysis/report.ts`, `explain.ts` | `BugReport`, template explanation (EN/RU/ZH)                                                           |
| CLI           | `src/cli.ts`                           | `npx bugreplay check file.thr`                                                                         |

## Algorithms

### State model and atomic steps

The compiler turns each thread into an array of ops. _Visible_ ops (`load`,
`store`, `wait`, `signal`, `lock`, `unlock`, `atomic`) are scheduling points;
_local_ ops (arithmetic on locals, branches, `print`, `assert`) run eagerly
right after a visible op. A `State` holds each thread's pc and locals, the
globals, semaphore values, lock owners and the phase (`running` / `ok` /
`error`). Temporaries and locals of finished threads are cleared so that
semantically equal states get equal keys.

### Hunt: BFS + state hashing

Explicit-state model checking: starting from the initial state, breadth-first
search expands every enabled thread of every state. A canonical serialisation
of the state (`stateKey`) is the key of the visited set, so each state is
explored once. BFS order means the **first bug state found has a shortest
schedule** (the counterexample). Bug states are classified on creation:
deadlock (no enabled thread, not all done), assertion failure, runtime error.
The search has a budget (500 000 states, 30 s); when it is exceeded the
result is reported honestly as _bounded_.

### Data races: co-enabled accesses + vector clocks

During BFS, a state where two different threads are both able to access the
same location next, at least one writing, is a race state (unless both
accesses are inside atomic blocks). The shortest path to it plus the two
accesses forms the race counterexample. Along any trace (also every random
Run) a DJIT+-style **vector-clock** detector confirms races: releases
(`signal`, `unlock`, end of `atomic`) publish the thread's clock, acquires
(`wait`, `lock`, start of `atomic`) join it; two accesses race if neither
happens-before the other.

### Point of no return: backward reachability

After the full exploration, _good_ terminal states are those where every
thread finished and `final` passed. A reverse BFS over the transition graph
marks all states from which a good state is still reachable. Every other
state is **doomed**: whatever the scheduler does, the bug will happen. The
first doomed state on a counterexample is the **point of no return**, and
the step that entered it is "the moment it went wrong". If the exploration
was incomplete, unexplored states are optimistically assumed to be fine and
the result is flagged _approximate_.

### Survival curve: value iteration

For a uniformly random scheduler, `P(s)` is the probability of reaching a good
end from `s`: `P(good) = 1`, `P(bug) = 0`, `P(s) = mean of P(successors)`.
The system is solved by Gauss–Seidel sweeps in reverse BFS order (one sweep
for acyclic graphs; iterated to `1e-12` when cycles exist). The value at the
initial state equals the success rate Stress converges to — this is tested.

### Wait-for graph

For the state at the cursor: thread → resource it is blocked on; resource →
owner. Lock owners are exact. Semaphores have no owner, so two labelled
heuristics are used: a semaphore element starting at 1 is treated as a mutex
(holders = threads that did `wait` without `signal`); otherwise the resource
points to every live thread that can still reach a `signal` of it in its code.
A DFS finds the circular wait.

## Web app

- **State:** one Zustand store (`src/store.ts`) holding the source, compiled
  program, current trace view, cursor, hunt summary, explanation and verify
  state. The multiverse graph lives in a mutable buffer outside React to
  avoid copying thousands of nodes per frame.
- **Worker protocol:** `src/worker/protocol.ts`. One request at a time;
  `Cancel` = `worker.terminate()`.
- **Visuals:** Monaco (editor + diff), Cytoscape (wait-for graph),
  react-force-graph-3d/2d (multiverse; >3 000 states are sampled: the first
  3 000 BFS states + the counterexample path), SVG + Motion (timeline,
  survival curve, resource view, badges). All animations are 150–400 ms and
  honour `prefers-reduced-motion`.
- **Theming:** CSS custom properties in `src/index.css` (dark default, light
  high-contrast theme, presentation mode scales fonts).

## LLM proxy

`packages/server` exposes `GET /api/health` and `POST /api/explain`. The key
is read from `.env` and never sent to the browser. `LlmProvider`
(`src/llm/provider.ts`) is the only interface the rest of the server uses;
`OpenRouterProvider` implements it, so switching providers means adding one
file and changing `createProvider()` in `src/index.ts`. Errors are mapped to
codes (`auth` 401, `credits` 402, `rate` 429, `timeout`, `unsupported`
structured output, `invalid` answer) that the UI shows next to the template
fallback.
