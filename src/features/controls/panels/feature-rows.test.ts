import { describe, expect, it } from 'vitest';
import type { IdentifiedFeature } from '@/types';
import { featureNameKey, getFeatureDetails } from '@/features/context-menu/feature-details';
import { rowName, sortFeatures } from './feature-rows';

const point = (properties: Record<string, unknown> | null) =>
  ({ type: 'Feature', id: 'L1/0', geometry: { type: 'Point', coordinates: [0, 0] }, properties }) as IdentifiedFeature;

describe('feature names', () => {
  it.each([
    ['text', { name: 'Kathmandu' }, 'Kathmandu'],
    ['a number', { name: 12 }, '12'],
    ['zero', { name: 0 }, '0'],
    ['an object, so the next key', { name: { en: 'A' }, title: 'B' }, 'B'],
    ['an empty string, so the next key', { name: '', label: 'C' }, 'C'],
    ['null, so the next key', { name: null, NAME: 'D' }, 'D'],
  ])('reads %s', (_, properties, expected) => {
    // The layers panel, the context menu and the hover card agree.
    expect(rowName(point(properties))).toBe(expected);
    expect(getFeatureDetails(point(properties)).name).toBe(expected);
    expect(String((properties as Record<string, unknown>)[featureNameKey(properties)!])).toBe(expected);
  });

  it('has none for objects, booleans and missing properties', () => {
    for (const properties of [{ name: { en: 'A' } }, { name: true }, {}, null]) {
      expect(rowName(point(properties))).toBe('');
      expect(getFeatureDetails(point(properties)).name).toBeNull();
    }
  });

  it('uses a description where there is room, not in a list row', () => {
    const f = point({ description: 'A long story about this place.' });
    expect(getFeatureDetails(f).name).toBe('A long story about this place.');
    expect(rowName(f)).toBe('');
  });
});

describe('sortFeatures', () => {
  it('sorts names of any type without throwing', () => {
    const features = [{ name: 'Beta' }, { name: 12 }, { name: { en: 'A' } }, { name: null }, { name: 5 }, { name: 'alpha' }].map(point);
    for (const order of ['alpha', 'size'] as const) {
      expect(sortFeatures(features, 'point', order).map(rowName)).toEqual(['', '', '12', '5', 'alpha', 'Beta']);
    }
    expect(sortFeatures(features, 'point', 'original')).toBe(features);
  });
});
