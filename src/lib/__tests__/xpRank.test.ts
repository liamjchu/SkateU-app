import {
  XP_PER_APPROVED_SPOT,
  XP_PER_COMMENT_RECEIVED,
  XP_PER_LIKE_RECEIVED,
  XP_PER_REWARDED_AD,
  XP_RANK_LABELS,
  avatarOuterSize,
  clampXp,
  formatRewardedAdResetLabel,
  formatXpEventLine,
  formatXpGainToast,
  msUntilNextUtcDay,
  nextRank,
  parseXpEventReason,
  parseXpRank,
  rankFromXp,
  rankProgress,
  formatXpToNextLabel,
  xpToNextRank,
} from '../xpRank';

describe('xpRank', () => {
  it('maps live totals onto the published rank bands', () => {
    expect(rankFromXp(0)).toBe('hobbyist');
    expect(rankFromXp(99)).toBe('hobbyist');
    expect(rankFromXp(100)).toBe('shop_rider');
    expect(rankFromXp(499)).toBe('shop_rider');
    expect(rankFromXp(500)).toBe('flow_rider');
    expect(rankFromXp(1499)).toBe('flow_rider');
    expect(rankFromXp(1500)).toBe('amateur');
    expect(rankFromXp(4999)).toBe('amateur');
    expect(rankFromXp(5000)).toBe('pro');
    expect(rankFromXp(12_000)).toBe('pro');
  });

  it('treats invalid XP as Hobbyist zero', () => {
    expect(clampXp(-4)).toBe(0);
    expect(clampXp(Number.NaN)).toBe(0);
    expect(clampXp(10.9)).toBe(10);
    expect(rankFromXp(-20)).toBe('hobbyist');
  });

  it('exposes labels, next-rank remaining XP, and in-band progress', () => {
    expect(XP_RANK_LABELS.shop_rider).toBe('Shop Rider');
    expect(nextRank('hobbyist')).toBe('shop_rider');
    expect(nextRank('pro')).toBeNull();
    expect(xpToNextRank(42)).toEqual({ next: 'shop_rider', remaining: 58 });
    expect(xpToNextRank(5000)).toBeNull();
    expect(formatXpToNextLabel(42)).toBe('42/100 XP to Shop Rider');
    expect(formatXpToNextLabel(1000)).toBe('1000/1500 XP to Amateur');
    expect(formatXpToNextLabel(5000)).toBe('5000 XP');
    expect(rankProgress(0)).toBe(0);
    expect(rankProgress(50)).toBe(0.5);
    expect(rankProgress(100)).toBe(0);
    expect(rankProgress(5000)).toBe(1);
  });

  it('parses ranks and event reasons from API values', () => {
    expect(parseXpRank('amateur')).toBe('amateur');
    expect(parseXpRank('wizard')).toBeNull();
    expect(parseXpEventReason('like_received')).toBe('like_received');
    expect(parseXpEventReason('follow_received')).toBeNull();
  });

  it('formats history lines and gain toasts', () => {
    expect(
      formatXpEventLine({
        delta: 10,
        reason: 'spot_approved',
        spotName: 'Library Ledge',
      })
    ).toBe('+10 · Approved “Library Ledge”');
    expect(
      formatXpEventLine({
        delta: -5,
        reason: 'like_removed',
        spotName: 'Rail',
      })
    ).toBe('-5 · Like removed on “Rail”');
    expect(formatXpGainToast(5, 'like_received')).toEqual({
      title: '+5 XP',
      message: 'New like',
    });
    expect(formatXpGainToast(16, null)).toEqual({
      title: '+16 XP',
      message: 'Your spots earned more XP.',
    });
  });

  it('documents the live XP weights excluding own likes and comments', () => {
    expect(XP_PER_APPROVED_SPOT).toBe(10);
    expect(XP_PER_LIKE_RECEIVED).toBe(5);
    expect(XP_PER_COMMENT_RECEIVED).toBe(1);
    expect(XP_PER_REWARDED_AD).toBe(10);
    expect(avatarOuterSize(16)).toBeGreaterThan(16);
  });

  it('formats rewarded ad history and toast copy', () => {
    expect(parseXpEventReason('rewarded_ad')).toBe('rewarded_ad');
    expect(
      formatXpEventLine({
        delta: 10,
        reason: 'rewarded_ad',
        spotName: null,
      })
    ).toBe('+10 · Watched ad');
    expect(formatXpGainToast(10, 'rewarded_ad')).toEqual({
      title: '+10 XP',
      message: 'Thanks for watching',
    });
  });

  it('formats skatepark contribution XP history and toasts', () => {
    expect(parseXpEventReason('skatepark_first_photo')).toBe(
      'skatepark_first_photo'
    );
    expect(parseXpEventReason('skatepark_comment')).toBe('skatepark_comment');
    expect(
      formatXpEventLine({
        delta: 10,
        reason: 'skatepark_first_photo',
        spotName: 'Burnside',
      })
    ).toBe('+10 · First photo on “Burnside”');
    expect(
      formatXpEventLine({
        delta: 2,
        reason: 'skatepark_comment',
        spotName: null,
      })
    ).toBe('+2 · Comment on a skatepark');
    expect(formatXpGainToast(10, 'skatepark_first_photo')).toEqual({
      title: '+10 XP',
      message: 'First skatepark photo',
    });
    expect(formatXpGainToast(2, 'skatepark_comment')).toEqual({
      title: '+2 XP',
      message: 'Skatepark comment',
    });
  });

  it('counts down to the next UTC midnight for rewarded ad resets', () => {
    // 2026-12-10 18:47:30 UTC → 5h 12m 30s until midnight
    const afternoon = Date.UTC(2026, 11, 10, 18, 47, 30);
    expect(msUntilNextUtcDay(afternoon)).toBe(
      5 * 3600 * 1000 + 12 * 60 * 1000 + 30 * 1000
    );
    expect(formatRewardedAdResetLabel(afternoon)).toBe('Next ad in 5h 12m');

    // Under one hour: show minutes and seconds
    const nearMidnight = Date.UTC(2026, 11, 10, 23, 50, 45);
    expect(formatRewardedAdResetLabel(nearMidnight)).toBe('Next ad in 9m 15s');

    const exactlyMidnight = Date.UTC(2026, 11, 11, 0, 0, 0);
    expect(msUntilNextUtcDay(exactlyMidnight)).toBe(24 * 3600 * 1000);
  });
});
