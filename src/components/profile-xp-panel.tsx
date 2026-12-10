import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useRewardedAd } from '../hooks/useRewardedAd';
import { colors } from '../constants/colors';
import {
  formatRewardedAdResetLabel,
  formatXpToNextLabel,
  rankProgress,
  REWARDED_ADS_PER_DAY,
} from '../lib/xpRank';

type ProfileXpPanelProps = {
  xpTotal: number;
};

export default function ProfileXpPanel({ xpTotal }: ProfileXpPanelProps) {
  const progress = rankProgress(xpTotal);
  const progressLabel = formatXpToNextLabel(xpTotal);
  const isIos = Platform.OS === 'ios';
  const {
    canShowCta,
    adsRemaining,
    statusReady,
    isShowing,
    showAd,
  } = useRewardedAd();

  const [resetLabel, setResetLabel] = useState(() =>
    formatRewardedAdResetLabel()
  );
  const showCapTimer = isIos && statusReady && adsRemaining <= 0;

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

  const remainingLabel = `${adsRemaining}/${REWARDED_ADS_PER_DAY} remaining`;

  let adStatus: ReactNode = null;
  if (isIos && statusReady) {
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
    } else {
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
    }
  }

  return (
    <View className="mt-4 w-full">
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={progressLabel}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
        className="h-1.5 overflow-hidden rounded-full bg-surface-soft"
      >
        <View
          className="h-1.5 rounded-full bg-accent"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </View>
      <View className="mt-1.5 flex-row items-center justify-between">
        <Text className="font-outfit-medium text-sm text-muted">
          {progressLabel}
        </Text>
        {adStatus}
      </View>
    </View>
  );
}
