import { describe, expect, it } from 'vitest';
import { startFailureMessage } from './start-failure';

describe('startFailureMessage', () => {
  it('blames the connection only when a download failed', () => {
    const offline = new TypeError('Failed to fetch dynamically imported module: https://geojson.app/assets/map-runtime.js');
    expect(startFailureMessage(offline)).toContain('Check your connection');

    // MapLibre's message for a missing WebGL context.
    const noWebGl = new Error('WebGL2 is required to display this map. We are sorry, but it seems that your browser does not support WebGL2');
    expect(startFailureMessage(noWebGl)).toBe("The map couldn't start: WebGL 2 is turned off or not supported in this browser.");

    const badCenter = new Error('Invalid LngLat latitude value: must be between -90 and 90');
    expect(startFailureMessage(badCenter)).toBe("The map couldn't start: Invalid LngLat latitude value: must be between -90 and 90");
  });
});
