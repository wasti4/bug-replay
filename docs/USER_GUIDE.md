# Bug Replay — user guide

Bug Replay helps you understand concurrency bugs. It has two modes:

- **Simple mode** (opens by default) — a focused deadlock debugger: pick a
  scenario, press Run, step through what happened, see why the threads are
  stuck and what change prevents it.
- **Advanced mode** (button in the top right) — the full tool: write your own
  programs, explore every possible interleaving, races and assertions, the
  multiverse of states, stress tests, AI fixes verified by the model checker.

## Start the packaged release

Extract the full ZIP first. With Node.js 24 installed, double-click
`DEMO-Windows.cmd` on Windows or run `node demo.mjs` and open the printed URL.
Keep the terminal open. Press Ctrl+C to stop. No npm install is required for
the packaged version. If port 4173 is occupied, use the alternate URL printed.
The demo only serves the compiled site on this computer. Its explanation
endpoint returns the no-key response locally. The application then generates
the explanation from the recorded trace.

## Start from source

1. Install **Node.js 24** from <https://nodejs.org> (one time).
2. Windows: double-click **`start.cmd`**. macOS / Linux: run `./start.sh`.
   (Or by hand: `npm install` once, then `npm run dev`.)
3. Open **<http://localhost:5173>** (the start script opens it for you; if the
   page is blank, wait a few seconds and refresh).
4. Press **Run**.

Stop the app with `Ctrl+C` in the terminal window.

## Simple mode

```
┌ Scenario ▾ · Run · Reset · What if? ·················· Advanced mode → ┐
├ Execution timeline ─────────────────────┬ State after event N ─────────┤
│ 01 START    Simulation starts …         │ threads: status, holds,      │
│ 02 ACQUIRE  Philosopher 0 acquires …    │          waiting for         │
│ 05 WAIT     Philosopher 0 requests …    │ resources: locked by whom    │
│ 08 DEADLOCK Deadlock detected …         ├ Diagnosis ───────────────────┤
│ First · Previous · Next · Last          │ explanation, wait-for graph, │
│                                         │ What if? comparison          │
└─────────────────────────────────────────┴──────────────────────────────┘
```

1. **Pick a scenario**: _Dining Philosophers — Deadlock_, _Dining Philosophers —
   No Deadlock_ or _Circular Resource Wait_ (two bank transfers).
2. **Run** (`R`). The simulator runs the threads in turns, one operation at a
   time, always in the same order, and records every event: _acquires_,
   _requests … and waits_, _releases_, _prints_, _finishes_, and finally
   _Deadlock detected_ or _All threads finished_.
3. **Select any event** (click it, or `←` `→`, `Home`, `End`, or the First /
   Previous / Next / Last buttons). The right side shows the state recorded right
   after that event: each thread's status (Ready, Running, Waiting, Finished —
   shown with a shape and a word, not only a colour), the locks it holds and the
   lock it waits for, and each resource's owner.
