// Which OpenStreetMap features an event touched (ODbL — "© OpenStreetMap contributors").

import * as turf from '@turf/turf';

/** Features whose centroid lies within `km` of a line. Adds `dist_m`. */
export function nearLine(features, lineCoords, km) {
  const line = turf.lineString(lineCoords);
  const [w, s, e, n] = turf.bbox(turf.buffer(line, km, { units: 'kilometers' }));
  const out = [];
  for (const f of features) {
    const c = f.geometry.type === 'Point' ? f.geometry.coordinates : turf.centroid(f).geometry.coordinates;
    if (c[0] < w || c[0] > e || c[1] < s || c[1] > n) continue;
    const d = turf.pointToLineDistance(c, line, { units: 'kilometers' });
    if (d <= km) out.push({ ...f, properties: { ...f.properties, dist_m: Math.round(d * 1000) } });
  }
  return out;
}

/** Features whose centroid falls inside any of the polygons. */
export function insideAny(features, polygons) {
  const boxes = polygons.map((p) => ({ p, b: turf.bbox(p) }));
  return features.filter((f) => {
    const c = f.geometry.type === 'Point' ? f.geometry.coordinates : turf.centroid(f).geometry.coordinates;
    return boxes.some(({ p, b }) => c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3] && turf.booleanPointInPolygon(c, p));
  });
}
