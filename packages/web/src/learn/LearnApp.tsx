import {
  learn,
  SCENARIOS,
  scenarioById,
  type SimEvent,
  type SimEventKind,
} from '@bugreplay/engine';
import { useEffect, useRef } from 'react';
import { threadVar } from '../lib/colors.ts';
import { actions, useApp } from '../store.ts';
import { TransportIcon } from '../components/Icons.tsx';
import { Logo } from '../components/TopBar.tsx';
import { Diagnosis } from './Diagnosis.tsx';
import { OutcomeTag } from './OutcomeTag.tsx';
import { learnActions, useLearn } from './learnStore.ts';
import { StatePanel } from './StatePanel.tsx';

/** The simple mode: scenario → Run → timeline of events → state → diagnosis. */
export function LearnApp() {
  // keyboard: R = run, ←/→ = previous/next event, Home/End = first/last
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName)) return;
      if (e.key === 'r' || e.key === 'R') learnActions.run();
      else if (e.key === 'ArrowRight') learnActions.next();
      else if (e.key === 'ArrowLeft') learnActions.prev();
      else if (e.key === 'Home') learnActions.first();
      else if (e.key === 'End') learnActions.last();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-px" data-testid="learn">
      <LearnBar />
      <main className="grid min-h-0 grid-cols-[minmax(0,1.2fr)_minmax(380px,1fr)] gap-px">
        <EventTimeline />
        <aside
          className="tile scroll-thin min-h-0 overflow-y-auto"
          aria-label="State and diagnosis"
        >
          <StatePanel />
          <Diagnosis />
        </aside>
      </main>
    </div>
  );
}

function LearnBar() {
  const session = useLearn((s) => s.session);
  const theme = useApp((s) => s.theme);
  const sc = scenarioById(session.scenarioId)!;
  return (
    <header className="tile flex h-14 items-center gap-2.5 px-4">
      <div className="mr-2 flex items-center gap-2.5">
        <Logo />
        <span className="display text-[1.45rem] leading-none">
          Bug <em>Replay</em>
        </span>
      </div>
      <div className="mx-1 h-6 w-px bg-line" />
      <label className="panel-title" htmlFor="scenario">
        Scenario
      </label>
      <select
        id="scenario"
        data-testid="scenario"
        className="h-8 min-w-[260px] rounded-[3px] border border-line-strong bg-panel px-2 text-[0.85rem] text-text"
        value={session.scenarioId}
        onChange={(e) => learnActions.setScenario(e.target.value)}
      >
        {SCENARIOS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
      <button className="btn btn-primary h-8" data-testid="learn-run" onClick={learnActions.run}>
        Run <span className="kbd">R</span>
      </button>
      <button
        className="btn h-8"
        data-testid="learn-reset"
        onClick={learnActions.reset}
        disabled={!session.recording}
      >
        Reset
      </button>
      <button
        className="btn h-8"
        data-testid="learn-whatif"
        onClick={learnActions.whatIf}
        disabled={!sc.whatIf}
        title={
          sc.whatIf
            ? `Run the same scenario with: ${sc.whatIf.label.toLowerCase()}`
            : 'This scenario already avoids the deadlock'
        }
      >
        What if?
      </button>
      <div className="flex-1" />
      <button
        className="btn btn-sm btn-ghost"
        data-testid="mode-advanced"
        onClick={() => actions.setMode('advanced')}
        title="Full tool: write your own programs, explore every interleaving, multiverse, stress tests"
      >
        Advanced mode →
      </button>
      <button
        className="btn btn-sm btn-ghost"
        aria-label="Toggle theme"
        onClick={() => actions.setTheme(theme === 'dark' ? 'light' : 'dark')}
        title="Dark / light theme"
      >
        {theme === 'dark' ? 'Light' : 'Dark'}
      </button>
    </header>
  );
}

const KIND_LABEL: Record<SimEventKind, string> = {
  start: 'start',
  acquire: 'acquire',
  release: 'release',
  request: 'wait',
  print: 'print',
  write: 'write',
  read: 'read',
  finish: 'finish',
  completed: 'done',
  deadlock: 'deadlock',
  stuck: 'stuck',
  error: 'error',
};

function kindColor(k: SimEventKind): string {
  if (k === 'deadlock' || k === 'error') return 'var(--danger)';
  if (k === 'request' || k === 'stuck') return 'var(--warn)';
  if (k === 'completed' || k === 'finish') return 'var(--ok)';
  if (k === 'acquire' || k === 'release') return 'var(--text)';
  return 'var(--muted)';
}

function EventTimeline() {
  const session = useLearn((s) => s.session);
  const playing = useLearn((s) => s.playing);
  const rec = learn.activeRecording(session);
  const sc = scenarioById(session.scenarioId)!;
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${session.cursor}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [session.cursor, rec]);

  if (!rec) {
    return (
      <section className="tile flex min-h-0 flex-col" aria-label="Execution timeline">
        <TimelineHeader />
        <div className="flex flex-1 flex-col items-start justify-center gap-5 px-12">
          <div className="display text-[2.4rem] leading-[1.05]">
            Press <em>Run</em> to watch the threads.
          </div>
          <p className="max-w-lg text-[0.95rem] leading-relaxed text-muted">
            <b className="font-medium text-text">{sc.title}.</b> {sc.summary} The simulator runs the
            threads in turns, one operation at a time, and records every event so you can step back
            and forth through the history.
          </p>
          <ol className="mono grid gap-1.5 text-[0.78rem] text-muted">
            <li>
              <span className="text-faint">01</span> What happened during the execution?
            </li>
            <li>
              <span className="text-faint">02</span> Why can the threads no longer proceed?
            </li>
            <li>
              <span className="text-faint">03</span> What change would prevent the deadlock?
            </li>
          </ol>
          <button className="btn btn-primary h-10 px-5" onClick={learnActions.run}>
            Run the simulation <span className="kbd">R</span>
          </button>
        </div>
      </section>
    );
  }

  const n = rec.events.length;
  return (
    <section
      className="tile flex min-h-0 flex-col"
      aria-label="Execution timeline"
      data-testid="learn-timeline"
    >
      <TimelineHeader />
      <ol ref={listRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
        {rec.events.map((e) => (
          <EventRow
            key={e.index}
            e={e}
            selected={e.index === session.cursor}
            future={playing && e.index > session.cursor}
          />
        ))}
      </ol>
      <div className="flex items-center gap-1 border-t border-line px-3 py-2">
        <NavButton label="First" kind="first" onClick={learnActions.first} />
        <NavButton label="Previous" kind="prev" onClick={learnActions.prev} />
        <NavButton label="Next" kind="next" onClick={learnActions.next} />
        <NavButton label="Last" kind="last" onClick={learnActions.last} />
        <span className="mono ml-3 text-[0.78rem] text-muted" data-testid="event-counter">
          Event {session.cursor + 1} of {n}
        </span>
        <span className="mono ml-auto text-[0.68rem] text-faint">← → Home End</span>
      </div>
    </section>
  );
}

function TimelineHeader() {
  const session = useLearn((s) => s.session);
  const rec = learn.activeRecording(session);
  const atEnd = rec && session.cursor === rec.events.length - 1;
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line px-4">
      <span className="panel-title">Execution timeline</span>
      {session.whatIf && session.recording && (
        <div className="flex items-center" role="tablist" aria-label="Which run">
          {(['original', 'whatif'] as const).map((w) => (
            <button
              key={w}
              role="tab"
              aria-selected={session.active === w}
              className="tab"
              data-active={session.active === w}
              onClick={() => learnActions.showRun(w)}
              data-testid={`show-${w}`}
            >
              {w === 'original' ? 'Original run' : 'What-if run'}
            </button>
          ))}
        </div>
      )}
      {rec && atEnd && (
        <span className="ml-auto" data-testid="learn-outcome">
          <OutcomeTag outcome={rec.outcome} />
        </span>
      )}
    </div>
  );
}

