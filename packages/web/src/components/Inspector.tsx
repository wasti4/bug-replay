import {
  blockedOn,
  describeStep,
  enabledThreads,
  formatValue,
  isDone,
  nextPos,
  resourceSnapshot,
  waitForGraph,
} from '@bugreplay/engine';
import { motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { threadVar } from '../lib/colors.ts';
import { actions, useApp } from '../store.ts';
import { WaitForGraph } from './WaitForGraph.tsx';

function Section({
  title,
  children,
  right,
}: {
  title: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="border-b border-line px-3 py-2.5 last:border-b-0">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="panel-title">{title}</span>
        <span className="ml-auto">{right}</span>
      </div>
      {children}
    </div>
  );
}

export function Inspector() {
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const busy = useApp((s) => s.busy);
  const [mode, setMode] = useState<'bug' | 'random'>('bug');

  const data = useMemo(() => {
    if (!view) return null;
    const p = view.program;
    const s = view.trace.states[cursor];
    const step = cursor > 0 ? view.trace.steps[cursor - 1] : null;
    const written = new Set<string>();
    for (const e of step?.events ?? []) if (e.k === 'write') written.add(e.loc);
    const res = resourceSnapshot(p, view.trace.states, view.trace.steps, cursor);
    const wf = waitForGraph(p, view.trace.states, view.trace.steps, cursor);
    const changedSync = new Set<string>();
    for (const e of step?.events ?? [])
      if (e.k === 'wait' || e.k === 'signal' || e.k === 'lock' || e.k === 'unlock')
        changedSync.add(e.obj);
    return {
      p,
      s,
      step,
      written,
      res,
      wf,
      changedSync,
      enabled: enabledThreads(p, s),
      text: step ? describeStep(p, step.events) : 'Initial state',
    };
  }, [view, cursor]);

  if (!view || !data) {
    return (
      <aside className="tile flex min-h-0 flex-col p-3" aria-label="State inspector">
        <span className="panel-title">State inspector</span>
        <p className="mt-3 text-sm text-muted">
          The state of every variable, semaphore, lock and thread at the current step will appear
          here.
        </p>
      </aside>
    );
  }
  const { p, s, step, written, res, wf, changedSync, enabled } = data;

  return (
    <aside
      className="tile scroll-thin flex min-h-0 flex-col overflow-y-auto"
      aria-label="State inspector"
      data-testid="inspector"
    >
      <div className="border-b border-line px-3 py-2.5">
        <div className="panel-title">State at step {cursor}</div>
        <motion.div
          key={`${view.key}-${cursor}`}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.18 }}
          className="mt-1 text-sm leading-snug"
          style={{ color: step ? threadVar(step.thread) : undefined }}
        >
          {data.text}
        </motion.div>
        {view.ann && view.ann.doomed[cursor] && (
          <div className="mt-1.5 chip text-danger" style={{ borderColor: 'var(--danger)' }}>
            doomed: the bug can no longer be avoided
          </div>
        )}
      </div>

      <Section title="Threads">
        <ul className="space-y-1">
          {p.threads.map((th, t) => {
            const done = isDone(p, s, t);
            const b = blockedOn(p, s, t);
            const err = s.error?.thread === t;
            const pos = nextPos(p, s, t);
            return (
              <li key={t} className="flex items-center gap-2 text-sm">
                <span className="h-2 w-2 shrink-0" style={{ background: threadVar(t) }} />
                <span className="min-w-0 flex-1 truncate">{th.label}</span>
                <span
                  className={`chip ${err || b ? 'text-danger' : done ? 'text-faint' : 'text-ok'}`}
                >
                  {err ? 'error' : done ? 'done' : b ? `blocked on ${b.obj}` : 'ready'}
                </span>
                {!done && pos && (
                  <span className="mono text-[0.68rem] text-faint">L{pos.line}</span>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      {p.globals.length > 0 && (
        <Section title="Shared variables">
          <table className="mono w-full text-[0.8rem]">
            <tbody>
              {p.globals.map((g) => {
                const vals = s.globals.slice(g.offset, g.offset + Math.max(g.size, 1));
                return (
                  <tr key={g.name}>
                    <td className="py-0.5 pr-2 text-muted">{g.name}</td>
                    <td className="py-0.5">
                      {g.size === 0 ? (
                        <Val v={formatValue(vals[0], g.type)} hot={written.has(g.name)} />
                      ) : (
                        <span>
                          [
                          {vals.map((v, i) => (
                            <span key={i}>
                              {i > 0 && ', '}
                              <Val
                                v={formatValue(v, g.type)}
                                hot={written.has(`${g.name}[${i}]`)}
                              />
                            </span>
                          ))}
                          ]
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      )}

      {res.length > 0 && (
        <Section title="Semaphores & locks">
          <ul className="space-y-1 text-[0.8rem]">
            {res.map((r) => (
              <li
                key={r.id}
                className={`flex flex-wrap items-center gap-x-2 px-1 ${changedSync.has(r.name) ? 'bg-panel-hi' : ''}`}
              >
                <span className="mono text-muted">
                  <span className="text-[0.62rem] text-faint uppercase">
                    {r.kind === 'lock' ? 'lock' : 'sem'}
                  </span>{' '}
                  {r.name}
                </span>
                <span
                  className="mono font-bold"
                  style={{ color: r.value > 0 ? 'var(--ok)' : 'var(--danger)' }}
                >
                  {r.kind === 'lock' ? (r.value ? 'free' : 'held') : r.value}
                </span>
                {r.holders.length > 0 && (
                  <span className="text-[0.7rem] text-faint">
                    {r.kind === 'lock' ? 'owner' : 'held by*'}{' '}
                    {r.holders.map((h) => (
                      <b key={h} style={{ color: threadVar(h) }}>
                        {p.threads[h].label}{' '}
                      </b>
                    ))}
                  </span>
                )}
                {r.waiters.length > 0 && (
                  <span className="text-[0.7rem] text-danger">
                    waiting: {r.waiters.map((w) => p.threads[w].label).join(', ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {wf.edges.length > 0 && (
        <Section title="Wait-for graph">
          <WaitForGraph graph={wf} />
        </Section>
      )}

      <Section
        title="What if…?"
        right={
          <select
            aria-label="What-if continuation"
            className="rounded border border-line-strong bg-panel-solid px-1 text-[0.7rem] text-text"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'bug' | 'random')}
          >
            <option value="bug">then shortest path to a bug</option>
            <option value="random">then random</option>
          </select>
        }
      >
        {enabled.length === 0 ? (
          <p className="text-xs text-muted">No thread can run at this step.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-testid="whatif">
            {enabled.map((t) => {
              const actual = view.trace.schedule.choices[cursor];
              return (
                <button
                  key={t}
                  className="btn btn-sm"
                  disabled={busy !== null}
                  style={{ borderColor: threadVar(t), color: threadVar(t) }}
                  onClick={() => void actions.whatIf(t, mode)}
                  title={
                    actual === t
                      ? 'This is what actually happened next'
                      : 'Branch the timeline here'
                  }
                >
                  run {p.threads[t].label} next{actual === t ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        )}
      </Section>

      {view.races.length > 0 && (
        <Section title="Data races on this trace">
          <ul className="space-y-1 text-[0.78rem]">
            {view.races.map((r, i) => (
              <li key={i}>
                <span className="mono text-warn">{r.loc}</span>:{' '}
                <button
                  className="underline decoration-dotted"
                  onClick={() => actions.setCursor(r.first.step)}
                >
                  {r.first.threadLabel} {r.first.write ? 'writes' : 'reads'} (L{r.first.line}, step{' '}
                  {r.first.step})
                </button>{' '}
                ⚡{' '}
                <button
                  className="underline decoration-dotted"
                  onClick={() => actions.setCursor(r.second.step)}
                >
                  {r.second.threadLabel} {r.second.write ? 'writes' : 'reads'} (L{r.second.line},
                  step {r.second.step})
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </aside>
  );
}

function Val({ v, hot }: { v: string; hot: boolean }) {
  return (
    <motion.span
      key={v + hot}
      initial={hot ? { backgroundColor: 'rgba(34,211,238,0.5)' } : false}
      animate={{ backgroundColor: 'rgba(34,211,238,0)' }}
      transition={{ duration: 0.9 }}
      className={`rounded px-0.5 ${hot ? 'font-bold text-accent' : ''}`}
    >
      {v}
    </motion.span>
  );
}
