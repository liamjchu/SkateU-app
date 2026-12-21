/**
 * Web stub. Real rewarded-ad logic lives in useRewardedAd.native.ts.
 */
export type UseRewardedAdResult = {
  canShowCta: boolean;
  adsRemaining: number;
  /** True after the first daily-status fetch attempt finishes. */
  statusReady: boolean;
  isLoaded: boolean;
  isLoading: boolean;
  isShowing: boolean;
  /** True when the latest ad load failed and is not retrying. */
  loadFailed: boolean;
  showAd: () => void;
  retryLoad: () => void;
  refreshStatus: () => Promise<void>;
};

const EMPTY_RESULT: UseRewardedAdResult = {
  canShowCta: false,
  adsRemaining: 0,
  statusReady: false,
  isLoaded: false,
  isLoading: false,
  isShowing: false,
  loadFailed: false,
  showAd: () => undefined,
  retryLoad: () => undefined,
  refreshStatus: async () => undefined,
};

export function useRewardedAd(): UseRewardedAdResult {
  return EMPTY_RESULT;
}
