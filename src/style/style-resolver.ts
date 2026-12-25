import { Feature } from 'geojson';
import { DEFAULTS, LABEL_FONT } from './style-defaults';
import { getMarkerImageId } from './marker-icons';

/** marker-symbol values Maki has no icon for, drawn as text. */
const CHARACTER_SYMBOL = /^([a-z]|\d{1,2})$/i;

/** An opacity property that isn't set (files made from tables have empty text). */
const isUnset = (value: unknown) => value == null || value === '';

/** Expression for a numeric property that may be missing, empty or a number written as text. */
const numberOr = (property: string, fallback: number) => {
  const value = ['get', property];
  return ['case', ['==', ['to-string', value], ''], fallback, ['to-number', value, fallback]];
};

/**
 * Resolves MapLibre paint/layout properties for point features.
 * Uses data-driven expressions when any feature has simplestyle properties;
 * falls back to static defaults otherwise.
 */
export function resolvePointPaint(features: Feature[]) {
  const hasCustomColors = features.some(f => f.properties?.['marker-color']);
  const hasCustomSizes = features.some(f => f.properties?.['marker-size']);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const colorExpr: any = hasCustomColors
    ? ['coalesce', ['get', 'marker-color'], DEFAULTS.point.color]
    : DEFAULTS.point.color;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const radiusExpr: any = hasCustomSizes
    ? ['match', ['get', 'marker-size'],
        'small', 4,
        'large', 12,
        /* default */ 8]
    : ['interpolate', ['linear'], ['zoom'],
        DEFAULTS.point.radius.baseZoom, DEFAULTS.point.radius.baseSize,
        DEFAULTS.point.radius.maxZoom, DEFAULTS.point.radius.maxSize];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const glowRadiusExpr: any = hasCustomSizes
    ? ['match', ['get', 'marker-size'], 'small', 8, 'large', 20, 16]
    : ['interpolate', ['linear'], ['zoom'],
        DEFAULTS.point.glowRadius.baseZoom, DEFAULTS.point.glowRadius.baseSize,
        DEFAULTS.point.glowRadius.maxZoom, DEFAULTS.point.glowRadius.maxSize];

  // marker-symbol is a Maki icon name, or a letter or number (often a JSON number) drawn as text.
  const icons = new Set<string>();
  const characters = new Set<string>();
  for (const f of features) {
    const value: unknown = f.properties?.['marker-symbol'];
    const name = typeof value === 'number' ? String(value) : value;
    if (typeof name !== 'string' || name === '') continue;
    (CHARACTER_SYMBOL.test(name) ? characters : icons).add(name);
  }
  const hasSymbols = icons.size + characters.size > 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let symbolLayout: Record<string, any> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let symbolPaint: Record<string, any> | null = null;

  if (hasSymbols) {
    // As text, whatever the property's type is: 1 and "1" are the same symbol.
    const symbol = ['to-string', ['get', 'marker-symbol']];
    symbolLayout = {};
    if (icons.size > 0) {
      Object.assign(symbolLayout, {
        // ['match', symbol, 'mountain', 'maki-mountain', …, no icon]
        'icon-image': ['match', symbol, ...[...icons].flatMap((name) => [name, getMarkerImageId(name)]), ''],
        'icon-size': hasCustomSizes
          ? ['match', ['get', 'marker-size'], 'small', 0.8, 'large', 1.6, 1.2]
          : 1.2,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      });
    }
    if (characters.size > 0) {
      Object.assign(symbolLayout, {
        'text-field': ['match', symbol, [...characters], symbol, ''],
        'text-font': LABEL_FONT,
        'text-size': hasCustomSizes
          ? ['match', ['get', 'marker-size'], 'small', 8, 'large', 15, 11]
          : ['interpolate', ['linear'], ['zoom'], DEFAULTS.point.radius.baseZoom, 8, DEFAULTS.point.radius.maxZoom, 11],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      });
    }

    symbolPaint = {
      'icon-color': '#ffffff',
      'icon-halo-color': colorExpr,
      'icon-halo-width': 0.5,
      'icon-opacity': 0.95,
      'text-color': '#ffffff',
    };
  }

  return {
    mainPaint: {
      'circle-radius': radiusExpr,
      'circle-color': colorExpr,
      'circle-stroke-color': DEFAULTS.point.strokeColor,
      'circle-stroke-width': 2,
    },
    glowPaint: {
      'circle-radius': glowRadiusExpr,
      'circle-color': colorExpr,
      'circle-opacity': 0.1,
    },
    symbolLayout,
    symbolPaint,
    hasSymbols,
  };
}

