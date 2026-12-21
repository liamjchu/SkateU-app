import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useRewardedAd } from '../hooks/useRewardedAd';
import { colors } from '../constants/colors';
import {
  formatRewardedAdResetLabel,
  REWARDED_ADS_PER_DAY,
} from '../lib/xpRank';

/**
 * Isolated from the XP bar so a native AdMob failure cannot take down Profile.
 * Parent should only mount this after the tab transition has settled.
 */
export default function ProfileRewardedAdCta() {
  const adsSupported = Platform.OS === 'ios' || Platform.OS === 'android';
  const {
    canShowCta,
    adsRemaining,
    statusReady,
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
    if (!showCapTimer) {
      return;
    }
    setResetLabel(formatRewardedAdResetLabel());
    const id = setInterval(() => {
      setResetLabel(formatRewardedAdResetLabel());
    }, 1000);
    return () => clearInterval(id);
  }, [showCapTimer]);

  if (!adsSupported || !statusReady) {
    return null;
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
        accessibilityLabel={`Watch ad for plus 5 XP, ${remainingLabel}`}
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
            Watch ad for +5 XP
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
