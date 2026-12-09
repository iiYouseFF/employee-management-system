-- 0058_internal_username_auth.sql
-- Replaces the broken phone / fake-email auth flow with internal usernames.
--
-- What it changes:
--   1. Drops the anon-callable phone→email enumeration oracle
--      public.get_email_by_phone(text) (KNOWN_ISSUES #6).
--   2. Adds public.reps.username (unique, format-checked) and backfills it from
--      the existing email local-part; normalizes reps.email to
--      <username>@elmasrya.internal.
--   3. Adds public.user_roles.username / is_active so managers (who have no
--      reps row) can also sign in with a username, and backfills them.
--   4. Rewrites the matching auth.users.email + auth.identities.identity_data
--      so Supabase email/password login resolves <username>@elmasrya.internal.
--      NOTE: auth.identities.email is a generated column; only identity_data is
--      written here.
--   5. Hardens current_role_name(): a sales_rep role only resolves while the
--      linked reps row is active; a manager role only resolves while
--      user_roles.is_active is true.
--   6. Removes the "first user in an empty database becomes manager" bootstrap
--      from provision_user_role() and only links confirmed users to ACTIVE reps.
--   7. Creates public.auth_events (manager-read, service-role-write only).
--
-- Bootstrap (fresh database): there is deliberately no automatic manager. Seed
-- the first manager with the service role / SQL editor before anyone can log in:
--   insert into public.user_roles (user_id, role, owner_id, username, is_active)
--   values ('<auth-user-id>', 'manager', '<auth-user-id>', '<username>', true)
--   on conflict (user_id) do update set role = 'manager', username = excluded.username;
--   insert into public.app_settings (owner_id) values ('<auth-user-id>')
--   on conflict (owner_id) do nothing;
-- and set that auth user's email to <username>@elmasrya.internal.
--
-- Rollback (manual; data changes are not reversible without a backup):
--   drop table if exists public.auth_events;
--   -- restore current_role_name()/provision_user_role() from 0014.
--   alter table public.user_roles drop column if exists is_active;
--   alter table public.user_roles drop column if exists username;
--   drop index if exists public.uq_user_roles_username;
--   drop index if exists public.uq_reps_username;
--   alter table public.reps drop constraint if exists reps_username_format_chk;
--   alter table public.reps drop column if exists username;
--   -- get_email_by_phone() is intentionally not recreated.

-- ---------------------------------------------------------------------------
-- 1. Drop the enumeration oracle
-- ---------------------------------------------------------------------------
drop function if exists public.get_email_by_phone(text);

-- ---------------------------------------------------------------------------
-- 2. New columns
-- ---------------------------------------------------------------------------
alter table public.reps
  add column if not exists username text;

alter table public.user_roles
  add column if not exists username text,
  add column if not exists is_active boolean not null default true;

-- ---------------------------------------------------------------------------
-- 3. Backfill reps.username from the email local-part (deterministic, unique)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  base text;
  candidate text;
  suffix int;
begin
  for r in
    select
      rep.id,
      coalesce(rep.email, u.email) as source_email
    from public.reps rep
    left join auth.users u on u.id = rep.user_id
    where rep.username is null
    order by rep.created_at, rep.id
  loop
    base := lower(regexp_replace(
      split_part(coalesce(r.source_email, ''), '@', 1),
      '[^a-z0-9._-]', '', 'g'
    ));
    base := left(base, 30);

    if length(base) < 3 then
      base := 'staff' || substr(replace(r.id::text, '-', ''), 1, 5);
    end if;

    candidate := base;
    suffix := 1;
    while exists (
      select 1 from public.reps where username = candidate and id <> r.id
    ) loop
      suffix := suffix + 1;
      candidate := left(base, 30 - length(suffix::text) - 1) || '_' || suffix::text;
    end loop;

    update public.reps set username = candidate where id = r.id;
  end loop;
end $$;

-- Normalize the stored rep email to the internal address.
update public.reps
set email = username || '@elmasrya.internal'
where username is not null
  and email is distinct from username || '@elmasrya.internal';

-- ---------------------------------------------------------------------------
-- 4. Backfill user_roles.username (managers and any role without a rep row).
--    A linked rep reuses its reps.username so both rows agree.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  base text;
  candidate text;
  suffix int;
begin
  for r in
    select
      ur.user_id,
      u.email,
      (
        select rep.username
        from public.reps rep
        where rep.user_id = ur.user_id
        order by rep.created_at
        limit 1
      ) as rep_username
    from public.user_roles ur
    join auth.users u on u.id = ur.user_id
    where ur.username is null
    order by (
      select min(rep.username) is null
      from public.reps rep
      where rep.user_id = ur.user_id
    ), ur.created_at, ur.user_id
  loop
    base := lower(regexp_replace(
      split_part(coalesce(r.email, ''), '@', 1),
      '[^a-z0-9._-]', '', 'g'
    ));
    base := left(base, 30);

    if length(base) < 3 then
      base := 'staff' || substr(replace(r.user_id::text, '-', ''), 1, 5);
    end if;

    if r.rep_username is not null then
      candidate := r.rep_username;
    else
      candidate := base;
    end if;

    -- Keep usernames globally unique across managers and reps: every one maps
    -- to a globally unique auth email.
    suffix := 1;
    while exists (
      select 1 from public.user_roles ur2
      where ur2.username = candidate and ur2.user_id <> r.user_id
    ) or exists (
      select 1 from public.reps rp
      where rp.username = candidate
        and rp.user_id is distinct from r.user_id
    ) loop
      suffix := suffix + 1;
      candidate := left(base, 30 - length(suffix::text) - 1) || '_' || suffix::text;
    end loop;

    update public.user_roles set username = candidate where user_id = r.user_id;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Point auth.users at the internal addresses
-- ---------------------------------------------------------------------------
update auth.users u
set email = m.new_email,
    email_change = '',
    email_change_token_new = '',
    email_change_token_current = '',
    email_change_confirm_status = 0,
    updated_at = now()
from (
  select user_id, username || '@elmasrya.internal' as new_email
  from public.user_roles
  where username is not null
  union
  select user_id, username || '@elmasrya.internal' as new_email
  from public.reps
  where user_id is not null
    and username is not null
) m
where u.id = m.user_id
  and u.email is distinct from m.new_email;

-- Keep the email identity payload in sync. auth.identities.email is generated
-- from identity_data->>'email', so never write that column directly.
with migrated as (
  select user_id from public.user_roles where username is not null
  union
  select user_id from public.reps where user_id is not null and username is not null
)
update auth.identities i
set identity_data = jsonb_set(
      coalesce(i.identity_data, '{}'::jsonb),
      '{email}',
      to_jsonb(u.email::text),
      true
    ),
    updated_at = now()
from auth.users u
where i.user_id = u.id
  and i.provider = 'email'
  and u.id in (select user_id from migrated)
  and u.email is not null
  and u.email like '%@elmasrya.internal'
  and coalesce(i.identity_data ->> 'email', '') is distinct from u.email::text;

-- ---------------------------------------------------------------------------
-- 6. Constraints / indexes (idempotent)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'reps_username_format_chk'
  ) then
    alter table public.reps
      add constraint reps_username_format_chk
      check (username is null or username ~ '^[a-z0-9._-]{3,30}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'user_roles_username_format_chk'
  ) then
    alter table public.user_roles
      add constraint user_roles_username_format_chk
      check (username is null or username ~ '^[a-z0-9._-]{3,30}$');
  end if;
