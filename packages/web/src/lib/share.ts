// Shareable links: the program and a schedule are encoded in the URL hash.
import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';

export interface SharedScenario {
  source: string;
  schedule: string | null;
  maxLoop?: number; // Earlier links did not include the execution bound.
}

export function encodeShare(s: SharedScenario): string {
  const parts = [`src=${compressToEncodedURIComponent(s.source)}`];
  if (s.schedule) parts.push(`s=${encodeURIComponent(s.schedule)}`);
  if (s.maxLoop !== undefined) parts.push('loop=' + s.maxLoop);
  return '#' + parts.join('&');
}

export function decodeShare(hash: string): SharedScenario | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const src = params.get('src');
  if (!src) return null;
  const source = decompressFromEncodedURIComponent(src);
  if (!source) return null;
  const result: SharedScenario = { source, schedule: params.get('s') };
  const bound = Number(params.get('loop'));
  if (Number.isInteger(bound) && bound >= 1 && bound <= 500) result.maxLoop = bound;
  return result;
}
