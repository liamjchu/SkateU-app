-- =============================================================================
-- SkateU — OSM skatepark import fields + contribution XP
-- Safe to re-run.
--
-- - spots.kind / source / external_id for imported parks
-- - skatepark pins always get nearest school (no 50 km cap)
-- - skip saved-school push spam for system/OSM inserts
-- - first-photo (+10, 3/UTC day) and comment (+2) contribution awards
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Spot kind / provenance
-- ---------------------------------------------------------------------------
alter table public.spots
  add column if not exists kind text not null default 'street';

alter table public.spots
  add column if not exists source text;

alter table public.spots
  add column if not exists external_id text;

alter table public.spots
  drop constraint if exists spots_kind_valid;

alter table public.spots
  add constraint spots_kind_valid
  check (kind in ('street', 'skatepark'));

comment on column public.spots.kind is
  'street = user street spots; skatepark = dedicated park (often OSM import).';
comment on column public.spots.source is
  'Import provenance, e.g. osm. Null for user-created spots.';
comment on column public.spots.external_id is
  'Stable external id within source, e.g. way/123 for OSM.';

create unique index if not exists spots_source_external_id_uidx
  on public.spots (source, external_id)
  where source is not null and external_id is not null;

create index if not exists spots_kind_idx
  on public.spots (kind);

-- ---------------------------------------------------------------------------
-- 2. Nearest school: unlimited for skateparks; 50 km for street spots
-- ---------------------------------------------------------------------------
create or replace function public.assign_spot_nearest_school()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  closest_id uuid;
  assigned_distance double precision;
  max_meters double precision;
begin
  -- Skateparks (imports) always attach to the geographically closest campus.
  -- Street spots keep the 50 km guard so users cannot pin to a far-away school.
  max_meters := case
    when new.kind = 'skatepark' then 40075000
    else 50000
  end;

  select ns.id
  into closest_id
  from public.nearest_school(new.latitude, new.longitude, max_meters) as ns;

  if closest_id is not null then
    new.school_id := closest_id;
    return new;
  end if;

  if new.school_id is not null then
    select
      2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(s.latitude - new.latitude) / 2), 2)
        + cos(radians(new.latitude)) * cos(radians(s.latitude))
          * power(sin(radians(s.longitude - new.longitude) / 2), 2)
      )))
    into assigned_distance
    from public.schools s
    where s.id = new.school_id;

    if assigned_distance is not null and assigned_distance <= max_meters then
      return new;
    end if;
  end if;

  if TG_OP = 'INSERT' then
    raise exception 'NO_NEARBY_SCHOOL'
      using errcode = 'P0001',
            hint = case
              when new.kind = 'skatepark' then
                'No school exists in the directory to attach this skatepark.'
              else
                'Pin a spot within 50 km of a campus.'
            end;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Skip push/notification fan-out for system / OSM imports
-- ---------------------------------------------------------------------------
create or replace function public.notify_saved_school_spot(p_spot public.spots)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  saver_id uuid;
begin
  if p_spot.status is distinct from 'active' then
    return;
  end if;

  if p_spot.school_id is null then
    return;
  end if;

  -- Bulk imports must not spam everyone who saved the nearest school.
  if p_spot.created_by_user_id is null
     or coalesce(p_spot.source, '') = 'osm' then
    return;
  end if;

  for saver_id in
    select uss.user_id
    from public.user_saved_schools uss
    where uss.school_id = p_spot.school_id
      and uss.user_id is distinct from p_spot.created_by_user_id
    order by uss.created_at desc
    limit 200
  loop
    perform public.insert_user_notification(
      saver_id,
      p_spot.created_by_user_id,
      'saved_school_spot',
      p_spot.id,
      null
    );
  end loop;
end;
$$;

