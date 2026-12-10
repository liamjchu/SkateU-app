import { Ionicons } from '@expo/vector-icons';
import { Platform, Pressable, Text, View } from 'react-native';
import { useRewardedAd } from '../hooks/useRewardedAd';
import { colors } from '../constants/colors';
import { formatXpToNextLabel, rankProgress } from '../lib/xpRank';

type ProfileXpPanelProps = {
  xpTotal: number;
};

export default function ProfileXpPanel({ xpTotal }: ProfileXpPanelProps) {
  const progress = rankProgress(xpTotal);
  const progressLabel = formatXpToNextLabel(xpTotal);
  const isIos = Platform.OS === 'ios';
  const { canShowCta, showAd } = useRewardedAd();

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
        {isIos && canShowCta ? (
          <Pressable
            onPress={showAd}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Watch ad for plus 5 XP"
            className="flex-row items-center"
          >
            <Ionicons
              name="play-circle"
              size={16}
              color={colors.accent}
              style={{ marginRight: 4 }}
            />
            <Text className="font-outfit-semibold text-sm text-accent">
              Watch ad for +5 XP
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
