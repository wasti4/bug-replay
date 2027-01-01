import type { StepKind } from '@bugreplay/engine';

/** Tiny 12x12 operation icons used on the timeline and in the event log. */
export function OpIcon({
  kind,
  size = 12,
}: {
  kind: StepKind | 'blocked' | 'done';
  size?: number;
}) {
  const p = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  let body;
  switch (kind) {
    case 'read':
      body = (
        <>
          <path {...p} d="M1 6s2-3.5 5-3.5S11 6 11 6 9 9.5 6 9.5 1 6 1 6z" />
          <circle cx="6" cy="6" r="1.5" fill="currentColor" />
        </>
      );
      break;
    case 'write':
      body = <path {...p} d="M2 10l1-3 5.5-5.5 2 2L5 9z M7.5 2.5l2 2" />;
      break;
    case 'wait':
      body = <path {...p} d="M6 1.5v6 M3.5 5L6 7.5 8.5 5 M2 10.5h8" />;
      break;
    case 'signal':
      body = <path {...p} d="M6 8.5v-6 M3.5 5L6 2.5 8.5 5 M2 10.5h8" />;
      break;
    case 'lock':
      body = (
        <>
          <rect {...p} x="2.5" y="5.5" width="7" height="5" rx="1" />
          <path {...p} d="M4 5.5V4a2 2 0 014 0v1.5" />
        </>
      );
      break;
    case 'unlock':
      body = (
        <>
          <rect {...p} x="2.5" y="5.5" width="7" height="5" rx="1" />
          <path {...p} d="M4 5.5V4a2 2 0 013.8-.8" />
        </>
      );
      break;
    case 'atomic':
      body = <path {...p} d="M4 1.5H2.5v9H4 M8 1.5h1.5v9H8 M6 4v4" />;
      break;
    case 'error':
      body = <path {...p} d="M3 3l6 6 M9 3L3 9" />;
      break;
    case 'blocked':
      body = (
        <>
          <circle {...p} cx="6" cy="6" r="4.5" />
          <path {...p} d="M2.8 9.2l6.4-6.4" />
        </>
      );
      break;
    case 'done':
      body = <path {...p} d="M2 6.5l2.5 2.5L10 3.5" />;
      break;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden>
      {body}
    </svg>
  );
}

/** Transport controls (SVG, so they never render as colour emoji). */
export function TransportIcon({
  kind,
}: {
  kind: 'first' | 'prev' | 'play' | 'pause' | 'next' | 'last';
}) {
  const f = { fill: 'currentColor' };
  const bar = (x: number) => <rect x={x} y="3" width="1.6" height="10" {...f} />;
  const body = {
    first: (
      <>
        {bar(3)}
        <path d="M13 3v10L6 8z" {...f} />
      </>
    ),
    prev: <path d="M11.5 3v10L4.5 8z" {...f} />,
    play: <path d="M4.5 3v10l7-5z" {...f} />,
    pause: (
      <>
        <rect x="4.5" y="3" width="2.4" height="10" {...f} />
        <rect x="9.1" y="3" width="2.4" height="10" {...f} />
      </>
    ),
    next: <path d="M4.5 3v10l7-5z" {...f} />,
    last: (
      <>
        <path d="M3 3v10l7-5z" {...f} />
        {bar(11.4)}
      </>
    ),
  }[kind];
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      {body}
    </svg>
  );
}
