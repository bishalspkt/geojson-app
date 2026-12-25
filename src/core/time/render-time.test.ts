import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataLayer } from '@/types';
import { formatInstant } from './format';
import { displayTimeZone } from './render-time';

const layer = (values: unknown[], more: Partial<DataLayer> = {}): DataLayer => ({
  id: 'L1',
  name: 'L1',
  origin: 'upload',
  visible: true,
  temporal: { startField: 'date' },
  featureSeq: values.length,
  features: values.map((date, i) => ({
    type: 'Feature',
    id: `L1/${i}`,
    geometry: { type: 'Point', coordinates: [0, 0] },
    properties: { _fid: `L1/${i}`, date },
  })),
  ...more,
});

describe('displayTimeZone', () => {
  const days = layer(['2024-01-15', '2024-03-15', null]);
  const instants = layer(['2024-01-15T10:00:00Z', '2024-03-15']);

  it('shows dates without a time of day in UTC, where they are parsed', () => {
    expect(displayTimeZone([days], null)).toBe('UTC');
    expect(displayTimeZone([layer(['2020', 2021, '2021-06'])], null)).toBe('UTC');
  });

  it("keeps the viewer's zone as soon as a visible layer has real instants", () => {
    expect(displayTimeZone([instants], null)).toBeNull();
    expect(displayTimeZone([days, instants], null)).toBeNull();
    expect(displayTimeZone([days, { ...instants, visible: false }], null)).toBe('UTC');
    expect(displayTimeZone([layer([1_727_500_000_000])], null)).toBeNull();
    expect(displayTimeZone([days, { ...layer(['x']), temporal: undefined }], null)).toBe('UTC');
  });

  it('keeps a zone a story or the SDK set, and says nothing without timed data', () => {
    expect(displayTimeZone([days], 'Asia/Kathmandu')).toBe('Asia/Kathmandu');
    expect(displayTimeZone([], null)).toBeNull();
    expect(displayTimeZone([layer([null])], null)).toBeNull();
  });

  describe('west of UTC', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('labels a date as that date', () => {
      vi.stubEnv('TZ', 'America/New_York');
      const t = Date.UTC(2024, 0, 15);
      expect(formatInstant(t, 'day', null)).toBe('14 Jan 2024'); // what the viewer's zone would say
      expect(formatInstant(t, 'day', displayTimeZone([days], null))).toBe('15 Jan 2024');
    });
  });
});
