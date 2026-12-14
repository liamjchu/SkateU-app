-- =============================================================================
-- SkateU — Achievement unlocks → in-app notifications (bell) + push
-- Safe to re-run. Triggered from user_achievements INSERT.
-- =============================================================================

alter table public.user_notifications
  add column if not exists achievement_key text;

comment on column public.user_notifications.achievement_key is
  'Achievement catalog key for type = achievement_unlocked.';

alter table public.user_notifications
  drop constraint if exists user_notifications_type_check;

alter table public.user_notifications
  add constraint user_notifications_type_check
  check (
    type in (
      'spot_like',
      'spot_comment',
      'comment_reply',
      'follow',
      'saved_school_spot',
      'liked_spot_comment',
      'spot_approved',
      'spot_uploaded',
      'spot_under_review',
      'spot_removed',
      'achievement_unlocked'
    )
  );

create unique index if not exists user_notifications_achievement_unique
  on public.user_notifications (recipient_id, achievement_key)
  where type = 'achievement_unlocked'
    and achievement_key is not null;

-- Keep insert_user_notification aware of the new system type (actor may be null).
create or replace function public.insert_user_notification(
  p_recipient_id uuid,
  p_actor_id uuid,
  p_type text,
  p_spot_id uuid,
  p_comment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_system boolean;
begin
  if p_recipient_id is null or p_type is null then
    return;
  end if;

  is_system := p_type in (
    'spot_approved',
    'spot_uploaded',
    'spot_under_review',
    'spot_removed',
    'achievement_unlocked'
  );

  if not is_system and p_actor_id is null then
    return;
  end if;

  if p_recipient_id is not distinct from p_actor_id then
    return;
  end if;

  if p_actor_id is not null and public.users_are_blocked(p_recipient_id, p_actor_id) then
    return;
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = p_recipient_id
  ) then
    return;
  end if;

  if p_actor_id is not null and not exists (
    select 1
    from public.profiles p
    where p.id = p_actor_id
  ) then
    return;
  end if;

  insert into public.user_notifications (
    recipient_id,
    actor_id,
    type,
    spot_id,
    comment_id
  )
  values (
    p_recipient_id,
    p_actor_id,
    p_type,
    p_spot_id,
    p_comment_id
  )
  on conflict do nothing;
end;
$$;

create or replace function public.notify_achievement_unlocked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is null or new.achievement_key is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = new.user_id
  ) then
    return new;
  end if;

  insert into public.user_notifications (
    recipient_id,
    actor_id,
    type,
    spot_id,
    comment_id,
    achievement_key,
    created_at
  )
  values (
    new.user_id,
    null,
    'achievement_unlocked',
    null,
    null,
    new.achievement_key,
    coalesce(new.unlocked_at, now())
  )
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists user_achievements_notify on public.user_achievements;
create trigger user_achievements_notify
after insert
on public.user_achievements
for each row
execute function public.notify_achievement_unlocked();

-- Backfill inbox rows for badges already unlocked.
insert into public.user_notifications (
  recipient_id,
  actor_id,
  type,
  achievement_key,
  created_at
)
select
  ua.user_id,
  null,
  'achievement_unlocked',
  ua.achievement_key,
  ua.unlocked_at
from public.user_achievements ua
where exists (
  select 1
  from public.profiles p
  where p.id = ua.user_id
)
on conflict do nothing;
