-- =============================================================================
-- SkateU — Count distinct states/countries for exploration achievements
-- Safe to re-run. US spots still count by state; other places count by
-- state/region when present, otherwise by country.
-- =============================================================================

alter table public.spots
  add column if not exists country text;

comment on column public.spots.country is
  'ISO 3166-1 alpha-2 country code for the pin (e.g. US, CA, DE).';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'spots_country_iso2'
      and conrelid = 'public.spots'::regclass
  ) then
    alter table public.spots
      add constraint spots_country_iso2
      check (country is null or country ~ '^[A-Z]{2}$');
  end if;
end;
$$;

update public.spots s
set country = sch.country
from public.schools sch
where s.school_id = sch.id
  and (s.country is null or btrim(s.country) = '')
  and sch.country is not null
  and sch.country ~ '^[A-Z]{2}$';

-- ---------------------------------------------------------------------------
-- Location unit helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_us_state_code(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select upper(trim(coalesce(p_value, ''))) in (
    'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL',
    'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
    'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH',
    'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
    'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI',
    'WY'
  );
$$;

create or replace function public.spot_exploration_unit(
  p_spot_state text,
  p_spot_country text,
  p_school_state text,
  p_school_country text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_state text;
  v_country text;
begin
  v_state := upper(trim(coalesce(
    nullif(trim(coalesce(p_spot_state, '')), ''),
    nullif(trim(coalesce(p_school_state, '')), ''),
    ''
  )));
  v_country := upper(trim(coalesce(
    nullif(trim(coalesce(p_spot_country, '')), ''),
    nullif(trim(coalesce(p_school_country, '')), ''),
    ''
  )));

  if v_country = '' and public.is_us_state_code(v_state) then
    v_country := 'US';
  end if;

  if v_state <> '' then
    if v_country <> '' then
      return v_country || ':' || v_state;
    end if;
    return 'STATE:' || v_state;
  end if;

  if v_country <> '' then
    return 'COUNTRY:' || v_country;
  end if;

  return null;
end;
$$;

create or replace function public.user_distinct_exploration_count(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct public.spot_exploration_unit(
    s.state,
    s.country,
    sch.state,
    sch.country
  ))::int
  from public.spots s
  left join public.schools sch on sch.id = s.school_id
  where s.created_by_user_id = p_user_id
    and public.spot_exploration_unit(
      s.state,
      s.country,
      sch.state,
      sch.country
    ) is not null;
$$;

revoke all on function public.is_us_state_code(text) from public;
revoke all on function public.is_us_state_code(text) from anon;
revoke all on function public.is_us_state_code(text) from authenticated;
grant execute on function public.is_us_state_code(text) to service_role;

revoke all on function public.spot_exploration_unit(text, text, text, text) from public;
revoke all on function public.spot_exploration_unit(text, text, text, text) from anon;
revoke all on function public.spot_exploration_unit(text, text, text, text) from authenticated;
grant execute on function public.spot_exploration_unit(text, text, text, text) to service_role;

revoke all on function public.user_distinct_exploration_count(uuid) from public;
revoke all on function public.user_distinct_exploration_count(uuid) from anon;
revoke all on function public.user_distinct_exploration_count(uuid) from authenticated;
grant execute on function public.user_distinct_exploration_count(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- evaluate_user_achievements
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

  v_distinct_states := public.user_distinct_exploration_count(p_user_id);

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
-- Progress RPC for the client UI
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

  v_distinct_states := public.user_distinct_exploration_count(uid);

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

-- Backfill US country on unaffiliated pins that already have a USPS state.
update public.spots
set country = 'US'
where (country is null or btrim(country) = '')
  and public.is_us_state_code(state);

-- Re-evaluate so existing international uploads can unlock badges.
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
