import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare } from '../src/lib/share.ts';

describe('share links', () => {
  it('round-trips source and schedule through the URL hash', () => {
    const s = {
      source: 'semaphore fork[3] = 1;\nthread P[3] { wait(fork[tid]); }',
      schedule: 'x_0*3.12',
    };
    const hash = encodeShare(s);
    expect(hash.startsWith('#src=')).toBe(true);
    expect(decodeShare(hash)).toEqual(s);
  });
  it('preserves a custom loop bound and ignores invalid bounds', () => {
    const link = encodeShare({ source: 'thread A {}', schedule: null, maxLoop: 2 });
    expect(decodeShare(link)?.maxLoop).toBe(2);
    for (const v of ['0', '501', '2.5', 'abc'])
      expect(decodeShare(link.replace('loop=2', 'loop=' + v))?.maxLoop).toBeUndefined();
  });
  it('ignores unrelated hashes', () => {
    expect(decodeShare('#foo=1')).toBeNull();
    expect(decodeShare('')).toBeNull();
  });
});
