import { describeEvent, describeStep } from '@bugreplay/engine';
import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { threadVar } from '../lib/colors.ts';
import { actions, useApp, type HistoryItem } from '../store.ts';
import { ExplainPanel } from './ExplainPanel.tsx';
import { OpIcon } from './Icons.tsx';

const TABS = [
  ['log', 'Event log'],
  ['output', 'Output'],
  ['explain', 'Explain'],
  ['history', 'Run history'],
  ['stress', 'Stress'],
] as const;

export function BottomPanel() {
  const tab = useApp((s) => s.bottom);
  const historyCount = useApp((s) => s.history.length);
  const explainStatus = useApp((s) => s.explain.status);
  return (
    <section className="tile flex min-h-0 flex-col overflow-hidden" aria-label="Details">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-1.5">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            className="tab"
            data-active={tab === id}
            data-testid={`tab-${id}`}
            onClick={() => useApp.setState({ bottom: id })}
          >
            {label}
            {id === 'history' && historyCount > 0 && (
              <span className="ml-1 text-faint">{historyCount}</span>
            )}
            {id === 'explain' && explainStatus === 'streaming' && (
              <span className="ml-1 inline-block h-1.5 w-1.5 animate-pulse bg-accent-2" />
            )}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'log' && <EventLog />}
        {tab === 'output' && <Output />}
        {tab === 'explain' && <ExplainPanel />}
        {tab === 'history' && <History />}
        {tab === 'stress' && <Stress />}
      </div>
    </section>
  );
}

