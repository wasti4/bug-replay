import { lazy, Suspense } from 'react';
import { useApp } from '../store.ts';
import { ResourceView } from './ResourceView.tsx';

const Multiverse = lazy(() => import('./Multiverse.tsx').then((m) => ({ default: m.Multiverse })));

const TABS = [
  ['multiverse', 'Multiverse'],
  ['resources', 'Resources'],
] as const;

/** The big visual area: the state-space "multiverse" or the live resource view. */
export function Stage() {
  const stage = useApp((s) => s.stage);
  return (
    <section className="tile relative flex min-h-0 flex-col overflow-hidden" aria-label="Stage">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-1.5">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            className="tab"
            data-active={stage === id}
            data-testid={`stage-${id}`}
            onClick={() => useApp.setState({ stage: id })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid-paper min-h-0 flex-1">
        {stage === 'multiverse' ? (
          <Suspense fallback={<div className="p-6 text-sm text-muted">Loading the 3D view…</div>}>
            <Multiverse />
          </Suspense>
        ) : (
          <ResourceView />
        )}
      </div>
    </section>
  );
}
