// The example gallery (files live in /examples at the repo root).
const files = import.meta.glob('../../../../examples/*.thr', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function file(name: string): string {
  const key = Object.keys(files).find((k) => k.endsWith('/' + name));
  return key ? files[key].replace(/\r\n/g, '\n') : `// missing example ${name}\n`;
}

export interface Example {
  id: string;
  title: string;
  bug: string;
  buggy: string;
  fixed: string;
}

const meta: [string, string, string][] = [
  ['philosophers', 'Dining philosophers', 'deadlock'],
  ['bank-transfer', 'Bank transfer', 'deadlock'],
  ['producer-consumer', 'Producer–consumer', 'deadlock'],
  ['lost-update', 'Lost update', 'race + assert'],
  ['check-then-act', 'Check-then-act', 'race + assert'],
  ['lost-wakeup', 'Lost wakeup', 'deadlock'],
  ['philosophers5', 'Philosophers ×5 (big)', 'deadlock'],
];

export const EXAMPLES: Example[] = meta.map(([id, title, bug]) => ({
  id,
  title,
  bug,
  buggy: file(`${id}-buggy.thr`),
  fixed: file(`${id}-fixed.thr`),
}));

export const DEFAULT_EXAMPLE = EXAMPLES[0];

const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();

/** Finds the example whose buggy version is exactly this source (for reference fixes). */
export function exampleForSource(source: string): Example | null {
  return EXAMPLES.find((e) => norm(e.buggy) === norm(source)) ?? null;
}
