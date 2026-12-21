-- =============================================================================
-- Reassign spots whose attached school is farther than 50 km when a closer
-- campus exists within 50 km. Leaves spots with no nearby campus unchanged
-- (school_id is NOT NULL).
-- Safe to re-run.
-- =============================================================================

update public.spots as sp
set school_id = ns.id
from public.spots as src
join public.schools assigned on assigned.id = src.school_id
cross join lateral public.nearest_school(src.latitude, src.longitude, 50000) as ns
where sp.id = src.id
  and sp.school_id is distinct from ns.id
  and (
    2 * 6371000 * asin(least(1, sqrt(
      power(sin(radians(assigned.latitude - src.latitude) / 2), 2)
      + cos(radians(src.latitude)) * cos(radians(assigned.latitude))
        * power(sin(radians(assigned.longitude - src.longitude) / 2), 2)
    )))
  ) > 50000;
