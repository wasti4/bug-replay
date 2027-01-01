import { learn, scenarioById, type Snapshot } from '@bugreplay/engine';
import { threadVar } from '../lib/colors.ts';
import { useApp } from '../store.ts';
import { OutcomeTag } from './OutcomeTag.tsx';
import { learnActions, useLearn } from './learnStore.ts';

/** Is the run finished at the selected event (outcome reached)? */
function atOutcome(session: ReturnType<typeof useLearn.getState>['session']) {
  const rec = learn.activeRecording(session);
  return rec !== null && session.cursor === rec.events.length - 1;
}

export function Diagnosis() {
  const session = useLearn((s) => s.session);
  const rec = learn.activeRecording(session);
  const cur = learn.current(session);
  const deadlock = learn.visibleDeadlock(session);
  const sc = scenarioById(session.scenarioId)!;

  return (
    <section className="px-5 py-4" data-testid="diagnosis">
      <div className="panel-title">Diagnosis</div>
      {!rec || !cur ? (
        <p className="mt-2 text-sm text-muted">
          Run the simulation to see whether all threads can finish.
        </p>
      ) : deadlock ? (
        <div className="mt-3" data-testid="deadlock-explanation">
          <div className="display text-[1.6rem] leading-none" style={{ color: 'var(--danger)' }}>
            Deadlock.
          </div>
          <p className="mt-2 text-[0.92rem] leading-relaxed">{deadlock.explanation}</p>
          <WaitForGraph snap={cur.snapshot} cycle={deadlock.threads} />
          {session.active === 'original' && sc.whatIf && !session.whatIf && (
            <div className="mt-3 border-l-2 border-line-strong pl-3 text-sm text-muted">
              <b className="font-medium text-text">How could this be prevented?</b>{' '}
              {sc.whatIf.description}{' '}
              <button
                className="btn btn-sm mt-2"
                onClick={learnActions.whatIf}
                data-testid="cta-whatif"
              >
                What if? {sc.whatIf.label}
              </button>
            </div>
          )}
          <AiExplain />
        </div>
      ) : atOutcome(session) ? (
        <OutcomeMessage />
      ) : (
        <InProgress snap={cur.snapshot} />
      )}
      <WhatIfCard />
    </section>
  );
}

function InProgress({ snap }: { snap: Snapshot }) {
  const waiting = snap.threads.filter((t) => t.status === 'waiting');
  return (
    <div className="mt-2 text-sm text-muted" data-testid="in-progress">
      {waiting.length === 0 ? (
        <p>No thread is waiting at this point.</p>
      ) : (
        <>
          <p>
            <span style={{ color: 'var(--warn)' }}>
              {waiting.length} thread{waiting.length > 1 ? 's' : ''} waiting
            </span>{' '}
            — not a deadlock: {snap.cycle ? 'a cycle is forming' : 'there is no cycle'}, and the run
            has not ended yet, so a lock may still be released.
          </p>
          <WaitForGraph snap={snap} cycle={null} />
        </>
      )}
    </div>
  );
}

function OutcomeMessage() {
  const session = useLearn((s) => s.session);
  const rec = learn.activeRecording(session)!;
  if (rec.outcome === 'completed')
    return (
      <div className="mt-3" data-testid="success">
        <div className="display text-[1.6rem] leading-none" style={{ color: 'var(--ok)' }}>
          No deadlock.
        </div>
        <p className="mt-2 text-[0.92rem] leading-relaxed">
          All threads finished and every resource was released. Threads waited at times, but the
          owner of each lock could always continue and release it.
        </p>
      </div>
    );
  return (
    <div className="mt-3" data-testid="failure">
      <OutcomeTag outcome={rec.outcome} />
      <p className="mt-2 text-[0.92rem] leading-relaxed">
        {rec.outcome === 'error' ? `Simulation error: ${rec.message}.` : `${rec.message}.`}
      </p>
    </div>
  );
}

