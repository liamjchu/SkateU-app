-- =============================================================================
-- Ian's CA spots were saved at the app bootstrap map center (Brown placeholder
-- 41.8268, -71.401) before add-spot guards blocked that. Relocate them into his
-- Huntington Beach cluster so nearest_school assigns a local campus.
-- Safe to re-run (no-ops once coords are no longer the placeholder).
-- =============================================================================

-- Refuge two stair → beside Refuge four stair
update public.spots
set
  latitude = 33.72980,
  longitude = -117.99310,
  state = 'CA'
where id = '8267ed09-42f8-44f6-ba83-f44c562fef85'
  and latitude = 41.8268
  and longitude = -71.401;

-- Two stair
update public.spots
set
  latitude = 33.72600,
  longitude = -117.99000,
  state = 'CA'
where id = '89b64dff-a326-412f-871c-49c2faabb3fa'
  and latitude = 41.8268
  and longitude = -71.401;

-- Honda 2 stair
update public.spots
set
  latitude = 33.72750,
  longitude = -117.99150,
  state = 'CA'
where id = 'd031c519-2189-4da3-911a-f037bd70cd41'
  and latitude = 41.8268
  and longitude = -71.401;

-- Super pawn bank
update public.spots
set
  latitude = 33.72850,
  longitude = -117.99450,
  state = 'CA'
where id = '53c40cdb-c968-47b3-84a3-6b7eb7dd148e'
  and latitude = 41.8268
  and longitude = -71.401;
