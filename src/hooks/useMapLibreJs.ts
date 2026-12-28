import { useEffect, useState } from 'react';
import {
  getBundledMapLibreJsIfReady,
  loadBundledMapLibreJs,
} from '../lib/mapLibreBundle';

/**
 * Loads the in-app MapLibre bundle. `null` means still reading; `''` means
 * fall back to the CDN loader.
 */
export function useMapLibreJs(): string | null {
  const [mapLibreJs, setMapLibreJs] = useState<string | null>(
    getBundledMapLibreJsIfReady
  );

  useEffect(() => {
    let cancelled = false;

    void loadBundledMapLibreJs()
      .then((source) => {
        if (!cancelled) {
          setMapLibreJs(source);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMapLibreJs('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return mapLibreJs;
}
