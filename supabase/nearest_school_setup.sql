-- =============================================================================
-- SkateU — Nearest school for a lat/lng
-- Run in the Supabase SQL Editor after public.schools and public.spots exist.
-- Safe to re-run.
--
-- Spot create/edit calls GET/POST helpers that RPC this function so a pin is
-- always labeled with the geographically closest campus within 50 km, not a
-- school the user happened to have open thousands of miles away.
-- =============================================================================

drop function if exists public.nearest_school(double precision, double precision);
drop function if exists public.nearest_school(double precision, double precision, double precision);

create or replace function public.nearest_school(
  p_lat double precision,
  p_lng double precision,
  p_max_meters double precision default 50000
)
returns setof public.schools
language sql
stable
security invoker
set search_path = public
as $$
  select s.*
  from public.schools s
  where p_lat between -90 and 90
    and p_lng between -180 and 180
    and coalesce(p_max_meters, 50000) > 0
    and (
      2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(s.latitude - p_lat) / 2), 2)
        + cos(radians(p_lat)) * cos(radians(s.latitude))
          * power(sin(radians(s.longitude - p_lng) / 2), 2)
      )))
    ) <= coalesce(p_max_meters, 50000)
  order by
    2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(s.latitude - p_lat) / 2), 2)
      + cos(radians(p_lat)) * cos(radians(s.latitude))
        * power(sin(radians(s.longitude - p_lng) / 2), 2)
    ))),
    s.id
  limit 1;
$$;

revoke all on function public.nearest_school(double precision, double precision, double precision) from public;
revoke all on function public.nearest_school(double precision, double precision, double precision) from anon;
revoke all on function public.nearest_school(double precision, double precision, double precision) from authenticated;
grant execute on function public.nearest_school(double precision, double precision, double precision) to service_role;

-- Street spots: closest campus within 50 km.
-- Skateparks (imports): closest campus worldwide (no distance cap).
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

drop trigger if exists spots_assign_nearest_school on public.spots;
create trigger spots_assign_nearest_school
  before insert or update of latitude, longitude, school_id
  on public.spots
  for each row
  execute function public.assign_spot_nearest_school();

-- Reassign spots that have a campus within 50 km.
update public.spots as sp
set school_id = ns.id
from public.spots as src
cross join lateral public.nearest_school(src.latitude, src.longitude) as ns
where sp.id = src.id
  and sp.school_id is distinct from ns.id;
