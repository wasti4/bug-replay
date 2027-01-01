// The "multiverse": every explored state of the program as a live 3D (or 2D) graph.
import { NodeKind } from '@bugreplay/engine';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ForceGraph2D, { type ForceGraphMethods as Methods2D } from 'react-force-graph-2d';
import ForceGraph3D, { type ForceGraphMethods as Methods3D } from 'react-force-graph-3d';
import * as THREE from 'three';
import { cssColor } from '../lib/colors.ts';
import { useReducedMotion, useSize } from '../hooks/useSize.ts';
import { actions, graphData, STREAM_LIMIT, useApp, type GLink, type GNode } from '../store.ts';

const isBug = (k: number) =>
  k === NodeKind.deadlock ||
  k === NodeKind.assert ||
  k === NodeKind.runtime ||
  k === NodeKind.bound;
const idOf = (x: number | GNode) => (typeof x === 'object' ? x.id : x);

interface Palette {
  start: string;
  good: string;
  doomed: string;
  bug: string;
  neutral: string;
  path: string;
  current: string;
  link: string;
  bg: string;
}

function palette(): Palette {
  return {
    start: cssColor('--text'),
    good: cssColor('--ok'),
    doomed: cssColor('--danger'),
    bug: cssColor('--danger'),
    neutral: cssColor('--node-neutral'),
    path: cssColor('--text'),
    current: cssColor('--accent-2'),
    link: cssColor('--line-strong'),
    bg: 'rgba(0,0,0,0)',
  };
}

/** Linear blend of two #rrggbb colours (WebGL cannot use color-mix). */
function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
}