4. **Diagnosis.** While threads are only waiting, it says so: waiting alone is
   not a deadlock. Once the deadlock is detected it explains it from the actual
   state ("Philosopher 0 holds fork[0] and waits for fork[1], held by
   Philosopher 1 …") and draws the **wait-for graph**: an arrow A → B means A
   waits for a lock held by B; the red cycle is the deadlock.
5. **What if?** runs the same scenario with one change — every thread takes the
   locks in one global order — through the same simulator, compares the two
   runs (Deadlock vs Completed) and **verifies** the change by checking every
   possible order of the threads, not just one run. Switch between _Original run_
   and _What-if run_ above the timeline.
6. **Reset** clears the run; changing the scenario clears it too.
7. In development with an AI key, **Explain with AI** (under the diagnosis) asks the AI for
   its own explanation in English, Русский or 中文. The diagnosis above it is
   always computed from the simulation.

## Advanced mode

Press **Advanced mode →** in the top bar (and **← Simple mode** to come back).

### The screen

```
┌ top bar: Run · Stress · Hunt · progress · AI status · Share · Present · theme ┐
├ Program ─────┬ Multiverse / Resources ──────────────┬ State inspector ─┤
│ code editor  │ graph of all states  or  round table │ threads          │
│ examples     ├ Timeline ────────────────────────────┤ variables        │
│ buggy ⇄ fixed│ one lane per thread, scrubber        │ semaphores/locks │
│              ├ Event log · Output · Explain · …     │ wait-for graph   │
│              │                                      │ what if…?        │
└──────────────┴──────────────────────────────────────┴──────────────────┘
```

### The three buttons

| Button     | Key | What it does                                                                                                                                               |
| ---------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run**    | `R` | Runs the program once with a random scheduler — like real life. Sometimes it works, sometimes it hangs. Every run is recorded and can be replayed exactly. |
| **Stress** | `S` | 1000 random runs. Shows how often each outcome happens ("fails in 34.9 % of runs — a heisenbug"). Click a seed to replay that run.                         |
| **Hunt**   | `H` | Explores reachable states within a budget. A deadlock result includes a shortest failing schedule.                                                         |

## Reading the result

- **Badge** — "DEADLOCK FOUND", "ASSERTION FAILURE FOUND", "RACE FOUND", "NO BUGS"
  (the whole state space is clean) or "BOUNDED" (no bug within the search budget).
- **Timeline** — one lane per thread, one block per atomic step. The icon on a
  block is the operation (read, write, wait, signal, lock…). Dashed red blocks at
  the end = threads blocked forever.
- **Point of no return** (red diamond, hatched "DOOMED" zone) — the step after
  which the bug happens under **every** possible schedule. Before it, the program
  could still have been saved.
- **Survival curve** (under the lanes) — the chance that a random scheduler still
  ends well from this step. It drops to 0 % at the point of no return.
- **Outcome** — deadlock / assert failed / finished / finished · race.

### Moving through time

- Drag the **scrubber**, or use `←` `→`, `Home`, `End`, `Space` (play / pause).
- Speed 1×–16×.
- **Point of no return** / **Jump to bug** buttons.
- The editor highlights the line each thread is on, in the thread's colour.

### State inspector (right)

Everything at the current step: each thread (ready / blocked on X / done and
its line), shared variables (changed values flash), semaphores and locks (value,
holders, who is waiting) and the **wait-for graph** — a red cycle means a
circular wait.

### What if…?

At any step, pick a different thread to run next. The timeline branches:
choose "then shortest path to a bug" (can the bug still happen?) or "then
random". "↩ back to original trace" returns.

## Multiverse and Resources

- **Multiverse** — every reachable state of the program as a graph, growing
  live while Hunt runs. Red = bug, dark red tint = risky, green = finishes OK,
  white path = the counterexample, blue = the current step. Drag to rotate,
  scroll to zoom, **click a state** to replay the shortest way to it. `2D/3D`
  toggles the view. Big programs show the first 3 000 states plus the path.
- **Resources** — the program as a picture: for the philosophers a round table
  with forks moving between hands; for other programs threads, variables and
  resources with arrows "waits for" / "holds".

## Explain, fix, verify

The **Explain** tab describes the bug in plain words: a summary, the story step
by step (click `step N` to jump there), the root cause and a suggested fix.
Languages: English, Русский, 中文. **Regenerate** asks again.

- In development with an AI key the explanation comes from the AI ("AI · model name").
  Without one it is built from the trace by a template ("Template explanation").
- **Show diff** — the original and the patched program side by side.
- **Verify fix** runs Hunt on the candidate separately. Verified means that
  the complete model produced no findings under the selected loop bound.
  A counterexample refutes a proposed fix. A search that stops early without
  a finding is inconclusive. Review the intended behaviour separately.
- **Apply fix** — puts the patched code into the editor.

**The AI proposes, the model checker verifies** — never trust a fix that has
not passed Verify.

## Other tabs and buttons

- **Event log** — every step in words; **Output** — what `print` printed.
- **Run history** — the last 50 random runs with their original loop bounds. Click a run to replay it.
- **Share** — encodes source, MAX_LOOP and available thread choices in the
  URL. The link includes readable source after decompression. Share only public
  examples. A recipient must run their own instance and copy the fragment
  starting with # after their local address if the port differs. Older links
  omit the bound and use the current setting. Changing the source or bound
  clears the previous trace and verdict. Run or Hunt again to analyse the edit.
- **Present** — bigger fonts for a projector. The theme button switches
  dark / light.

## Examples

Pick one in the **Program** menu; **buggy ⇄** switches to the fixed version.

| Example             | Bug                                           |
| ------------------- | --------------------------------------------- |
| Dining philosophers | deadlock (circular wait)                      |
| Bank transfer       | deadlock (locks in different orders)          |
| Producer–consumer   | deadlock (`wait(mutex)` before `wait(empty)`) |
| Lost update         | data race, `counter` ends at 1                |
| Check-then-act      | data race, balance goes negative              |
| Lost wakeup         | deadlock: nobody ever signals                 |
| Philosophers ×5     | deadlock in a 28 000-state space              |

## Writing your own program

```c
int counter = 0;            // shared variable
semaphore mutex = 1;        // semaphore (wait / signal)

thread Worker[2] {          // two copies, tid = 0 and 1
  wait(mutex);
  counter = counter + 1;
  signal(mutex);
}

final {                     // runs after all threads finished
  assert(counter == 2);
}
```

Also available: `bool`, `const`, arrays, `lock` / `lock()` / `unlock()`,
`if` / `else`, `while`, `repeat (n)`, `atomic { }`, `print(...)`. Errors are
underlined in the editor. `MAX_LOOP` (bottom of the editor) bounds `while`
loops so the state space stays finite. Full reference:
[docs/language.md](language.md).

## Troubleshooting

- **"AI: template mode"** — the server has no `OPENROUTER_API_KEY`; everything
  works, explanations are template-based.
- **The explanation fell back to the template** — the panel says why (no
  credits, rate limit, network). Press **Regenerate**.
- **Port already in use** — the offline launcher picks another port. Open the
  printed address. In development check the Vite and API ports (5173 and 8787).
- **"BOUNDED" / "no bug found within budget"** — the program is too big for an
  exhaustive search (over 500 000 states / 30 s); shrink it or lower `MAX_LOOP`.

## Report a problem

Check the [release register](ISSUES.md) and search
[GitHub Issues](https://github.com/wasti4/bug-replay/issues?q=is%3Aissue).
If a problem returns, add a comment to its issue with your reproduction steps.
For a new problem, [open a bug report](https://github.com/wasti4/bug-replay/issues/new/choose).
The tracker is public. Keep private code, names and credentials out of reports.

Start the title with the mode and a short symptom. Include the operating system,
browser and version, Node version, demo or development setup, example name,
MAX_LOOP, exact actions, expected outcome and observed outcome. Include the
first incorrect step, seed or schedule, state count and completion status.
Attach a screenshot or a minimal public .thr example if useful.

Example: "Advanced / old trace after a bound edit". Run a sample with MAX_LOOP
set to 2, change it to 9 and check whether the old timeline has cleared.
Include a result only if you actually observed it. Remove keys, personal data
and private code before sending. Share URLs include the source.

In development, a Hunt finding automatically requests an explanation from
the application server. When configured, that server sends the source and
selected report data to the external provider. Use the offline demo for
a walkthrough without an external connection.
