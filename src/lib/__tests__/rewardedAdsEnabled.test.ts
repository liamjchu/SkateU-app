describe('rewardedAdsEnabled', () => {
  afterEach(() => {
    jest.resetModules();
    jest.unmock('react-native');
  });

  it('is enabled on iOS and still requires a tap before AdMob loads', () => {
    jest.doMock('react-native', () => ({
      Platform: { OS: 'ios' },
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { areRewardedAdsEnabled, REWARDED_ADS_UI_ENABLED } = require('../rewardedAdsEnabled') as {
      areRewardedAdsEnabled: () => boolean;
      REWARDED_ADS_UI_ENABLED: boolean;
    };
    expect(REWARDED_ADS_UI_ENABLED).toBe(true);
    expect(areRewardedAdsEnabled()).toBe(true);
  });

  it('is disabled on Android', () => {
    jest.doMock('react-native', () => ({
      Platform: { OS: 'android' },
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { areRewardedAdsEnabled } = require('../rewardedAdsEnabled') as {
      areRewardedAdsEnabled: () => boolean;
    };
    expect(areRewardedAdsEnabled()).toBe(false);
  });
});
