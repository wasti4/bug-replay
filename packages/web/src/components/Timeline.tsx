import { blockedOn, isDone } from '@bugreplay/engine';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef } from 'react';
import { threadVar } from '../lib/colors.ts';
import { useSize } from '../hooks/useSize.ts';
import { actions, useApp } from '../store.ts';
import { OpIcon, TransportIcon } from './Icons.tsx';

const LABEL_W = 132;
const LANE_H = 30;

export function Timeline() {
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const playing = useApp((s) => s.playing);
  const speed = useApp((s) => s.speed);
  const rewindTick = useApp((s) => s.rewindTick);
  const baseView = useApp((s) => s.baseView);
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const scrollRef = useRef<HTMLDivElement>(null);

  // autoplay
  useEffect(() => {
    if (!playing || !view) return;
    const id = setInterval(() => {
      const { cursor: c, view: v } = useApp.getState();
      if (!v || c >= v.trace.steps.length) useApp.setState({ playing: false });
      else useApp.setState({ cursor: c + 1 });
    }, 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed, view]);

  // keyboard: arrows, Home/End, space
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (
        t.closest('.monaco-editor') ||
        (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) &&
          (t as HTMLInputElement).type !== 'range')
      )
        return;
      if (e.key === 'ArrowRight') actions.stepBy(1);
      else if (e.key === 'ArrowLeft') actions.stepBy(-1);
      else if (e.key === 'Home') actions.setCursor(0);
      else if (e.key === 'End') actions.jumpBug();
      else if (e.key === ' ' && t.tagName !== 'BUTTON') actions.togglePlay();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const n = view?.trace.steps.length ?? 0;
  const avail = Math.max(200, size.width - LABEL_W - 110);
  const stepW = Math.max(22, Math.min(54, avail / Math.max(1, n + 1)));

  // keep the playhead visible
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const x = cursor * stepW;
    if (x < el.scrollLeft + 20 || x > el.scrollLeft + el.clientWidth - 60)
      el.scrollTo({ left: Math.max(0, x - el.clientWidth / 2), behavior: 'smooth' });
  }, [cursor, stepW]);

  const status = useMemo(() => {
    if (!view) return [];
    const p = view.program;
    const s = view.trace.states[cursor];
    return p.threads.map((_, t) => {
      if (s.error && s.error.thread === t) return { kind: 'error' as const, text: 'error' };
      if (isDone(p, s, t)) return { kind: 'done' as const, text: 'done' };
      const b = blockedOn(p, s, t);
      if (b) return { kind: 'blocked' as const, text: `blocked · ${b.obj}` };
      return { kind: 'ready' as const, text: 'ready' };
    });
  }, [view, cursor]);

  if (!view) {
    return (
      <section
        ref={wrapRef}
        className="tile flex min-h-0 flex-col items-center justify-center gap-2 p-6 text-center"
        aria-label="Timeline"
      >
        <div className="display text-2xl italic">No trace yet.</div>
        <div className="text-sm text-muted">
          <span className="kbd">R</span> <b className="text-text">Run</b> once with a random
          scheduler, or <span className="kbd">H</span> <b className="text-text">Hunt</b> through
          every interleaving.
        </div>
      </section>
    );
  }

  const p = view.program;
  const ponr = view.ann?.pointOfNoReturn ?? null;
  const bugAt = view.bugKind && view.bugKind !== 'race' ? n : null;
  const width = (n + 1) * stepW + 8;
  const final = view.trace.states[n];
  const blockedAtEnd = p.threads.map((_, t) =>
    view.trace.outcome === 'deadlock' ? blockedOn(p, final, t) : null,
  );

  return (
    <section
      ref={wrapRef}
      className="tile flex min-h-0 flex-col overflow-hidden"
      aria-label="Timeline"
      data-testid="timeline"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="panel-title">Timeline</span>
        <span className="truncate text-xs text-muted" title={view.label}>
          {view.label}
        </span>
        {baseView && (
          <button className="btn btn-sm ml-auto" onClick={actions.backToOriginal}>
            ↩ back to original trace
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        {/* lane labels */}
        <div className="shrink-0 border-r border-line pt-1" style={{ width: LABEL_W }}>
          {p.threads.map((th, t) => (
            <div key={t} className="flex flex-col justify-center px-2" style={{ height: LANE_H }}>
              <span className="flex items-center gap-1.5 truncate text-[0.78rem] font-medium">
                <span className="h-2 w-2 shrink-0" style={{ background: threadVar(t) }} />
                {th.label}
              </span>
              <span
                className={`truncate text-[0.64rem] ${status[t]?.kind === 'blocked' || status[t]?.kind === 'error' ? 'text-danger' : 'text-faint'}`}
              >
                {status[t]?.text}
              </span>
            </div>
          ))}
        </div>
        {/* lanes */}
        <div
          ref={scrollRef}
          className="scroll-thin relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
        >
          <div
            key={rewindTick}
            className={`relative pt-1 ${rewindTick ? 'rewinding' : ''}`}
            style={{ width, height: p.threads.length * LANE_H + 26 }}
          >
            {/* doomed zone */}
            {ponr !== null && (
              <div
                className="pointer-events-none absolute top-0 bottom-0"
                style={{
                  left: ponr * stepW + 4,
                  width: (n - ponr + 1) * stepW,
                  background:
                    'repeating-linear-gradient(135deg, var(--danger-soft) 0 6px, transparent 6px 12px)',
                  borderLeft: '1px solid var(--danger)',
                }}
              >
                <span className="mono absolute bottom-0.5 left-1.5 text-[0.6rem] font-medium tracking-[0.12em] text-danger">
                  DOOMED{view.ann?.approximate ? ' (approx.)' : ''}
                </span>
              </div>
            )}
            {/* lane separators */}
            {p.threads.map((_, t) => (
              <div
                key={t}
                className="absolute left-0 right-0 border-b border-line/50"
                style={{ top: 4 + (t + 1) * LANE_H }}
              />
            ))}
            {/* step blocks */}
            {view.trace.steps.map((s, i) => {
              const k = i + 1;
              const future = k > cursor;
              const current = k === cursor;
              return (
                <motion.button
                  key={`${view.key}-${i}`}
                  data-testid="step-block"
                  title={`step ${k} · line ${s.pos.line}`}
                  onClick={() => actions.setCursor(k)}
                  initial={{ scaleY: 0, opacity: 0 }}
                  animate={{ scaleY: 1, opacity: future ? 0.28 : 1 }}
                  transition={{
                    duration: 0.22,
                    ease: 'easeOut',
                    delay: view.trace.steps.length < 60 ? i * 0.012 : 0,
                  }}
                  className="absolute flex items-center justify-center rounded-[2px] border"
                  style={{
                    left: (k - 1) * stepW + 6,
                    top: 4 + s.thread * LANE_H + 5,
                    width: stepW - 4,
                    height: LANE_H - 10,
                    color: current
                      ? 'var(--bg)'
                      : s.kind === 'error'
                        ? 'var(--danger)'
                        : threadVar(s.thread),
                    borderColor: s.kind === 'error' ? 'var(--danger)' : threadVar(s.thread),
                    background: current
                      ? threadVar(s.thread)
                      : `color-mix(in srgb, ${threadVar(s.thread)} 9%, transparent)`,
                  }}
                >
                  <OpIcon kind={s.kind} size={stepW > 30 ? 13 : 10} />
                </motion.button>
              );
            })}
            {/* blocked markers at the end of a deadlocked trace */}
            {blockedAtEnd.map((b, t) =>
              b ? (
                <div
                  key={t}
                  className="absolute flex items-center justify-center rounded-[2px] border border-dashed border-danger text-danger"
                  title={`${p.threads[t].label} is blocked on ${b.obj}`}
                  style={{
                    left: n * stepW + 6,
                    top: 4 + t * LANE_H + 5,
                    width: stepW - 4,
                    height: LANE_H - 10,
                    opacity: cursor >= n ? 1 : 0.3,
                  }}
                >
                  <OpIcon kind="blocked" />
                </div>
              ) : null,
            )}
            {/* point of no return marker */}
            {ponr !== null && ponr > 0 && (
              <div
                className="absolute"
                style={{ left: ponr * stepW + 4 - 7, top: -1 }}
                title="Point of no return"
                data-testid="ponr-marker"
              >
                <div className="h-3 w-3 rotate-45 bg-danger" />
              </div>
            )}
            {/* playhead */}
            <motion.div
              className="pointer-events-none absolute top-0 bottom-0 w-px"
              animate={{ left: cursor * stepW + 4 }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              style={{ background: 'var(--text)' }}
            >
              <div
                className="absolute -top-px -left-[4px] h-0 w-0"
                style={{
                  borderLeft: '4.5px solid transparent',
                  borderRight: '4.5px solid transparent',
                  borderTop: '6px solid var(--text)',
                }}
              />
            </motion.div>
            {/* step numbers */}
            <div
              className="absolute left-0 right-0 mono text-[0.6rem] text-faint"
              style={{ top: 4 + p.threads.length * LANE_H + 2 }}
            >
              {view.trace.steps.map((_, i) =>
                (i + 1) % (stepW < 28 ? 5 : 1) === 0 || i === 0 ? (
                  <span
                    key={i}
                    className="absolute -translate-x-1/2"
                    style={{ left: (i + 1) * stepW + 4 - stepW / 2 }}
                  >
                    {i + 1}
                  </span>
                ) : null,
              )}
            </div>
          </div>
          <SurvivalCurve stepW={stepW} width={width} />
        </div>
        <OutcomePill />
      </div>
      <Transport bugAt={bugAt} ponr={ponr} />
    </section>
  );
}

function OutcomePill() {
  const view = useApp((s) => s.view)!;
  const o = view.trace.outcome;
  const tone = o === 'ok' ? (view.races.length ? 'warn' : 'ok') : 'danger';
  const label =
    o === 'ok'
      ? view.races.length
        ? 'finished · race'
        : 'finished'
      : o === 'deadlock'
        ? 'deadlock'
        : o === 'assert'
          ? 'assert failed'
          : o === 'running'
            ? 'in progress'
            : 'runtime error';
  return (
    <div className="flex w-[104px] shrink-0 flex-col items-center justify-center gap-1 border-l border-line px-2 text-center">
      <span className="panel-title">Outcome</span>
      <span
        data-testid="outcome"
        className="display text-[1.35rem] leading-none italic"
        style={{ color: `var(--${tone})` }}
      >
        {label}
      </span>
      <span className="text-[0.62rem] text-faint">{view.trace.steps.length} steps</span>
    </div>
  );
}

/** "Chance to survive" under a uniformly random scheduler, per trace state. */
function SurvivalCurve({ stepW, width }: { stepW: number; width: number }) {
  const view = useApp((s) => s.view)!;
  const cursor = useApp((s) => s.cursor);
  const surv = view.ann?.survival;
  const H = 54;
  if (!surv || surv.every((x) => x === null)) {
    return (
      <div className="px-2 text-[0.68rem] text-faint" style={{ width }}>
        survival curve unavailable (state space too large)
      </div>
    );
  }
  const pts = surv.map((v, i) => [i * stepW + 4, 6 + (1 - (v ?? 0)) * (H - 12)] as const);
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    d += ` C ${mx} ${y0}, ${mx} ${y1}, ${x1} ${y1}`;
  }
  const area = `${d} L ${pts[pts.length - 1][0]} ${H} L ${pts[0][0]} ${H} Z`;
  const cur = surv[cursor];
  const [cx, cy] = pts[cursor];
  return (
    <div
      className="relative border-t border-line"
      style={{ width, height: H }}
      data-testid="survival-curve"
    >
      <svg width={width} height={H} className="absolute inset-0 overflow-visible">
        <line x1={0} x2={width} y1={6} y2={6} stroke="var(--line)" strokeDasharray="2 4" />
        <line x1={0} x2={width} y1={H - 6} y2={H - 6} stroke="var(--line)" strokeDasharray="2 4" />
        <motion.path
          key={`a${view.key}`}
          d={area}
          fill="var(--text)"
          fillOpacity={0.06}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4 }}
        />
        <motion.path
          key={view.key}
          d={d}
          fill="none"
          stroke="var(--text)"
          strokeWidth={1.4}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.6, ease: 'easeInOut' }}
        />
        <motion.circle
          r={3.5}
          animate={{ cx, cy }}
          transition={{ type: 'spring', stiffness: 420, damping: 38 }}
          fill={cur === 0 ? 'var(--danger)' : 'var(--text)'}
          stroke="var(--panel)"
          strokeWidth={2}
        />
      </svg>
      <AnimatePresence mode="popLayout">
        <motion.span
          key={cur === null ? 'x' : Math.round((cur ?? 0) * 100)}
          initial={{ y: 6, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -6, opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="mono absolute text-[0.68rem] font-medium"
          style={{
            left: 8,
            top: H - 20,
            color: cur === 0 ? 'var(--danger)' : 'var(--text)',
            background: 'var(--panel)',
            padding: '0 4px',
          }}
          data-testid="survival-value"
        >
          {cur === null ? '?' : `${Math.round(cur * 100)}%`} survive
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

function Transport({ bugAt, ponr }: { bugAt: number | null; ponr: number | null }) {
  const view = useApp((s) => s.view)!;
  const cursor = useApp((s) => s.cursor);
  const playing = useApp((s) => s.playing);
  const speed = useApp((s) => s.speed);
  const n = view.trace.steps.length;
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-line px-3 py-1.5">
      <button
        className="btn btn-sm"
        title="First (Home)"
        aria-label="First step"
        onClick={() => actions.setCursor(0)}
      >
        <TransportIcon kind="first" />
      </button>
      <button
        className="btn btn-sm"
        title="Back (←)"
        aria-label="Previous step"
        onClick={() => actions.stepBy(-1)}
      >
        <TransportIcon kind="prev" />
      </button>
      <button
        className="btn btn-sm btn-primary w-9 justify-center"
        title="Play / pause (space)"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={actions.togglePlay}
      >
        <TransportIcon kind={playing ? 'pause' : 'play'} />
      </button>
      <button
        className="btn btn-sm"
        title="Forward (→)"
        aria-label="Next step"
        onClick={() => actions.stepBy(1)}
      >
        <TransportIcon kind="next" />
      </button>
      <button
        className="btn btn-sm"
        title="Last (End)"
        aria-label="Last step"
        onClick={actions.jumpBug}
      >
        <TransportIcon kind="last" />
      </button>
      <input
        type="range"
        className="scrubber mx-1 min-w-[80px] flex-1"
        aria-label="Scrubber"
        min={0}
        max={n}
        value={cursor}
        onChange={(e) => {
          actions.setCursor(Number(e.target.value));
          useApp.setState({ playing: false });
        }}
      />
      <span className="mono w-[70px] text-right text-xs text-muted" data-testid="step-counter">
        step {cursor}/{n}
      </span>
      <select
        aria-label="Playback speed"
        className="mono rounded-[3px] border border-line bg-panel px-1 py-0.5 text-xs text-text"
        value={speed}
        onChange={(e) => useApp.setState({ speed: Number(e.target.value) })}
      >
        {[1, 2, 4, 8, 16].map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
      <button
        className="btn btn-sm btn-danger"
        disabled={ponr === null}
        onClick={actions.jumpPonr}
        data-testid="jump-ponr"
        title="The step after which the bug is inevitable under every schedule"
      >
        <span className="h-2 w-2 rotate-45 bg-danger" /> Point of no return
      </button>
      <button className="btn btn-sm" disabled={bugAt === null} onClick={actions.jumpBug}>
        Jump to bug
      </button>
    </div>
  );
}
