/**
 * Non-iOS stub. Real rewarded-ad logic lives in useRewardedAd.ios.ts.
 */
export type UseRewardedAdResult = {
  canShowCta: boolean;
  adsRemaining: number;
  /** True after the first daily-status fetch attempt finishes. */
  statusReady: boolean;
  isLoaded: boolean;
  isLoading: boolean;
  isShowing: boolean;
  showAd: () => void;
  refreshStatus: () => Promise<void>;
};

const EMPTY_RESULT: UseRewardedAdResult = {
  canShowCta: false,
  adsRemaining: 0,
  statusReady: false,
  isLoaded: false,
  isLoading: false,
  isShowing: false,
  showAd: () => undefined,
  refreshStatus: async () => undefined,
};

export function useRewardedAd(): UseRewardedAdResult {
  return EMPTY_RESULT;
}
