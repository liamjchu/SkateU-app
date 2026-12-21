import { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  InteractionManager,
  type AppStateStatus,
} from 'react-native';
import { fetchMyAchievementProgress } from '../lib/achievementsApi';
import { useAuthStore } from '../store/authStore';
import type { AchievementProgressPayload } from '../types/achievements';

const EMPTY_PAYLOAD: AchievementProgressPayload = {
  unlocked: [],
  progress: {
    spotsCount: 0,
    distinctStates: 0,
    likesGiven: 0,
    commentsGiven: 0,
    likesReceived: 0,
    currentStreak: 0,
  },
};

export function useUserAchievements(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const userId = useAuthStore((state) => state.user?.id ?? null);

  const [payload, setPayload] =
    useState<AchievementProgressPayload>(EMPTY_PAYLOAD);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setPayload(EMPTY_PAYLOAD);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const next = await fetchMyAchievementProgress();
      setPayload(next);
    } catch {
      setError('Couldn’t load achievements right now.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    // Defer so mounting Profile does not compete with the tab transition.
    const handle = InteractionManager.runAfterInteractions(() => {
      void refresh();
    });
    return () => handle.cancel();
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || !userId) {
      return;
    }

    const onChange = (status: AppStateStatus) => {
      if (status === 'active') {
        void refresh();
      }
    };

    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, [enabled, refresh, userId]);

  return {
    unlocked: payload.unlocked,
    progress: payload.progress,
    unlockedCount: payload.unlocked.length,
    loading,
    error,
    refresh,
  };
}
