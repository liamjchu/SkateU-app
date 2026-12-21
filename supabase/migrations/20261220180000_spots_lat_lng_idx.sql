-- Speed viewport / Search-this-area lookups for global skateparks.
create index if not exists spots_lat_lng_idx
  on public.spots (latitude, longitude);
