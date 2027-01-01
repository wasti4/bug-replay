# Bug Replay — a time machine for concurrency bugs

![Bug Replay: Hunt found the dining-philosophers deadlock](docs/screenshots/04-round-table-point-of-no-return.png)

Bug Replay is a web app for students learning operating systems and
multithreading. Paste a program with threads, semaphores and locks (written in
a tiny C-like language), and Bug Replay will:

1. **Run** it with a random scheduler, like real life. Sometimes it works,
   sometimes it hangs — a "heisenbug". Every run is recorded (seed + schedule)
   and can be **replayed deterministically**.
2. **Hunt** explores reachable states breadth first and reports deadlocks,
   assertions, runtime failures and races. A completed search covers the
   selected model. An early stop without a finding is inconclusive.
3. **Replay / time travel** — scrub the counterexample forwards and backwards,
   inspect every variable, semaphore, lock and thread, and jump to the
   **point of no return**: the step after which the bug is inevitable under
   _any_ schedule.
4. **What-if** — at any step, run a different thread and branch the timeline.
5. **Multiverse view** — watch the graph of all reachable states grow live in
   3D; the counterexample glows as a path through it, and the **survival
   curve** shows the chance that a random scheduler still ends well, dropping
   to 0 % at the point of no return.
6. **Explain + Verify fix** — an LLM explains the bug in plain words (English,
   Русский, 中文) and proposes a fix; then Bug Replay **checks the proposed fix** and reports a complete clean search, a counterexample, or an incomplete result.

> Ordinary simulators show _what_ happened in one run. Bug Replay finds
> _which_ ordering breaks the program, shows _exactly where_ it went wrong,
> and _proves_ whether a fix works. **The AI proposes, the model checker verifies.**

## Run the release

The classroom ZIP includes the compiled app. Extract it and start
`node demo.mjs` with Node.js 24, or double-click `DEMO-Windows.cmd`.
Open the address printed in the terminal. The demo works offline without an API key.

A **Git clone or GitHub source ZIP** contains source code only. Run
`npm ci` and `npm run build` once before starting `node demo.mjs`.
For the development server, follow the instructions below.

