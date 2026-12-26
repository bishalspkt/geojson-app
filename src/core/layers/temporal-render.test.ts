import { describe, expect, it } from 'vitest';
import type { TimeExtent } from '@/types';
import { quantizeForFilter } from './temporal-render';

const at = (t: number, extent: TimeExtent) => quantizeForFilter({ t, window: null, extent });

describe('quantizeForFilter', () => {
  it('reaches the end of the timeline, so the last event shows', () => {
    expect(at(117_240, [0, 117_240])).toBe(117_240);
    const start = Date.UTC(2026, 7, 26, 2, 52, 10);
    for (let span = 1000; span < 5_000_000; span += 997) {
      expect(at(start + span, [start, start + span])).toBe(start + span);
    }
  });

  it('otherwise steps, never ahead of the playhead', () => {
    expect(at(1003, [0, 400_000])).toBe(1000);
    expect(at(0, [0, 400_000])).toBe(0);
  });
});
