import { useEffect } from 'react';
import { useAuthStore } from '../store/authStore';
import { useRecentFeedStore } from '../store/recentFeedStore';
import { useSpotsStore } from '../store/spotsStore';

export function useRecentSpotsFeed() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const recentSpots = useSpotsStore((state) => state.recentSpots);
  const isLoading = useRecentFeedStore((state) => state.isLoading);
  const isLoadingMore = useRecentFeedStore((state) => state.isLoadingMore);
  const error = useRecentFeedStore((state) => state.error);
  const hasMore = useRecentFeedStore((state) => state.hasMore);
  const retryNonce = useRecentFeedStore((state) => state.retryNonce);
  const fetchLatest = useRecentFeedStore((state) => state.fetchLatest);
  const loadMore = useRecentFeedStore((state) => state.loadMore);
  const retry = useRecentFeedStore((state) => state.retry);

  useEffect(() => {
    const accessToken = useAuthStore.getState().session?.access_token;
    void fetchLatest(accessToken, { force: retryNonce > 0 });
  }, [userId, fetchLatest, retryNonce]);

  return {
    recentSpots,
    isLoading,
    isLoadingMore,
    error,
    hasMore,
    loadMore: () => {
      const accessToken = useAuthStore.getState().session?.access_token;
      void loadMore(accessToken);
    },
    retry,
    refresh: () => {
      const accessToken = useAuthStore.getState().session?.access_token;
      void fetchLatest(accessToken, { force: true });
    },
  };
}
