-- =============================================================================
-- SkateU — Rewarded AdMob XP (+5 each, max 3 per UTC day)
-- Safe to re-run. Folded into compute_user_xp so sync triggers keep ad XP.
-- =============================================================================

create table if not exists public.rewarded_ad_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists rewarded_ad_claims_user_id_created_at_idx
  on public.rewarded_ad_claims (user_id, created_at desc);

alter table public.rewarded_ad_claims enable row level security;

revoke all on table public.rewarded_ad_claims from public;
revoke all on table public.rewarded_ad_claims from anon;
revoke all on table public.rewarded_ad_claims from authenticated;
grant all on table public.rewarded_ad_claims to service_role;

drop policy if exists "Users can read own rewarded ad claims" on public.rewarded_ad_claims;
create policy "Users can read own rewarded ad claims"
  on public.rewarded_ad_claims
  for select
  to authenticated
  using (auth.uid() = user_id);

grant select on table public.rewarded_ad_claims to authenticated;

-- Allow rewarded_ad as an xp_events reason.
do $$
begin
  alter table public.xp_events
    drop constraint if exists xp_events_reason_check;

  alter table public.xp_events
    add constraint xp_events_reason_check
    check (
      reason in (
        'spot_approved',
        'spot_unapproved',
        'like_received',
        'like_removed',
        'comment_received',
        'comment_removed',
        'rewarded_ad'
      )
    );
end;
$$;

create or replace function public.compute_user_xp(target_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select count(*)::int * 10
    from public.spots s
    where s.created_by_user_id = target_user_id
      and public.spot_is_xp_eligible(s.status)
  ), 0)
  + coalesce((
    select count(*)::int * 5
    from public.spot_likes sl
    inner join public.spots s on s.id = sl.spot_id
    where s.created_by_user_id = target_user_id
      and sl.user_id is distinct from target_user_id
      and public.spot_is_xp_eligible(s.status)
  ), 0)
  + coalesce((
    select count(*)::int
    from public.spot_comments sc
    inner join public.spots s on s.id = sc.spot_id
    where s.created_by_user_id = target_user_id
      and sc.user_id is distinct from target_user_id
      and public.spot_is_xp_eligible(s.status)
  ), 0)
  + coalesce((
    select count(*)::int * 5
    from public.rewarded_ad_claims rac
    where rac.user_id = target_user_id
  ), 0);
$$;

create or replace function public.rewarded_ad_watched_today(target_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.rewarded_ad_claims rac
  where rac.user_id = target_user_id
    and (rac.created_at at time zone 'utc')::date
      = (now() at time zone 'utc')::date;
$$;

create or replace function public.get_rewarded_ad_daily_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  watched integer;
  xp integer;
  daily_cap constant integer := 3;
begin
  if uid is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthenticated'
    );
  end if;

  watched := public.rewarded_ad_watched_today(uid);

  select p.xp_total into xp
  from public.profiles p
  where p.id = uid;

  return jsonb_build_object(
    'ok', true,
    'xp_total', coalesce(xp, 0),
    'ads_watched_today', watched,
    'ads_remaining', greatest(0, daily_cap - watched)
  );
end;
$$;

create or replace function public.claim_rewarded_ad_xp()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  watched integer;
  xp integer;
  daily_cap constant integer := 3;
begin
  if uid is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthenticated'
    );
  end if;

  -- Serialize concurrent claims for this user.
  select p.xp_total into xp
  from public.profiles p
  where p.id = uid
  for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'code', 'profile_missing'
    );
  end if;

  watched := public.rewarded_ad_watched_today(uid);

  if watched >= daily_cap then
    select p.xp_total into xp
    from public.profiles p
    where p.id = uid;

    return jsonb_build_object(
      'ok', false,
      'code', 'daily_cap',
      'xp_total', coalesce(xp, 0),
      'ads_watched_today', watched,
      'ads_remaining', 0
    );
  end if;

  insert into public.rewarded_ad_claims (user_id)
  values (uid);

  perform public.sync_user_xp(uid, 'rewarded_ad', null, uid);

  watched := public.rewarded_ad_watched_today(uid);

  select p.xp_total into xp
  from public.profiles p
  where p.id = uid;

  return jsonb_build_object(
    'ok', true,
    'xp_total', coalesce(xp, 0),
    'ads_watched_today', watched,
    'ads_remaining', greatest(0, daily_cap - watched)
  );
end;
$$;

revoke all on function public.rewarded_ad_watched_today(uuid) from public;
revoke all on function public.rewarded_ad_watched_today(uuid) from anon;
revoke all on function public.rewarded_ad_watched_today(uuid) from authenticated;
grant execute on function public.rewarded_ad_watched_today(uuid) to service_role;

revoke all on function public.get_rewarded_ad_daily_status() from public;
revoke all on function public.get_rewarded_ad_daily_status() from anon;
grant execute on function public.get_rewarded_ad_daily_status() to authenticated;
grant execute on function public.get_rewarded_ad_daily_status() to service_role;

revoke all on function public.claim_rewarded_ad_xp() from public;
revoke all on function public.claim_rewarded_ad_xp() from anon;
grant execute on function public.claim_rewarded_ad_xp() to authenticated;
grant execute on function public.claim_rewarded_ad_xp() to service_role;
