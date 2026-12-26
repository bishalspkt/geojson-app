import { describe, expect, it } from 'vitest';
import type { Feature } from 'geojson';
import {
  detectTemporalConfig,
  featureInterval,
  imageryTimeParam,
  isActiveAt,
  layerTimeExtent,
  parseTime,
  partialTrack,
  resolveTimeTemplate,
  trackParts,
  unionExtents,
} from './temporal';
import { formatDateTime, formatDuration, formatInstant, granularityFor } from './format';

const pt = (props: Record<string, unknown>): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [85.3, 27.7] },
  properties: props,
});

const line = (coords: number[][], props: Record<string, unknown>): Feature => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: coords },
  properties: props,
});

describe('parseTime', () => {
  it('parses ISO dates, date-times, and space-separated date-times', () => {
    expect(parseTime('2024-09-28')).toBe(Date.UTC(2024, 8, 28));
    expect(parseTime('2024-09-28T06:15:00Z')).toBe(Date.UTC(2024, 8, 28, 6, 15));
    expect(parseTime('2024-09-28T12:00:00+05:45')).toBe(Date.UTC(2024, 8, 28, 6, 15));
    expect(parseTime('2024-09-28 06:15:00Z')).toBe(Date.UTC(2024, 8, 28, 6, 15));
  });

  it('parses years, year-months, epoch ms and epoch seconds', () => {
    expect(parseTime('2021')).toBe(Date.UTC(2021, 0, 1));
    expect(parseTime(2021)).toBe(Date.UTC(2021, 0, 1));
    expect(parseTime('2021-06')).toBe(Date.UTC(2021, 5, 1));
    expect(parseTime(1_727_500_000_000)).toBe(1_727_500_000_000);
    expect(parseTime(1_727_500_000)).toBe(1_727_500_000_000);
  });

  it('rejects implausible values', () => {
    expect(parseTime('12')).toBeNull();
    expect(parseTime('hello')).toBeNull();
    expect(parseTime('2021-13')).toBeNull();
    expect(parseTime(42)).toBeNull();
    expect(parseTime(NaN)).toBeNull();
    expect(parseTime(null)).toBeNull();
    expect(parseTime({})).toBeNull();
  });
});

describe('feature intervals and extents', () => {
  it('uses start/end fields, falling back to an instant', () => {
    const cfg = { startField: 'start', endField: 'end' };
    expect(featureInterval(pt({ start: '2024-01-01', end: '2024-01-03' }), cfg)).toEqual([
      Date.UTC(2024, 0, 1),
      Date.UTC(2024, 0, 3),
    ]);
    expect(featureInterval(pt({ start: '2024-01-01' }), cfg)).toEqual([
      Date.UTC(2024, 0, 1),
      Date.UTC(2024, 0, 1),
    ]);
    expect(featureInterval(pt({}), cfg)).toBeNull();
  });

  it('derives track intervals from coordTimes', () => {
    const f = line([[0, 0], [1, 0], [2, 0]], {
      coordTimes: ['2024-08-16T14:00:00Z', '2024-08-16T14:10:00Z', '2024-08-16T14:40:00Z'],
    });
    expect(featureInterval(f, { coordTimesField: 'coordTimes' })).toEqual([
      Date.UTC(2024, 7, 16, 14, 0),
      Date.UTC(2024, 7, 16, 14, 40),
    ]);
  });

  it('computes layer extents and unions', () => {
    const features = [pt({ t: '2020-01-01' }), pt({ t: '2022-06-01' }), pt({})];
    const extent = layerTimeExtent({ features, temporal: { startField: 't' } });
    expect(extent).toEqual([Date.UTC(2020, 0, 1), Date.UTC(2022, 5, 1)]);
    expect(layerTimeExtent({ features, temporal: undefined })).toBeNull();
    expect(unionExtents([null, [5, 10], [1, 7]])).toEqual([1, 10]);
    expect(unionExtents([null])).toBeNull();
  });

  it('isActiveAt handles cumulative and sliding windows', () => {
    expect(isActiveAt([10, 10], 5, null)).toBe(false);
    expect(isActiveAt([10, 10], 50, null)).toBe(true);
    expect(isActiveAt([10, 10], 50, 20)).toBe(false);
    expect(isActiveAt([10, 40], 50, 20)).toBe(true);
  });
});

