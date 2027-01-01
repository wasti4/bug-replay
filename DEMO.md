# Bug Replay classroom demo

## Packaged application

For a clone or a GitHub source ZIP, run `npm ci` and `npm run build` first.
The classroom ZIP already contains the compiled app.

Extract the complete ZIP. With Node.js 24 installed, double-click
`DEMO-Windows.cmd` on Windows or run `node demo.mjs` in the BugReplay folder.
Open the address printed in the terminal, usually <http://127.0.0.1:4173/>.
If that port is in use the launcher selects another port. Keep the terminal
open until the demo ends, then press Ctrl+C.

The offline demo uses a local explanation and a reference repair from the
gallery. It needs no package installation or API key.

## Walkthrough in 90 seconds

| Time | Action                                                                                                                                            | What to point out                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:00 | In Simple mode choose Dining Philosophers — Deadlock. Select **Run** and **Last**.                                                                | Event 8 shows three threads waiting in a cycle. Each holds one fork.                                                                       |
| 0:15 | Select **What if?**                                                                                                                               | Taking the lower-numbered fork first breaks the cycle.                                                                                     |
| 0:25 | Switch to **Advanced** and choose the Dining Philosophers shortcut. If the welcome dialog is closed, load the faulty example and select **Hunt**. | The search visits 87 states. The shortest failing trace takes three steps.                                                                 |
| 0:40 | Choose **Point of no return**. Compare steps 2 and 3.                                                                                             | At step 2 there is still a way to finish. Once the third philosopher takes a fork, none can finish.                                        |
| 0:55 | In **Explain**, open **Show diff**.                                                                                                               | Philosopher 2 takes fork 0 before fork 2. All three now follow the same ordering rule.                                                     |
| 1:10 | Press Esc, then **Verify fix**.                                                                                                                   | The candidate passes a complete check of 72 reachable states. The original trace remains available until **Apply fix** changes the editor. |

## Optional development setup

For the development server, run `npm ci` and `npm run dev`. Use the address
printed by Vite, usually <http://localhost:5173/>. Streaming explanations
require a configured provider on the development server. See [README](README.md)
for setup and data handling. Use public examples only.

After `npm ci`, the same project also includes a local command-line check.
From the repository root run the following command.

```sh
node packages/engine/bin/bugreplay.mjs check examples/philosophers-buggy.thr
```

The expected result is a deadlock after three steps. Exit code 1 indicates
that the checker found this fault. The command also works with the web server
stopped. See the [issue tracker](docs/ISSUES.md) for help.
