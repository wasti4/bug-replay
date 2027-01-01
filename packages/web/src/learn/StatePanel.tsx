import { learn, type ThreadStatus } from '@bugreplay/engine';
import { threadVar } from '../lib/colors.ts';
import { useLearn } from './learnStore.ts';

const STATUS: Record<ThreadStatus, { label: string; color: string }> = {
  ready: { label: 'Ready', color: 'var(--muted)' },
  running: { label: 'Running', color: 'var(--accent-2)' },
  waiting: { label: 'Waiting', color: 'var(--warn)' },
  finished: { label: 'Finished', color: 'var(--ok)' },
};

/** Status shape + word, so the state never depends on colour alone. */
function StatusIcon({ status }: { status: ThreadStatus | 'deadlocked' }) {
  const f = { fill: 'currentColor' };
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      {status === 'ready' && (
        <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      )}
      {status === 'running' && <path d="M2 1.2v7.6L8.6 5z" {...f} />}
      {status === 'waiting' && (
        <>
          <rect x="1.8" y="1.5" width="2.2" height="7" {...f} />
          <rect x="6" y="1.5" width="2.2" height="7" {...f} />
        </>
      )}
      {status === 'deadlocked' && (
        <path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.8" />
      )}
      {status === 'finished' && (
        <path d="M1.5 5.2l2.3 2.3L8.6 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      )}
    </svg>
  );
}

/** Threads and resources exactly as recorded right after the selected event. */
export function StatePanel() {
  const session = useLearn((s) => s.session);
  const cur = learn.current(session);
  const deadlock = learn.visibleDeadlock(session);

  if (!cur) {
    return (
      <section className="border-b border-line px-5 py-4">
        <div className="panel-title">Current state</div>
        <p className="mt-2 text-sm text-muted">
          Thread and resource states appear here after you press Run.
        </p>
      </section>
    );
  }
  const { snapshot: snap, event } = cur;
  const inCycle = new Set(deadlock?.threads ?? []);

  return (
    <section className="border-b border-line px-5 py-4" data-testid="state-panel">
      <div className="panel-title">State after event {event.index + 1}</div>
      <p
        className="mt-1.5 text-[0.92rem] leading-snug"
        style={{ color: event.thread !== null ? threadVar(event.thread) : undefined }}
      >
        {event.text}
      </p>

      <h3 className="mono mt-4 mb-1.5 text-[0.66rem] tracking-[0.08em] text-faint uppercase">
        Threads
      </h3>
      <table className="w-full text-[0.84rem]" data-testid="threads-table">
        <thead>
          <tr className="mono text-left text-[0.64rem] tracking-[0.06em] text-faint uppercase">
            <th className="pb-1 font-normal">Thread</th>
            <th className="pb-1 font-normal">Status</th>
            <th className="pb-1 font-normal">Holds</th>
            <th className="pb-1 font-normal">Waiting for</th>
          </tr>
        </thead>
        <tbody>
          {snap.threads.map((t) => {
            const dead = inCycle.has(t.index);
            const st = STATUS[t.status];
            const color = dead ? 'var(--danger)' : st.color;
            return (
              <tr key={t.index} className="border-t border-line/60">
                <td className="py-1.5 pr-2">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0" style={{ background: threadVar(t.index) }} />
                    {t.name}
                  </span>
                </td>
                <td className="py-1.5 pr-2">
                  <span className="inline-flex items-center gap-1.5" style={{ color }}>
                    <StatusIcon status={dead ? 'deadlocked' : t.status} />
                    {dead ? 'Deadlocked' : st.label}
                  </span>
                </td>
                <td className="mono py-1.5 pr-2 text-[0.8rem]">
                  {t.holds.length ? t.holds.join(', ') : <span className="text-faint">—</span>}
                </td>
                <td className="mono py-1.5 text-[0.8rem]">
                  {t.requests ? (
                    <span style={{ color: 'var(--warn)' }}>{t.requests}</span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3 className="mono mt-4 mb-1.5 text-[0.66rem] tracking-[0.08em] text-faint uppercase">
        Resources
      </h3>
      <table className="w-full text-[0.84rem]" data-testid="resources-table">
        <thead>
          <tr className="mono text-left text-[0.64rem] tracking-[0.06em] text-faint uppercase">
            <th className="pb-1 font-normal">Resource</th>
            <th className="pb-1 font-normal">State</th>
            <th className="pb-1 font-normal">Owner</th>
          </tr>
        </thead>
        <tbody>
          {snap.resources.map((r) => (
            <tr key={r.name} className="border-t border-line/60">
              <td className="mono py-1.5 pr-2 text-[0.8rem]">{r.name}</td>
              <td className="py-1.5 pr-2">
                <span
                  className="inline-flex items-center gap-1.5"
                  style={{ color: r.available ? 'var(--ok)' : 'var(--text)' }}
                >
                  <span
                    className="h-2 w-2 border"
                    style={{
                      borderColor: 'currentColor',
                      background: r.available ? 'transparent' : 'currentColor',
                    }}
                  />
                  {r.kind === 'semaphore'
                    ? `${r.available ? 'Available' : 'Unavailable'} (${r.value})`
                    : r.available
                      ? 'Available'
                      : 'Locked'}
                </span>
              </td>
              <td className="py-1.5">
                {r.owner !== null ? (
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2" style={{ background: threadVar(r.owner) }} />
                    {snap.threads[r.owner].name}
                  </span>
                ) : (
                  <span className="text-faint">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {(snap.variables.length > 0 || snap.output.length > 0) && (
        <div className="mt-4 grid grid-cols-2 gap-4">
          {snap.variables.length > 0 && (
            <div>
              <h3 className="mono mb-1.5 text-[0.66rem] tracking-[0.08em] text-faint uppercase">
                Variables
              </h3>
              <div className="mono grid grid-cols-[auto_1fr] gap-x-3 text-[0.8rem]">
                {snap.variables.map((v) => (
                  <div key={v.name} className="contents">
                    <span className="text-muted">{v.name}</span>
                    <span>{v.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {snap.output.length > 0 && (
            <div>
              <h3 className="mono mb-1.5 text-[0.66rem] tracking-[0.08em] text-faint uppercase">
                Output
              </h3>
              <div className="mono text-[0.8rem] text-muted">
                {snap.output.map((o, i) => (
                  <div key={i}>{o}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
