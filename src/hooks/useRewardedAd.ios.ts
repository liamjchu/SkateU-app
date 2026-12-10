import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import {
  AdEventType,
  RewardedAd,
  RewardedAdEventType,
} from 'react-native-google-mobile-ads';
import { getRewardedAdUnitId, initializeAdMob } from '../lib/adMob';
import {
  claimRewardedAdXp,
  fetchRewardedAdDailyStatus,
} from '../lib/rewardedAdXp';
import { REWARDED_ADS_PER_DAY } from '../lib/xpRank';
import { useAuthStore } from '../store/authStore';
import { useProfileStore } from '../store/profileStore';

export type UseRewardedAdResult = {
  /** True when under daily cap and a rewarded ad is ready to show. */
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

export function useRewardedAd(): UseRewardedAdResult {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const accessToken = useAuthStore((state) => state.session?.access_token ?? null);
  const fetchProfile = useProfileStore((state) => state.fetchProfile);

  const [isLoaded, setIsLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isShowing, setIsShowing] = useState(false);
  const [adsRemaining, setAdsRemaining] = useState(0);
  const [statusReady, setStatusReady] = useState(false);

  const adRef = useRef<RewardedAd | null>(null);
  const unsubscribersRef = useRef<Array<() => void>>([]);
  const earnedRewardRef = useRef(false);
  const claimingRef = useRef(false);
  const adsRemainingRef = useRef(0);
  const loadInFlightRef = useRef(false);
  const userIdRef = useRef(userId);
  const accessTokenRef = useRef(accessToken);
  const fetchProfileRef = useRef(fetchProfile);

  useEffect(() => {
    adsRemainingRef.current = adsRemaining;
  }, [adsRemaining]);

  useEffect(() => {
    userIdRef.current = userId;
    accessTokenRef.current = accessToken;
    fetchProfileRef.current = fetchProfile;
  }, [accessToken, fetchProfile, userId]);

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
    if (!status) {
      return;
    }
    setAdsRemaining(status.adsRemaining);
  }, []);

  const loadAd = useCallback(() => {
    if (adsRemainingRef.current <= 0) {
      setIsLoaded(false);
      setIsLoading(false);
      return;
    }
    if (loadInFlightRef.current) {
      return;
    }

    clearListeners();
    loadInFlightRef.current = true;
    setIsLoading(true);
    setIsLoaded(false);

    const rewarded = RewardedAd.createForAdRequest(getRewardedAdUnitId());
    adRef.current = rewarded;

    const unsubLoaded = rewarded.addAdEventListener(
      RewardedAdEventType.LOADED,
      () => {
        loadInFlightRef.current = false;
        setIsLoading(false);
        setIsLoaded(true);
      }
    );

    const unsubError = rewarded.addAdEventListener(AdEventType.ERROR, () => {
      loadInFlightRef.current = false;
      setIsLoading(false);
      setIsLoaded(false);
      adRef.current = null;
    });

    const unsubEarned = rewarded.addAdEventListener(
      RewardedAdEventType.EARNED_REWARD,
      () => {
        earnedRewardRef.current = true;
      }
    );

    const unsubClosed = rewarded.addAdEventListener(AdEventType.CLOSED, () => {
      setIsShowing(false);
      setIsLoaded(false);
      adRef.current = null;
      clearListeners();

      const didEarn = earnedRewardRef.current;
      earnedRewardRef.current = false;

      if (!didEarn) {
        Alert.alert('Ad not finished', 'Watch the full ad to earn +5 XP.');
        if (adsRemainingRef.current > 0) {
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
          if (result.ok) {
            setAdsRemaining(result.adsRemaining);
            const uid = userIdRef.current;
            if (uid) {
              await fetchProfileRef.current(uid, accessTokenRef.current);
            }
            if (result.adsRemaining > 0) {
              loadAd();
            }
            return;
          }

          if (typeof result.adsRemaining === 'number') {
            setAdsRemaining(result.adsRemaining);
          } else {
            await refreshStatus();
          }

          Alert.alert(
            result.code === 'daily_cap' ? 'Daily limit reached' : 'Reward failed',
            result.message
          );

          if ((result.adsRemaining ?? adsRemainingRef.current) > 0) {
            loadAd();
          }
        } finally {
          claimingRef.current = false;
        }
      })();
    });

    unsubscribersRef.current = [
      unsubLoaded,
      unsubError,
      unsubEarned,
      unsubClosed,
    ];

    rewarded.load();
  }, [clearListeners, refreshStatus]);

  useEffect(() => {
    if (!userId) {
      setIsLoaded(false);
      setIsLoading(false);
      setIsShowing(false);
      setAdsRemaining(0);
      setStatusReady(false);
      clearListeners();
      adRef.current = null;
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        await initializeAdMob();
      } catch {
        if (!cancelled) {
          setStatusReady(true);
        }
        return;
      }
      if (cancelled) {
        return;
      }
      const status = await fetchRewardedAdDailyStatus();
      if (cancelled) {
        return;
      }
      const remaining = status?.adsRemaining ?? REWARDED_ADS_PER_DAY;
      setAdsRemaining(remaining);
      adsRemainingRef.current = remaining;
      setStatusReady(true);
      if (remaining > 0) {
        loadAd();
      }
    })();

    return () => {
      cancelled = true;
      clearListeners();
      adRef.current = null;
      loadInFlightRef.current = false;
    };
  }, [clearListeners, loadAd, userId]);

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
    if (!ad || !isLoaded) {
      Alert.alert(
        'Ad not ready',
        'The ad is still loading. Please try again in a moment.'
      );
      if (!isLoading) {
        loadAd();
      }
      return;
    }

    setIsShowing(true);
    earnedRewardRef.current = false;
    void ad.show().catch(() => {
      setIsShowing(false);
      setIsLoaded(false);
      Alert.alert('Ad failed', 'Could not show the ad. Please try again.');
      loadAd();
    });
  }, [isLoaded, isLoading, isShowing, loadAd]);

  return {
    canShowCta: adsRemaining > 0 && isLoaded && !isShowing,
    adsRemaining,
    statusReady,
    isLoaded,
    isLoading,
    isShowing,
    showAd,
    refreshStatus,
  };
}
