import { ActivityIndicator, Text, View } from 'react-native';
import {
  ACHIEVEMENT_CATEGORIES,
  ACHIEVEMENT_CATEGORY_LABELS,
  ACHIEVEMENT_COUNT,
  achievementsForCategory,
} from '../constants/achievements';
import { colors } from '../constants/colors';
import type {
  AchievementProgressMetrics,
  UnlockedAchievement,
} from '../types/achievements';
import AchievementCard from './achievement-card';

type ProfileAchievementsPanelProps = {
  unlocked: UnlockedAchievement[];
  progress: AchievementProgressMetrics;
  loading: boolean;
  error: string | null;
};

export default function ProfileAchievementsPanel({
  unlocked,
  progress,
  loading,
  error,
}: ProfileAchievementsPanelProps) {
  const unlockedAtByKey = new Map(
    unlocked.map((row) => [row.achievementKey, row.unlockedAt] as const)
  );

  if (loading && unlocked.length === 0) {
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading achievements"
        className="mt-6 items-center rounded-2xl bg-field px-4 py-6"
      >
        <ActivityIndicator size="small" color={colors.ink} />
        <Text className="mt-2 font-outfit-medium text-sm text-muted">
          Loading badges…
        </Text>
      </View>
    );
  }

  if (error && unlocked.length === 0) {
    return (
      <View className="mt-4 rounded-2xl bg-field p-6">
        <Text className="font-outfit-medium text-sm text-muted">{error}</Text>
      </View>
    );
  }

  return (
    <View className="mt-4">
      <Text className="mb-3 font-outfit-medium text-sm text-muted">
        {unlocked.length} / {ACHIEVEMENT_COUNT} unlocked
      </Text>

      {ACHIEVEMENT_CATEGORIES.map((category) => {
        const items = achievementsForCategory(category);
        return (
          <View key={category} className="mb-4">
            <Text className="mb-2 font-outfit-bold text-sm text-ink">
              {ACHIEVEMENT_CATEGORY_LABELS[category]}
            </Text>
            {items.map((achievement) => (
              <AchievementCard
                key={achievement.key}
                achievement={achievement}
                progress={progress}
                unlockedAt={unlockedAtByKey.get(achievement.key) ?? null}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}
