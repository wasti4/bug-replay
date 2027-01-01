import cytoscape from 'cytoscape';
import { useEffect, useRef } from 'react';
import type { WaitForGraph as Wfg } from '@bugreplay/engine';
import { cssColor, threadColor } from '../lib/colors.ts';
import { useApp } from '../store.ts';

/** Wait-for / resource-allocation graph (Cytoscape) with the deadlock cycle highlighted. */
export function WaitForGraph({ graph }: { graph: Wfg }) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = useApp((s) => s.theme);

  useEffect(() => {
    if (!ref.current) return;
    const inCycle = new Set(graph.cycle);
    const cycEdge = (a: string, b: string) => {
      const i = graph.cycle.indexOf(a);
      return i >= 0 && graph.cycle[(i + 1) % graph.cycle.length] === b;
    };
    // lay the circular wait out as a ring, in cycle order
    const order = (id: string) =>
      graph.cycle.includes(id)
        ? graph.cycle.indexOf(id)
        : graph.cycle.length + graph.nodes.findIndex((n) => n.id === id);
    const danger = cssColor('--danger');
    const text = cssColor('--text');
    const muted = cssColor('--muted');
    const panel = cssColor('--panel-solid');
    const cy = cytoscape({
      container: ref.current,
      userZoomingEnabled: false,
      userPanningEnabled: false,
      boxSelectionEnabled: false,
      autoungrabify: true,
      elements: [
        ...[...graph.nodes]
          .sort((x, y) => order(x.id) - order(y.id))
          .map((n) => ({
            data: {
              id: n.id,
              label: n.label,
              color: n.kind === 'thread' ? threadColor(n.thread ?? 0) : muted,
              cyc: inCycle.has(n.id) ? 1 : 0,
            },
            classes: n.kind,
          })),
        ...graph.edges.map((e, i) => ({
          data: {
            id: `e${i}`,
            source: e.from,
            target: e.to,
            label:
              e.kind === 'waits'
                ? 'waits'
                : e.kind === 'holds'
                  ? e.heuristic
                    ? 'holds*'
                    : 'holds'
                  : 'may signal*',
            cyc: cycEdge(e.from, e.to) ? 1 : 0,
          },
          classes: e.kind,
        })),
      ],
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            color: text,
            'font-size': 10,
            'font-family': 'IBM Plex Mono, monospace',
            'text-valign': 'bottom',
            'text-margin-y': 4,
            'background-color': panel,
            'border-width': 1.5,
            'border-color': 'data(color)',
            width: 22,
            height: 22,
          },
        },
        { selector: 'node.resource', style: { shape: 'rectangle', width: 16, height: 16 } },
        { selector: 'node[cyc = 1]', style: { 'border-color': danger, 'border-width': 2 } },
        {
          selector: 'edge',
          style: {
            width: 1.1,
            'curve-style': 'bezier',
            'target-arrow-shape': 'triangle',
            'line-color': muted,
            'target-arrow-color': muted,
            'font-size': 8,
            color: muted,
            'text-rotation': 'autorotate',
            'text-margin-y': -6,
          },
        },
        { selector: 'edge.may-signal', style: { 'line-style': 'dashed' } },
        { selector: 'edge.holds[label = "holds*"]', style: { 'line-style': 'dotted' } },
        {
          selector: 'edge[cyc = 1]',
          style: { 'line-color': danger, 'target-arrow-color': danger, width: 1.8, color: danger },
        },
      ],
      layout: { name: 'circle', padding: 18, avoidOverlap: true },
    });
    return () => cy.destroy();
  }, [graph, theme]);

  return (
    <div>
      <div ref={ref} className="h-[190px] w-full" data-testid="wait-for-graph" />
      <div className="mt-1 text-[0.65rem] text-faint">
        {graph.cycle.length ? (
          <span className="font-semibold text-danger">Circular wait detected. </span>
        ) : null}
        → thread waits for resource · resource → holder (dotted = heuristic: semaphores have no
        owner) · dashed = may signal
      </div>
    </div>
  );
}
