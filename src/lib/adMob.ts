/**
 * Non-iOS stub. Real AdMob init lives in adMob.ios.ts.
 */
export const PRODUCTION_REWARDED_AD_UNIT_ID =
  'ca-app-pub-2499014686169736/6132626941';

export function getRewardedAdUnitId(): string {
  return PRODUCTION_REWARDED_AD_UNIT_ID;
}

export function initializeAdMob(): Promise<void> {
  return Promise.resolve();
}
