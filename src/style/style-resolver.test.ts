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

/** What a paint expression comes to for a feature. Only the operators these expressions use. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function evaluate(expression: any, properties: Record<string, unknown>): any {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression;
  const value = (arg: unknown) => evaluate(arg, properties);
  if (op === 'get') return properties[args[0]] ?? null;
  if (op === 'feature-state') return null;
  if (op === 'boolean') return value(args[0]) ?? args[1];
  if (op === 'to-string') return value(args[0]) === null ? '' : String(value(args[0]));
  if (op === 'to-number') return Number.isNaN(Number(value(args[0]))) ? args[1] : Number(value(args[0]));
  if (op === '==') return value(args[0]) === value(args[1]);
  if (op === '*') return value(args[0]) * value(args[1]);
  if (op === '+') return value(args[0]) + value(args[1]);
  if (op === 'min') return Math.min(...args.map(value));
  if (op === 'case') {
    for (let i = 0; i + 1 < args.length; i += 2) if (value(args[i])) return value(args[i + 1]);
    return value(args[args.length - 1]);
  }
  throw new Error(`evaluate: ${op}`);
}

describe('zero and partial opacity', () => {
  it('fill-opacity: 0 leaves only the outline', () => {
    const { fillPaint } = resolvePolygonPaint([feature({ 'fill-opacity': 0 })]);
    expect(evaluate(fillPaint['fill-opacity'], { 'fill-opacity': 0 })).toBe(0);
    expect(evaluate(fillPaint['fill-opacity'], {})).toBe(0.2);
  });

  it('stroke-opacity: 0 hides lines', () => {
    const { mainPaint, casingPaint } = resolveLinePaint([feature({ 'stroke-opacity': 0 })]);
    expect(evaluate(mainPaint['line-opacity'], { 'stroke-opacity': 0 })).toBe(0);
    expect(evaluate(casingPaint['line-opacity'], { 'stroke-opacity': 0 })).toBe(0);
    // Lines beside it that don't say are drawn as always.
    expect(evaluate(mainPaint['line-opacity'], {})).toBe(0.7);
    expect(evaluate(casingPaint['line-opacity'], {})).toBe(resolveLinePaint([feature({})]).casingPaint['line-opacity']);
  });

  it('stroke-opacity applies to polygon outlines, which still light up under the pointer', () => {
    const hover = ['boolean', ['feature-state', 'hover'], false];
    const { outlinePaint } = resolvePolygonPaint([feature({ 'stroke-opacity': 0.3 })]);
    expect(outlinePaint['line-opacity'].slice(0, 3)).toEqual(['case', hover, 1]);
    expect(evaluate(outlinePaint['line-opacity'], { 'stroke-opacity': 0.3 })).toBe(0.3);
    expect(resolvePolygonPaint([feature({})]).outlinePaint['line-opacity']).toEqual(['case', hover, 1, 0.7]);
  });

  it('empty text is no opacity, and a number written as text is one', () => {
    const empty = { 'fill-opacity': '', 'stroke-opacity': '' };
    expect(resolvePolygonPaint([feature(empty)])).toEqual(resolvePolygonPaint([feature({})]));
    expect(resolveLinePaint([feature(empty)])).toEqual(resolveLinePaint([feature({})]));
    const { fillPaint, outlinePaint } = resolvePolygonPaint([feature({ 'fill-opacity': '0.5', 'stroke-opacity': '0.4' }), feature(empty)]);
    expect(evaluate(fillPaint['fill-opacity'], { 'fill-opacity': '0.5' })).toBe(0.5);
    expect(evaluate(fillPaint['fill-opacity'], empty)).toBe(0.2);
    expect(evaluate(outlinePaint['line-opacity'], { 'stroke-opacity': '0.4' })).toBe(0.4);
    expect(evaluate(outlinePaint['line-opacity'], { 'stroke-opacity': 'dashed' })).toBe(0.7);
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
