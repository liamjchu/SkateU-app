import { ACHIEVEMENT_KEYS, type AchievementKey } from '../types/achievements';
import type {
  AchievementProgressMetrics,
  AchievementProgressPayload,
  UnlockedAchievement,
} from '../types/achievements';
import { supabase } from './supabase';

type RpcUnlockedRow = {
  achievement_key?: unknown;
  xp_awarded?: unknown;
  unlocked_at?: unknown;
};

type RpcProgress = {
  spots_count?: unknown;
  distinct_states?: unknown;
  likes_given?: unknown;
  comments_given?: unknown;
  likes_received?: unknown;
  current_streak?: unknown;
};

type RpcPayload = {
  ok?: unknown;
  code?: unknown;
  unlocked?: unknown;
  progress?: unknown;
};

const EMPTY_PROGRESS: AchievementProgressMetrics = {
  spotsCount: 0,
  distinctStates: 0,
  likesGiven: 0,
  commentsGiven: 0,
  likesReceived: 0,
  currentStreak: 0,
};

function asNonNegInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  return 0;
}

function isAchievementKey(value: unknown): value is AchievementKey {
  return (
    typeof value === 'string' &&
    (ACHIEVEMENT_KEYS as readonly string[]).includes(value)
  );
}

function parseUnlocked(value: unknown): UnlockedAchievement[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const unlocked: UnlockedAchievement[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') {
      continue;
    }
    const record = row as RpcUnlockedRow;
    if (!isAchievementKey(record.achievement_key)) {
      continue;
    }
    const xpAwarded = asNonNegInt(record.xp_awarded);
    if (xpAwarded <= 0) {
      continue;
    }
    const unlockedAt =
      typeof record.unlocked_at === 'string' ? record.unlocked_at : '';
    unlocked.push({
      achievementKey: record.achievement_key,
      xpAwarded,
      unlockedAt,
    });
  }
  return unlocked;
}

function parseProgress(value: unknown): AchievementProgressMetrics {
  if (!value || typeof value !== 'object') {
    return EMPTY_PROGRESS;
  }
  const record = value as RpcProgress;
  return {
    spotsCount: asNonNegInt(record.spots_count),
    distinctStates: asNonNegInt(record.distinct_states),
    likesGiven: asNonNegInt(record.likes_given),
    commentsGiven: asNonNegInt(record.comments_given),
    likesReceived: asNonNegInt(record.likes_received),
    currentStreak: asNonNegInt(record.current_streak),
  };
}

export function parseAchievementProgressPayload(
  value: unknown
): AchievementProgressPayload | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as RpcPayload;
  if (record.ok !== true) {
    return null;
  }
  return {
    unlocked: parseUnlocked(record.unlocked),
    progress: parseProgress(record.progress),
  };
}

export async function fetchMyAchievementProgress(): Promise<AchievementProgressPayload> {
  const { data, error } = await supabase.rpc('get_my_achievement_progress');
  if (error) {
    throw error;
  }
  const parsed = parseAchievementProgressPayload(data);
  if (!parsed) {
    throw new Error('Unable to load achievements.');
  }
  return parsed;
}
