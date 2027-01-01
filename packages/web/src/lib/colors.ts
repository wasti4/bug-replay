// Thread colours: one neon colour per thread, identical in every panel.
export const threadVar = (t: number) => `var(--t${((t % 8) + 8) % 8})`;

/** Resolved colour (for canvas / WebGL renderers that cannot use CSS vars). */
export function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}
export const threadColor = (t: number) => cssColor(`--t${((t % 8) + 8) % 8}`);
