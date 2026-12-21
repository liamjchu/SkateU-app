-- =============================================================================
-- SkateU — Add country to schools; relax US-only state length check
-- Safe to re-run. Keeps existing school IDs (spots / saved schools stay valid).
-- =============================================================================

-- Drop the 2-letter US state check so admin regions and empty values work.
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

-- Optional Wikidata (or other) stable key for idempotent international seeds.
alter table public.schools
  add column if not exists external_key text;

create unique index if not exists schools_external_key_uidx
  on public.schools (external_key)
  where external_key is not null;

create index if not exists schools_country_idx on public.schools (country);
