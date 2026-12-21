import { NativeModules, Platform } from 'react-native';

/**
 * Lazy, fail-safe loader for react-native-google-mobile-ads.
 *
 * Static imports of that package pull TurboModules + Fabric view managers at
 * module-eval time. When Metro/native are unhappy (SHA-1 misses, double
 * view registration), that freezes or kills the app on navigation.
 */

type GoogleMobileAdsModule = typeof import('react-native-google-mobile-ads');

let cached: GoogleMobileAdsModule | null | undefined;

/** Google's public rewarded test unit — used when the package cannot load. */
export const FALLBACK_REWARDED_TEST_UNIT_ID =
  'ca-app-pub-3940256099942544/1712485313';

function hasNativeAdsModule(): boolean {
  // Android closed testing ships without ads; do not touch the native module.
  if (Platform.OS !== 'ios') {
    return false;
  }
  // Prefer probing the native module before require() so a missing link
  // fails soft instead of throwing from TurboModuleRegistry.getEnforcing.
  return (
    NativeModules.RNGoogleMobileAdsModule != null ||
    NativeModules.RNAppModule != null
  );
}

export function getGoogleMobileAds(): GoogleMobileAdsModule | null {
  if (cached !== undefined) {
    return cached;
  }

  if (!hasNativeAdsModule()) {
    cached = null;
    return cached;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('react-native-google-mobile-ads') as GoogleMobileAdsModule;
  } catch {
    cached = null;
  }

  return cached;
}

export function isGoogleMobileAdsAvailable(): boolean {
  return getGoogleMobileAds() !== null;
}