function EventLog() {
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [cursor, view]);
  if (!view) return <Empty text="No trace yet." />;
  const p = view.program;
  const ponr = view.ann?.pointOfNoReturn;
  return (
    <div
      ref={listRef}
      className="scroll-thin h-full overflow-y-auto py-1 text-[0.8rem]"
      data-testid="event-log"
    >
      <button
        className={`flex w-full items-center gap-2 px-3 py-0.5 text-left ${cursor === 0 ? 'bg-panel-hi' : ''}`}
        data-current={cursor === 0}
        onClick={() => actions.setCursor(0)}
      >
        <span className="mono w-8 text-right text-faint">0</span>
        <span className="text-muted">
          initial state
          {view.trace.initEvents.length
            ? ` · ${view.trace.initEvents
                .map((e) => describeEvent(p, e))
                .filter(Boolean)
                .join('; ')}`
            : ''}
        </span>
      </button>
      {view.trace.steps.map((s, i) => {
        const k = i + 1;
        return (
          <button
            key={i}
            data-current={k === cursor}
            onClick={() => actions.setCursor(k)}
            className={`flex w-full items-center gap-2 px-3 py-0.5 text-left transition-colors hover:bg-panel-hi ${k === cursor ? 'bg-panel-hi' : ''} ${k > cursor ? 'opacity-45' : ''}`}
            style={k === cursor ? { boxShadow: `inset 3px 0 0 ${threadVar(s.thread)}` } : undefined}
          >
            <span className="mono w-8 text-right text-faint">{k}</span>
            <span style={{ color: s.kind === 'error' ? 'var(--danger)' : threadVar(s.thread) }}>
              <OpIcon kind={s.kind} />
            </span>
            <span
              className="w-28 shrink-0 truncate font-semibold"
              style={{ color: threadVar(s.thread) }}
            >
              {p.threads[s.thread].label}
            </span>
            <span className="mono w-10 shrink-0 text-faint">L{s.pos.line}</span>
            <span className="truncate">{describeStep(p, s.events)}</span>
            {ponr === k && (
              <span className="chip ml-auto text-danger" style={{ borderColor: 'var(--danger)' }}>
                ◆ point of no return
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Output() {
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  if (!view) return <Empty text="print(...) output appears here." />;
  const lines: { t: number; text: string; k: number }[] = [];
  for (const e of view.trace.initEvents)
    if (e.k === 'print') lines.push({ t: e.t, text: e.text, k: 0 });
  view.trace.steps.forEach((s, i) => {
    for (const e of s.events) if (e.k === 'print') lines.push({ t: e.t, text: e.text, k: i + 1 });
  });
  if (!lines.length) return <Empty text="This trace prints nothing." />;
  return (
    <div
      className="scroll-thin mono h-full overflow-y-auto px-3 py-2 text-[0.8rem]"
      data-testid="output"
    >
      {lines.map((l, i) => (
        <div key={i} className={l.k > cursor ? 'opacity-35' : ''}>
          <span className="text-faint">[{String(l.k).padStart(3)}] </span>
          <span style={{ color: l.t >= 0 ? threadVar(l.t) : 'var(--muted)' }}>
            {l.t >= 0 ? view.program.threads[l.t].label : 'final'}:{' '}
          </span>
          {l.text}
        </div>
      ))}
    </div>
  );
}

const OUTCOME_LABEL: Record<string, [string, string]> = {
  ok: ['works', 'ok'],
  deadlock: ['hangs', 'danger'],
  assert: ['assert fails', 'danger'],
  runtime: ['crashes', 'danger'],
  bound: ['loop bound', 'warn'],
};

function History() {
  const history = useApp((s) => s.history);
  const viewKey = useApp((s) => s.view?.key);
  if (!history.length)
    return (
      <Empty text="Every Run is recorded here (seed + schedule) and can be replayed deterministically." />
    );
  return (
    <div className="scroll-thin h-full overflow-y-auto py-1 text-[0.82rem]" data-testid="history">
      {history.map((h: HistoryItem, i) => {
        const [label, tone] = OUTCOME_LABEL[h.outcome] ?? [h.outcome, 'muted'];
        return (
          <motion.button
            key={h.key}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            onClick={() => void actions.openHistory(h)}
            className={`flex w-full items-center gap-3 px-3 py-1 text-left hover:bg-panel-hi ${viewKey === h.key ? 'bg-panel-hi' : ''}`}
          >
            <span className="mono w-8 text-faint">#{history.length - i}</span>
            <span
              className="chip w-24 justify-center"
              style={{ color: `var(--${tone})`, borderColor: `var(--${tone})` }}
            >
              {label}
            </span>
            {h.racy && <span className="chip text-warn">race seen</span>}
            <span className="mono text-muted">seed {h.seed}</span>
            <span className="text-faint">{h.steps} steps</span>
            <span className="ml-auto text-faint">{new Date(h.time).toLocaleTimeString()}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

function Stress() {
  const st = useApp((s) => s.stress);
  const busy = useApp((s) => s.busy);
  if (!st)
    return (
      <Empty text="Stress runs the program 1000 times with random schedules — and shows why concurrency bugs “don't reproduce”." />
    );
  const rows: [string, number, string, keyof typeof st.firstSeed][] = [
    ['finished OK', st.ok, 'var(--ok)', 'ok'],
    ['hangs (deadlock)', st.deadlock, 'var(--danger)', 'deadlock'],
    ['assertion fails', st.assert, 'var(--danger)', 'assert'],
    ['runtime error', st.runtime, 'var(--warn)', 'runtime'],
    ['data race observed', st.races, 'var(--warn)', 'race'],
  ];
  const pct = (n: number) => (st.runs ? (100 * n) / st.runs : 0);
  const bad = st.deadlock + st.assert + st.runtime;
  return (
    <div
      className="scroll-thin flex h-full gap-6 overflow-y-auto px-4 py-3"
      data-testid="stress-panel"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        {rows.map(([label, n, color, key]) => (
          <div key={label} className="flex items-center gap-3 text-sm">
            <span className="w-40 shrink-0 text-muted">{label}</span>
            <div className="relative h-2 flex-1 overflow-hidden bg-panel-hi">
              <motion.div
                className="absolute inset-y-0 left-0"
                style={{ background: color }}
                animate={{ width: `${pct(n)}%` }}
                transition={{ duration: 0.3 }}
              />
            </div>
            <span className="mono w-16 text-right">{pct(n).toFixed(1)}%</span>
            <span className="w-40">
              {st.firstSeed[key] !== undefined && key !== 'ok' && n > 0 && (
                <button className="btn btn-sm" onClick={() => void actions.run(st.firstSeed[key])}>
                  replay seed {st.firstSeed[key]}
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="w-64 shrink-0 text-sm">
        <div className="display text-[2.6rem] leading-none">{st.runs.toLocaleString('en-US')}</div>
        <div className="text-muted">random runs {busy === 'stress' ? '(running…)' : ''}</div>
        <p className="mt-2 leading-snug">
          {bad === 0 ? (
            <>
              No failure in {st.runs} runs — but random testing proves nothing. Press{' '}
              <b className="text-accent">Hunt</b> to check every interleaving.
            </>
          ) : (
            <>
              The program fails in <b className="text-danger">{pct(bad).toFixed(1)}%</b> of runs —{' '}
              {pct(bad) < 20 ? 'rarely enough to slip through testing' : 'and passes in the rest'}.
              That is a heisenbug.
            </>
          )}
        </p>
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="p-4 text-sm text-muted">{text}</div>;
}
