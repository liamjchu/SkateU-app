import * as Sentry from '@sentry/react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, InteractionManager } from 'react-native';
import { getRewardedAdUnitId, initializeAdMob } from '../lib/adMob';
import { captureAnalyticsEvent } from '../lib/analytics';
import { getGoogleMobileAds } from '../lib/googleMobileAds';
import {
  claimRewardedAdXp,
  fetchRewardedAdDailyStatus,
} from '../lib/rewardedAdXp';
import { REWARDED_ADS_PER_DAY, XP_PER_REWARDED_AD } from '../lib/xpRank';
import { useAuthStore } from '../store/authStore';
import { useProfileStore } from '../store/profileStore';

const REWARDED_REQUEST_OPTIONS = {
  // Safer default when ATT is denied; still serves inventory.
  requestNonPersonalizedAdsOnly: true,
} as const;

const AUTO_RETRY_DELAYS_MS = [3_000, 10_000] as const;

type RewardedAdInstance = {
  loaded: boolean;
  load: () => void;
  show: () => Promise<void> | void;
  addAdEventListener: (
    type: string,
    listener: (...args: unknown[]) => void
  ) => () => void;
};

export type UseRewardedAdResult = {
  /** True when under daily cap and a rewarded ad is ready to show. */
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

export function useRewardedAd(): UseRewardedAdResult {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const accessToken = useAuthStore((state) => state.session?.access_token ?? null);
  const fetchProfile = useProfileStore((state) => state.fetchProfile);

  const [isLoaded, setIsLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isShowing, setIsShowing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adsRemaining, setAdsRemaining] = useState(0);
  const [statusReady, setStatusReady] = useState(false);

  const adRef = useRef<RewardedAdInstance | null>(null);
  const unsubscribersRef = useRef<(() => void)[]>([]);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryCountRef = useRef(0);
  const reportedFailureThisCycleRef = useRef(false);
  const adMobReadyRef = useRef(false);
  const earnedRewardRef = useRef(false);
  const claimingRef = useRef(false);
  const adsRemainingRef = useRef(0);
  const loadInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const userIdRef = useRef(userId);
  const accessTokenRef = useRef(accessToken);
  const fetchProfileRef = useRef(fetchProfile);
  const retryLoadRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    adsRemainingRef.current = adsRemaining;
  }, [adsRemaining]);

  useEffect(() => {
    userIdRef.current = userId;
    accessTokenRef.current = accessToken;
    fetchProfileRef.current = fetchProfile;
  }, [accessToken, fetchProfile, userId]);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const clearListeners = useCallback(() => {
    for (const unsubscribe of unsubscribersRef.current) {
      unsubscribe();
    }
    unsubscribersRef.current = [];
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!userIdRef.current) {
      setAdsRemaining(0);
      return;
    }
    const status = await fetchRewardedAdDailyStatus();
    if (!status || !mountedRef.current) {
      return;
    }
    setAdsRemaining(status.adsRemaining);
  }, []);

  const loadAd = useCallback(() => {
    if (!mountedRef.current) {
      return;
    }
    if (adsRemainingRef.current <= 0) {
      clearRetryTimer();
      setIsLoaded(false);
      setIsLoading(false);
      setLoadFailed(false);
      return;
    }
    if (loadInFlightRef.current) {
      return;
    }

    const ads = getGoogleMobileAds();
    if (!ads) {
      setIsLoading(false);
      setIsLoaded(false);
      setLoadFailed(true);
      return;
    }

    clearRetryTimer();
    clearListeners();
    loadInFlightRef.current = true;
    setIsLoading(true);
    setIsLoaded(false);
    setLoadFailed(false);

    const adUnitId = getRewardedAdUnitId();
    const rewarded = ads.RewardedAd.createForAdRequest(
      adUnitId,
      REWARDED_REQUEST_OPTIONS
    ) as unknown as RewardedAdInstance;
    adRef.current = rewarded;

    const unsubLoaded = rewarded.addAdEventListener(
      ads.RewardedAdEventType.LOADED,
      () => {
        if (!mountedRef.current) {
          return;
        }
        const attempt = autoRetryCountRef.current;
        loadInFlightRef.current = false;
        autoRetryCountRef.current = 0;
        reportedFailureThisCycleRef.current = false;
        setIsLoading(false);
        setIsLoaded(true);
        setLoadFailed(false);
        captureAnalyticsEvent('rewarded_ad_loaded', { attempt });
      }
    );

    const unsubError = rewarded.addAdEventListener(
      ads.AdEventType.ERROR,
      (error) => {
        loadInFlightRef.current = false;
        clearListeners();
        adRef.current = null;
        if (!mountedRef.current) {
          return;
        }
        setIsLoaded(false);

        const attempt = autoRetryCountRef.current;
        const adError = error as Error & { reason?: string; code?: string };
        const reason = adError.reason ?? 'unknown';
        const code = adError.code ?? 'unknown';
        const message = adError.message ?? 'Unknown AdMob error';

        if (!reportedFailureThisCycleRef.current) {
          reportedFailureThisCycleRef.current = true;
          captureAnalyticsEvent('rewarded_ad_load_failed', {
            reason,
            code,
            message: message.slice(0, 200),
            attempt,
          });
          Sentry.captureMessage('Rewarded ad failed to load', {
            level: 'warning',
            tags: {
              ad_error_reason: reason,
              ad_error_code: code,
            },
            extra: {
              message,
              adUnitId,
              attempt,
            },
          });
        }

        const retryDelay = AUTO_RETRY_DELAYS_MS[attempt];
        if (retryDelay !== undefined && adsRemainingRef.current > 0) {
          autoRetryCountRef.current = attempt + 1;
          setIsLoading(true);
          setLoadFailed(false);
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            loadAd();
          }, retryDelay);
          return;
        }

        setIsLoading(false);
        setLoadFailed(true);
      }
    );

    const unsubEarned = rewarded.addAdEventListener(
      ads.RewardedAdEventType.EARNED_REWARD,
      () => {
        earnedRewardRef.current = true;
      }
    );

    const unsubClosed = rewarded.addAdEventListener(
      ads.AdEventType.CLOSED,
      () => {
        setIsShowing(false);
        setIsLoaded(false);
        adRef.current = null;
        clearListeners();

        const didEarn = earnedRewardRef.current;
        earnedRewardRef.current = false;

        if (!didEarn) {
          Alert.alert(
            'Ad not finished',
            `Watch the full ad to earn +${XP_PER_REWARDED_AD} XP.`
          );
          if (adsRemainingRef.current > 0) {
            autoRetryCountRef.current = 0;
            reportedFailureThisCycleRef.current = false;
            loadAd();
          }
          return;
        }

        if (claimingRef.current) {
          return;
        }
        claimingRef.current = true;

        void (async () => {
          try {
            const result = await claimRewardedAdXp();
            if (!mountedRef.current) {
              return;
            }
            if (result.ok) {
              setAdsRemaining(result.adsRemaining);
              adsRemainingRef.current = result.adsRemaining;
              const uid = userIdRef.current;
              if (uid) {
                await fetchProfileRef.current(uid, accessTokenRef.current);
              }
              if (result.adsRemaining > 0) {
                autoRetryCountRef.current = 0;
                reportedFailureThisCycleRef.current = false;
                loadAd();
              }
              return;
            }

            if (typeof result.adsRemaining === 'number') {
              setAdsRemaining(result.adsRemaining);
              adsRemainingRef.current = result.adsRemaining;
            } else {
              await refreshStatus();
            }

            Alert.alert(
              result.code === 'daily_cap'
                ? 'Daily limit reached'
                : 'Reward failed',
              result.message
            );

            if ((result.adsRemaining ?? adsRemainingRef.current) > 0) {
              autoRetryCountRef.current = 0;
              reportedFailureThisCycleRef.current = false;
              loadAd();
            }
          } finally {
            claimingRef.current = false;
          }
        })();
      }
    );

    unsubscribersRef.current = [
      unsubLoaded,
      unsubError,
      unsubEarned,
      unsubClosed,
    ];

    rewarded.load();
  }, [clearListeners, clearRetryTimer, refreshStatus]);

  const retryLoad = useCallback(() => {
    if (
      !userIdRef.current ||
      isShowing ||
      claimingRef.current ||
      adsRemainingRef.current <= 0 ||
      loadInFlightRef.current
    ) {
      return;
    }

    clearRetryTimer();
    autoRetryCountRef.current = 0;
    reportedFailureThisCycleRef.current = false;

    if (!getGoogleMobileAds()) {
      setIsLoading(false);
      setLoadFailed(true);
      return;
    }

    if (!adMobReadyRef.current) {
      setIsLoading(true);
      setLoadFailed(false);
      void initializeAdMob()
        .then(() => {
          if (!mountedRef.current) {
            return;
          }
          adMobReadyRef.current = true;
          loadAd();
        })
        .catch(() => {
          if (!mountedRef.current) {
            return;
          }
          setIsLoading(false);
          setLoadFailed(true);
        });
      return;
    }

    loadAd();
  }, [clearRetryTimer, isShowing, loadAd]);

  useEffect(() => {
    retryLoadRef.current = retryLoad;
  }, [retryLoad]);

  useEffect(() => {
    if (!userId) {
      clearRetryTimer();
      clearListeners();
      adRef.current = null;
      loadInFlightRef.current = false;
      autoRetryCountRef.current = 0;
      reportedFailureThisCycleRef.current = false;
      setIsLoaded(false);
      setIsLoading(false);
      setIsShowing(false);
      setLoadFailed(false);
      setAdsRemaining(0);
      setStatusReady(false);
      return;
    }

    let cancelled = false;

    void (async () => {
      // Status only on mount. Never touch the AdMob native module here —
      // that was freezing every tab switch while Metro/native re-registered views.
      const status = await fetchRewardedAdDailyStatus();
      if (cancelled) {
        return;
      }
      const remaining = status?.adsRemaining ?? REWARDED_ADS_PER_DAY;
      setAdsRemaining(remaining);
      adsRemainingRef.current = remaining;
      setStatusReady(true);
    })();

    return () => {
      cancelled = true;
      clearRetryTimer();
      clearListeners();
      adRef.current = null;
      loadInFlightRef.current = false;
    };
  }, [clearListeners, clearRetryTimer, userId]);

  const showAd = useCallback(() => {
    if (isShowing || claimingRef.current) {
      return;
    }
    if (adsRemainingRef.current <= 0) {
      Alert.alert(
        'Daily limit reached',
        'You already watched the max ads for today. Come back tomorrow.'
      );
      return;
    }
    const ad = adRef.current;
    if (!ad || !isLoaded || !ad.loaded) {
      if (!isLoading) {
        retryLoad();
      }
      Alert.alert(
        'Ad not ready',
        'The ad is still loading. Please try again in a moment.'
      );
      return;
    }

    if (AppState.currentState !== 'active') {
      Alert.alert('Ad not ready', 'Bring SkateU to the foreground and try again.');
      return;
    }

    setIsShowing(true);
    earnedRewardRef.current = false;
    captureAnalyticsEvent('rewarded_ad_show_tapped');

    const present = () => {
      try {
        const showPromise = ad.show();
        void Promise.resolve(showPromise).catch((error: unknown) => {
          if (!mountedRef.current) {
            return;
          }
          setIsShowing(false);
          setIsLoaded(false);
          adRef.current = null;
          const message =
            error instanceof Error ? error.message.slice(0, 200) : 'unknown';
          captureAnalyticsEvent('rewarded_ad_show_failed', { message });
          Sentry.captureException(error, {
            tags: { area: 'rewarded_ad_show' },
          });
          Alert.alert('Ad failed', 'Could not show the ad. Please try again.');
          retryLoad();
        });
      } catch (error: unknown) {
        if (!mountedRef.current) {
          return;
        }
        setIsShowing(false);
        setIsLoaded(false);
        adRef.current = null;
        const message =
          error instanceof Error ? error.message.slice(0, 200) : 'unknown';
        captureAnalyticsEvent('rewarded_ad_show_failed', {
          message,
          sync: true,
        });
        Sentry.captureException(error, {
          tags: { area: 'rewarded_ad_show_sync' },
        });
        Alert.alert('Ad failed', 'Could not show the ad. Please try again.');
        retryLoad();
      }
    };

    InteractionManager.runAfterInteractions(() => {
      setTimeout(present, 50);
    });
  }, [isLoaded, isLoading, isShowing, retryLoad]);

  return {
    canShowCta: adsRemaining > 0 && isLoaded && !isShowing,
    adsRemaining,
    statusReady,
    isLoaded,
    isLoading,
    isShowing,
    loadFailed,
    showAd,
    retryLoad,
    refreshStatus,
  };
}