/** Small wait-for graph: an arrow A → B means "A waits for a lock held by B". */
function WaitForGraph({ snap, cycle }: { snap: Snapshot; cycle: number[] | null }) {
  const n = snap.threads.length;
  const W = 340;
  const H = n <= 2 ? 150 : 210;
  const R = 22;
  const cx = W / 2;
  const cy = H / 2;
  const rad = n <= 2 ? 95 : 72;
  const pos = snap.threads.map((_, i) => {
    const a = n <= 2 ? Math.PI * (1 - i) : -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) };
  });
  const onCycle = new Set(cycle ?? []);
  const short = (name: string, i: number) => `${name[0]}${i}`;
  return (
    <figure className="mt-3" data-testid="wait-for-graph">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full max-w-[360px]"
        role="img"
        aria-label="Wait-for graph"
      >
        <defs>
          {['warn', 'danger'].map((c) => (
            <marker
              key={c}
              id={`wf-${c}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" fill={`var(--${c})`} />
            </marker>
          ))}
        </defs>
        {snap.waitFor.map((e) => {
          const a = pos[e.from];
          const b = pos[e.to];
          const red = onCycle.has(e.from) && onCycle.has(e.to);
          const color = red ? 'var(--danger)' : 'var(--warn)';
          if (e.from === e.to) {
            return (
              <path
                key={`${e.from}-self`}
                d={`M${a.x - 8} ${a.y - R} C ${a.x - 30} ${a.y - 70}, ${a.x + 30} ${a.y - 70}, ${a.x + 8} ${a.y - R}`}
                fill="none"
                stroke={color}
                strokeWidth={1.6}
                markerEnd={`url(#wf-${red ? 'danger' : 'warn'})`}
              />
            );
          }
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          const ux = dx / len;
          const uy = dy / len;
          // bend to the left of the arrow: outward on a clockwise cycle; A→B and B→A stay apart
          const mx = (a.x + b.x) / 2 + uy * 22;
          const my = (a.y + b.y) / 2 - ux * 22;
          const sx = a.x + ux * R;
          const sy = a.y + uy * R;
          const ex = b.x - ux * (R + 3);
          const ey = b.y - uy * (R + 3);
          return (
            <g key={`${e.from}-${e.to}`}>
              <path
                d={`M${sx} ${sy} Q ${mx} ${my} ${ex} ${ey}`}
                fill="none"
                stroke={color}
                strokeWidth={red ? 1.8 : 1.4}
                markerEnd={`url(#wf-${red ? 'danger' : 'warn'})`}
              />
              <text
                x={mx + uy * 10}
                y={my - ux * 10 + 3}
                textAnchor="middle"
                fontSize={10}
                fontFamily="IBM Plex Mono, monospace"
                fill={color}
              >
                {e.resource}
              </text>
            </g>
          );
        })}
        {snap.threads.map((t, i) => (
          <g key={t.index}>
            <circle
              cx={pos[i].x}
              cy={pos[i].y}
              r={R}
              fill="var(--panel)"
              stroke={onCycle.has(i) ? 'var(--danger)' : threadVar(i)}
              strokeWidth={onCycle.has(i) ? 2 : 1.4}
            />
            <text
              x={pos[i].x}
              y={pos[i].y + 4}
              textAnchor="middle"
              fontSize={12}
              fontFamily="IBM Plex Mono, monospace"
              fill={threadVar(i)}
            >
              {short(t.name, i)}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="mono text-[0.66rem] text-faint">
        A → B: A waits for a lock held by B.{' '}
        {snap.threads.map((t, i) => `${short(t.name, i)} = ${t.name}`).join(' · ')}
      </figcaption>
    </figure>
  );
}

function AiExplain() {
  const aiAvailable = useApp((s) => s.aiAvailable);
  const ai = useLearn((s) => s.ai);
  const lang = useLearn((s) => s.lang);
  if (!aiAvailable) return null;
  return (
    <div className="mt-4 border-t border-line pt-3" data-testid="ai-explain">
      <div className="flex items-center gap-2">
        <button
          className="btn btn-sm"
          onClick={() => void learnActions.explainWithAi()}
          disabled={ai.status === 'streaming'}
          data-testid="ai-button"
        >
          {ai.status === 'idle' ? 'Explain with AI' : 'Ask again'}
        </button>
        {(['en', 'ru', 'zh'] as const).map((l) => (
          <button
            key={l}
            className="tab"
            data-active={lang === l}
            onClick={() => learnActions.setLang(l)}
          >
            {l === 'en' ? 'English' : l === 'ru' ? 'Русский' : '中文'}
          </button>
        ))}
      </div>
      {ai.status === 'streaming' && !ai.text?.summary && (
        <p className="mt-2 animate-pulse text-sm text-muted">Asking the AI…</p>
      )}
      {ai.status === 'error' && (
        <p className="mt-2 text-sm" style={{ color: 'var(--warn)' }}>
          The AI is not available right now ({ai.error}). The explanation above is computed from the
          simulation and is always correct.
        </p>
      )}
      {ai.text && (
        <div className="mt-2 space-y-2 text-[0.88rem] leading-relaxed">
          {ai.text.summary && (
            <p className="display text-[1.15rem] leading-snug">{ai.text.summary}</p>
          )}
          {ai.text.root_cause && <p className="text-muted">{ai.text.root_cause}</p>}
          {ai.text.fix?.explanation && (
            <p>
              <span className="panel-title mr-2">Fix</span>
              {ai.text.fix.explanation}
            </p>
          )}
          {ai.model && <p className="mono text-[0.66rem] text-faint">AI · {ai.model}</p>}
        </div>
      )}
    </div>
  );
}

function WhatIfCard() {
  const session = useLearn((s) => s.session);
  const w = session.whatIf;
  if (!w || !session.recording) return null;
  const orig = session.recording;
  const v = w.verification;
  return (
    <div className="mt-5 border border-line-strong p-4" data-testid="whatif-card">
      <div className="panel-title">What if?</div>
      <div className="mt-1.5 text-[0.95rem] font-medium">{w.label}</div>
      <p className="mt-1 text-sm text-muted">{w.description}</p>
      <div className="mt-3 grid grid-cols-2 gap-px border border-line bg-line">
        {[
          ['Original', orig, 'original' as const],
          ['With the change', w.recording, 'whatif' as const],
        ].map(([label, r, which]) => (
          <button
            key={which as string}
            className="bg-panel p-3 text-left hover:bg-panel-hi"
            onClick={() => learnActions.showRun(which as 'original' | 'whatif')}
            style={
              session.active === which ? { boxShadow: 'inset 0 -2px 0 var(--accent-2)' } : undefined
            }
          >
            <div className="mono text-[0.64rem] tracking-[0.06em] text-faint uppercase">
              {label as string}
            </div>
            <div className="mt-1.5">
              <OutcomeTag outcome={(r as typeof orig).outcome} />
            </div>
            <div className="mono mt-1 text-[0.7rem] text-muted">
              {(r as typeof orig).events.length} events · view run
            </div>
          </button>
        ))}
      </div>
      <p
        className="mt-3 text-sm"
        style={{ color: v.complete && v.deadlockFree ? 'var(--ok)' : 'var(--warn)' }}
        data-testid="whatif-verified"
      >
        {v.complete && v.deadlockFree
          ? `✔ Verified: no deadlock in any possible order of the threads (${v.states.toLocaleString('en-US')} reachable states checked).`
          : v.deadlockFree
            ? `No deadlock found in ${v.states.toLocaleString('en-US')} states, but the search did not finish.`
            : `✘ The change does not remove every deadlock: some thread orders still deadlock.`}
      </p>
    </div>
  );
}
