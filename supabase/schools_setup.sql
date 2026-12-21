-- =============================================================================
-- SkateU — Schools directory
-- Run this FIRST in the Supabase SQL Editor, before spots_setup.sql and
-- school_search_setup.sql. Safe to re-run: uses IF NOT EXISTS.
--
-- Home search and campus maps read this table through GET /api/schools
-- (service_role). Seed US rows with:
--   npm run seed:schools -- --csv all_us_schools.csv
-- Seed non-US higher ed with:
--   npm run seed:schools -- --csv world_higher_ed_schools.csv
-- =============================================================================

create table if not exists public.schools (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  city         text not null,
  state        text not null check (char_length(state) <= 100),
  country      text not null default 'US' check (country ~ '^[A-Z]{2}$'),
  latitude     double precision not null check (latitude between -90 and 90),
  longitude    double precision not null check (longitude between -180 and 180),
  numspots     integer not null default 0 check (numspots >= 0),
  type         text not null,
  external_key text
);

-- Existing projects created with the US-only schema need these alters.
do $$
declare
  constraint_name text;
begin
  select con.conname
  into constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'schools'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%char_length(state) = 2%';

  if constraint_name is not null then
    execute format('alter table public.schools drop constraint %I', constraint_name);
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'schools_state_length'
      and conrelid = 'public.schools'::regclass
  ) then
    alter table public.schools
      add constraint schools_state_length
      check (char_length(state) <= 100);
  end if;
end;
$$;

alter table public.schools
  add column if not exists country text;

update public.schools
set country = 'US'
where country is null or btrim(country) = '';

alter table public.schools
  alter column country set default 'US';

alter table public.schools
  alter column country set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'schools_country_iso2'
      and conrelid = 'public.schools'::regclass
  ) then
    alter table public.schools
      add constraint schools_country_iso2
      check (country ~ '^[A-Z]{2}$');
  end if;
end;
$$;

alter table public.schools
  add column if not exists external_key text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'schools_type_valid'
      and conrelid = 'public.schools'::regclass
  ) then
    alter table public.schools
      add constraint schools_type_valid
      check (type in ('k12_public', 'k12_private', 'higher_ed'));
  end if;
end;
$$;

create index if not exists schools_name_idx on public.schools (name);
create index if not exists schools_city_idx on public.schools (city);
create index if not exists schools_numspots_id_idx on public.schools (numspots desc, id asc);
create index if not exists schools_type_idx on public.schools (type);
create index if not exists schools_country_idx on public.schools (country);
-- Bounding-box lookups for the home "Nearby schools" rail
-- (GET /api/schools?nearby=1&lat=..&lng=..).
create index if not exists schools_lat_lng_idx on public.schools (latitude, longitude);
create unique index if not exists schools_external_key_uidx
  on public.schools (external_key)
  where external_key is not null;

alter table public.schools enable row level security;

-- No anon/authenticated policies. Reads and writes go through server routes
-- and the seed script with the service-role key, which bypasses RLS.

revoke all on table public.schools from public;
revoke all on table public.schools from anon;
revoke all on table public.schools from authenticated;
grant all on table public.schools to service_role;
