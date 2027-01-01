// Live resource view: threads are circles, semaphores/locks are squares, and
// acquired units fly between them as tokens. Philosopher-like programs get a
// round table. On deadlock the circular wait lights up and the scene freezes.
import {
  blockedOn,
  formatValue,
  isDone,
  resourceSnapshot,
  waitForGraph,
  type Program,
  type Resource,
} from '@bugreplay/engine';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo } from 'react';
import { threadVar } from '../lib/colors.ts';
import { useApp } from '../store.ts';

const W = 1000;
const H = 600;
const CX = W / 2;
const CY = H / 2 + 8;

interface Pt {
  x: number;
  y: number;
}

/** A semaphore/lock array with one element per thread => philosophers' table. */
function roundTableArray(p: Program): string | null {
  const n = p.threads.length;
  const arr = [...p.sems, ...p.locks].filter((o) => o.size === n && n >= 3);
  return arr.length === 1 ? arr[0].name : null;
}

function layout(p: Program, res: Resource[]) {
  const n = p.threads.length;
  const threads: Pt[] = [];
  const resources = new Map<string, Pt>();
  const vars = new Map<string, Pt>();
  const nv = p.globals.length;
  const row = (i: number, m: number, y: number, margin = 140): Pt => ({
    x: m === 1 ? CX : margin + (i * (W - 2 * margin)) / (m - 1),
    y,
  });
  const table = roundTableArray(p);
  if (table) {
    const R = 215;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      threads.push({ x: CX + R * Math.cos(a) * 1.25, y: CY + R * Math.sin(a) });
    }
    let other = 0;
    const others = res.filter((r) => !r.name.startsWith(table + '['));
    for (const r of res) {
      const m = new RegExp(`^${table}\\[(\\d+)\\]$`).exec(r.name);
      if (m) {
        // fork i is shared by philosopher i (left fork) and philosopher i-1 (right fork)
        const i = Number(m[1]);
        const a = -Math.PI / 2 + (2 * Math.PI * (i - 0.5)) / n;
        resources.set(r.id, { x: CX + 120 * Math.cos(a) * 1.25, y: CY + 120 * Math.sin(a) });
      } else {
        resources.set(r.id, {
          x: 90 + (other++ * (W - 180)) / Math.max(1, others.length - 1 || 1),
          y: 40,
        });
      }
    }
    p.globals.forEach((g, i) => vars.set(g.name, row(i, nv, H - 30, 200)));
    return { threads, resources, vars, table: true };
  }
  // generic: threads along the top, resources along the bottom
  for (let i = 0; i < n; i++)
    threads.push({ x: n === 1 ? CX : 140 + (i * (W - 280)) / (n - 1), y: 120 });
  res.forEach((r, i) => resources.set(r.id, row(i, res.length, 450, 120)));
  p.globals.forEach((g, i) => vars.set(g.name, row(i, nv, res.length ? 300 : 360, 180)));
  return { threads, resources, vars, table: false };
}

const toward = (a: Pt, b: Pt, d: number): Pt => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: a.x + (dx / len) * d, y: a.y + (dy / len) * d };
};

