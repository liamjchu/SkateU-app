import {
  ACHIEVEMENT_CATEGORIES,
  type AchievementCategory,
  type AchievementDefinition,
  type AchievementKey,
  type AchievementMetric,
  type AchievementProgressMetrics,
} from '../types/achievements';

export { ACHIEVEMENT_CATEGORIES };

export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  // Category A: Spot Discovery
  {
    key: 'first_drop_in',
    title: 'First Drop-In',
    description: 'Upload 1 skate spot',
    category: 'spot_discovery',
    xp: 25,
    metric: 'spots_count',
    threshold: 1,
  },
  {
    key: 'local_scout',
    title: 'Local Scout',
    description: 'Upload 10 skate spots',
    category: 'spot_discovery',
    xp: 100,
    metric: 'spots_count',
    threshold: 10,
  },
  {
    key: 'spot_cartographer',
    title: 'Spot Cartographer',
    description: 'Upload 30 skate spots',
    category: 'spot_discovery',
    xp: 300,
    metric: 'spots_count',
    threshold: 30,
  },
  {
    key: 'street_legend',
    title: 'Street Legend',
    description: 'Upload 100 skate spots',
    category: 'spot_discovery',
    xp: 800,
    metric: 'spots_count',
    threshold: 100,
  },
  // Category B: State & Country Exploration
  {
    key: 'out_of_state_drop',
    title: 'Out-of-State Drop',
    description: 'Upload skate spots in 2 different states/countries',
    category: 'state_exploration',
    xp: 75,
    metric: 'distinct_states',
    threshold: 2,
  },
  {
    key: 'road_trip_scout',
    title: 'Road Trip Scout',
    description: 'Upload skate spots in 4 different states/countries',
    category: 'state_exploration',
    xp: 200,
    metric: 'distinct_states',
    threshold: 4,
  },
  {
    key: 'regional_cartographer',
    title: 'Regional Cartographer',
    description: 'Upload skate spots in 7 different states/countries',
    category: 'state_exploration',
    xp: 400,
    metric: 'distinct_states',
    threshold: 7,
  },
  {
    key: 'cross_country_tour',
    title: 'Cross-Country Tour',
    description: 'Upload skate spots in 10 different states/countries',
    category: 'state_exploration',
    xp: 750,
    metric: 'distinct_states',
    threshold: 10,
  },
  // Category C: Community Engagement
  {
    key: 'hype_crew',
    title: 'Hype Crew',
    description: 'Give 10 likes on spots/clips',
    category: 'community',
    xp: 20,
    metric: 'likes_given',
    threshold: 10,
  },
  {
    key: 'chatterbox',
    title: 'Chatterbox',
    description: 'Leave 10 comments on spots',
    category: 'community',
    xp: 35,
    metric: 'comments_given',
    threshold: 10,
  },
  {
    key: 'session_regular',
    title: 'Session Regular',
    description: 'Leave 50 comments across the community',
    category: 'community',
    xp: 100,
    metric: 'comments_given',
    threshold: 50,
  },
  {
    key: 'crowd_favorite',
    title: 'Crowd Favorite',
    description: 'Receive 50 total likes across your uploaded spots',
    category: 'community',
    xp: 150,
    metric: 'likes_received',
    threshold: 50,
  },
  // Category D: Activity Streaks
  {
    key: 'weekend_warrior',
    title: 'Weekend Warrior',
    description: 'Log activity on 3 consecutive days',
    category: 'streaks',
    xp: 40,
    metric: 'current_streak',
    threshold: 3,
  },
  {
    key: 'seven_day_push',
    title: '7-Day Push',
    description: 'Maintain a 7-day activity streak',
    category: 'streaks',
    xp: 120,
    metric: 'current_streak',
    threshold: 7,
  },
  {
    key: 'thirty_day_grinder',
    title: '30-Day Grinder',
    description: 'Maintain a 30-day activity streak',
    category: 'streaks',
    xp: 400,
    metric: 'current_streak',
    threshold: 30,
  },
] as const;

export const ACHIEVEMENT_COUNT = ACHIEVEMENTS.length;

export const ACHIEVEMENT_TOTAL_XP = ACHIEVEMENTS.reduce(
  (sum, achievement) => sum + achievement.xp,
  0
);

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategory, string> =
  {
    spot_discovery: 'Spot Discovery',
    state_exploration: 'States & Countries',
    community: 'Community',
    streaks: 'Streaks',
  };

const ACHIEVEMENT_BY_KEY: Record<AchievementKey, AchievementDefinition> =
  ACHIEVEMENTS.reduce(
    (map, achievement) => {
      map[achievement.key] = achievement;
      return map;
    },
    {} as Record<AchievementKey, AchievementDefinition>
  );

export function getAchievementByKey(
  key: string
): AchievementDefinition | undefined {
  if (key in ACHIEVEMENT_BY_KEY) {
    return ACHIEVEMENT_BY_KEY[key as AchievementKey];
  }
  return undefined;
}

export function achievementsForCategory(
  category: AchievementCategory
): AchievementDefinition[] {
  return ACHIEVEMENTS.filter((achievement) => achievement.category === category);
}

const METRIC_TO_PROGRESS_KEY: Record<
  AchievementMetric,
  keyof AchievementProgressMetrics
> = {
  spots_count: 'spotsCount',
  distinct_states: 'distinctStates',
  likes_given: 'likesGiven',
  comments_given: 'commentsGiven',
  likes_received: 'likesReceived',
  current_streak: 'currentStreak',
};

export function metricValue(
  progress: AchievementProgressMetrics,
  metric: AchievementMetric
): number {
  return progress[METRIC_TO_PROGRESS_KEY[metric]];
}

export function achievementProgressFraction(
  progress: AchievementProgressMetrics,
  achievement: AchievementDefinition
): number {
  if (achievement.threshold <= 0) {
    return 1;
  }
  return Math.min(1, metricValue(progress, achievement.metric) / achievement.threshold);
}

export function formatAchievementProgressLabel(
  progress: AchievementProgressMetrics,
  achievement: AchievementDefinition
): string {
  const current = Math.min(
    metricValue(progress, achievement.metric),
    achievement.threshold
  );
  const unit =
    achievement.metric === 'distinct_states'
      ? 'states/countries'
      : achievement.metric === 'spots_count'
        ? 'spots'
        : achievement.metric === 'likes_given' ||
            achievement.metric === 'likes_received'
          ? 'likes'
          : achievement.metric === 'comments_given'
            ? 'comments'
            : 'days';
  return `${current} / ${achievement.threshold} ${unit}`;
}