create or replace function public.sync_notifications_from_spot_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- System / OSM rows: no creator alerts and no saved-school fan-out.
    if new.created_by_user_id is null or coalesce(new.source, '') = 'osm' then
      return new;
    end if;

    if new.status = 'pending_moderation' then
      perform public.insert_user_notification(
        new.created_by_user_id,
        null,
        'spot_uploaded',
        new.id,
        null
      );
    elsif new.status = 'active' then
      perform public.insert_user_notification(
        new.created_by_user_id,
        null,
        'spot_approved',
        new.id,
        null
      );
      perform public.notify_saved_school_spot(new);
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status = 'pending_moderation' and new.status = 'active' then
    perform public.insert_user_notification(
      new.created_by_user_id,
      null,
      'spot_approved',
      new.id,
      null
    );
    perform public.notify_saved_school_spot(new);
    return new;
  end if;

  if new.status = 'under_review' then
    perform public.insert_user_notification(
      new.created_by_user_id,
      null,
      'spot_under_review',
      new.id,
      null
    );
    return new;
  end if;

  if new.status = 'removed' then
    perform public.insert_user_notification(
      new.created_by_user_id,
      null,
      'spot_removed',
      new.id,
      null
    );
    return new;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Contribution awards ledger
-- ---------------------------------------------------------------------------
create table if not exists public.spot_contribution_awards (
  user_id uuid not null references public.profiles (id) on delete cascade,
  spot_id uuid not null references public.spots (id) on delete cascade,
  reason text not null
    check (reason in ('skatepark_first_photo', 'skatepark_comment')),
  created_at timestamptz not null default now(),
  primary key (user_id, spot_id, reason)
);

create index if not exists spot_contribution_awards_user_reason_created_idx
  on public.spot_contribution_awards (user_id, reason, created_at desc);

alter table public.spot_contribution_awards enable row level security;

revoke all on table public.spot_contribution_awards from public;
revoke all on table public.spot_contribution_awards from anon;
revoke all on table public.spot_contribution_awards from authenticated;
grant all on table public.spot_contribution_awards to service_role;

drop policy if exists "Users can read own contribution awards"
  on public.spot_contribution_awards;
create policy "Users can read own contribution awards"
  on public.spot_contribution_awards
  for select
  to authenticated
  using (auth.uid() = user_id);

grant select on table public.spot_contribution_awards to authenticated;

-- ---------------------------------------------------------------------------
-- 5. xp_events reasons + compute_user_xp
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
        'achievement_unlocked',
        'skatepark_first_photo',
        'skatepark_comment'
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

create or replace function public.skatepark_first_photo_awarded_today(
  target_user_id uuid
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.spot_contribution_awards a
  where a.user_id = target_user_id
    and a.reason = 'skatepark_first_photo'
    and (a.created_at at time zone 'utc')::date
      = (now() at time zone 'utc')::date;
$$;

-- Award +10 for the first approved photo on an empty skatepark.
-- Caller must only invoke when the spot previously had zero images.
create or replace function public.award_skatepark_first_photo(
  p_user_id uuid,
  p_spot_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  spot_kind text;
  spot_status text;
  image_count integer;
  awarded_today integer;
  xp integer;
  daily_cap constant integer := 3;
begin
  if p_user_id is null or p_spot_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_args');
  end if;

  select s.kind, s.status, coalesce(array_length(s.image_urls, 1), 0)
  into spot_kind, spot_status, image_count
  from public.spots s
  where s.id = p_spot_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'spot_missing');
  end if;

  if spot_kind is distinct from 'skatepark' then
    return jsonb_build_object('ok', false, 'code', 'not_skatepark');
  end if;

  if spot_status not in ('active', 'under_review') then
    return jsonb_build_object('ok', false, 'code', 'spot_ineligible');
  end if;

  if image_count < 1 then
    return jsonb_build_object('ok', false, 'code', 'no_photos');
  end if;

  select p.xp_total into xp
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'profile_missing');
  end if;

  if exists (
    select 1
    from public.spot_contribution_awards a
    where a.user_id = p_user_id
      and a.spot_id = p_spot_id
      and a.reason = 'skatepark_first_photo'
  ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_awarded',
      'xp_total', coalesce(xp, 0)
    );
  end if;

  -- Only the first photo wave on this park earns XP (any user).
  if exists (
    select 1
    from public.spot_contribution_awards a
    where a.spot_id = p_spot_id
      and a.reason = 'skatepark_first_photo'
  ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'park_already_photographed',
      'xp_total', coalesce(xp, 0)
    );
  end if;

  awarded_today := public.skatepark_first_photo_awarded_today(p_user_id);
  if awarded_today >= daily_cap then
    return jsonb_build_object(
      'ok', false,
      'code', 'daily_cap',
      'xp_total', coalesce(xp, 0),
      'awarded_today', awarded_today
    );
  end if;

  insert into public.spot_contribution_awards (user_id, spot_id, reason)
  values (p_user_id, p_spot_id, 'skatepark_first_photo');

  perform public.sync_user_xp(
    p_user_id,
    'skatepark_first_photo',
    p_spot_id,
    p_user_id
  );

  select p.xp_total into xp
  from public.profiles p
  where p.id = p_user_id;

  return jsonb_build_object(
    'ok', true,
    'xp_total', coalesce(xp, 0),
    'delta', 10,
    'awarded_today', awarded_today + 1
  );