/**
 * Resolves MapLibre paint/layout properties for line features.
 */
export function resolveLinePaint(features: Feature[]) {
  const hasStroke = features.some(f => f.properties?.['stroke']);
  const hasWidth = features.some(f => f.properties?.['stroke-width'] != null);
  const hasOpacity = features.some(f => !isUnset(f.properties?.['stroke-opacity']));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const colorExpr: any = hasStroke
    ? ['coalesce', ['get', 'stroke'], DEFAULTS.line.color]
    : DEFAULTS.line.color;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const widthExpr: any = hasWidth
    ? ['coalesce', ['get', 'stroke-width'], 2.5]
    : ['interpolate', ['linear'], ['zoom'],
        DEFAULTS.line.width.baseZoom, DEFAULTS.line.width.baseSize,
        DEFAULTS.line.width.maxZoom, DEFAULTS.line.width.maxSize];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const opacityExpr: any = hasOpacity
    ? numberOr('stroke-opacity', DEFAULTS.line.opacity)
    : DEFAULTS.line.opacity;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const casingWidthExpr: any = hasWidth
    ? ['+', ['coalesce', ['get', 'stroke-width'], 2.5], 2]
    : ['interpolate', ['linear'], ['zoom'],
        DEFAULTS.line.casingWidth.baseZoom, DEFAULTS.line.casingWidth.baseSize,
        DEFAULTS.line.casingWidth.maxZoom, DEFAULTS.line.casingWidth.maxSize];

  const layout = { 'line-cap': 'round' as const, 'line-join': 'round' as const };

  return {
    mainPaint: { 'line-color': colorExpr, 'line-width': widthExpr, 'line-opacity': opacityExpr },
    mainLayout: layout,
    casingPaint: {
      'line-color': DEFAULTS.line.casingColor,
      'line-width': casingWidthExpr,
      // Fades with the line, or `stroke-opacity: 0` would leave its casing.
      'line-opacity': hasOpacity ? ['*', DEFAULTS.line.casingOpacity, numberOr('stroke-opacity', 1)] : DEFAULTS.line.casingOpacity,
    },
    casingLayout: layout,
  };
}

/**
 * Resolves MapLibre paint/layout properties for polygon features.
 */
export function resolvePolygonPaint(features: Feature[]) {
  const hasFill = features.some(f => f.properties?.['fill']);
  const hasFillOpacity = features.some(f => !isUnset(f.properties?.['fill-opacity']));
  const hasStroke = features.some(f => f.properties?.['stroke']);
  const hasStrokeWidth = features.some(f => f.properties?.['stroke-width'] != null);
  const hasStrokeOpacity = features.some(f => !isUnset(f.properties?.['stroke-opacity']));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fillColorExpr: any = hasFill
    ? ['coalesce', ['get', 'fill'], DEFAULTS.polygon.fillColor]
    : DEFAULTS.polygon.fillColor;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fillOpacityExpr: any = hasFillOpacity
    ? ['case',
        ['boolean', ['feature-state', 'hover'], false],
        ['min', ['+', numberOr('fill-opacity', DEFAULTS.polygon.fillOpacity), 0.15], 1],
        numberOr('fill-opacity', DEFAULTS.polygon.fillOpacity),
      ]
    : ['case',
        ['boolean', ['feature-state', 'hover'], false],
        DEFAULTS.polygon.hoverFillOpacity,
        DEFAULTS.polygon.fillOpacity,
      ];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const outlineColorExpr: any = hasStroke
    ? ['coalesce', ['get', 'stroke'], DEFAULTS.polygon.outlineColor]
    : DEFAULTS.polygon.outlineColor;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const outlineWidthExpr: any = hasStrokeWidth
    ? ['coalesce', ['get', 'stroke-width'], 2]
    : ['interpolate', ['linear'], ['zoom'],
        DEFAULTS.polygon.outlineWidth.baseZoom, DEFAULTS.polygon.outlineWidth.baseSize,
        DEFAULTS.polygon.outlineWidth.maxZoom, DEFAULTS.polygon.outlineWidth.maxSize];

  return {
    fillPaint: { 'fill-color': fillColorExpr, 'fill-opacity': fillOpacityExpr },
    outlinePaint: {
      'line-color': outlineColorExpr,
      'line-width': outlineWidthExpr,
      'line-opacity': ['case',
        ['boolean', ['feature-state', 'hover'], false], 1.0,
        hasStrokeOpacity
          ? numberOr('stroke-opacity', DEFAULTS.polygon.outlineOpacity)
          : DEFAULTS.polygon.outlineOpacity,
      ],
    },
    outlineLayout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
  };
}
