-- Allow spots with no nearby campus. Label them by town/region instead.
-- Safe to re-run.

alter table public.spots
  alter column school_id drop not null;

alter table public.spots
  add column if not exists city text;

comment on column public.spots.school_id is
  'Owning campus when within nearest-school range; null for open-street place spots.';

comment on column public.spots.city is
  'Town/city label for the pin. Used when school_id is null, and as fallback display.';

comment on column public.spots.state is
  'Region/state code or name for the pin (USPS for US; local region/country name elsewhere).';

-- numspots must ignore unaffiliated (null school_id) spots.
create or replace function public.sync_school_numspots()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT') then
    if new.school_id is not null then
      update public.schools
        set numspots = numspots + 1
        where id = new.school_id;
    end if;
    return new;

  elsif (tg_op = 'DELETE') then
    if old.school_id is not null then
      update public.schools
        set numspots = greatest(numspots - 1, 0)
        where id = old.school_id;
    end if;
    return old;

  elsif (tg_op = 'UPDATE') then
    if new.school_id is distinct from old.school_id then
      if old.school_id is not null then
        update public.schools
          set numspots = greatest(numspots - 1, 0)
          where id = old.school_id;
      end if;
      if new.school_id is not null then
        update public.schools
          set numspots = numspots + 1
          where id = new.school_id;
      end if;
    end if;
    return new;
  end if;

  return null;
end;
$$;

-- Nearest-school trigger already leaves school_id alone when RPC returns null.
-- Keep that behavior so far pins stay unaffiliated.
