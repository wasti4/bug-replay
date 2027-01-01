import { useEffect } from 'react';
import { BottomPanel } from './components/BottomPanel.tsx';
import { EditorPanel } from './components/EditorPanel.tsx';
import { Inspector } from './components/Inspector.tsx';
import { BugBadge, Splash, Toast } from './components/Overlays.tsx';
import { Stage } from './components/Stage.tsx';
import { Timeline } from './components/Timeline.tsx';
import { TopBar } from './components/TopBar.tsx';
import { LearnApp } from './learn/LearnApp.tsx';
import { aiHealth } from './lib/explain.ts';
import { actions, useApp } from './store.ts';

export function App() {
  const theme = useApp((s) => s.theme);
  const presentation = useApp((s) => s.presentation);
  const mode = useApp((s) => s.mode);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.present = String(presentation);
  }, [theme, presentation]);

  useEffect(() => {
    actions.loadFromHash();
    void aiHealth().then((h) => useApp.setState({ aiAvailable: h.ai, aiModel: h.model }));
  }, []);

  if (mode === 'learn')
    return (
      <>
        <LearnApp />
        <Toast />
      </>
    );

  return (
    // one sheet split by 1px hairlines: the gaps show the --line body colour
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-px">
      <TopBar />
      <main className="grid min-h-0 grid-cols-[minmax(280px,24%)_minmax(0,1fr)_minmax(260px,22%)] gap-px">
        <EditorPanel />
        <div className="grid min-h-0 grid-rows-[minmax(0,1.15fr)_auto_minmax(150px,0.8fr)] gap-px">
          <Stage />
          <Timeline />
          <BottomPanel />
        </div>
        <Inspector />
      </main>
      <Splash />
      <BugBadge />
      <Toast />
    </div>
  );
}
