# Decisions

Choices made where the specification left room, with the reason.

## Language and semantics

- **Parser: Ohm-js 17.** The grammar is a separate file (`thr.ohm`); `npm run gen:grammar` embeds it into `grammar.generated.ts` so the engine needs no file system or bundler tricks (it runs in Node, Vitest, the browser and the worker). A test checks the two files stay in sync.
- **Integers are 32-bit** with C semantics (truncating division, `%` keeps the sign of the dividend, wrap-around). Booleans are stored as 0/1; integer conditions are allowed (non-zero is true) because students write C.
- **Local work is merged into the preceding visible step** ("trailing locals"): after every visible op the thread runs its local ops until the next visible op. So each thread always waits at a shared access/sync op, and local computation never multiplies the state space.
- **Temporaries and dead locals are zeroed** (end of statement, end of block, finished threads) so equal states have equal keys.
- **`print` is not a scheduling point** and its output is not part of the state (otherwise every print order would be a different state).
- **`atomic { }` blocks as a whole:** if any `wait`/`lock` inside would block, the whole block is disabled (an "await"-style atomic). This also makes `atomic { wait(a); wait(b); }` a valid fix for philosophers.
- **MAX_LOOP = 20** iterations per `while` loop execution (configurable in the engine API). Exceeding it is a runtime error of kind `bound` ("possible livelock or starvation").
- **`final` runs atomically** as part of the step that finishes the last thread. A `wait` that would block inside `final` is a runtime error.
- **Locks are non-reentrant:** re-locking your own lock blocks (and is reported as a deadlock).
- At most **16 threads** and arrays of at most **64** elements (keeps the UI readable and the search bounded).

## Model checking

- **Full state graph is always built** (within the budget) instead of stopping at the first bug — the point of no return, the survival curve and the multiverse need it. Budget: **500 000 states / 30 s**; incomplete searches are labelled _bounded_ and their point of no return _approximate_ (unexplored states are assumed fine, so "doomed" is never over-claimed).
- **States are keyed by their full canonical string** (not a 64-bit hash) — no false merges, memory is fine for the budget.
- **Primary bug** = the shortest deadlock / assertion / runtime error; a data race is the primary bug only if nothing else is found. Other findings are listed as "Also found" and can be replayed.
- **Race detection** in Hunt uses _co-enabled conflicting accesses_ (two threads that can both access the same location next, one writing); the counterexample is then confirmed and described by the **vector-clock** detector, which also runs on every Run. Accesses inside two `atomic` blocks never race with each other. Semaphore signal→wait creates happens-before (conservative for counting semaphores: may miss a race, never reports a false one).
- **Wait-for heuristics** for semaphores (clearly marked in the UI): a semaphore element starting at 1 is treated as a mutex (holders = waited but not yet signalled); otherwise the waiter depends on every live thread that can still reach a `signal` of it.
- **Survival probability** uses a _uniformly random_ scheduler — the same scheduler as Run and Stress, so Stress's success rate converges to the curve's first value (tested).
- **Schedule string:** `<seed base36 | x>_<choices>` with run-length encoding (`0*4.` = four times thread 0). Seed 33 uses 0x to distinguish it from the x marker. The URL fragment includes the compressed source, schedule when available and MAX_LOOP. History stores the same execution bound.
- **Partial-order reduction** (stretch goal) was not implemented: all example state spaces are small (≤ 30 000 states, < 1 s), so the plain search is fast and easier to explain.

## UI

- **Layout:** editor left, stage (Multiverse / Resources) + timeline + detail tabs centre, state inspector right — everything visible on one 1366×768 screen.
- **Multiverse:** react-force-graph-3d with a left-to-right DAG layout (depth = time). Only the first **3 000** BFS states + the counterexample path are drawn for big graphs (sampling), 2D fallback via react-force-graph-2d. Small graphs stay framed; big ones follow the scrubber with the camera. Neutral states are tinted by their survival probability.
- **Round table:** used automatically when a program has exactly one semaphore/lock array with one element per thread (philosophers); every other program gets a generic threads/variables/resources layout.
- **After Hunt** the UI shows the badge, starts the replay and requests the explanation automatically.
- **Fonts are bundled** (`@fontsource`) and Monaco is loaded locally (no CDN), so the demo works offline.
- **Visual language — "lab instrument".** The chrome is monochrome (warm graphite / paper); colour is reserved for data — thread colours, red for the bug and doomed states, green for "finishes OK", amber for races — so every coloured pixel means something. Panels are tiled edge to edge with 1 px hairlines instead of floating glass cards; no gradients, blur or glow. Type: IBM Plex Sans (UI), IBM Plex Mono (code, labels, numbers), Instrument Serif for display moments (state counts, outcome, summaries, splash).
- **Multiverse camera:** a narrow 16° field of view ("telephoto") so near states do not balloon in perspective; the graph is re-framed a few times while the layout settles, and on resize / theme change.
- **Keyboard:** `R` Run, `S` Stress, `H` Hunt; `←/→`, `Home/End`, `Space` on the timeline.

- **Simple mode (default) after user feedback** ("too crowded to understand"): a focused deadlock debugger — scenario, Run / Reset / What if?, an event timeline, the state after the selected event, a diagnosis with a small thread → thread wait-for graph. It uses a separate deterministic **round-robin simulator** (`engine/src/sim`) on top of the same interpreter: one operation per turn, a blocked thread records one "requests … and waits" event, the run ends when everything finished, an error happened, or nobody can proceed — a deadlock if the thread → thread wait-for graph has a cycle, "stuck" otherwise. Every event stores a full snapshot, so navigation never re-runs anything. Scenarios use locks (real owners, `unlock` by a non-owner is an error). What if? runs the ordered alternative through the same simulator and verifies it exhaustively with the model checker. The full tool stays one click away (Advanced mode); the choice is remembered in localStorage, and share links open Advanced mode.

## AI

- **Default model: `anthropic/claude-sonnet-5.5`** via OpenRouter (checked against openrouter.ai/models on 2026-10-23: supports `structured_outputs`, strong reasoning about code, ~$2 / $10 per million tokens). Any other model id can be set with `OPENROUTER_MODEL`; if a model rejects `response_format: json_schema`, the server automatically retries with prompt-only JSON.
- **Streaming JSON:** the server forwards raw deltas as SSE; the browser parses the partial JSON (`partial-json`) so summary and story appear while they are being written; the fix is shown after the final, zod-validated object arrives. One retry on an invalid answer, then the template fallback.
- **The prompt contains facts only**: numbered source, the trace (long traces cut to the first 5 steps, the steps around the point of no return, the racing accesses and the last steps), the wait-for cycle, races, the point of no return.
- **Template fallback in three languages** (EN/RU/ZH). For gallery examples it offers the gallery's fixed version as the reference fix (clearly labelled), so _Show fix_ / _Verify fix_ also work without a key.
- The server uses **Express 5**; `LlmProvider` is the swap point for other providers.

## Tooling

- **Vite 7 + React 18** (React 18 for the widest compatibility of react-force-graph and Monaco wrappers), Tailwind CSS 4, Zustand 5, Motion 12, Vitest 3.
- **Playwright pinned to 1.63.0** because that version matches the Chromium build already installed on the development machine (revision 1243). On a fresh machine run `npx playwright install chromium` once. `npm test` runs the unit tests and then the e2e smoke test if Chromium is available (otherwise it prints how to install it).
- The e2e suite starts its own server pair on ports 5174/8788 with an empty API key, so it always tests the no-AI path.
- The API server listens on **`API_PORT`** (default 8787) — not `PORT` — because some hosts set `PORT` for the web server.
