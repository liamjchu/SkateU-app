-- =============================================================================
-- SkateU — Achievements & XP Milestones (15 badges, 3,515 XP)
-- Safe to re-run. Achievement XP is stored in user_achievements and folded into
-- compute_user_xp so recomputes never erase unlocked badges.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Spots state (normalized uppercase USPS codes)
-- ---------------------------------------------------------------------------
alter table public.spots
  add column if not exists state text;

comment on column public.spots.state is
  'Normalized uppercase 2-letter USPS state code for the spot location (e.g. NY, CA).';

update public.spots s
set state = upper(trim(sch.state))
from public.schools sch
where s.school_id = sch.id
  and (s.state is null or trim(s.state) = '')
  and sch.state is not null
  and trim(sch.state) <> '';

-- ---------------------------------------------------------------------------
-- 2. user_achievements
-- ---------------------------------------------------------------------------
create table if not exists public.user_achievements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_key text not null,
  xp_awarded integer not null check (xp_awarded > 0),
  unlocked_at timestamptz not null default now(),
  constraint user_achievements_user_key_unique unique (user_id, achievement_key)
);

create index if not exists idx_user_achievements_user_id
  on public.user_achievements(user_id);

alter table public.user_achievements enable row level security;

revoke all on table public.user_achievements from public;
revoke all on table public.user_achievements from anon;
revoke all on table public.user_achievements from authenticated;
grant all on table public.user_achievements to service_role;

drop policy if exists "Users can view own achievements" on public.user_achievements;
create policy "Users can view own achievements"
  on public.user_achievements
  for select
  to authenticated
  using (auth.uid() = user_id);

grant select on table public.user_achievements to authenticated;

-- Realtime unlock toasts (client subscribes to INSERT for the signed-in user).
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_achievements'
  ) then
    alter publication supabase_realtime add table public.user_achievements;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. xp_events reason: achievement_unlocked
-- ---------------------------------------------------------------------------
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
        'rewarded_ad',
        'achievement_unlocked'
      )
    );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. compute_user_xp — fold in achievement XP
-- ---------------------------------------------------------------------------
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
  ), 0)
  + coalesce((
    select sum(ua.xp_awarded)::int
    from public.user_achievements ua
    where ua.user_id = target_user_id
  ), 0);
$$;

-- ---------------------------------------------------------------------------
-- 5. Current activity streak (UTC, gaps-and-islands)
-- ---------------------------------------------------------------------------
create or replace function public.user_activity_streak(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with activity_days as (
    select distinct ((s.created_at at time zone 'utc')::date) as activity_date
    from public.spots s
    where s.created_by_user_id = p_user_id
    union
    select distinct ((sl.created_at at time zone 'utc')::date)
    from public.spot_likes sl
    where sl.user_id = p_user_id
    union
    select distinct ((sc.created_at at time zone 'utc')::date)
    from public.spot_comments sc
    where sc.user_id = p_user_id
  ),
  numbered as (
    select
      activity_date,
      activity_date - (row_number() over (order by activity_date))::int as grp
    from activity_days
  ),
  islands as (
    select
      grp,
      count(*)::int as streak_len,
      max(activity_date) as island_end
    from numbered
    group by grp
  ),
  today as (
    select (now() at time zone 'utc')::date as d
  )
  select coalesce((
    select i.streak_len
    from islands i
    cross join today t
    where i.island_end = t.d
       or i.island_end = t.d - 1
    order by i.island_end desc
    limit 1
  ), 0);
$$;

revoke all on function public.user_activity_streak(uuid) from public;
revoke all on function public.user_activity_streak(uuid) from anon;
revoke all on function public.user_activity_streak(uuid) from authenticated;
grant execute on function public.user_activity_streak(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6. evaluate_user_achievements
-- ---------------------------------------------------------------------------
create or replace function public.evaluate_user_achievements(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  lock_id uuid;
  v_spots_count integer := 0;
  v_distinct_states integer := 0;
  v_likes_given integer := 0;
  v_comments_given integer := 0;
  v_likes_received integer := 0;
  v_current_streak integer := 0;
  v_inserted integer := 0;
  v_row_count integer := 0;
begin
  if p_user_id is null then
    return;
  end if;

  -- Serialize concurrent evaluations for this user.
  select p.id into lock_id
  from public.profiles p
  where p.id = p_user_id
  for update;

  if lock_id is null then
    return;
  end if;

  select count(*)::int
  into v_spots_count
  from public.spots s
  where s.created_by_user_id = p_user_id;

  select count(distinct upper(trim(s.state)))::int
  into v_distinct_states
  from public.spots s
  where s.created_by_user_id = p_user_id
    and s.state is not null
    and trim(s.state) <> '';

  select count(*)::int
  into v_likes_given
  from public.spot_likes sl
  where sl.user_id = p_user_id;

  select count(*)::int
  into v_comments_given
  from public.spot_comments sc
  where sc.user_id = p_user_id;

  select count(*)::int
  into v_likes_received
  from public.spot_likes sl
  inner join public.spots s on s.id = sl.spot_id
  where s.created_by_user_id = p_user_id
    and sl.user_id is distinct from p_user_id;

  v_current_streak := public.user_activity_streak(p_user_id);

  -- Category A: Spot Discovery
  if v_spots_count >= 1 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'first_drop_in', 25)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_spots_count >= 10 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'local_scout', 100)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_spots_count >= 30 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'spot_cartographer', 300)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_spots_count >= 100 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'street_legend', 800)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  -- Category B: State Exploration
  if v_distinct_states >= 2 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'out_of_state_drop', 75)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_distinct_states >= 4 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'road_trip_scout', 200)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_distinct_states >= 7 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'regional_cartographer', 400)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_distinct_states >= 10 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'cross_country_tour', 750)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  -- Category C: Community Engagement
  if v_likes_given >= 10 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'hype_crew', 20)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_comments_given >= 10 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'chatterbox', 35)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_comments_given >= 50 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'session_regular', 100)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_likes_received >= 50 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'crowd_favorite', 150)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  -- Category D: Activity Streaks
  if v_current_streak >= 3 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'weekend_warrior', 40)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_current_streak >= 7 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'seven_day_push', 120)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_current_streak >= 30 then
    insert into public.user_achievements (user_id, achievement_key, xp_awarded)
    values (p_user_id, 'thirty_day_grinder', 400)
    on conflict (user_id, achievement_key) do nothing;
    get diagnostics v_row_count = row_count;
    v_inserted := v_inserted + v_row_count;
  end if;

  if v_inserted > 0 then
    perform public.sync_user_xp(
      p_user_id,
      'achievement_unlocked',
      null,
      p_user_id
    );
  end if;
