import { describe, expect, it } from 'vitest';
import { fileProps } from '@/features/controls/import-data';
import { POSTHOG_OPTIONS, googleAnalyticsId, mapRegion, publicUrl, redactEvent } from './analytics';

const APP = 'https://geojson.app';
const SIGNED = `${APP}/?geojson=https%3A%2F%2Fhost.example%2Fprivate.geojson%3FX-Amz-Signature%3DSECRET&utm_term=SECRET#SECRET`;

describe('publicUrl', () => {
  it('drops the query and hash of our own URLs', () => {
    expect(publicUrl(SIGNED, APP)).toBe(`${APP}/`);
  });

  it("keeps only the origin of anyone else's URL", () => {
    expect(publicUrl('https://host.example/customers/SECRET?id=SECRET', APP)).toBe('https://host.example');
  });

  it('keeps nothing of URLs that carry or name data', () => {
    expect(publicUrl('data:application/json,SECRET', APP)).toBe('data:');
    expect(publicUrl(`blob:${APP}/SECRET`, APP)).toBe('blob:');
    expect(publicUrl('https://SECRET SECRET', APP)).toBe('');
  });
});

describe('redactEvent', () => {
  const base = { uuid: 'u', timestamp: new Date(0) };

  it('removes the query string, hash and title from a page view', () => {
    const event = redactEvent(
      {
        ...base,
        event: '$pageview',
        properties: {
          $current_url: SIGNED,
          $referrer: 'https://host.example/customers/SECRET',
          $referring_domain: 'host.example',
          $pathname: '/',
          $browser: 'Chrome',
          $screen_width: 1280,
          title: 'SECRET · geojson.app',
          ph_keyword: 'SECRET',
          $session_entry_url: SIGNED,
          $session_entry_pathname: '/',
          $session_entry_utm_term: 'SECRET',
          utm_term: 'SECRET',
          gclid: 'SECRET',
          msclkid: 'SECRET',
        },
        $set: { $current_url: SIGNED },
        $set_once: { $initial_current_url: SIGNED, $initial_utm_term: 'SECRET', $initial_referrer: '$direct' },
      },
      APP,
    );
    expect(JSON.stringify(event)).not.toContain('SECRET');
    expect(event.properties).toEqual({
      $current_url: `${APP}/`,
      $referrer: 'https://host.example',
      $referring_domain: 'host.example',
      $pathname: '/',
      $browser: 'Chrome',
      $screen_width: 1280,
      $session_entry_url: `${APP}/`,
      $session_entry_pathname: '/',
    });
    expect(event.$set_once).toEqual({ $initial_current_url: `${APP}/`, $initial_referrer: '$direct' });
    expect(event.timestamp).toEqual(base.timestamp);
  });

  it('reaches URLs nested in web vitals and used as keys', () => {
    const event = redactEvent(
      {
        ...base,
        event: '$web_vitals',
        properties: {
          $web_vitals_LCP_value: 1200,
          $web_vitals_LCP_event: { name: 'LCP', value: 1200, $current_url: SIGNED },
          $heatmap_data: { [SIGNED]: [{ x: 1, y: 2 }] },
        },
      },
      APP,
    );
    expect(event.properties).toEqual({
      $web_vitals_LCP_value: 1200,
      $web_vitals_LCP_event: { name: 'LCP', value: 1200, $current_url: `${APP}/` },
      $heatmap_data: { [`${APP}/`]: [{ x: 1, y: 2 }] },
    });
  });
});

describe('POSTHOG_OPTIONS', () => {
  it('records only what the app asks for, whatever the project settings say', () => {
    expect(POSTHOG_OPTIONS).toMatchObject({
      autocapture: false,
      rageclick: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      save_campaign_params: false,
      mask_personal_data_properties: true,
    });
  });
});

describe('googleAnalyticsId', () => {
  it("uses the site's own property on geojson.app only", () => {
    expect(googleAnalyticsId('geojson.app', undefined)).toBe('G-KVWM508D61');
    for (const host of ['localhost', 'my-fork.example', 'geojson-app.pages.dev', 'geojson.app.evil.example']) {
      expect(googleAnalyticsId(host, undefined)).toBeUndefined();
    }
  });

  it('uses a configured property anywhere', () => {
    expect(googleAnalyticsId('my-fork.example', 'G-FORK')).toBe('G-FORK');
    expect(googleAnalyticsId('geojson.app', 'G-OTHER')).toBe('G-OTHER');
  });
});

describe('event properties', () => {
  it('describe a file without naming it', () => {
    expect(fileProps(new File(['{}'], 'client-x-boundaries.geojson'))).toEqual({ file_size_bytes: 2 });
  });

  it('give the map centre to the nearest degree', () => {
    expect(mapRegion({ lng: 85.32412, lat: 27.71723 })).toEqual({ map_center_lat: 28, map_center_lng: 85 });
    expect(mapRegion(undefined)).toEqual({ map_center_lat: null, map_center_lng: null });
  });
});
