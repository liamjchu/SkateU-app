import * as Sentry from '@sentry/react-native';
import { AppState, Platform } from 'react-native';
import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
} from 'expo-tracking-transparency';
import { captureAnalyticsEvent } from './analytics';
import {
  FALLBACK_REWARDED_TEST_UNIT_ID,
  getGoogleMobileAds,
} from './googleMobileAds';

/** iOS rewarded unit in AdMob (publisher 2499014686169736). */
export const PRODUCTION_REWARDED_AD_UNIT_ID_IOS =
  'ca-app-pub-2499014686169736/6132626941';

/**
 * Android rewarded unit. Override with EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID
 * once the Android app exists in AdMob. Falls back to the iOS unit id only so
 * the UI path stays wired; create a real Android unit for production fill.
 */
export const PRODUCTION_REWARDED_AD_UNIT_ID_ANDROID =
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID?.trim() ||
  PRODUCTION_REWARDED_AD_UNIT_ID_IOS;

/** @deprecated Prefer platform-specific constants. */
export const PRODUCTION_REWARDED_AD_UNIT_ID = PRODUCTION_REWARDED_AD_UNIT_ID_IOS;

const ACTIVE_WAIT_TIMEOUT_MS = 3_000;
/** Extra settle time so ATT never races a tab/navigation transition. */
const ATT_PROMPT_DELAY_MS = 800;

export function getRewardedAdUnitId(): string {
  if (__DEV__) {
    const ads = getGoogleMobileAds();
    return ads?.TestIds.REWARDED ?? FALLBACK_REWARDED_TEST_UNIT_ID;
  }

  return Platform.OS === 'android'
    ? PRODUCTION_REWARDED_AD_UNIT_ID_ANDROID
    : PRODUCTION_REWARDED_AD_UNIT_ID_IOS;
}

function waitForAppActive(): Promise<void> {
  if (AppState.currentState === 'active') {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeoutId);
      subscription.remove();
      resolve();
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        finish();
      }
    });
    const timeoutId = setTimeout(finish, ACTIVE_WAIT_TIMEOUT_MS);
  });
}

let initializePromise: Promise<void> | null = null;

/**
 * Initialize AdMob once (ATT on iOS when needed, then Mobile Ads SDK).
 * Call from a user gesture / after navigation settles — never on app startup.
 */
export function initializeAdMob(): Promise<void> {
  if (initializePromise) {
    return initializePromise;
  }

  initializePromise = (async () => {
    const ads = getGoogleMobileAds();
    if (!ads) {
      throw new Error('Google Mobile Ads native module is unavailable.');
    }

    if (Platform.OS === 'ios') {
      try {
        const current = await getTrackingPermissionsAsync();
        if (current.status === 'undetermined') {
          // iOS 15+ silently drops the ATT dialog if requested before the app
          // finishes transitioning to active and hiding the splash screen.
          await waitForAppActive();
          await new Promise<void>((resolve) => {
            setTimeout(resolve, ATT_PROMPT_DELAY_MS);
          });
          await requestTrackingPermissionsAsync();
        }
      } catch {
        // ATT is best-effort; ads still work with non-personalized inventory.
      }
    }

    await ads.default().initialize();
  })().catch((error: unknown) => {
    initializePromise = null;
    const message = error instanceof Error ? error.message : String(error);
    captureAnalyticsEvent('admob_init_failed', {
      message: message.slice(0, 200),
      platform: Platform.OS,
    });
    Sentry.captureException(error, {
      tags: { area: 'admob_init', platform: Platform.OS },
    });
    throw error;
  });

  return initializePromise;
}