end;
$$;

revoke all on function public.evaluate_user_achievements(uuid) from public;
revoke all on function public.evaluate_user_achievements(uuid) from anon;
revoke all on function public.evaluate_user_achievements(uuid) from authenticated;
grant execute on function public.evaluate_user_achievements(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Progress RPC for the client UI
-- ---------------------------------------------------------------------------
create or replace function public.get_my_achievement_progress()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_spots_count integer := 0;
  v_distinct_states integer := 0;
  v_likes_given integer := 0;
  v_comments_given integer := 0;
  v_likes_received integer := 0;
  v_current_streak integer := 0;
  v_unlocked jsonb;
begin
  if uid is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'unauthenticated'
    );
  end if;

  select count(*)::int
  into v_spots_count
  from public.spots s
  where s.created_by_user_id = uid;

  select count(distinct upper(trim(s.state)))::int
  into v_distinct_states
  from public.spots s
  where s.created_by_user_id = uid
    and s.state is not null
    and trim(s.state) <> '';

  select count(*)::int
  into v_likes_given
  from public.spot_likes sl
  where sl.user_id = uid;

  select count(*)::int
  into v_comments_given
  from public.spot_comments sc
  where sc.user_id = uid;

  select count(*)::int
  into v_likes_received
  from public.spot_likes sl
  inner join public.spots s on s.id = sl.spot_id
  where s.created_by_user_id = uid
    and sl.user_id is distinct from uid;

  v_current_streak := public.user_activity_streak(uid);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'achievement_key', ua.achievement_key,
        'xp_awarded', ua.xp_awarded,
        'unlocked_at', ua.unlocked_at
      )
      order by ua.unlocked_at asc
    ),
    '[]'::jsonb
  )
  into v_unlocked
  from public.user_achievements ua
  where ua.user_id = uid;

  return jsonb_build_object(
    'ok', true,
    'unlocked', v_unlocked,
    'progress', jsonb_build_object(
      'spots_count', v_spots_count,
      'distinct_states', v_distinct_states,
      'likes_given', v_likes_given,
      'comments_given', v_comments_given,
      'likes_received', v_likes_received,
      'current_streak', v_current_streak
    )
  );
end;
$$;

revoke all on function public.get_my_achievement_progress() from public;
revoke all on function public.get_my_achievement_progress() from anon;
grant execute on function public.get_my_achievement_progress() to authenticated;
grant execute on function public.get_my_achievement_progress() to service_role;

-- ---------------------------------------------------------------------------
-- 8. Trigger helpers
-- ---------------------------------------------------------------------------
create or replace function public.evaluate_achievements_from_spot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.created_by_user_id is not null then
    perform public.evaluate_user_achievements(new.created_by_user_id);
  end if;
  return new;
end;
$$;

create or replace function public.evaluate_achievements_from_spot_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid;
begin
  if tg_op = 'INSERT' then
    if new.user_id is not null then
      perform public.evaluate_user_achievements(new.user_id);
    end if;

    select s.created_by_user_id into owner_id
    from public.spots s
    where s.id = new.spot_id;

    if owner_id is not null and owner_id is distinct from new.user_id then
      perform public.evaluate_user_achievements(owner_id);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.evaluate_achievements_from_spot_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.user_id is not null then
    perform public.evaluate_user_achievements(new.user_id);
  end if;
  return new;
end;
$$;

drop trigger if exists spots_evaluate_achievements on public.spots;
create trigger spots_evaluate_achievements
after insert
on public.spots
for each row
execute function public.evaluate_achievements_from_spot();

drop trigger if exists spot_likes_evaluate_achievements on public.spot_likes;
create trigger spot_likes_evaluate_achievements
after insert
on public.spot_likes
for each row
execute function public.evaluate_achievements_from_spot_like();

drop trigger if exists spot_comments_evaluate_achievements on public.spot_comments;
create trigger spot_comments_evaluate_achievements
after insert
on public.spot_comments
for each row
execute function public.evaluate_achievements_from_spot_comment();

-- ---------------------------------------------------------------------------
-- 9. One-time backfill for existing users
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.id as user_id
    from public.profiles p
  loop
    perform public.evaluate_user_achievements(r.user_id);
  end loop;
end;
$$;
