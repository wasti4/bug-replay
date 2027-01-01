import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import { actions, fmtMs, toast, useApp } from '../store.ts';

export function TopBar() {
  const busy = useApp((s) => s.busy);
  const progress = useApp((s) => s.progress);
  const theme = useApp((s) => s.theme);
  const presentation = useApp((s) => s.presentation);
  const program = useApp((s) => s.program);
  const aiAvailable = useApp((s) => s.aiAvailable);
  const aiModel = useApp((s) => s.aiModel);
  const disabled = busy !== null || !program;

  // R / S / H start Run, Stress and Hunt (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (t.closest('.monaco-editor') || ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName))
        return;
      const s = useApp.getState();
      if (s.busy !== null || !s.program) return;
      const k = e.key.toLowerCase();
      if (k === 'r') void actions.run();
      else if (k === 's') void actions.stress();
      else if (k === 'h') void actions.hunt();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header className="tile flex h-12 items-center gap-2 px-3">
      <div className="mr-3 flex items-center gap-2.5">
        <Logo />
        <div className="flex items-baseline gap-2.5 leading-none">
          <span className="display text-[1.45rem]">
            Bug <em className="italic">Replay</em>
          </span>
          <span className="mono hidden text-[0.62rem] tracking-wide text-faint uppercase xl:inline">
            time machine for concurrency bugs
          </span>
        </div>
      </div>

      <div className="mx-1 h-5 w-px bg-line" />

      <button
        className="btn"
        data-testid="run"
        disabled={disabled}
        onClick={() => void actions.run()}
        title="Run once with a random scheduler (R)"
      >
        Run <span className="kbd">R</span>
      </button>
      <button
        className="btn"
        data-testid="stress"
        disabled={disabled}
        onClick={() => void actions.stress()}
        title="1000 random runs (S)"
      >
        Stress <span className="kbd">S</span>
      </button>
      <button
        className="btn btn-primary"
        data-testid="hunt"
        disabled={disabled}
        onClick={() => void actions.hunt()}
        title="Explore every possible interleaving (H)"
      >
        Hunt <span className="kbd">H</span>
      </button>

      <div className="mx-2 flex min-w-0 flex-1 items-center gap-3">
        <AnimatePresence>
          {busy && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex min-w-0 items-center gap-3"
              data-testid="progress"
            >
              <span className="relative h-[3px] w-24 overflow-hidden bg-line">
                <motion.span
                  className="absolute inset-y-0 w-1/3 bg-text"
                  animate={{ x: ['-100%', '300%'] }}
                  transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }}
                />
              </span>
              <span className="mono truncate text-[0.72rem] text-muted">
                {busy === 'hunt' || busy === 'verify'
                  ? `${busy === 'verify' ? 'verifying' : 'exploring'} · ${(progress?.states ?? 0).toLocaleString('en-US')} states · ${(progress?.transitions ?? 0).toLocaleString('en-US')} transitions · depth ${progress?.depth ?? 0} · ${fmtMs(progress?.elapsedMs ?? 0)}`
                  : busy === 'stress'
                    ? 'running 1000 random schedules…'
                    : busy === 'whatif'
                      ? 'branching the timeline…'
                      : 'running…'}
              </span>
              <button
                className="btn btn-sm btn-danger"
                data-testid="cancel"
                onClick={actions.cancel}
              >
                Cancel
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <span
        className="mono hidden items-center gap-1.5 text-[0.68rem] text-muted lg:inline-flex"
        title={
          aiAvailable
            ? `Explanations by ${aiModel}`
            : 'No OPENROUTER_API_KEY on the server: explanations are template-based'
        }
      >
        <span
          className="h-1.5 w-1.5"
          style={{ background: aiAvailable ? 'var(--ok)' : 'var(--faint)' }}
        />
        AI: {aiAvailable ? 'on' : 'template mode'}
      </span>
      <div className="mx-1 h-5 w-px bg-line" />
      <button
        className="btn btn-sm btn-ghost"
        data-testid="mode-learn"
        onClick={() => actions.setMode('learn')}
        title="Back to the simple deadlock debugger"
      >
        ← Simple mode
      </button>
      <button
        className="btn btn-sm btn-ghost"
        title="Copy a link that reproduces this program and trace"
        onClick={() => {
          const url = actions.shareLink();
          history.replaceState(null, '', url);
          if (!navigator.clipboard) return toast('Share link is in the address bar');
          void navigator.clipboard.writeText(url).then(
            () => toast('Share link copied to the clipboard'),
            () => toast('Share link is in the address bar'),
          );
        }}
      >
        Share
      </button>
      <button
        className="btn btn-sm btn-ghost"
        data-testid="presentation"
        aria-pressed={presentation}
        onClick={() => useApp.setState({ presentation: !presentation })}
        title="Presentation mode: bigger fonts"
        style={presentation ? { borderColor: 'var(--line-strong)' } : undefined}
      >
        Present
      </button>
      <button
        className="btn btn-sm btn-ghost w-7 justify-center px-0"
        aria-label="Toggle theme"
        onClick={() => actions.setTheme(theme === 'dark' ? 'light' : 'dark')}
        title="Dark / light theme"
      >
        <ThemeIcon dark={theme === 'dark'} />
      </button>
    </header>
  );
}

function ThemeIcon({ dark }: { dark: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d={dark ? 'M8 2a6 6 0 0 1 0 12z' : 'M8 2a6 6 0 0 0 0 12z'} fill="currentColor" />
    </svg>
  );
}

/** Mark: a clock face with a rewind arrow and a red hand — time travel for bugs. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="3"
        fill="none"
        stroke="var(--text)"
        strokeWidth="1.6"
      />
      <path
        d="M24 16a8 8 0 1 1-2.4-5.7"
        fill="none"
        stroke="var(--text)"
        strokeWidth="1.8"
        strokeLinecap="square"
      />
      <path d="M22.6 6.6v4.4h-4.4" fill="none" stroke="var(--text)" strokeWidth="1.8" />
      <path d="M16 11.5V16l-3 2" fill="none" stroke="var(--danger)" strokeWidth="1.8" />
    </svg>
  );
}
