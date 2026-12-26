import { useCallback, useEffect, useRef, useState } from 'react';
import { getMap } from '@/state/map-store';
import { PhotonFeature, searchPlaces } from './photon';

const DEBOUNCE_MS = 300;

export function useSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Search without waiting for a pause in typing. Null when typing on (or clearing) made it obsolete, or it failed. */
  const searchNow = useCallback(async (q: string): Promise<PhotonFeature[] | null> => {
    abortRef.current?.abort();
    clearTimeout(timerRef.current);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const center = getMap()?.getCenter();
      const { features } = await searchPlaces(
        q,
        { lat: center?.lat, lng: center?.lng, limit: 5 },
        controller.signal,
      );
      if (controller.signal.aborted) return null;
      setResults(features);
      return features;
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setResults([]);
      }
      return null;
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  const search = useCallback((q: string) => {
    setQuery(q);

    // Cancel any in-flight request
    abortRef.current?.abort();
    clearTimeout(timerRef.current);

    if (!q.trim()) {
      setResults([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    timerRef.current = setTimeout(() => void searchNow(q), DEBOUNCE_MS);
  }, [searchNow]);

  const clear = useCallback(() => {
    setQuery('');
    setResults([]);
    setIsLoading(false);
    abortRef.current?.abort();
    clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearTimeout(timerRef.current);
    };
  }, []);

  return { query, results, isLoading, search, searchNow, clear };
}
