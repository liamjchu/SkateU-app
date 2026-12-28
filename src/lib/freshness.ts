export function isFreshTimestamp(
  value: string | number | null | undefined,
  ttlMs: number
): boolean {
  if (value == null) {
    return false;
  }

  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) && Date.now() - time < ttlMs;
}

export const RECENT_FEED_FRESH_MS = 20_000;
export const MAP_SPOTS_FRESH_MS = 45_000;
export const USER_SPOTS_FRESH_MS = 30_000;
export const FAVORITE_SCHOOLS_FRESH_MS = 60_000;
export const PROFILE_FRESH_MS = 30_000;
