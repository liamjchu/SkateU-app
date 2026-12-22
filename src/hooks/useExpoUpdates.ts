import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

type UpdatesApi = {
  isEnabled: boolean;
  checkForUpdateAsync: () => Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync: () => Promise<{ isNew: boolean }>;
  reloadAsync: () => Promise<void>;
};

function getUpdatesApi(): UpdatesApi | null {
  if (__DEV__) {
    return null;
  }
  if (requireOptionalNativeModule('ExpoUpdates') == null) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-updates') as UpdatesApi;
  } catch {
    return null;
  }
}

/**
 * Fetch and apply EAS Updates as soon as they are available.
 *
 * Default expo-updates behavior loads the cached bundle immediately and only
 * applies a newly downloaded update on the *next* cold start, which makes iOS
 * look "stuck on cache." This hook closes that gap on launch + foreground.
 *
 * If reloadAsync fails (known flaky on some SDK 55 builds), the downloaded
 * update still applies on the next cold start — so we always advise a force-quit
 * after publishing a critical fix.
 */
export function useExpoUpdates(): void {
  const checkingRef = useRef(false);

  useEffect(() => {
    const Updates = getUpdatesApi();
    if (!Updates?.isEnabled) {
      return;
    }

    const checkAndApply = async () => {
      if (checkingRef.current) {
        return;
      }
      checkingRef.current = true;
      try {
        const result = await Updates.checkForUpdateAsync();
        if (!result.isAvailable) {
          return;
        }
        const fetched = await Updates.fetchUpdateAsync();
        if (!fetched.isNew) {
          return;
        }
        try {
          await Updates.reloadAsync();
        } catch {
          // Downloaded; next cold start will use it.
        }
      } catch {
        // Never let update checks crash the app (dev, offline, rate limits).
      } finally {
        checkingRef.current = false;
      }
    };

    // Small delay so the first paint / splash finish before we may reload.
    const launchTimer = setTimeout(() => {
      void checkAndApply();
    }, 1500);

    const onChange = (status: AppStateStatus) => {
      if (status === 'active') {
        void checkAndApply();
      }
    };
    const subscription = AppState.addEventListener('change', onChange);
    return () => {
      clearTimeout(launchTimer);
      subscription.remove();
    };
  }, []);
}