function EventRow({ e, selected, future }: { e: SimEvent; selected: boolean; future: boolean }) {
  const color = kindColor(e.kind);
  return (
    <li data-index={e.index}>
      <button
        className="grid w-full grid-cols-[2.6rem_5.4rem_minmax(0,1fr)_3rem] items-center gap-2 border-l-2 py-[0.42rem] pr-4 pl-3 text-left hover:bg-panel-hi"
        style={{
          borderLeftColor: selected ? 'var(--accent-2)' : 'transparent',
          background: selected ? 'color-mix(in srgb, var(--accent-2) 12%, transparent)' : undefined,
          opacity: future ? 0.3 : 1,
        }}
        aria-current={selected ? 'step' : undefined}
        data-testid="event-row"
        onClick={() => learnActions.select(e.index)}
      >
        <span className="mono text-[0.72rem] text-faint">
          {String(e.index + 1).padStart(2, '0')}
        </span>
        <span
          className="mono text-[0.66rem] font-medium tracking-[0.08em] uppercase"
          style={{ color }}
        >
          {KIND_LABEL[e.kind]}
        </span>
        <span className="flex min-w-0 items-center gap-2 text-[0.88rem]">
          {e.thread !== null && (
            <span className="h-2 w-2 shrink-0" style={{ background: threadVar(e.thread) }} />
          )}
          <span
            className={e.kind === 'deadlock' ? 'font-medium' : undefined}
            style={e.kind === 'deadlock' || e.kind === 'completed' ? { color } : undefined}
          >
            {e.text}
          </span>
        </span>
        <span className="mono text-right text-[0.68rem] text-faint">
          {e.line !== null ? `L${e.line}` : ''}
        </span>
      </button>
    </li>
  );
}

function NavButton({
  label,
  kind,
  onClick,
}: {
  label: string;
  kind: 'first' | 'prev' | 'next' | 'last';
  onClick: () => void;
}) {
  return (
    <button className="btn btn-sm" onClick={onClick} data-testid={`nav-${kind}`} title={label}>
      {(kind === 'first' || kind === 'prev') && <TransportIcon kind={kind} />}
      {label}
      {(kind === 'next' || kind === 'last') && <TransportIcon kind={kind} />}
    </button>
  );
}
