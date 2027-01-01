import { AnimatePresence, motion } from 'motion/react';
import { actions, useApp } from '../store.ts';
import { Logo } from './TopBar.tsx';

/** Freeze-frame badge shown when Hunt finds a bug / a fix is verified. */
export function BugBadge() {
  const badge = useApp((s) => s.badge);
  return (
    <AnimatePresence>
      {badge && (
        <motion.div
          key={badge.title}
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          <motion.div
            className="absolute inset-0"
            initial={{ opacity: 0.9 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            style={{ background: `color-mix(in srgb, var(--${badge.tone}) 14%, transparent)` }}
          />
          <motion.div
            data-testid="badge"
            initial={{ scale: 1.06, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.98, opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="sheet min-w-[340px] px-9 pt-5 pb-6 text-left"
            style={{ borderTop: `3px solid var(--${badge.tone})` }}
          >
            <div className="panel-title">Result</div>
            <div
              className="mono mt-2 text-[1.9rem] leading-none font-semibold tracking-[0.12em]"
              style={{ color: `var(--${badge.tone})` }}
            >
              {badge.title}
            </div>
            <div className="mono mt-3 text-[0.8rem] text-muted">{badge.sub}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toast() {
  const toast = useApp((s) => s.toast);
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast}
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="sheet mono fixed bottom-5 left-1/2 z-50 -translate-x-1/2 px-4 py-2 text-[0.78rem]"
        >
          {toast}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** First-visit splash with one big call to action. */
export function Splash() {
  const splash = useApp((s) => s.splash);
  return (
    <AnimatePresence>
      {splash && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'color-mix(in srgb, var(--bg) 82%, transparent)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          data-testid="splash"
        >
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.1, duration: 0.4, ease: 'easeOut' }}
            className="sheet w-[min(600px,92vw)] px-10 pt-8 pb-9 text-left"
          >
            <div className="flex items-center gap-3">
              <Logo size={30} />
              <span className="display text-[1.5rem] leading-none">
                Bug <em>Replay</em>
              </span>
            </div>
            <h1 className="display mt-7 text-[3.1rem] leading-[1.02] tracking-[-0.015em]">
              A time machine for <em>concurrency bugs.</em>
            </h1>
            <p className="mt-5 max-w-md text-[0.95rem] leading-relaxed text-muted">
              Run a program with threads and semaphores, let the model checker explore{' '}
              <b className="font-medium text-text">every</b> interleaving, travel back to the exact
              step where things went wrong — and have every AI fix checked exhaustively.
            </p>
            <ol className="mono mt-6 grid grid-cols-3 border-y border-line text-[0.66rem] text-muted uppercase">
              {['Hunt every schedule', 'Rewind to the bug', 'Prove the fix'].map((s, i) => (
                <li key={s} className="border-line py-2 pl-3 first:pl-0 [&+li]:border-l">
                  <span className="text-faint">0{i + 1}</span> {s}
                </li>
              ))}
            </ol>
            <button
              className="btn btn-primary mt-7 h-11 px-5 text-[0.92rem]"
              data-testid="splash-try"
              onClick={() => {
                actions.loadExample('philosophers');
                actions.dismissSplash();
                void actions.hunt();
              }}
            >
              Try: Dining Philosophers → Hunt
            </button>
            <div className="inline">
              <button
                className="ml-4 text-sm text-muted underline decoration-line-strong underline-offset-4 hover:text-text"
                onClick={actions.dismissSplash}
              >
                or explore on your own
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
