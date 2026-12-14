import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { getClientStorage } from '../lib/clientStorage';
import {
  rankFromXp,
  type XpEventReason,
  type XpRank,
} from '../lib/xpRank';

export const XP_FEEDBACK_CACHE_KEY = '@skateu:xp-feedback';

export type XpRankUp = {
  rank: XpRank;
};

type XpFeedbackState = {
  lastSeenUserId: string | null;
  lastSeenXp: number | null;
  hasHydrated: boolean;
  rankUp: XpRankUp | null;
  setHasHydrated: (hasHydrated: boolean) => void;
  applyXpSnapshot: (
    userId: string,
    xpTotal: number,
    reasonHint?: XpEventReason | null
  ) => void;
  clearRankUp: () => void;
  resetForUser: () => void;
};

export const useXpFeedbackStore = create<XpFeedbackState>()(
  persist(
    (set, get) => ({
      lastSeenUserId: null,
      lastSeenXp: null,
      hasHydrated: false,
      rankUp: null,
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
      applyXpSnapshot: (userId, xpTotal, _reasonHint) => {
        const current = get();
        if (
          current.lastSeenUserId !== userId ||
          current.lastSeenXp === null
        ) {
          set({
            lastSeenUserId: userId,
            lastSeenXp: xpTotal,
            rankUp: null,
          });
          return;
        }

        const previousXp = current.lastSeenXp;
        if (xpTotal === previousXp) {
          return;
        }

        if (xpTotal < previousXp) {
          set({ lastSeenXp: xpTotal });
          return;
        }

        const previousRank = rankFromXp(previousXp);
        const nextRank = rankFromXp(xpTotal);
        if (nextRank !== previousRank) {
          set({
            lastSeenXp: xpTotal,
            rankUp: { rank: nextRank },
          });
          return;
        }

        set({
          lastSeenXp: xpTotal,
        });
      },
      clearRankUp: () => set({ rankUp: null }),
      resetForUser: () =>
        set({
          lastSeenUserId: null,
          lastSeenXp: null,
          rankUp: null,
        }),
    }),
    {
      name: XP_FEEDBACK_CACHE_KEY,
      storage: createJSONStorage(getClientStorage),
      skipHydration: true,
      onRehydrateStorage: () => () => {
        useXpFeedbackStore.getState().setHasHydrated(true);
      },
      partialize: (state) => ({
        lastSeenUserId: state.lastSeenUserId,
        lastSeenXp: state.lastSeenXp,
      }),
    }
  )
);
