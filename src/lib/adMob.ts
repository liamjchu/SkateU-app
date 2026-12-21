/**
 * Web stub. Real AdMob init lives in adMob.native.ts (iOS + Android).
 */
export const PRODUCTION_REWARDED_AD_UNIT_ID_IOS =
  'ca-app-pub-2499014686169736/6132626941';
export const PRODUCTION_REWARDED_AD_UNIT_ID_ANDROID =
  PRODUCTION_REWARDED_AD_UNIT_ID_IOS;
export const PRODUCTION_REWARDED_AD_UNIT_ID = PRODUCTION_REWARDED_AD_UNIT_ID_IOS;

export function getRewardedAdUnitId(): string {
  return PRODUCTION_REWARDED_AD_UNIT_ID;
}

export function initializeAdMob(): Promise<void> {
  return Promise.resolve();
}
