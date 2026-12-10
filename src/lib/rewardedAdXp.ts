import { REWARDED_ADS_PER_DAY } from './xpRank';
import { supabase } from './supabase';

export type RewardedAdDailyStatus = {
  ok: true;
  xpTotal: number;
  adsWatchedToday: number;
  adsRemaining: number;
};

export type RewardedAdClaimFailure = {
  ok: false;
  code: 'unauthenticated' | 'profile_missing' | 'daily_cap' | 'unknown';
  xpTotal?: number;
  adsWatchedToday?: number;
  adsRemaining?: number;
  message: string;
};

export type RewardedAdClaimResult = RewardedAdDailyStatus | RewardedAdClaimFailure;

type RpcPayload = {
  ok?: unknown;
  code?: unknown;
  xp_total?: unknown;
  ads_watched_today?: unknown;
  ads_remaining?: unknown;
};

function asNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

function mapStatusPayload(data: unknown): RewardedAdDailyStatus | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const payload = data as RpcPayload;
  if (payload.ok !== true) {
    return null;
  }
  const adsWatchedToday = asNonNegInt(payload.ads_watched_today);
  const adsRemaining =
    typeof payload.ads_remaining === 'number' && Number.isFinite(payload.ads_remaining)
      ? asNonNegInt(payload.ads_remaining)
      : Math.max(0, REWARDED_ADS_PER_DAY - adsWatchedToday);

  return {
    ok: true,
    xpTotal: asNonNegInt(payload.xp_total),
    adsWatchedToday,
    adsRemaining,
  };
}

function mapFailurePayload(data: unknown, fallbackMessage: string): RewardedAdClaimFailure {
  if (!data || typeof data !== 'object') {
    return { ok: false, code: 'unknown', message: fallbackMessage };
  }
  const payload = data as RpcPayload;
  const code =
    payload.code === 'unauthenticated' ||
    payload.code === 'profile_missing' ||
    payload.code === 'daily_cap'
      ? payload.code
      : 'unknown';

  const message =
    code === 'daily_cap'
      ? 'You already watched the max ads for today. Come back tomorrow.'
      : code === 'unauthenticated'
        ? 'Sign in to earn XP from ads.'
        : fallbackMessage;

  return {
    ok: false,
    code,
    message,
    xpTotal:
      typeof payload.xp_total === 'number' ? asNonNegInt(payload.xp_total) : undefined,
    adsWatchedToday:
      typeof payload.ads_watched_today === 'number'
        ? asNonNegInt(payload.ads_watched_today)
        : undefined,
    adsRemaining:
      typeof payload.ads_remaining === 'number'
        ? asNonNegInt(payload.ads_remaining)
        : undefined,
  };
}

export async function fetchRewardedAdDailyStatus(): Promise<RewardedAdDailyStatus | null> {
  const { data, error } = await supabase.rpc('get_rewarded_ad_daily_status');
  if (error) {
    return null;
  }
  return mapStatusPayload(data);
}

export async function claimRewardedAdXp(): Promise<RewardedAdClaimResult> {
  const { data, error } = await supabase.rpc('claim_rewarded_ad_xp');
  if (error) {
    return {
      ok: false,
      code: 'unknown',
      message: 'Could not save your XP reward. Please try again.',
    };
  }

  const success = mapStatusPayload(data);
  if (success) {
    return success;
  }

  return mapFailurePayload(data, 'Could not save your XP reward. Please try again.');
}
