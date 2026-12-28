import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useRewardedAd } from '../hooks/useRewardedAd';
import { colors } from '../constants/colors';
import {
  formatRewardedAdResetLabel,
  REWARDED_ADS_PER_DAY,
  XP_PER_REWARDED_AD,
} from '../lib/xpRank';

type ProfileRewardedAdCtaProps = {
  /** Start a load as soon as daily status is known. Only set after a tap. */
  autoLoad?: boolean;
};

/**
 * Isolated from the XP bar so a native AdMob failure cannot take down Profile.
 * Parent must only mount this after an explicit user tap — never on tab open.
 */
export default function ProfileRewardedAdCta({
  autoLoad = false,
}: ProfileRewardedAdCtaProps) {
  const adsSupported = Platform.OS === 'ios';
  const {
    canShowCta,
    adsRemaining,
    statusReady,
    isLoaded,
    isLoading,
    isShowing,
    loadFailed,
    showAd,
    retryLoad,
  } = useRewardedAd();

  const [resetLabel, setResetLabel] = useState(() =>
    formatRewardedAdResetLabel()
  );
  const showCapTimer = adsSupported && statusReady && adsRemaining <= 0;

  useEffect(() => {
    if (
      !autoLoad ||
      !statusReady ||
      adsRemaining <= 0 ||
      isLoaded ||
      isLoading ||
      isShowing
    ) {
      return;
    }
    retryLoad();
  }, [
    adsRemaining,
    autoLoad,
    isLoaded,
    isLoading,
    isShowing,
    retryLoad,
    statusReady,
  ]);

  useEffect(() => {
    if (!showCapTimer) {
      return;
    }
    setResetLabel(formatRewardedAdResetLabel());
    const id = setInterval(() => {
      setResetLabel(formatRewardedAdResetLabel());
    }, 1000);
    return () => clearInterval(id);
  }, [showCapTimer]);

  if (!adsSupported) {
    return null;
  }

  if (!statusReady) {
    if (!autoLoad) {
      return null;
    }
    return (
      <Text className="font-outfit-medium text-sm text-muted">Loading ad…</Text>
    );
  }

  const remainingLabel = `${adsRemaining}/${REWARDED_ADS_PER_DAY} remaining`;

  let adStatus: ReactNode = null;
  if (adsRemaining <= 0) {
    adStatus = (
      <View className="items-end">
        <Text className="font-outfit-medium text-sm text-muted">
          {resetLabel}
        </Text>
        <Text className="font-outfit-medium text-xs text-muted">
          {remainingLabel}
        </Text>
      </View>
    );
  } else if (canShowCta) {
    adStatus = (
      <Pressable
        onPress={showAd}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Watch ad for plus ${XP_PER_REWARDED_AD} XP, ${remainingLabel}`}
        className="items-end"
      >
        <View className="flex-row items-center">
          <Ionicons
            name="play-circle"
            size={16}
            color={colors.accent}
            style={{ marginRight: 4 }}
          />
          <Text className="font-outfit-semibold text-sm text-accent">
            Watch ad for +{XP_PER_REWARDED_AD} XP
          </Text>
        </View>
        <Text className="font-outfit-medium text-xs text-muted">
          {remainingLabel}
        </Text>
      </Pressable>
    );
  } else if (isShowing || isLoading) {
    adStatus = (
      <View className="items-end">
        <Text className="font-outfit-medium text-sm text-muted">
          {isShowing ? 'Watching ad…' : 'Loading ad…'}
        </Text>
        <Text className="font-outfit-medium text-xs text-muted">
          {remainingLabel}
        </Text>
      </View>
    );
  } else {
    adStatus = (
      <Pressable
        onPress={retryLoad}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`No ad available right now, tap to retry, ${remainingLabel}`}
        className="items-end"
      >
        <Text className="font-outfit-medium text-sm text-muted">
          {loadFailed ? 'No ad available · Retry' : 'Tap to load ad'}
        </Text>
        <Text className="font-outfit-medium text-xs text-muted">
          {remainingLabel}
        </Text>
      </Pressable>
    );
  }

  return adStatus;
}
