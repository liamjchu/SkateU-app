import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { syncPendingDrafts } from '../lib/draftSync';
import { useAuthStore } from '../store/authStore';
import { useDraftSpotsStore } from '../store/draftSpotsStore';
import { useSpotsStore } from '../store/spotsStore';

/**
 * Auto-retry drafts that failed to publish while offline when the app
 * returns to the foreground or after a successful map spots fetch.
 */
export function useDraftSync(): void {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const accessToken = useAuthStore((state) => state.session?.access_token);
  const hasHydrated = useDraftSpotsStore((state) => state.hasHydrated);
  const spotsFromCache = useSpotsStore((state) => state.spotsFromCache);
  const spotsFetchedAt = useSpotsStore((state) => state.spotsFetchedAt);
  const spotsError = useSpotsStore((state) => state.error);
  const runningRef = useRef(false);

  const runSync = useRef(async () => {
    if (runningRef.current) {
      return;
    }
    const auth = useAuthStore.getState();
    const uid = auth.user?.id;
    const token = auth.session?.access_token;
    if (!uid || !token || !useDraftSpotsStore.getState().hasHydrated) {
      return;
    }

    runningRef.current = true;
    try {
      await syncPendingDrafts({
        userId: uid,
        accessToken: token,
        deps: {
          getDrafts: () => useDraftSpotsStore.getState().drafts,
          setDraftStatus: (...args) =>
            useDraftSpotsStore.getState().setDraftStatus(...args),
          deleteDraft: (id) => useDraftSpotsStore.getState().deleteDraft(id),
          addSpot: (input, tokenArg, options) =>
            useSpotsStore.getState().addSpot(input, tokenArg, options),
          resolvePlace: async (latitude, longitude) => {
            const { resolveSpotPlaceFromCoordinates } = await import(
              '../lib/spotPlace'
            );
            const place = await resolveSpotPlaceFromCoordinates(
              latitude,
              longitude
            );
            if (!place) {
              return null;
            }
            return {
              city: place.city || place.label,
              state: place.region,
              country: place.country,
              isoCountryCode: place.isoCountryCode,
            };
          },
        },
      });
    } finally {
      runningRef.current = false;
    }
  });

  useEffect(() => {
    if (!userId || !accessToken || !hasHydrated) {
      return;
    }

    void runSync.current();

    const onAppState = (next: AppStateStatus) => {
      if (next === 'active') {
        void runSync.current();
      }
    };
    const sub = AppState.addEventListener('change', onAppState);
    return () => sub.remove();
  }, [accessToken, hasHydrated, userId]);

  // Successful live spots fetch is a strong "we're online" signal.
  useEffect(() => {
    if (
      !userId ||
      !accessToken ||
      !hasHydrated ||
      !spotsFetchedAt ||
      spotsFromCache ||
      spotsError
    ) {
      return;
    }
    void runSync.current();
  }, [
    accessToken,
    hasHydrated,
    spotsError,
    spotsFetchedAt,
    spotsFromCache,
    userId,
  ]);
}
