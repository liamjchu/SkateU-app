import { useEffect } from 'react';
import { ACHIEVEMENT_KEYS, type AchievementKey } from '../types/achievements';
import { useAuthStore } from '../store/authStore';
import { useProfileStore } from '../store/profileStore';
import { supabase } from '../lib/supabase';

function isAchievementKey(value: unknown): value is AchievementKey {
  return (
    typeof value === 'string' &&
    (ACHIEVEMENT_KEYS as readonly string[]).includes(value)
  );
}

/**
 * Subscribes to new user_achievements rows for the signed-in user and
 * refreshes profile XP so the XP panel stays in sync.
 */
export function useAchievementUnlocks() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const accessToken = useAuthStore((state) => state.session?.access_token ?? null);
  const fetchProfile = useProfileStore((state) => state.fetchProfile);

  useEffect(() => {
    if (!userId) {
      return;
    }

    const channel = supabase
      .channel(`user-achievements:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'user_achievements',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as {
            achievement_key?: unknown;
          };
          if (!isAchievementKey(row.achievement_key)) {
            return;
          }
          if (accessToken) {
            void fetchProfile(userId, accessToken);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [accessToken, fetchProfile, userId]);
}
