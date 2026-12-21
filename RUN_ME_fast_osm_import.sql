-- =============================================================================
-- Fast OSM skatepark import
-- 1) Trust importer-provided school_id for source=osm (skip slow recompute)
-- 2) Speed up nearest_school with a growing bbox prefilter
-- 3) SECURITY DEFINER RPC for batched JSON imports
-- Safe to re-run.
-- =============================================================================

-- Unique index PostgREST / ON CONFLICT can use (NULLs still allow many street spots).
drop index if exists public.spots_source_external_id_uidx;
create unique index if not exists spots_source_external_id_uidx
  on public.spots (source, external_id);

-- ---------------------------------------------------------------------------
-- Faster nearest_school: try small bboxes first, then widen.
-- ---------------------------------------------------------------------------
create or replace function public.nearest_school(
  p_lat double precision,
  p_lng double precision,
  p_max_meters double precision default 50000
)
returns setof public.schools
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  max_m double precision := coalesce(p_max_meters, 50000);
  lat_pad double precision;
  lng_pad double precision;
  cos_lat double precision;
  radius_m double precision;
  match_count integer;
begin
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180
     or max_m <= 0 then
    return;
  end if;

  cos_lat := cos(radians(p_lat));
  if cos_lat < 0.01 then
    cos_lat := 0.01;
  end if;

  foreach radius_m in array array[
    least(max_m, 25000::double precision),
    least(max_m, 100000::double precision),
    least(max_m, 500000::double precision),
    least(max_m, 2000000::double precision),
    max_m
  ]
  loop
    if radius_m <= 0 then
      continue;
    end if;

    lat_pad := radius_m / 111320.0;
    lng_pad := radius_m / (111320.0 * cos_lat);

    return query
    select s.*
    from public.schools s
    where s.latitude between p_lat - lat_pad and p_lat + lat_pad
      and s.longitude between p_lng - lng_pad and p_lng + lng_pad
      and (
        2 * 6371000 * asin(least(1, sqrt(
          power(sin(radians(s.latitude - p_lat) / 2), 2)
          + cos(radians(p_lat)) * cos(radians(s.latitude))
            * power(sin(radians(s.longitude - p_lng) / 2), 2)
        )))
      ) <= max_m
    order by
      2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(s.latitude - p_lat) / 2), 2)
        + cos(radians(p_lat)) * cos(radians(s.latitude))
          * power(sin(radians(s.longitude - p_lng) / 2), 2)
      ))),
      s.id
    limit 1;

    get diagnostics match_count = row_count;
    if match_count > 0 then
      return;
    end if;
  end loop;
end;
$$;

revoke all on function public.nearest_school(double precision, double precision, double precision) from public;
revoke all on function public.nearest_school(double precision, double precision, double precision) from anon;
revoke all on function public.nearest_school(double precision, double precision, double precision) from authenticated;
grant execute on function public.nearest_school(double precision, double precision, double precision) to service_role;

-- ---------------------------------------------------------------------------
-- OSM imports: trust school_id already set by the importer / RPC.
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
  -- Bulk OSM seed path: school_id was resolved in import_osm_skateparks().
  if coalesce(new.source, '') = 'osm'
     and new.kind = 'skatepark'
     and new.school_id is not null then
    return new;
  end if;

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
-- Batch import RPC. Skips external_ids that already exist for source=osm.
-- ---------------------------------------------------------------------------
create or replace function public.import_osm_skateparks(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted_count integer := 0;
  skipped_count integer := 0;
  failed_count integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) is distinct from 'array' then
    return jsonb_build_object(
      'ok', false,
      'code', 'invalid_args',
      'inserted', 0,
      'skipped', 0,
      'failed', 0
    );
  end if;

  with incoming as (
    select
      nullif(trim(r.external_id), '') as external_id,
      left(coalesce(nullif(trim(r.name), ''), 'Unnamed skatepark'), 100) as name,
      coalesce(r.description, '') as description,
      r.latitude,
      r.longitude
    from jsonb_to_recordset(p_rows) as r(
      external_id text,
      name text,
      description text,
      latitude double precision,
      longitude double precision
    )
    where r.latitude between -90 and 90
      and r.longitude between -180 and 180
      and nullif(trim(r.external_id), '') is not null
  ),
  deduped as (
    select distinct on (external_id)
      external_id, name, description, latitude, longitude
    from incoming
    order by external_id
  ),
  filtered as (
    select d.*
    from deduped d
    where not exists (
      select 1
      from public.spots s
      where s.source = 'osm'
        and s.external_id = d.external_id
    )
  ),
  prepared as (
    select
      f.*,
      ns.id as school_id
    from filtered f
    left join lateral public.nearest_school(
      f.latitude,
      f.longitude,
      40075000
    ) as ns on true
  ),
  ins as (
    insert into public.spots (
      school_id,
      created_by_user_id,
      name,
      description,
      latitude,
      longitude,
      image_urls,
      kind,
      source,
      external_id,
      status
    )
    select
      p.school_id,
      null,
      p.name,
      left(p.description, 1000),
      p.latitude,
      p.longitude,
      '{}'::text[],
      'skatepark',
      'osm',
      p.external_id,
      'active'
    from prepared p
    where p.school_id is not null
    on conflict (source, external_id) do nothing
    returning 1
  )
  select
    (select count(*) from ins),
    (select count(*) from deduped) - (select count(*) from filtered),
    (select count(*) from prepared where school_id is null)
  into inserted_count, skipped_count, failed_count;

  return jsonb_build_object(
    'ok', true,
    'inserted', inserted_count,
    'skipped', skipped_count,
    'failed', failed_count
  );
end;
$$;

revoke all on function public.import_osm_skateparks(jsonb) from public;
revoke all on function public.import_osm_skateparks(jsonb) from anon;
revoke all on function public.import_osm_skateparks(jsonb) from authenticated;
grant execute on function public.import_osm_skateparks(jsonb) to service_role;