export function ResourceView() {
  const view = useApp((s) => s.view);
  const cursor = useApp((s) => s.cursor);
  const program = useApp((s) => s.program);

  const scene = useMemo(() => {
    const p = view?.program ?? program;
    if (!p) return null;
    const states = view?.trace.states;
    const steps = view?.trace.steps ?? [];
    const i = view ? cursor : 0;
    const s = states ? states[i] : null;
    if (!s || !states) return { p, res: [], lay: layout(p, []), s: null, wf: null, step: null };
    const res = resourceSnapshot(p, states, steps, i);
    return {
      p,
      res,
      lay: layout(p, res),
      s,
      wf: waitForGraph(p, states, steps, i),
      step: i > 0 ? steps[i - 1] : null,
    };
  }, [view, cursor, program]);

  if (!scene || !scene.s) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        Run or Hunt to see threads grab and release resources.
      </div>
    );
  }
  const { p, res, lay, s, wf, step } = scene;
  const cycle = new Set(wf?.cycle ?? []);
  const deadlocked = view!.trace.outcome === 'deadlock' && cursor === view!.trace.steps.length;
  const inCycleEdge = (a: string, b: string) => {
    const c = wf?.cycle ?? [];
    const k = c.indexOf(a);
    return k >= 0 && c[(k + 1) % c.length] === b;
  };

  // fit the view box to the scene
  const pts = [...lay.threads, ...lay.resources.values(), ...lay.vars.values()];
  const minX = Math.min(...pts.map((q) => q.x)) - 110;
  const maxX = Math.max(...pts.map((q) => q.x)) + 110;
  const minY = Math.min(...pts.map((q) => q.y)) - 60;
  const maxY = Math.max(...pts.map((q) => q.y)) + 85;
  const viewBox = `${minX} ${minY} ${maxX - minX} ${maxY - minY}`;

  // tokens: one per available unit (at the resource) or per holder (at the thread)
  const tokens: { key: string; at: Pt; color: string }[] = [];
  for (const r of res) {
    const rp = lay.resources.get(r.id)!;
    r.holders.forEach((h, k) =>
      tokens.push({ key: `${r.id}#${k}`, at: toward(lay.threads[h], rp, 46), color: threadVar(h) }),
    );
    const free = r.kind === 'lock' ? r.value : Math.min(r.value, 6);
    for (let k = 0; k < free; k++)
      tokens.push({
        key: `${r.id}#${r.holders.length + k}`,
        at: { x: rp.x - 12 + (k % 3) * 12, y: rp.y - 30 - Math.floor(k / 3) * 11 },
        color: 'var(--accent)',
      });
  }

  return (
    <div className="relative h-full w-full" data-testid="resource-view">
      <svg viewBox={viewBox} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
        <defs>
          <radialGradient id="tableGrad">
            <stop offset="0%" stopColor="var(--panel-hi)" />
            <stop offset="100%" stopColor="transparent" />
          </radialGradient>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" fill="var(--muted)" />
          </marker>
          <marker
            id="arrowRed"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" fill="var(--danger)" />
          </marker>
          <radialGradient id="frostGrad">
            <stop offset="0%" stopColor="var(--danger)" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--danger)" stopOpacity="0.08" />
          </radialGradient>
          <filter id="glow">
            {/* flat look: no blur halo */}
            <feMerge>
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {deadlocked && <rect x={0} y={0} width={W} height={H} fill="url(#frostGrad)" />}
        {lay.table && (
          <>
            <ellipse
              cx={CX}
              cy={CY}
              rx={190}
              ry={150}
              fill="url(#tableGrad)"
              stroke="var(--line-strong)"
              strokeWidth={2}
            />
            <text
              x={CX}
              y={CY + 5}
              textAnchor="middle"
              fill="var(--faint)"
              fontSize={15}
              letterSpacing={3}
            >
              ROUND TABLE
            </text>
          </>
        )}

        {/* waiting arrows: thread -> resource */}
        {res.flatMap((r) =>
          r.waiters.map((w) => {
            const a = toward(lay.threads[w], lay.resources.get(r.id)!, 34);
            const b = toward(lay.resources.get(r.id)!, lay.threads[w], 26);
            const red = inCycleEdge(`t${w}`, r.id);
            return (
              <line
                key={`w${w}${r.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className="dash-flow"
                stroke={red ? 'var(--danger)' : 'var(--muted)'}
                strokeWidth={red ? 2.4 : 1.4}
                markerEnd={red ? 'url(#arrowRed)' : 'url(#arrow)'}
                filter={red ? 'url(#glow)' : undefined}
              />
            );
          }),
        )}
        {/* holding links: resource -> holder */}
        {res.flatMap((r) =>
          r.holders.map((h) => {
            const red = inCycleEdge(r.id, `t${h}`);
            const a = lay.resources.get(r.id)!;
            const b = lay.threads[h];
            return (
              <line
                key={`h${h}${r.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={red ? 'var(--danger)' : threadVar(h)}
                strokeOpacity={red ? 0.9 : 0.35}
                strokeWidth={red ? 2.4 : 1.4}
                strokeDasharray={r.holdersHeuristic ? '2 4' : undefined}
                filter={red ? 'url(#glow)' : undefined}
              />
            );
          }),
        )}
        {/* deadlock impulse running around the cycle */}
        {deadlocked && wf && wf.cycle.length > 1 && (
          <motion.polygon
            points={wf.cycle
              .map((id) =>
                id.startsWith('t') ? lay.threads[Number(id.slice(1))] : lay.resources.get(id)!,
              )
              .map((pt) => `${pt.x},${pt.y}`)
              .join(' ')}
            fill="none"
            stroke="var(--danger)"
            strokeWidth={3}
            strokeLinejoin="round"
            strokeDasharray="40 2000"
            initial={{ strokeDashoffset: 0 }}
            animate={{ strokeDashoffset: -2040 }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
            filter="url(#glow)"
            opacity={0.9}
          />
        )}

        {/* resources */}
        {res.map((r) => {
          const pt = lay.resources.get(r.id)!;
          const hot = cycle.has(r.id);
          return (
            <g
              key={r.id}
              transform={`translate(${pt.x},${pt.y})`}
              className={deadlocked && !hot ? 'frost' : ''}
            >
              <rect
                x={-20}
                y={-20}
                width={40}
                height={40}
                rx={7}
                fill="var(--panel-solid)"
                stroke={
                  hot ? 'var(--danger)' : r.value > 0 ? 'var(--accent)' : 'var(--line-strong)'
                }
                strokeWidth={hot ? 2.2 : 1.4}
              />
              <text
                y={6}
                textAnchor="middle"
                fontSize={17}
                fontWeight={700}
                fill={r.value > 0 ? 'var(--text)' : 'var(--danger)'}
                className="mono"
              >
                {r.kind === 'lock' ? (r.value ? '○' : '●') : r.value}
              </text>
              <text y={38} textAnchor="middle" fontSize={13} fill="var(--muted)" className="mono">
                {r.name}
              </text>
            </g>
          );
        })}

        {/* threads */}
        {p.threads.map((th, t) => {
          const pt = lay.threads[t];
          const done = isDone(p, s, t);
          const b = blockedOn(p, s, t);
          const active = step?.thread === t;
          const hot = cycle.has(`t${t}`);
          return (
            <g
              key={t}
              transform={`translate(${pt.x},${pt.y})`}
              opacity={done ? 0.45 : 1}
              className={deadlocked && !hot ? 'frost' : ''}
            >
              {active && (
                <motion.circle
                  key={`pulse${cursor}`}
                  r={30}
                  fill="none"
                  stroke={threadVar(t)}
                  initial={{ r: 30, opacity: 0.9 }}
                  animate={{ r: 52, opacity: 0 }}
                  transition={{ duration: 0.6 }}
                />
              )}
              <circle
                r={30}
                fill="var(--panel-solid)"
                stroke={hot ? 'var(--danger)' : threadVar(t)}
                strokeWidth={hot ? 2.6 : 1.8}
                filter={active ? 'url(#glow)' : undefined}
              />
              <text y={6} textAnchor="middle" fontSize={16} fontWeight={700} fill={threadVar(t)}>
                {th.group.slice(0, 1)}
                {p.threads.filter((x) => x.group === th.group).length > 1 ? th.tid : ''}
              </text>
              <text y={50} textAnchor="middle" fontSize={14} fill="var(--text)">
                {th.label}
              </text>
              <text
                y={67}
                textAnchor="middle"
                fontSize={12}
                fill={b ? 'var(--danger)' : 'var(--faint)'}
              >
                {done ? 'done' : b ? `waits for ${b.obj}` : 'ready'}
              </text>
            </g>
          );
        })}

        {/* shared variables: this step's reads (dashed, var -> thread) and writes (solid, thread -> var) */}
        {(step?.events ?? []).map((e, k) => {
          if ((e.k !== 'read' && e.k !== 'write') || e.t < 0) return null;
          const v = lay.vars.get(e.name);
          if (!v) return null;
          const th = lay.threads[e.t];
          const a = e.k === 'write' ? toward(th, v, 34) : toward(v, th, 26);
          const b = e.k === 'write' ? toward(v, th, 26) : toward(th, v, 34);
          return (
            <motion.line
              key={`acc${cursor}-${k}`}
              x1={a.x}
              y1={a.y}
              initial={{ x2: a.x, y2: a.y }}
              animate={{ x2: b.x, y2: b.y }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              stroke={threadVar(e.t)}
              strokeWidth={3}
              strokeDasharray={e.k === 'read' ? '6 4' : undefined}
              markerEnd="url(#arrow)"
              filter="url(#glow)"
            />
          );
        })}
        {p.globals.map((g) => {
          const pt = lay.vars.get(g.name)!;
          const vals = s.globals
            .slice(g.offset, g.offset + Math.max(g.size, 1))
            .map((v) => formatValue(v, g.type));
          const text = g.size ? `[${vals.join(', ')}]` : vals[0];
          const written = step?.events.some((e) => e.k === 'write' && e.name === g.name);
          const raced = view!.races.some((r) => r.loc === g.name || r.loc.startsWith(g.name + '['));
          const w = Math.max(64, text.length * 10 + 24);
          return (
            <g key={g.name} transform={`translate(${pt.x},${pt.y})`}>
              <motion.rect
                key={`${g.name}${cursor}`}
                x={-w / 2}
                y={-18}
                width={w}
                height={36}
                rx={18}
                fill="var(--panel-solid)"
                stroke={raced ? 'var(--warn)' : 'var(--accent-2)'}
                strokeWidth={2}
                initial={written ? { scale: 1.25 } : false}
                animate={{ scale: 1 }}
                transition={{ duration: 0.3 }}
              />
              <text
                y={6}
                textAnchor="middle"
                fontSize={16}
                fontWeight={700}
                fill={written ? 'var(--accent)' : 'var(--text)'}
                className="mono"
              >
                {text}
              </text>
              <text y={-25} textAnchor="middle" fontSize={13} fill="var(--muted)" className="mono">
                {g.name}
                {raced ? ' ⚡ race' : ''}
              </text>
            </g>
          );
        })}

        {/* flying tokens */}
        {tokens.map((tk) => (
          <motion.circle
            key={tk.key}
            r={5.5}
            fill={tk.color}
            initial={false}
            animate={{ cx: tk.at.x, cy: tk.at.y }}
            transition={{ type: 'spring', stiffness: 170, damping: 20 }}
          />
        ))}
      </svg>
      <AnimatePresence>
        {deadlocked && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mono absolute top-3 right-3 rounded-[2px] border px-3 py-1 text-[0.72rem] font-medium tracking-[0.08em]"
            style={{
              borderColor: 'var(--danger)',
              color: 'var(--danger)',
              background: 'var(--danger-soft)',
            }}
          >
            DEADLOCK — {wf?.cycle.length ? 'circular wait' : 'nobody will ever signal'}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="absolute right-3 bottom-2 max-w-[45%] text-right text-[0.66rem] text-faint">
        ● token = one unit of a semaphore / lock · dotted = heuristic holder
      </div>
    </div>
  );
}
