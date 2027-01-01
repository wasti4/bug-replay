import Editor, { type OnMount } from '@monaco-editor/react';
import { isDone, nextPos } from '@bugreplay/engine';
import { useEffect, useRef } from 'react';
import { EXAMPLES } from '../lib/examples.ts';
import { monaco } from '../lib/monaco.ts';
import { actions, useApp } from '../store.ts';

type Ed = Parameters<OnMount>[0];

export function EditorPanel() {
  const source = useApp((s) => s.source);
  const errors = useApp((s) => s.errors);
  const exampleId = useApp((s) => s.exampleId);
  const theme = useApp((s) => s.theme);
  const presentation = useApp((s) => s.presentation);
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const maxLoop = useApp((s) => s.maxLoop);
  const edRef = useRef<Ed | null>(null);
  const decoRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const fixed = exampleId ? EXAMPLES.find((e) => e.id === exampleId)?.fixed === source : false;

  // compile errors -> markers
  useEffect(() => {
    const model = edRef.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      'thr',
      errors.map((e) => ({
        severity: monaco.MarkerSeverity.Error,
        message: e.message,
        startLineNumber: e.pos.line,
        startColumn: e.pos.col,
        endLineNumber: e.pos.endLine,
        endColumn: Math.max(e.pos.endCol, e.pos.col + 1),
      })),
    );
  }, [errors]);

  // replay: highlight each thread's next line in its colour, and the current step
  useEffect(() => {
    const ed = edRef.current;
    if (!ed) return;
    decoRef.current ??= ed.createDecorationsCollection();
    if (!view || view.source !== source) {
      decoRef.current.clear();
      return;
    }
    const p = view.program;
    const s = view.trace.states[cursor];
    const decos: monaco.editor.IModelDeltaDecoration[] = [];
    const byLine = new Map<number, number[]>();
    p.threads.forEach((_, t) => {
      if (isDone(p, s, t) || s.phase !== 'running') return;
      const pos = nextPos(p, s, t);
      if (pos) byLine.set(pos.line, [...(byLine.get(pos.line) ?? []), t]);
    });
    for (const [line, ts] of byLine) {
      const t = ts[0] % 8;
      decos.push({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: `thr-line thr-line-${t}`,
          glyphMarginClassName: `thr-glyph thr-glyph-${t}`,
          after: {
            content: `  ← ${ts.map((x) => p.threads[x].label).join(', ')}`,
            inlineClassName: `thr-after thr-after-${t}`,
          },
        },
      });
    }
    const cur = cursor > 0 ? view.trace.steps[cursor - 1] : null;
    if (cur) {
      decos.push({
        range: new monaco.Range(cur.pos.line, cur.pos.col, cur.pos.endLine, cur.pos.endCol),
        options: { inlineClassName: `thr-current thr-current-${cur.thread % 8}` },
      });
    }
    decoRef.current.set(decos);
    const focusLine = cur?.pos.line ?? [...byLine.keys()][0];
    if (focusLine)
      ed.revealLineInCenterIfOutsideViewport(focusLine, monaco.editor.ScrollType.Smooth);
  }, [view, cursor, source]);

  useEffect(() => {
    edRef.current?.updateOptions({ fontSize: presentation ? 17 : 13.5 });
  }, [presentation]);

  return (
    <section className="tile flex min-h-0 flex-col overflow-hidden" aria-label="Editor">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="panel-title">Program</span>
        <select
          aria-label="Examples"
          data-testid="examples"
          className="ml-1 min-w-0 flex-1 rounded-[3px] border border-line bg-panel px-1.5 py-0.5 text-[0.8rem] text-text"
          value={exampleId ?? ''}
          onChange={(e) => e.target.value && actions.loadExample(e.target.value)}
        >
          <option value="">Examples…</option>
          {EXAMPLES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title} — {e.bug}
            </option>
          ))}
        </select>
        {exampleId && (
          <button
            className="btn btn-sm"
            title="Switch between the buggy and the fixed version"
            onClick={() => actions.loadExample(exampleId, !fixed)}
          >
            {fixed ? 'fixed' : 'buggy'} ⇄
          </button>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <Editor
          language="thr"
          theme={theme === 'dark' ? 'br-dark' : 'br-light'}
          value={source}
          onChange={(v) =>
            actions.setSource(
              v ?? '',
              exampleId && EXAMPLES.some((e) => e.buggy === v || e.fixed === v) ? exampleId : null,
            )
          }
          onMount={(ed) => {
            edRef.current = ed;
            useApp.setState({ errors: [...useApp.getState().errors] });
          }}
          options={{
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: 13.5,
            fontLigatures: false,
            minimap: { enabled: false },
            glyphMargin: true,
            lineNumbersMinChars: 3,
            scrollBeyondLastLine: false,
            renderLineHighlight: 'none',
            padding: { top: 10 },
            automaticLayout: true,
            tabSize: 2,
          }}
        />
      </div>
      <div
        className="flex items-center gap-2 border-t border-line px-3 py-1.5 text-xs"
        data-testid="compile-status"
      >
        {errors.length ? (
          <span className="text-danger">
            ✘ line {errors[0].pos.line}: {errors[0].message}
          </span>
        ) : (
          <span className="text-muted">
            ✔ compiles · {useApp.getState().program?.threads.length ?? 0} threads
          </span>
        )}
        <label
          className="ml-auto flex items-center gap-1 text-faint"
          title="Maximum iterations of one while loop before it is reported as a possible livelock"
        >
          MAX_LOOP
          <input
            type="number"
            min={1}
            max={500}
            value={maxLoop}
            onChange={(e) =>
              actions.setMaxLoop(Math.max(1, Math.min(500, Number(e.target.value) || 1)))
            }
            className="mono w-12 rounded border border-line-strong bg-panel-solid px-1 text-text"
          />
        </label>
      </div>
    </section>
  );
}
