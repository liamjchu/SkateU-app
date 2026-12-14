import { Feather, Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import {
  formatAchievementProgressLabel,
  achievementProgressFraction,
} from '../constants/achievements';
import { colors } from '../constants/colors';
import type {
  AchievementDefinition,
  AchievementProgressMetrics,
} from '../types/achievements';

type AchievementCardProps = {
  achievement: AchievementDefinition;
  progress: AchievementProgressMetrics;
  unlockedAt: string | null;
};

function iconForAchievement(
  achievement: AchievementDefinition
): keyof typeof Ionicons.glyphMap {
  switch (achievement.category) {
    case 'spot_discovery':
      return 'map';
    case 'state_exploration':
      return 'navigate';
    case 'community':
      return 'heart';
    case 'streaks':
      return 'flame';
    default:
      return 'trophy';
  }
}

function formatUnlockedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Unlocked';
  }
  return `Unlocked ${date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

export default function AchievementCard({
  achievement,
  progress,
  unlockedAt,
}: AchievementCardProps) {
  const unlocked = unlockedAt != null;
  const fraction = unlocked
    ? 1
    : achievementProgressFraction(progress, achievement);
  const progressLabel = formatAchievementProgressLabel(progress, achievement);
  const iconName = iconForAchievement(achievement);

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`${achievement.title}. ${
        unlocked
          ? `Unlocked. Plus ${achievement.xp} XP.`
          : `${achievement.description}. ${progressLabel}. Plus ${achievement.xp} XP.`
      }`}
      className={`mb-3 rounded-2xl bg-field p-4 ${
        unlocked ? '' : 'opacity-90'
      }`}
    >
      <View className="flex-row items-start">
        <View
          className={`h-11 w-11 items-center justify-center rounded-xl ${
            unlocked ? 'bg-accent' : 'bg-surface-soft'
          }`}
        >
          <Ionicons
            name={iconName}
            size={20}
            color={unlocked ? colors.brand : colors.muted}
          />
        </View>

        <View className="ml-3 min-w-0 flex-1">
          <View className="flex-row items-start justify-between gap-2">
            <Text
              className={`min-w-0 flex-1 font-outfit-bold text-base ${
                unlocked ? 'text-ink' : 'text-muted'
              }`}
              numberOfLines={2}
            >
              {achievement.title}
            </Text>
            <View className="rounded-full bg-surface-soft px-2.5 py-1">
              <Text className="font-outfit-semibold text-xs text-ink">
                +{achievement.xp} XP
              </Text>
            </View>
          </View>

          <Text
            className="mt-1 font-outfit-medium text-sm text-muted"
            numberOfLines={3}
          >
            {achievement.description}
          </Text>

          {unlocked ? (
            <View className="mt-3 flex-row items-center">
              <Feather name="check-circle" size={14} color={colors.accent} />
              <Text className="ml-1.5 font-outfit-medium text-xs text-muted">
                {formatUnlockedDate(unlockedAt)}
              </Text>
            </View>
          ) : (
            <View className="mt-3">
              <View className="h-2 overflow-hidden rounded-full bg-surface-soft">
                <View
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.max(fraction * 100, fraction > 0 ? 4 : 0)}%` }}
                />
              </View>
              <Text className="mt-1.5 font-outfit-medium text-xs text-muted">
                {progressLabel}
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}
