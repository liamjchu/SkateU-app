import { Platform } from 'react-native';

/**
 * OTA kill switch for rewarded-ad UI.
 *
 * The Watch ad button can render immediately. The native AdMob module must
 * still load only after a tap — see ProfileXpPanel.
 */
export const REWARDED_ADS_UI_ENABLED = true;

/** Rewarded ads are iOS-only for now (Android closed testing ships without ads). */
export function areRewardedAdsEnabled(): boolean {
  return REWARDED_ADS_UI_ENABLED && Platform.OS === 'ios';
}