end;
$$;

-- Award +2 for a qualifying comment on a skatepark (once per user per spot).
create or replace function public.award_skatepark_comment(
  p_user_id uuid,
  p_spot_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  spot_kind text;
  spot_status text;
  xp integer;
begin
  if p_user_id is null or p_spot_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_args');
  end if;

  select s.kind, s.status
  into spot_kind, spot_status
  from public.spots s
  where s.id = p_spot_id;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'spot_missing');
  end if;

  if spot_kind is distinct from 'skatepark' then
    return jsonb_build_object('ok', false, 'code', 'not_skatepark');
  end if;

  if spot_status not in ('active', 'under_review') then
    return jsonb_build_object('ok', false, 'code', 'spot_ineligible');
  end if;

  select p.xp_total into xp
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'profile_missing');
  end if;

  if exists (
    select 1
    from public.spot_contribution_awards a
    where a.user_id = p_user_id
      and a.spot_id = p_spot_id
      and a.reason = 'skatepark_comment'
  ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'already_awarded',
      'xp_total', coalesce(xp, 0)
    );
  end if;

  insert into public.spot_contribution_awards (user_id, spot_id, reason)
  values (p_user_id, p_spot_id, 'skatepark_comment');

  perform public.sync_user_xp(
    p_user_id,
    'skatepark_comment',
    p_spot_id,
    p_user_id
  );

  select p.xp_total into xp
  from public.profiles p
  where p.id = p_user_id;

  return jsonb_build_object(
    'ok', true,
    'xp_total', coalesce(xp, 0),
    'delta', 2
  );
end;
$$;

revoke all on function public.skatepark_first_photo_awarded_today(uuid) from public;
revoke all on function public.skatepark_first_photo_awarded_today(uuid) from anon;
revoke all on function public.skatepark_first_photo_awarded_today(uuid) from authenticated;
grant execute on function public.skatepark_first_photo_awarded_today(uuid) to service_role;

revoke all on function public.award_skatepark_first_photo(uuid, uuid) from public;
revoke all on function public.award_skatepark_first_photo(uuid, uuid) from anon;
revoke all on function public.award_skatepark_first_photo(uuid, uuid) from authenticated;
grant execute on function public.award_skatepark_first_photo(uuid, uuid) to service_role;

revoke all on function public.award_skatepark_comment(uuid, uuid) from public;
revoke all on function public.award_skatepark_comment(uuid, uuid) from anon;
revoke all on function public.award_skatepark_comment(uuid, uuid) from authenticated;
grant execute on function public.award_skatepark_comment(uuid, uuid) to service_role;
