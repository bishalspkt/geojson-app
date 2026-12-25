export interface PhotonProperties {
  osm_type: string;
  osm_id: number;
  osm_key: string;
  osm_value: string;
  type: string;
  /** Missing for street addresses. */
  name?: string;
  country?: string;
  countrycode?: string;
  state?: string;
  county?: string;
  city?: string;
  district?: string;
  locality?: string;
  postcode?: string;
  street?: string;
  housenumber?: string;
  extent?: [number, number, number, number]; // [minLon, maxLat, maxLon, minLat]
}

export interface PhotonFeature {
  type: 'Feature';
  geometry: {
    type: 'Point';
    coordinates: [number, number]; // [lon, lat]
  };
  properties: PhotonProperties;
}

export interface PhotonResponse {
  type: 'FeatureCollection';
  features: PhotonFeature[];
}

/** A place's name; for an address without one, its street and number. */
export function placeName(p: PhotonProperties): string {
  if (p.name) return p.name;
  const address = [p.street ?? p.locality ?? p.city, p.housenumber].filter(Boolean).join(' ');
  return address || p.county || p.state || p.country || 'Unnamed place';
}

/** Title and second line of a search result. */
export function formatResult(p: PhotonProperties): { primary: string; secondary: string } {
  const primary = placeName(p);
  const parts: string[] = [];
  // The same street and number often exist several times in one city.
  const area = p.district ?? p.locality;
  if (!p.name && area && area !== p.city) parts.push(area);
  if (p.city && p.city !== p.name) parts.push(p.city);
  if (p.county && p.county !== p.city) parts.push(p.county);
  if (p.state) parts.push(p.state);
  if (p.country) parts.push(p.country);
  return { primary, secondary: parts.join(', ') };
}

const PHOTON_API = 'https://photon.komoot.io';

interface SearchOptions {
  lat?: number;
  lng?: number;
  limit?: number;
  lang?: string;
}

export async function searchPlaces(
  query: string,
  options: SearchOptions = {},
  signal?: AbortSignal,
): Promise<PhotonResponse> {
  const { lat, lng, limit = 5, lang = 'en' } = options;

  const params = new URLSearchParams({ q: query, limit: String(limit), lang });
  if (lat !== undefined && lng !== undefined) {
    params.set('lat', String(lat));
    params.set('lon', String(lng));
  }

  const res = await fetch(`${PHOTON_API}/api/?${params}`, { signal });
  if (!res.ok) throw new Error(`Search failed: ${res.status}`);
  return res.json();
}