describe('detectTemporalConfig', () => {
  it('finds common time properties case-insensitively', () => {
    const cfg = detectTemporalConfig([pt({ Date: '2024-09-27' }), pt({ Date: '2024-09-28' })]);
    expect(cfg).toEqual({ startField: 'Date' });
  });

  it('pairs start and end fields', () => {
    const cfg = detectTemporalConfig([
      pt({ start: '2024-01-01', end: '2024-02-01' }),
      pt({ start: '2024-03-01', end: '2024-04-01' }),
    ]);
    expect(cfg).toEqual({ startField: 'start', endField: 'end' });
  });

  it('detects coordTimes tracks', () => {
    const cfg = detectTemporalConfig([
      line([[0, 0], [1, 1]], { coordTimes: ['2024-01-01T00:00:00Z', '2024-01-01T01:00:00Z'] }),
    ]);
    expect(cfg).toEqual({ coordTimesField: 'coordTimes' });
  });

  it('ignores data without usable or varying time', () => {
    expect(detectTemporalConfig([pt({ name: 'a' }), pt({ name: 'b' })])).toBeUndefined();
    expect(detectTemporalConfig([pt({ date: '2024-01-01' }), pt({ date: '2024-01-01' })])).toBeUndefined();
    expect(detectTemporalConfig([pt({ time: 'n/a' }), pt({ time: 'soon' })])).toBeUndefined();
    expect(detectTemporalConfig([])).toBeUndefined();
  });
});