[Demo walkthrough](DEMO.md) · [User guide](docs/USER_GUIDE.md) ·
[GitHub Issues](https://github.com/wasti4/bug-replay/issues?q=is%3Aissue) ·
[Release issue register](docs/ISSUES.md)

The [six resolved issues](https://github.com/wasti4/bug-replay/issues?q=is%3Aissue%20is%3Aclosed)
cover replay settings, stale results, schedule encoding, input validation,
offline launch instructions and closing the repair comparison. Each entry
links to the relevant code or guide.

## Quick start from source

Requirements: **Node.js 24** and npm.

```bash
npm ci && npm run dev
```

Open **http://localhost:5173**: the app starts in the **simple mode** — pick a
scenario, press _Run_, step through the events and read why the threads
deadlock. **Advanced mode →** (top right) opens the full tool described below.
Or just double-click **`start.cmd`** (Windows) / run **`./start.sh`** (macOS,
Linux): it installs the dependencies on first run, starts the app and opens the
browser. **How to use the app:** [docs/USER_GUIDE.md](docs/USER_GUIDE.md).
`npm run dev` starts both the web app (Vite, port 5173) and the small LLM proxy
server (port 8787) with `concurrently`.

### Works without an API key

Everything — Run, Stress, Hunt, replay, multiverse, what-if, verify — runs
locally in the browser. Without a key, explanations are built from the trace
by a deterministic template (clearly labelled "Template explanation (no AI)"),
and for the gallery examples _Show fix_ / _Verify fix_ use the reference fix.

### Enabling AI explanations (OpenRouter)

The development app requests an explanation automatically after an Advanced
Hunt finding. With a configured key, source and selected trace facts are
sent to an external service. Use only non-sensitive examples.

1. Create a key at <https://openrouter.ai/keys> (add a few credits, or choose a free model).
2. Copy `.env.example` to `.env` and fill it in:
   ```bash
   OPENROUTER_API_KEY=
   OPENROUTER_MODEL=anthropic/claude-sonnet-5.5   # optional, this is the default
   ```
3. Restart `npm run dev`. The top bar shows **AI: on**.

The key stays on the server (`packages/server`); the browser only talks to
`/api/explain`. See [DECISIONS.md](DECISIONS.md) for the model choice.

Reasoning models (e.g. `deepseek/deepseek-v4.1-flash-1017`, tested) may think
for ~10 s before the first token; the server keeps the stream alive meanwhile.
The server talks to OpenRouter over HTTP/2, because some antivirus / VPN /
proxy setups cut long HTTP/1.1 streams mid-answer. If an explanation still
fails, the panel shows the reason and falls back to the template.

## Tests

```bash
npm test            # unit tests (engine, server, web) + e2e smoke test
npm run test:unit   # Vitest only
npm run test:e2e    # Playwright only
npm run lint        # ESLint (clean)
npm run typecheck   # tsc --noEmit for all packages
```

The e2e test needs Playwright's Chromium once: `npx playwright install chromium`
(if it is missing, `npm test` runs the unit tests and prints this hint).
`npm run screenshots` regenerates the images in `docs/screenshots/`.

What is tested: parser and compile errors, compilation into atomic steps,
interpreter semantics (wait/signal/lock/unlock/atomic/final/MAX_LOOP),
every example (each buggy version: expected bug + point of no return inside
the trace; each fixed version: whole state space clean), vector clocks,
point of no return and survival on hand-made graphs, Stress ≈ survival,
schedule encoding and determinism, the OpenRouter client (headers, SSE,
error codes), the explain pipeline (streaming, zod validation, retry,
fallback), share links, and an end-to-end flow in a real browser.

## Command line

```bash
npx bugreplay check examples/philosophers-buggy.thr
npx bugreplay stress examples/lost-update-buggy.thr --runs 1000
```

prints the shortest counterexample, the point of no return and the template
explanation (exit code 1 if a bug is found).

## Docker (optional)

```bash
docker compose up --build    # http://localhost:5173, reads .env if present
```

## Example gallery

| Example                        | Bug                                                         | Fix                                                    |
| ------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------ |
| Dining philosophers (3)        | deadlock (circular wait)                                    | last philosopher takes the forks in the opposite order |
| Bank transfer                  | deadlock (locks taken in different orders)                  | global lock order                                      |
| Producer–consumer              | deadlock (`wait(mutex)` before `wait(empty)`)               | swap the two waits                                     |
| Lost update                    | data race + `assert(counter == 2)` fails                    | mutex around the increment                             |
| Check-then-act                 | data race + balance goes negative                           | check and act under one lock                           |
| Lost wakeup                    | deadlock: notifier forgets to `signal` (+ race on the flag) | flag under a lock, always signal                       |
| Philosophers ×5 (eating twice) | deadlock in a 28 000-state space                            | lower-numbered fork first                              |

All files are in [`examples/`](examples) as `*-buggy.thr` / `*-fixed.thr`.

## Documentation

- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — user guide: every feature, step by step
- [docs/language.md](docs/language.md) — the `.thr` language reference
- [docs/architecture.md](docs/architecture.md) — components (Mermaid diagram) and algorithms
- [DEMO.md](DEMO.md) — the 60–90 second demo script
- [DECISIONS.md](DECISIONS.md) — decisions taken where the spec left a choice

## Repository layout

```
packages/engine   pure TypeScript: Ohm grammar, parser, compiler, interpreter,
                  explorer (Hunt), analysis (point of no return, survival,
                  vector clocks, wait-for), reports, template explanations, CLI
packages/web      React + Vite app: Monaco editor, timeline, inspector,
                  multiverse (react-force-graph 3D/2D), resource view, explain;
                  the engine runs in a Web Worker
packages/server   Express LLM proxy: /api/explain (SSE) and /api/health,
                  LlmProvider interface + OpenRouter implementation
examples          buggy and fixed programs (also the regression suite)
e2e               Playwright smoke test and screenshot generator
docs              language reference, architecture, screenshots
```

Stack: Vite · React 18 · TypeScript (strict) · Monaco Editor · Ohm-js ·
Cytoscape.js · react-force-graph-3d/2d (three.js) · Zustand · Tailwind CSS 4 ·
Motion · Web Worker · Express · OpenRouter · zod · Vitest · Playwright ·
ESLint · Prettier.

## Screenshots

|                                                           |                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Hunt result](docs/screenshots/02-deadlock-found.png)    | ![Multiverse](docs/screenshots/03-multiverse.png)                             |
| ![Survival curve](docs/screenshots/07-survival-curve.png) | ![Verified fix](docs/screenshots/06-verified.png)                             |
| ![Data race](docs/screenshots/08-lost-update-race.png)    | ![Light theme, presentation mode](docs/screenshots/11-light-presentation.png) |
