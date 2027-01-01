// CLI: `npx bugreplay check examples/philosophers-buggy.thr`
import { readFileSync } from 'node:fs';
import {
  annotateStates,
  buildReport,
  compile,
  encodeSchedule,
  hunt,
  replay,
  stress,
  templateExplanation,
  type Lang,
} from './index.ts';

const USAGE = `Bug Replay — a time machine for concurrency bugs

Usage:
  bugreplay check <file.thr> [--max-states N] [--lang en|ru|zh]
  bugreplay stress <file.thr> [--runs N] [--seed S]
`;

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function main(): number {
  const [cmd, file] = process.argv.slice(2);
  if (!cmd || !file || !['check', 'stress'].includes(cmd)) {
    console.log(USAGE);
    return 2;
  }
  const source = readFileSync(file, 'utf8');
  const c = compile(source);
  if (!c.ok) {
    for (const e of c.errors)
      console.error(`${file}:${e.pos.line}:${e.pos.col}: error: ${e.message}`);
    return 2;
  }
  const p = c.program;
  if (cmd === 'stress') {
    const st = stress(p, Number(arg('--runs', '1000')), Number(arg('--seed', '1')));
    const pct = (n: number) => `${((100 * n) / st.runs).toFixed(1)}%`;
    console.log(
      `${st.runs} random runs: ok ${pct(st.ok)}, hangs (deadlock) ${pct(st.deadlock)}, assertion fails ${pct(st.assert)}, runtime errors ${pct(st.runtime)}, races observed ${pct(st.races)}`,
    );
    return st.ok === st.runs ? 0 : 1;
  }
  const h = hunt(p, { maxStates: Number(arg('--max-states', '500000')) });
  const s = h.stats;
  console.log(
    `Explored ${s.states} states, ${s.transitions} transitions, depth ${s.maxDepth} in ${s.timeMs.toFixed(0)} ms${s.complete ? '' : ` (bounded: ${s.stopReason})`}`,
  );
  if (!h.primary) {
    console.log(
      s.complete
        ? `✔ No deadlock, race or assertion failure in all ${s.states} reachable states.`
        : `bounded: explored ${s.states} states, no bug found within budget.`,
    );
    return 0;
  }
  const tr = replay(p, h.primary.choices);
  const ann = annotateStates(h.graph, h.analysis, tr.states);
  const rep = buildReport(p, tr, h.primary.kind, ann, s);
  console.log(`\n✘ ${rep.title.toUpperCase()} FOUND — ${rep.message}`);
  console.log(
    `Shortest counterexample (${rep.totalSteps} steps), schedule ${encodeSchedule({ seed: null, choices: h.primary.choices })}:`,
  );
  for (const st of rep.steps) {
    const mark = rep.pointOfNoReturn?.step === st.step ? '  ◀ point of no return' : '';
    console.log(`  ${String(st.step).padStart(3)}. [line ${st.line}] ${st.text}${mark}`);
  }
  const ex = templateExplanation(rep, arg('--lang', 'en') as Lang);
  console.log(`\n${ex.summary}\n${ex.root_cause}\nFix: ${ex.fix.explanation}`);
  const others = h.findings.filter((f) => f !== h.primary);
  if (others.length) console.log(`\nAlso found: ${others.map((f) => f.message).join('; ')}`);
  return 1;
}

process.exitCode = main();
