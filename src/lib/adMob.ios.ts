import mobileAds, { TestIds } from 'react-native-google-mobile-ads';
import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
} from 'expo-tracking-transparency';

export const PRODUCTION_REWARDED_AD_UNIT_ID =
  'ca-app-pub-2499014686169736/6132626941';

export function getRewardedAdUnitId(): string {
  return __DEV__ ? TestIds.REWARDED : PRODUCTION_REWARDED_AD_UNIT_ID;
}

let initializePromise: Promise<void> | null = null;

/**
 * Initialize AdMob once on iOS (ATT, then Mobile Ads SDK).
 */
export function initializeAdMob(): Promise<void> {
  if (initializePromise) {
    return initializePromise;
  }

  initializePromise = (async () => {
    try {
      const current = await getTrackingPermissionsAsync();
      if (current.status === 'undetermined') {
        await requestTrackingPermissionsAsync();
      }
    } catch {
      // ATT is best-effort; ads still work with non-personalized inventory.
    }

    await mobileAds().initialize();
  })().catch((error: unknown) => {
    initializePromise = null;
    throw error;
  });

  return initializePromise;
}