export function Multiverse() {
  const version = useApp((s) => s.graphVersion);
  const final = useApp((s) => s.graphFinal);
  const verified = useApp((s) => s.graphVerified);
  const graph3d = useApp((s) => s.graph3d);
  const busy = useApp((s) => s.busy);
  const progress = useApp((s) => s.progress);
  const hunt = useApp((s) => s.hunt);
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const theme = useApp((s) => s.theme);
  const presentation = useApp((s) => s.presentation);
  const reduced = useReducedMotion();
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const fg3 = useRef<Methods3D<GNode, GLink> | undefined>(undefined);
  const fg2 = useRef<Methods2D<GNode, GLink> | undefined>(undefined);
  const [revealed, setRevealed] = useState(0);
  const pal = useMemo(palette, [theme]);

  // Progressive reveal: the graph "grows" even when the worker is faster than the eye.
  useEffect(() => {
    if (reduced) {
      setRevealed(graphData.nodes.length);
      return;
    }
    const id = setInterval(() => {
      const total = graphData.nodes.length;
      setRevealed((r) =>
        r >= total ? total : Math.min(total, r + Math.max(3, Math.ceil(total / 22))),
      );
    }, 50);
    return () => clearInterval(id);
  }, [version, reduced]);

  // reset when a new graph starts
  useEffect(() => {
    if (graphData.nodes.length === 0) setRevealed(0);
  }, [version]);

  const data = useMemo(() => {
    const nodes = graphData.nodes.slice(0, revealed);
    const ids = new Set(nodes.map((n) => n.id));
    const links = graphData.links.filter((l) => ids.has(idOf(l.source)) && ids.has(idOf(l.target)));
    return { nodes, links };
  }, [revealed, version]); // eslint-disable-line react-hooks/exhaustive-deps

  // the counterexample / current trace as a path through the multiverse
  const onPath = useMemo(() => {
    const ids =
      view?.ann && hunt && view.source === hunt.source ? view.ann.ids.filter((x) => x >= 0) : [];
    return {
      nodes: new Set(ids),
      edges: new Set(ids.slice(1).map((id, i) => `${ids[i]}>${id}`)),
      list: ids,
    };
  }, [view, hunt]);
  const ponrId =
    view?.ann && view.ann.pointOfNoReturn !== null ? view.ann.ids[view.ann.pointOfNoReturn] : -1;
  const currentId = view?.ann ? (view.ann.ids[cursor] ?? -1) : -1;

  const nodeColor = (n: GNode) => {
    if (verified) return pal.good;
    if (n.id === currentId) return pal.current;
    if (isBug(n.kind)) return pal.bug;
    if (onPath.nodes.has(n.id)) return n.doomed ? pal.doomed : pal.path;
    if (n.id === 0) return pal.start;
    if (n.kind === NodeKind.good) return pal.good;
    if (n.doomed) return pal.doomed;
    // tint by the chance to fail under a random scheduler: grey (safe) -> red (risky)
    if (n.survival !== undefined) return mix(pal.neutral, pal.doomed, (1 - n.survival) * 0.75);
    return pal.neutral;
  };
  const nodeVal = (n: GNode) =>
    n.id === ponrId
      ? 7
      : n.id === currentId
        ? 6
        : isBug(n.kind)
          ? 4
          : onPath.nodes.has(n.id)
            ? 2.5
            : n.id === 0
              ? 4
              : 1;
  const linkOnPath = (l: GLink) => onPath.edges.has(`${idOf(l.source)}>${idOf(l.target)}`);

  // pulsing halos for bug states and the point of no return (3D)
  const pulses = useRef(new Map<number, THREE.Mesh>());
  useEffect(() => {
    if (!graph3d || reduced) return;
    let raf = 0;
    const loop = (t: number) => {
      const s = 1 + 0.35 * Math.sin(t / 220);
      for (const m of pulses.current.values()) m.scale.setScalar(s);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [graph3d, reduced]);

  const threeObject = (n: GNode) => {
    if (!(isBug(n.kind) || n.id === ponrId) || verified) {
      pulses.current.delete(n.id);
      return undefined as unknown as THREE.Object3D;
    }
    const group = new THREE.Group();
    const r = n.id === ponrId ? 6 : 3.6;
    group.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.55, 16, 12),
        new THREE.MeshLambertMaterial({ color: pal.bug }),
      ),
    );
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(r, 16, 12),
      new THREE.MeshBasicMaterial({ color: pal.bug, transparent: true, opacity: 0.22 }),
    );
    group.add(halo);
    pulses.current.set(n.id, halo);
    return group;
  };

  // brighter lighting so the state "planets" glow on the dark background
  useEffect(() => {
    if (!graph3d) return;
    const id = setTimeout(() => {
      const scene = fg3.current?.scene();
      // telephoto lens: a narrow field of view (zoomToFit backs the camera off to match)
      // keeps near states from ballooning in perspective
      const cam = fg3.current?.camera() as THREE.PerspectiveCamera | undefined;
      if (cam && cam.fov !== 16) {
        cam.fov = 16;
        cam.updateProjectionMatrix();
      }
      // until the first zoomToFit the camera sits on the z axis at the library's auto
      // distance (tuned for a 75° lens); back it off by the same factor as the lens change
      if (cam && cam.position.x === 0 && cam.position.y === 0)
        cam.position.z = Math.cbrt(Math.max(1, graphData.nodes.length)) * 170 * 3.6;
      if (scene && !scene.getObjectByName('br-ambient')) {
        const light = new THREE.AmbientLight(0xffffff, 1.6);
        light.name = 'br-ambient';
        scene.add(light);
      }
    }, 50);
    return () => clearTimeout(id);
  }, [graph3d, revealed]);

  // frame the whole graph once it is fully revealed, and whenever the canvas is resized;
  // the layout keeps spreading for a few seconds, so refit a few times while it settles
  const fullyRevealed = revealed > 0 && revealed >= graphData.nodes.length;
  useEffect(() => {
    if (!fullyRevealed || graphData.nodes.length >= 400) return;
    const ids = [900, 2500, 5000].map((ms) =>
      setTimeout(() => {
        if (graph3d) fg3.current?.zoomToFit(reduced ? 0 : 600, 6);
        else fg2.current?.zoomToFit(reduced ? 0 : 600, 40);
      }, ms),
    );
    return () => ids.forEach(clearTimeout);
  }, [fullyRevealed, graph3d, reduced, size.width, size.height, version, theme]);

  // camera follows the scrubber
  useEffect(() => {
    if (currentId < 0) return;
    const n = graphData.byId.get(currentId);
    if (!n || n.x === undefined) return;
    // small graphs stay fully in view (the current state is highlighted); big ones follow the scrubber
    if (graphData.nodes.length < 400) return;
    if (graph3d && fg3.current) {
      const look = { x: n.x ?? 0, y: n.y ?? 0, z: n.z ?? 0 };
      fg3.current.cameraPosition(
        { x: look.x, y: look.y, z: look.z + 4500 },
        look,
        reduced ? 0 : 700,
      );
    } else if (!graph3d && fg2.current) {
      fg2.current.centerAt(n.x, n.y, reduced ? 0 : 600);
    }
  }, [currentId, graph3d, reduced]);

  const total = hunt?.stats.states ?? progress?.states ?? 0;
  const sampled = total > STREAM_LIMIT;
  const common = {
    width: size.width,
    height: size.height,
    graphData: data,
    backgroundColor: pal.bg,
    nodeId: 'id',
    nodeLabel: (n: GNode) =>
      `state #${n.id} · depth ${n.depth}${n.kind === NodeKind.good ? ' · good end' : isBug(n.kind) ? ' · BUG' : n.doomed ? ' · doomed' : ''}${n.survival !== undefined ? ` · ${Math.round(n.survival * 100)}% survive` : ''}`,
    nodeColor,
    nodeVal,
    nodeRelSize: graph3d ? (presentation ? 8 : 7) : presentation ? 5 : 4.2,
    linkColor: (l: GLink) => (verified ? pal.good : linkOnPath(l) ? pal.path : pal.link),
    linkWidth: (l: GLink) => (linkOnPath(l) ? 1.8 : 0),
    linkDirectionalParticles: (l: GLink) => (linkOnPath(l) && !reduced ? 3 : 0),
    linkDirectionalParticleWidth: presentation ? 3.4 : 2.6,
    linkDirectionalParticleSpeed: 0.012,
    linkDirectionalParticleColor: () => pal.path,
    dagMode: 'lr' as const,
    dagLevelDistance: 30,
    onDagError: () => undefined,
    cooldownTicks: 120,
    onEngineStop: () => {
      if (graph3d) fg3.current?.zoomToFit(reduced ? 0 : 500, 6);
      else fg2.current?.zoomToFit(reduced ? 0 : 500, 30);
    },
    onNodeClick: (n: GNode) => void actions.openNode(n.id),
    enableNodeDrag: false,
  };

  return (
    <div
      ref={wrapRef}
      className={`relative h-full w-full ${verified ? 'verified-glow' : ''}`}
      data-testid="multiverse"
      data-revealed={revealed}
      data-total={graphData.nodes.length}
      data-links={data.links.length}
    >
      {size.width > 0 &&
        data.nodes.length > 0 &&
        (graph3d ? (
          <ForceGraph3D<GNode, GLink>
            ref={fg3}
            {...common}
            linkOpacity={0.7}
            nodeOpacity={0.95}
            nodeResolution={10}
            nodeThreeObject={threeObject}
            showNavInfo={false}
          />
        ) : (
          <ForceGraph2D<GNode, GLink>
            ref={fg2}
            {...common}
            autoPauseRedraw={false}
            nodeCanvasObjectMode={(n: GNode) =>
              ((isBug(n.kind) || n.id === ponrId) && !verified ? 'after' : undefined) as 'after'
            }
            nodeCanvasObject={(n: GNode, ctx: CanvasRenderingContext2D) => {
              const base = Math.sqrt(nodeVal(n)) * 3;
              const t = reduced ? 0 : Math.sin(Date.now() / 220);
              ctx.beginPath();
              ctx.arc(n.x ?? 0, n.y ?? 0, base * (1.6 + 0.4 * t), 0, 2 * Math.PI);
              ctx.strokeStyle = pal.bug;
              ctx.globalAlpha = 0.55 - 0.25 * t;
              ctx.lineWidth = 1.5;
              ctx.stroke();
              ctx.globalAlpha = 1;
            }}
          />
        ))}
      {data.nodes.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center text-muted">
          <div className="display text-3xl text-text italic">The multiverse is empty.</div>
          <div className="max-w-sm text-sm">
            Press <span className="kbd">H</span> to <b className="text-text">Hunt</b>: every
            possible ordering of the threads becomes a branch of this graph of states.
          </div>
        </div>
      )}
      {/* live counters */}
      <div
        className="pointer-events-none absolute top-3 right-4 text-right"
        data-testid="multiverse-counters"
      >
        <AnimatePresence>
          {(busy === 'hunt' || busy === 'verify' || total > 0) && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div
                className="display text-[2.4rem] leading-none"
                style={{ color: verified ? 'var(--ok)' : 'var(--text)' }}
              >
                {(progress?.states ?? total).toLocaleString('en-US')}{' '}
                <span className="font-sans text-xs text-muted">states</span>
              </div>
              <div className="mono mt-1 text-[0.68rem] text-muted tabular-nums">
                {(progress?.transitions ?? 0).toLocaleString('en-US')} transitions · depth{' '}
                {progress?.depth ?? 0}
              </div>
              {final && sampled && (
                <div className="text-[0.66rem] text-faint">
                  showing the first {STREAM_LIMIT.toLocaleString('en-US')} states + the
                  counterexample path
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {/* legend + 3D/2D */}
      <div className="absolute bottom-2 left-3 flex flex-wrap items-center gap-3 text-[0.68rem] text-muted">
        {[
          ['start', pal.start],
          ['finishes OK', pal.good],
          ['doomed', pal.doomed],
          ['bug', pal.bug],
          ['counterexample', pal.path],
        ].map(([l, c]) => (
          <span key={l} className="flex items-center gap-1">
            <span className="h-2 w-2" style={{ background: c }} />
            {l}
          </span>
        ))}
      </div>
      <div className="absolute right-3 bottom-2 flex gap-1">
        <button
          className="btn btn-sm"
          onClick={() => useApp.setState({ graph3d: !graph3d })}
          data-testid="toggle-3d"
        >
          {graph3d ? '2D' : '3D'}
        </button>
      </div>
    </div>
  );
}