describe('epoch milliseconds around 1970', () => {
  const FEB_1971 = 34_905_600_000;
  const JAN_2020 = 1_577_836_800_000;
  const extentOf = (features: Feature[]) => layerTimeExtent({ features, temporal: detectTemporalConfig(features) });

  it('are not read as seconds when the field is clearly in milliseconds', () => {
    expect(extentOf([pt({ time: FEB_1971 }), pt({ time: JAN_2020 })])).toEqual([FEB_1971, JAN_2020]);
    expect(extentOf([pt({ time: FEB_1971 }), pt({ time: FEB_1971 + 1000 })])).toEqual([FEB_1971, FEB_1971 + 1000]);
  });

  it('count when they are too small to look like a time on their own', () => {
    const times = [-5000, 60_000, FEB_1971, FEB_1971 + 1, JAN_2020]; // the first two within a minute of the epoch
    expect(extentOf(times.map((time) => pt({ time })))).toEqual([-5000, JAN_2020]);
  });

  it('treat 0 and -1 as "no time", not as 1970', () => {
    const cfg = detectTemporalConfig([pt({ time: 0 }), ...Array.from({ length: 20 }, (_, i) => pt({ time: FEB_1971 + i }))]);
    expect(cfg).toEqual({ startField: 'time', epochMs: true });
    expect(featureInterval(pt({ time: 0 }), cfg!)).toBeNull();
    expect(featureInterval(pt({ time: -1 }), cfg!)).toBeNull();
  });

  it('find a field however "no time" is written in it', () => {
    for (const none of [0, -1, -999, -9999, null, '']) {
      const events = [none, none, JAN_2020 + 9, JAN_2020 + 9, JAN_2020 + 9].map((end) => pt({ start: JAN_2020, end }));
      expect(detectTemporalConfig(events)).toMatchObject({ startField: 'start', endField: 'end' });
      expect(extentOf(events)).toEqual([JAN_2020, JAN_2020 + 9]);
    }
    expect(detectTemporalConfig([0, 0, 0].map((time) => pt({ time })))).toBeUndefined();
  });

  it('leave numbers alone that only look like years', () => {
    // Weather balloons go up at 0000 and 1200; roads are measured in metres.
    const soundings = [0, 1200, 0, 1200].map((time, i) => pt({ date: `2024-05-0${i + 1}`, time }));
    expect(detectTemporalConfig(soundings)).toEqual({ startField: 'date' });
    const roads = [0, 1000, 2000, 3000].map((start) => pt({ start, end: start + 1000 }));
    expect(detectTemporalConfig(roads)).toBeUndefined();
  });

  it('work for end fields and per-vertex times', () => {
    const events = [[2e8, 5e9], [FEB_1971, JAN_2020], [JAN_2020, JAN_2020 + 1]].map(([start, end]) => pt({ start, end }));
    expect(extentOf(events)).toEqual([2e8, JAN_2020 + 1]);
    const track = line([[0, 0], [1, 0], [2, 0], [3, 0]], { coordTimes: [0, 2e8, FEB_1971, JAN_2020] });
    const cfg = detectTemporalConfig([track])!;
    expect(trackParts(track, 'coordTimes', cfg.epochMs)?.[0].times).toEqual([0, 2e8, FEB_1971, JAN_2020]);
    expect(featureInterval(track, cfg)).toEqual([0, JAN_2020]);
  });

  it('do not turn a file in seconds into 1970 because of an "open" end or another unit', () => {
    const start = 1_725_000_000; // 30 Aug 2024
    const open = [pt({ start, end: start + 60 }), pt({ start: start + 1, end: start + 90 }), pt({ start: start + 2, end: 32_503_680_000 })];
    expect(extentOf(open)).toEqual([start * 1000, 32_503_680_000_000]);
    const mixed = [pt({ start, end: (start + 60) * 1000 }), pt({ start: start + 1, end: (start + 90) * 1000 })];
    expect(extentOf(mixed)).toEqual([start * 1000, (start + 90) * 1000]);
    const year2500 = Date.UTC(2500, 0, 1);
    const oneField = [pt({ time: start }), pt({ time: start + 1 }), pt({ time: year2500 / 1000 })];
    expect(extentOf(oneField)).toEqual([start * 1000, year2500]);
    for (const open of [Date.UTC(3000, 0, 1), Date.UTC(2999, 11, 31), year2500].map((ms) => ms / 1000)) {
      for (const ends of [[start + 60, open, open], [open, open]]) {
        const mostlyOpen = ends.map((end) => pt({ start: '2024-08-30', end }));
        expect(extentOf(mostlyOpen)).toEqual([Date.UTC(2024, 7, 30), open * 1000]);
      }
    }
    // The same in milliseconds doesn't make recent data reach back to 1970.
    const forever = Date.UTC(9999, 11, 31);
    const recent = [JAN_2020 / 1000, JAN_2020 + 1e9, JAN_2020 + 2e9].map((time) => pt({ start: time, end: forever }));
    for (const end of [JAN_2020 + 4e9, (JAN_2020 + 4e9) / 1000]) {
      const cfg = detectTemporalConfig([...recent, pt({ start: JAN_2020 + 3e9, end })])!;
      expect(featureInterval(recent[0], cfg)).toEqual([JAN_2020, forever]);
      expect(featureInterval(pt({ start: JAN_2020 + 3e9, end }), cfg)).toEqual([JAN_2020 + 3e9, JAN_2020 + 4e9]);
    }
  });

  it('are read right in data that goes back that far', () => {
    const quakes = ['1964-03-28', '1976-07-27', '2004-12-26', '2015-04-25'];
    for (const odd of ['1969-12-01', '1970-01-04T17:00Z', '1970-03-28']) {
      for (const others of [quakes, quakes.slice(1)]) {
        const times = [odd, ...others].map((date) => Date.parse(date));
        expect(extentOf(times.map((time) => pt({ time })))).toEqual([Math.min(...times), Date.parse('2015-04-25')]);
        const cfg = detectTemporalConfig(times.map((time) => pt({ time })))!;
        expect(featureInterval(pt({ time: times[0] }), cfg)?.[0]).toBe(times[0]);
      }
    }
    // However many features share a date, or vertices a track.
    const decades = [1970, 1980, 1990, 2000, 2010].map((year) => Date.UTC(year, 2, 1));
    expect(extentOf(decades.flatMap((time) => Array.from({ length: 6 }, () => pt({ time }))))).toEqual([decades[0], decades[4]]);
    const storms = decades.map((t) => line([[0, 0], [1, 0], [2, 0], [3, 0]], { coordTimes: [t, t + 1e7, t + 2e7, t + 3e7] }));
    expect(extentOf(storms)).toEqual([decades[0], decades[4] + 3e7]);
    // Nor does an event without an end change anything.
    for (const first of [Date.UTC(1971, 5, 1), Date.UTC(1955, 5, 1)]) {
      for (const none of [0, -1, -9999, null]) {
        const starts = [first, ...Array.from({ length: 18 }, (_, i) => JAN_2020 + i * 86_400_000)];
        const events = [...starts.map((start) => pt({ start, end: start + 1000 })), pt({ start: first + 5, end: none })];
        const cfg = detectTemporalConfig(events)!;
        expect(events.map((event) => featureInterval(event, cfg))).toEqual([
          ...starts.map((start) => [start, start + 1000]),
          [first + 5, first + 5],
        ]);
      }
    }
    // A date before 1970 settles it, however recent the rest is.
    const old = ['1969-12-01', '2015-04-25', '2015-05-12'].map((date) => Date.parse(date));
    expect(extentOf(old.map((time) => pt({ time })))).toEqual([old[0], old[2]]);
  });

  it('do not turn a stray value in seconds, or a stray small number, into 1970', () => {
    const DAY = 86_400_000;
    const recent = Array.from({ length: 19 }, (_, i) => pt({ time: JAN_2020 + i * DAY }));
    expect(extentOf([...recent, pt({ time: (JAN_2020 + 19 * DAY) / 1000 })])).toEqual([JAN_2020, JAN_2020 + 19 * DAY]);
    for (const time of [5, -9999]) expect(extentOf([...recent, pt({ time })])).toEqual([JAN_2020, JAN_2020 + 18 * DAY]);
  });

  it('leave seconds and years alone', () => {
    expect(extentOf([pt({ time: 34_905_600 * 10 }), pt({ time: 1_577_836_800 })])).toEqual([349_056_000_000, JAN_2020]);
    expect(extentOf([pt({ start: 2019, end: JAN_2020 }), pt({ start: 2018, end: JAN_2020 })])).toEqual([Date.UTC(2018, 0, 1), JAN_2020]);
    expect(detectTemporalConfig([pt({ time: 12 }), pt({ time: 40 })])).toBeUndefined();
  });
});

