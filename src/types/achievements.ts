export const ACHIEVEMENT_CATEGORIES = [
  'spot_discovery',
  'state_exploration',
  'community',
  'streaks',
] as const;

export type AchievementCategory = (typeof ACHIEVEMENT_CATEGORIES)[number];

export const ACHIEVEMENT_METRICS = [
  'spots_count',
  'distinct_states',
  'likes_given',
  'comments_given',
  'likes_received',
  'current_streak',
] as const;

export type AchievementMetric = (typeof ACHIEVEMENT_METRICS)[number];

export const ACHIEVEMENT_KEYS = [
  'first_drop_in',
  'local_scout',
  'spot_cartographer',
  'street_legend',
  'out_of_state_drop',
  'road_trip_scout',
  'regional_cartographer',
  'cross_country_tour',
  'hype_crew',
  'chatterbox',
  'session_regular',
  'crowd_favorite',
  'weekend_warrior',
  'seven_day_push',
  'thirty_day_grinder',
] as const;

export type AchievementKey = (typeof ACHIEVEMENT_KEYS)[number];

export type AchievementDefinition = {
  key: AchievementKey;
  title: string;
  description: string;
  category: AchievementCategory;
  xp: number;
  metric: AchievementMetric;
  threshold: number;
};

export type UnlockedAchievement = {
  achievementKey: AchievementKey;
  xpAwarded: number;
  unlockedAt: string;
};

export type AchievementProgressMetrics = {
  spotsCount: number;
  distinctStates: number;
  likesGiven: number;
  commentsGiven: number;
  likesReceived: number;
  currentStreak: number;
};

export type AchievementProgressPayload = {
  unlocked: UnlockedAchievement[];
  progress: AchievementProgressMetrics;
};
