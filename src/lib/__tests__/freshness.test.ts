import { isFreshTimestamp } from '../freshness';

describe('isFreshTimestamp', () => {
  it('treats recent timestamps as fresh and old or invalid ones as stale', () => {
    const now = Date.now();
    expect(isFreshTimestamp(now, 1_000)).toBe(true);
    expect(isFreshTimestamp(new Date(now).toISOString(), 1_000)).toBe(true);
    expect(isFreshTimestamp(now - 5_000, 1_000)).toBe(false);
    expect(isFreshTimestamp(null, 1_000)).toBe(false);
    expect(isFreshTimestamp('not-a-date', 1_000)).toBe(false);
  });
});
