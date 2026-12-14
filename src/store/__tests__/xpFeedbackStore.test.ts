jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

import { useXpFeedbackStore } from '../xpFeedbackStore';

beforeEach(() => {
  useXpFeedbackStore.setState({
    lastSeenUserId: null,
    lastSeenXp: null,
    hasHydrated: true,
    rankUp: null,
  });
});

describe('xpFeedbackStore', () => {
  it('hydrates the first snapshot without a rank-up', () => {
    useXpFeedbackStore.getState().applyXpSnapshot('user-1', 40);
    expect(useXpFeedbackStore.getState()).toMatchObject({
      lastSeenUserId: 'user-1',
      lastSeenXp: 40,
      rankUp: null,
    });
  });

  it('tracks XP gains silently, rank-ups, and swallows losses', () => {
    useXpFeedbackStore.getState().applyXpSnapshot('user-1', 90);
    useXpFeedbackStore.getState().applyXpSnapshot('user-1', 95, 'like_received');
    expect(useXpFeedbackStore.getState().rankUp).toBeNull();
    expect(useXpFeedbackStore.getState().lastSeenXp).toBe(95);

    useXpFeedbackStore.getState().applyXpSnapshot('user-1', 100);
    expect(useXpFeedbackStore.getState().rankUp).toEqual({ rank: 'shop_rider' });

    useXpFeedbackStore.getState().applyXpSnapshot('user-1', 80);
    expect(useXpFeedbackStore.getState()).toMatchObject({
      lastSeenXp: 80,
      rankUp: { rank: 'shop_rider' },
    });
  });
});