describe('tracks', () => {
  const f = line([[0, 0], [10, 0], [10, 10]], { coordTimes: [0, 1e12, 3e12].map((ms) => new Date(ms).toISOString()) });

  it('trackParts validates alignment', () => {
    expect(trackParts(f, 'coordTimes')?.[0].times).toEqual([0, 1e12, 3e12]);
    expect(trackParts(line([[0, 0], [1, 1]], { coordTimes: ['2024-01-01'] }), 'coordTimes')).toBeNull();
    expect(trackParts(pt({ coordTimes: [] }), 'coordTimes')).toBeNull();
  });

  it('trackParts supports MultiLineString and enforces monotonic times', () => {
    const multi: Feature = {
      type: 'Feature',
      geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 0]], [[1, 0], [2, 0]]] },
      properties: { times: [['2024-01-02', '2024-01-01'], ['2024-01-03', '2024-01-04']] },
    };
    const parts = trackParts(multi, 'times')!;
    expect(parts).toHaveLength(2);
    expect(parts[0].times[1]).toBe(parts[0].times[0]); // clamped non-decreasing
  });

  it('partialTrack interpolates the head', () => {
    const part = trackParts(f, 'coordTimes')![0];
    expect(partialTrack(part, -1)).toBeNull();
    const mid = partialTrack(part, 0.5e12)!;
    expect(mid.head).toEqual([5, 0]);
    expect(mid.coords).toEqual([[0, 0], [5, 0]]);
    expect(mid.done).toBe(false);
    const later = partialTrack(part, 2e12)!;
    expect(later.coords).toEqual([[0, 0], [10, 0], [10, 5]]);
    const end = partialTrack(part, 5e12)!;
    expect(end.done).toBe(true);
    expect(end.coords).toHaveLength(3);
  });
});

