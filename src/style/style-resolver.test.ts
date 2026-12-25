import { describe, expect, it } from 'vitest';
import type { Feature } from 'geojson';
import { resolveLinePaint, resolvePointPaint, resolvePolygonPaint } from './style-resolver';

const feature = (properties: Record<string, unknown>): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
});

describe('stroke-width: 0', () => {
  it('hides polygon outlines instead of falling back to the default width', () => {
    const { outlinePaint } = resolvePolygonPaint([feature({ fill: '#f00', 'stroke-width': 0 })]);
    expect(outlinePaint['line-width']).toEqual(['coalesce', ['get', 'stroke-width'], 2]);
  });

  it('is honoured for lines too', () => {
    const { mainPaint } = resolveLinePaint([feature({ 'stroke-width': 0 })]);
    expect(mainPaint['line-width']).toEqual(['coalesce', ['get', 'stroke-width'], 2.5]);
  });
});

describe('zero and partial opacity', () => {
  it('fill-opacity: 0 leaves only the outline', () => {
    const { fillPaint } = resolvePolygonPaint([feature({ 'fill-opacity': 0 })]);
    expect(fillPaint['fill-opacity'].slice(-1)[0]).toEqual(['coalesce', ['get', 'fill-opacity'], 0.2]);
  });

  it('stroke-opacity: 0 hides lines', () => {
    const { mainPaint } = resolveLinePaint([feature({ 'stroke-opacity': 0 })]);
    expect(mainPaint['line-opacity']).toEqual(['coalesce', ['get', 'stroke-opacity'], 0.7]);
  });

  it('stroke-opacity applies to polygon outlines, which still light up under the pointer', () => {
    const hover = ['boolean', ['feature-state', 'hover'], false];
    expect(resolvePolygonPaint([feature({ 'stroke-opacity': 0.3 })]).outlinePaint['line-opacity']).toEqual([
      'case', hover, 1, ['coalesce', ['get', 'stroke-opacity'], 0.7],
    ]);
    expect(resolvePolygonPaint([feature({})]).outlinePaint['line-opacity']).toEqual(['case', hover, 1, 0.7]);
  });
});

describe('marker-symbol', () => {
  const symbol = ['to-string', ['get', 'marker-symbol']];

  it('draws icon names as icons', () => {
    const { symbolLayout } = resolvePointPaint([feature({ 'marker-symbol': 'bridge' })]);
    expect(symbolLayout).toMatchObject({ 'icon-image': ['match', symbol, 'bridge', 'maki-bridge', ''] });
    expect(symbolLayout).not.toHaveProperty('text-field');
  });

  it('draws letters and numbers, also JSON numbers, as text', () => {
    const { symbolLayout } = resolvePointPaint([1, '2', 12, 'a', 0].map((s) => feature({ 'marker-symbol': s })));
    expect(symbolLayout).toMatchObject({ 'text-field': ['match', symbol, ['1', '2', '12', 'a', '0'], symbol, ''] });
    expect(symbolLayout).not.toHaveProperty('icon-image');
  });

  it('adds no symbol layer when no value is usable', () => {
    const { hasSymbols, symbolLayout } = resolvePointPaint(['', null, true, { a: 1 }].map((s) => feature({ 'marker-symbol': s })));
    expect(hasSymbols).toBe(false);
    expect(symbolLayout).toBeNull();
  });
});