end $$;

create unique index if not exists uq_reps_username
  on public.reps (username)
  where username is not null;

create unique index if not exists uq_user_roles_username
  on public.user_roles (username)
  where username is not null;

-- ---------------------------------------------------------------------------
-- 7. Harden role resolution
-- ---------------------------------------------------------------------------
create or replace function public.current_role_name()
returns public.app_role
language sql stable security definer set search_path = public, pg_temp
as $$
  select ur.role
  from public.user_roles ur
  join auth.users u on u.id = ur.user_id
  where ur.user_id = auth.uid()
    and u.email_confirmed_at is not null
    and coalesce(ur.is_active, true) = true
    and (
      ur.role = 'manager'::public.app_role
      or (
        ur.role = 'sales_rep'::public.app_role
        and exists (
          select 1
          from public.reps r
          where r.user_id = ur.user_id
            and r.is_active = true
        )
      )
    )
$$;

-- Only link confirmed users to active, pre-provisioned rep rows. No automatic
-- manager bootstrap: the first manager is seeded explicitly (see header).
create or replace function public.provision_user_role(p_user_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_confirmed timestamptz;
  v_rep_id uuid;
  v_rep_owner uuid;
  v_rep_username text;
begin
  select u.email, u.email_confirmed_at
  into v_email, v_confirmed
  from auth.users u
  where u.id = p_user_id;

  if v_confirmed is null then
    return;
  end if;

  select r.id, r.owner_id, r.username
  into v_rep_id, v_rep_owner, v_rep_username
  from public.reps r
  where r.user_id is null
    and r.is_active = true
    and r.email is not null
    and lower(trim(r.email)) = lower(trim(coalesce(v_email, '')))
  order by r.created_at
  limit 1;

  if v_rep_id is not null then
    update public.reps
    set user_id = p_user_id
    where id = v_rep_id and user_id is null;

    insert into public.user_roles (user_id, role, owner_id, username, is_active)
    values (p_user_id, 'sales_rep', v_rep_owner, v_rep_username, true)
    on conflict (user_id) do update
      set username = coalesce(public.user_roles.username, excluded.username);
  end if;
end $$;

revoke all on function public.provision_user_role(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Auth audit trail
-- ---------------------------------------------------------------------------
create table if not exists public.auth_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid,
  user_id uuid,
  actor_id uuid,
  event_type text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- `create table if not exists` does not add columns on a re-run; keep the
-- owner column explicit for idempotency.
alter table public.auth_events
  add column if not exists owner_id uuid;

create index if not exists idx_auth_events_created_at
  on public.auth_events (created_at desc);
create index if not exists idx_auth_events_user_id
  on public.auth_events (user_id);
create index if not exists idx_auth_events_owner_id
  on public.auth_events (owner_id);

alter table public.auth_events enable row level security;

-- Managers may read their own tenant's trail. There is intentionally no
-- INSERT/UPDATE/DELETE policy for authenticated/anon; only the service role
-- (Edge Function) writes.
drop policy if exists auth_events_manager_read on public.auth_events;
create policy auth_events_manager_read on public.auth_events
  for select using (
    public.current_role_name() = 'manager'::public.app_role
    and owner_id = public.current_owner_id()
  );

revoke all on public.auth_events from anon, authenticated;
grant select on public.auth_events to authenticated;
grant all on public.auth_events to service_role;
