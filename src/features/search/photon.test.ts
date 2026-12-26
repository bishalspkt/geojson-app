import { describe, expect, it } from 'vitest';
import { formatResult, type PhotonProperties } from './photon';

const place = (p: Partial<PhotonProperties>): PhotonProperties => ({
  osm_type: 'N', osm_id: 1, osm_key: 'place', osm_value: 'house', type: 'house', ...p,
});

describe('formatResult', () => {
  it('titles an address by street and number, and tells equal ones apart by district', () => {
    // Two of the live answers to "Hauptstrasse 5 Berlin".
    const address = { housenumber: '5', street: 'Hauptstraße', city: 'Berlin', country: 'Germany' };
    expect(formatResult(place({ ...address, district: 'Schöneberg', locality: 'Crellekiez' }))).toEqual({
      primary: 'Hauptstraße 5',
      secondary: 'Schöneberg, Berlin, Germany',
    });
    expect(formatResult(place({ ...address, district: 'Staaken', locality: 'Alt-Staaken' })).secondary).toBe('Staaken, Berlin, Germany');
  });

  it('always has a title', () => {
    expect(formatResult(place({ housenumber: '12', city: 'Dorf' })).primary).toBe('Dorf 12');
    expect(formatResult(place({ country: 'Nepal' })).primary).toBe('Nepal');
    expect(formatResult(place({})).primary).toBe('Unnamed place');
  });

  it('keeps named places as they were', () => {
    expect(formatResult(place({ type: 'city', name: 'Kathmandu', city: 'Kathmandu', district: 'Kathmandu-1', state: 'Bagmati', country: 'Nepal' }))).toEqual({
      primary: 'Kathmandu',
      secondary: 'Bagmati, Nepal',
    });
  });
});
