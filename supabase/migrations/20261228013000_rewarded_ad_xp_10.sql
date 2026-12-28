-- =============================================================================
-- SkateU — Raise rewarded ad XP from +5 to +10
-- Safe to re-run. Totals and past ad history are backfilled so the next
-- claim awards +10 instead of catching up leftover +5 amounts.
-- =============================================================================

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
    select count(*)::int * 10
    from public.rewarded_ad_claims rac
    where rac.user_id = target_user_id
  ), 0)
  + coalesce((
    select sum(ua.xp_awarded)::int
    from public.user_achievements ua
    where ua.user_id = target_user_id
  ), 0)
  + coalesce((
    select count(*)::int * 10
    from public.spot_contribution_awards a
    where a.user_id = target_user_id
      and a.reason = 'skatepark_first_photo'
  ), 0)
  + coalesce((
    select count(*)::int * 2
    from public.spot_contribution_awards a
    where a.user_id = target_user_id
      and a.reason = 'skatepark_comment'
  ), 0);
$$;

update public.xp_events
set delta = 10
where reason = 'rewarded_ad'
  and delta = 5;

update public.profiles p
set xp_total = public.compute_user_xp(p.id)
where p.xp_total is distinct from public.compute_user_xp(p.id);