describe('imagery time templates', () => {
  it('quantizes date-times to the step and formats per config', () => {
    const t = Date.UTC(2024, 8, 27, 13, 47);
    expect(imageryTimeParam({ format: 'datetime', default: '2024-09-27' }, t)).toBe('2024-09-27T13:30:00Z');
    expect(imageryTimeParam({ format: 'date', default: '2024-09-27' }, t)).toBe('2024-09-27');
    expect(imageryTimeParam({ format: 'month', default: '2024-09-27' }, t)).toBe('2024-09');
    expect(imageryTimeParam({ format: 'datetime', stepMinutes: 180, default: '2024-09-27' }, t)).toBe(
      '2024-09-27T12:00:00Z',
    );
  });

  it('falls back to the default and clamps to the range', () => {
    expect(imageryTimeParam({ format: 'date', default: '2024-10-05' }, null)).toBe('2024-10-05');
    expect(
      imageryTimeParam(
        { format: 'date', default: '2024-10-05', range: ['2024-09-01', '2024-09-30'] },
        Date.UTC(2025, 0, 1),
      ),
    ).toBe('2024-09-30');
  });

  it('substitutes {time} in every template', () => {
    expect(resolveTimeTemplate(['a/{time}/{z}', 'b/{time}'], '2024-01-01')).toEqual([
      'a/2024-01-01/{z}',
      'b/2024-01-01',
    ]);
    expect(resolveTimeTemplate(['a/{z}'], null)).toEqual(['a/{z}']);
  });
});

describe('format', () => {
  it('picks granularity from the span', () => {
    expect(granularityFor(10 * 365 * 86_400_000)).toBe('month');
    expect(granularityFor(30 * 86_400_000)).toBe('day');
    expect(granularityFor(3 * 3_600_000)).toBe('minute');
  });

  it('formats instants in a given zone', () => {
    const t = Date.UTC(2024, 8, 28, 0, 0);
    expect(formatInstant(t, 'day', 'UTC')).toBe('28 Sept 2024');
    expect(formatInstant(t, 'minute', 'Asia/Kathmandu')).toContain('05:45');
    // Unknown zones fall back instead of throwing.
    expect(() => formatInstant(t, 'day', 'Mars/Olympus')).not.toThrow();
  });

  it('labels zones by their usual abbreviation, not a GMT offset', () => {
    const t = Date.parse('2026-08-26T02:52:10Z');
    expect(formatInstant(t, 'minute', 'Asia/Kathmandu')).toBe('26 Aug, 08:37 NPT');
    expect(formatInstant(t, 'minute', 'Asia/Kathmandu', { withZone: false })).toBe('26 Aug, 08:37');
    expect(formatDateTime(t, 'Asia/Kathmandu')).toBe('26 Aug 2026, 08:37 NPT');
    expect(formatDateTime(t, 'UTC')).toBe('26 Aug 2026, 02:52 UTC');
  });

  it('formats durations compactly', () => {
    expect(formatDuration(30_000)).toBe('30 s');
    expect(formatDuration(45 * 60_000)).toBe('45 min');
    expect(formatDuration(135 * 60_000)).toBe('2 h 15 min');
    expect(formatDuration(3 * 86_400_000)).toBe('3 days');
    expect(formatDuration(3 * 365.25 * 86_400_000)).toBe('3.0 yr');
  });
});
