import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  parseNotificationPreferences,
  preferenceAllowsPush,
} from '../notificationPreferences';

describe('parseNotificationPreferences', () => {
  it('falls back to defaults', () => {
    expect(parseNotificationPreferences(null)).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
  });

  it('reads boolean fields', () => {
    expect(
      parseNotificationPreferences({
        pushEnabled: false,
        notifySocial: false,
        notifyCampus: true,
        notifySpotUpdates: false,
      })
    ).toEqual({
      pushEnabled: false,
      notifySocial: false,
      notifyCampus: true,
      notifySpotUpdates: false,
    });
  });
});

describe('preferenceAllowsPush', () => {
  it('blocks everything when the master switch is off', () => {
    expect(
      preferenceAllowsPush('follow', {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        pushEnabled: false,
      })
    ).toBe(false);
  });

  it('allows high-signal social and spot types when prefs are on', () => {
    expect(
      preferenceAllowsPush('spot_comment', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(true);
    expect(
      preferenceAllowsPush('comment_reply', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(true);
    expect(
      preferenceAllowsPush('follow', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(true);
    expect(
      preferenceAllowsPush('spot_approved', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(true);
    expect(
      preferenceAllowsPush('spot_removed', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(true);
  });

  it('never pushes spammy or low-signal types', () => {
    expect(
      preferenceAllowsPush('spot_like', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(false);
    expect(
      preferenceAllowsPush(
        'liked_spot_comment',
        DEFAULT_NOTIFICATION_PREFERENCES
      )
    ).toBe(false);
    expect(
      preferenceAllowsPush(
        'saved_school_spot',
        DEFAULT_NOTIFICATION_PREFERENCES
      )
    ).toBe(false);
    expect(
      preferenceAllowsPush('spot_uploaded', DEFAULT_NOTIFICATION_PREFERENCES)
    ).toBe(false);
    expect(
      preferenceAllowsPush(
        'spot_under_review',
        DEFAULT_NOTIFICATION_PREFERENCES
      )
    ).toBe(false);
  });

  it('honors category switches for remaining push types', () => {
    expect(
      preferenceAllowsPush('follow', {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        notifySocial: false,
      })
    ).toBe(false);
    expect(
      preferenceAllowsPush('spot_removed', {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        notifySpotUpdates: false,
      })
    ).toBe(false);
  });

  it('allows achievement unlocks when the master switch is on', () => {
    expect(
      preferenceAllowsPush(
        'achievement_unlocked',
        DEFAULT_NOTIFICATION_PREFERENCES
      )
    ).toBe(true);
    expect(
      preferenceAllowsPush('achievement_unlocked', {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        pushEnabled: false,
      })
    ).toBe(false);
  });
});
