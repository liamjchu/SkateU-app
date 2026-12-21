-- =============================================================================
-- SkateU — search_schools returns country and matches ISO country codes
-- Requires 20261219120000_schools_country.sql (country column).
-- Safe to re-run.
-- =============================================================================

drop function if exists public.search_schools(text, text[], integer);

create or replace function public.search_schools(
  p_query text,
  p_types text[] default null,
  p_limit integer default 20
)
returns table (
  id public.schools.id%type,
  name public.schools.name%type,
  city public.schools.city%type,
  state public.schools.state%type,
  country public.schools.country%type,
  latitude public.schools.latitude%type,
  longitude public.schools.longitude%type,
  numspots public.schools.numspots%type,
  type public.schools.type%type
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with input as (
    select left(trim(both from coalesce(p_query, '')), 80) as query
  ),
  escaped as (
    select
      query,
      replace(
        replace(
          replace(query, chr(92), chr(92) || chr(92)),
          '%',
          chr(92) || '%'
        ),
        '_',
        chr(92) || '_'
      ) as like_query
    from input
  )
  select
    s.id,
    s.name,
    s.city,
    s.state,
    s.country,
    s.latitude,
    s.longitude,
    s.numspots,
    s.type
  from public.schools s
  cross join escaped e
  where char_length(e.query) >= 2
    and (p_types is null or s.type::text = any (p_types))
    and (
      s.name ilike '%' || e.like_query || '%' escape chr(92)
      or s.city ilike '%' || e.like_query || '%' escape chr(92)
      or (
        char_length(e.query) = 2
        and (
          s.state = upper(e.query)
          or s.country = upper(e.query)
        )
      )
      or (
        char_length(e.query) >= 4
        and (
          similarity(s.name, e.query) >= 0.4
          or word_similarity(e.query, s.name) >= 0.45
        )
      )
    )
  order by
    case
      when lower(s.name) = lower(e.query) then 1
      when s.name ilike e.like_query || '%' escape chr(92) then 2
      when s.name ilike '% ' || e.like_query || '%' escape chr(92) then 3
      when s.name ilike '%' || e.like_query || '%' escape chr(92) then 4
      when s.city ilike e.like_query || '%' escape chr(92)
        or s.city ilike '%' || e.like_query || '%' escape chr(92) then 5
      when char_length(e.query) = 2
        and (s.state = upper(e.query) or s.country = upper(e.query)) then 6
      else 7
    end,
    s.numspots desc,
    s.name asc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

revoke all on function public.search_schools(text, text[], integer) from public;
revoke all on function public.search_schools(text, text[], integer) from anon;
revoke all on function public.search_schools(text, text[], integer) from authenticated;
grant execute on function public.search_schools(text, text[], integer) to service_role;
