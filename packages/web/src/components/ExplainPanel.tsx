import { DiffEditor, type MonacoDiffEditor } from '@monaco-editor/react';
import type { Lang } from '@bugreplay/engine';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useEffect, useRef } from 'react';
import { actions, useApp } from '../store.ts';

const LANGS: [Lang, string][] = [
  ['en', 'English'],
  ['ru', 'Русский'],
  ['zh', '中文'],
];

/** Turns "step 7" / "шаг 7" / "第 7 步" into buttons that move the timeline. */
function Linkify({ text }: { text: string }) {
  const parts = text.split(/((?:step|steps|шаг|шаге|шага)\s+\d+|第\s*\d+\s*步)/gi);
  return (
    <>
      {parts.map((part, i) => {
        const m = /(\d+)/.exec(part);
        if (i % 2 === 1 && m)
          return (
            <button
              key={i}
              className="font-semibold text-accent underline decoration-dotted underline-offset-2"
              onClick={() => actions.setCursor(Number(m[1]))}
            >
              {part}
            </button>
          );
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

export function ExplainPanel() {
  const view = useApp((s) => s.view);
  const ex = useApp((s) => s.explain);
  const lang = useApp((s) => s.lang);
  const verify = useApp((s) => s.verify);
  const hunt = useApp((s) => s.hunt);
  const busy = useApp((s) => s.busy);
  const source = useApp((s) => s.source);
  const showDiff = useApp((s) => s.showDiff);

  if (!view?.report) {
    return (
      <div className="p-4 text-sm text-muted">
        When a bug is on the timeline (press <b className="text-accent">Hunt</b>), its explanation
        appears here: what happened, why, and a fix that Bug Replay verifies exhaustively.
      </div>
    );
  }
  const d = ex.data;
  const patched = d?.fix?.patched_code ?? '';
  const others =
    hunt && hunt.source === source
      ? hunt.findings.map((f, i) => ({ f, i })).filter(({ i }) => i !== hunt.primary)
      : [];

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="explain">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1">
        <span
          className="chip"
          style={{ color: ex.mode === 'ai' ? 'var(--accent-2)' : 'var(--warn)' }}
          data-testid="explain-mode"
        >
          <span className="h-1.5 w-1.5 bg-current" />
          {ex.mode === 'ai'
            ? `AI${ex.model ? ` · ${ex.model}` : ''}`
            : ex.mode === 'template'
              ? 'Template explanation (no AI)'
              : '…'}
        </span>
        {ex.note && <span className="truncate text-[0.7rem] text-faint">{ex.note}</span>}
        <div className="ml-auto flex items-center gap-1">
          {LANGS.map(([l, name]) => (
            <button
              key={l}
              className="tab"
              data-active={lang === l}
              onClick={() => actions.setLang(l)}
            >
              {name}
            </button>
          ))}
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => void actions.explain()}
            disabled={ex.status === 'streaming'}
            title="Ask again"
          >
            Regenerate
          </button>
        </div>
      </div>
      <div className="scroll-thin grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] gap-4 overflow-y-auto px-4 py-3">
        <div className="min-w-0 space-y-2">
          {!d && ex.status === 'streaming' && (
            <div className="animate-pulse text-sm text-muted">
              Asking the AI to explain the trace…
            </div>
          )}
          {d?.summary && (
            <p className="display text-[1.4rem] leading-[1.15]" data-testid="explain-summary">
              <Linkify text={d.summary} />
              {ex.status === 'streaming' && !d.story && <Caret />}
            </p>
          )}
          {d?.story && d.story.length > 0 && (
            <ol className="space-y-1">
              {d.story.map((s, i) =>
                s ? (
                  <motion.li
                    key={i}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.2 }}
                    className="flex gap-2 text-sm leading-snug"
                  >
                    {typeof s.step === 'number' && (
                      <button
                        className="mono h-fit shrink-0 rounded-[2px] border border-line-strong px-1.5 text-[0.68rem] text-text hover:bg-panel-hi"
                        onClick={() => actions.setCursor(s.step)}
                      >
                        step {s.step}
                      </button>
                    )}
                    <span className="text-muted">
                      <Linkify text={s.text ?? ''} />
                    </span>
                  </motion.li>
                ) : null,
              )}
            </ol>
          )}
          {d?.root_cause && (
            <div className="border-l-2 border-danger py-0.5 pl-3 text-sm leading-snug">
              <div className="mb-1 flex">
                <span className="panel-title">Root cause</span>
              </div>
              <Linkify text={d.root_cause} />
              {ex.status === 'streaming' && !d.fix && <Caret />}
            </div>
          )}
          {others.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              Also found:
              {others.map(({ f, i }) => (
                <button
                  key={i}
                  className="chip text-warn"
                  onClick={() => actions.showFinding(i)}
                  title="Replay this finding"
                >
                  {f.kind}: {f.message}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <div className="panel-title">Suggested fix</div>
          {d?.fix?.explanation ? (
            <p className="text-sm leading-snug">
              <Linkify text={d.fix.explanation} />
            </p>
          ) : (
            <p className="text-sm text-faint">…</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <button
              className="btn btn-sm"
              disabled={!patched || ex.status === 'streaming'}
              onClick={() => useApp.setState({ showDiff: true })}
              data-testid="show-fix"
            >
              Show diff
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!patched || busy !== null || ex.status === 'streaming'}
              onClick={() => void actions.verifyFix()}
              data-testid="verify-fix"
            >
              Verify fix
            </button>
            <button
              className="btn btn-sm"
              disabled={!patched || ex.status === 'streaming'}
              onClick={actions.applyFix}
            >
              Apply fix
            </button>
          </div>
          <AnimatePresence mode="wait">
            {verify.status !== 'idle' && (
              <motion.div
                key={verify.status}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                data-testid="verify-result"
              >
                <VerifyResult />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <AnimatePresence>
        {showDiff && patched && <FixDiff original={view.source} patched={patched} />}
      </AnimatePresence>
    </div>
  );
}

function Caret() {
  return <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" />;
}

function VerifyResult() {
  const v = useApp((s) => s.verify);
  const busy = useApp((s) => s.busy);
  const progress = useApp((s) => s.progress);
  switch (v.status) {
    case 'running':
      return (
        <div className="text-sm text-muted">
          Model-checking the fix…{' '}
          {busy === 'verify' ? `${(progress?.states ?? 0).toLocaleString('en-US')} states` : ''}
        </div>
      );
    case 'verified':
      return (
        <div
          className="rounded-[3px] border px-3 py-2 text-sm font-medium"
          style={{ borderColor: 'var(--ok)', color: 'var(--ok)', background: 'var(--ok-soft)' }}
        >
          ✔ Verified: no deadlock, race or assertion failure in all{' '}
          {v.states.toLocaleString('en-US')} reachable states.
        </div>
      );
    case 'bounded':
      return (
        <div
          className="rounded-[3px] border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
        >
          No bug found within the budget ({v.states.toLocaleString('en-US')} states explored) — not
          a full proof.
        </div>
      );
    case 'failed':
      return (
        <div
          className="rounded-[3px] border px-3 py-2 text-sm"
          style={{
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
            background: 'var(--danger-soft)',
          }}
        >
          ✘ The fix is wrong — {v.finding?.message}.{' '}
          <button
            className="btn btn-sm btn-danger mt-1"
            onClick={actions.replayVerifyCounterexample}
          >
            Replay the counterexample
          </button>
        </div>
      );
    case 'error':
      return <div className="text-sm text-danger">{v.message}</div>;
    default:
      return null;
  }
}

function FixDiff({ original, patched }: { original: string; patched: string }) {
  const theme = useApp((s) => s.theme);
  const diffEditor = useRef<MonacoDiffEditor | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && useApp.setState({ showDiff: false });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // Detach the two private preview models before the React wrapper disposes the widget.
      const editor = diffEditor.current;
      diffEditor.current = null;
      const models = editor?.getModel();
      if (editor && models) {
        editor.setModel(null);
        models.original.dispose();
        models.modified.dispose();
      }
    };
  }, []);
  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={() => useApp.setState({ showDiff: false })}
    >
      <motion.div
        className="sheet flex h-[80vh] w-[min(1200px,95vw)] flex-col overflow-hidden"
        style={{ background: 'var(--panel-solid)' }}
        initial={{ scale: 0.96, y: 10 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.96 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
        data-testid="diff"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <span className="panel-title">Original</span>
          <span className="flex-1 text-center text-sm font-semibold">Suggested fix</span>
          <span className="panel-title">Patched</span>
          <button
            className="btn btn-sm btn-primary ml-4"
            onClick={() => {
              useApp.setState({ showDiff: false });
              void actions.verifyFix();
            }}
          >
            Verify fix
          </button>
          <button className="btn btn-sm" onClick={actions.applyFix}>
            Apply
          </button>
          <button
            className="btn btn-sm"
            onClick={() => useApp.setState({ showDiff: false })}
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <DiffEditor
            onMount={(editor) => {
              diffEditor.current = editor;
            }}
            original={original}
            modified={patched}
            language="thr"
            theme={theme === 'dark' ? 'br-dark' : 'br-light'}
            options={{
              readOnly: true,
              renderSideBySide: true,
              minimap: { enabled: false },
              fontFamily: "'IBM Plex Mono', monospace",
              fontSize: 13,
              automaticLayout: true,
            }}
          />
        </div>
      </motion.div>
    </motion.div>
  );
}
