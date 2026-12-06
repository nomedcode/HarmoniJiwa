-- extensions and staff roles
--
-- Roles: every signed-in user is a patient unless a row in staff_members
-- says otherwise. The row is written by an operator with
-- `aws amplifygen3 db query` (see docs/DEPLOYMENT.md), never by the browser,
-- so a user cannot promote themselves.

create extension if not exists "btree_gist" with schema extensions cascade;
create extension if not exists "vector" with schema extensions cascade;

create table public.staff_members (
  user_id    text primary key references auth."user"(id) on delete cascade,
  role       text not null default 'karyawan' check (role in ('karyawan', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.staff_members enable row level security;

-- A user can see only their own membership row: enough for the app to know
-- its own role and for policies to call is_staff(), nothing more.
create policy "staff_members_select_self" on public.staff_members for select
  to authenticated using (user_id = (select auth.uid()));

grant select on public.staff_members to authenticated;

-- Security invoker: it reads staff_members through the caller's own policy.
create function public.is_staff() returns boolean
  language sql stable
  set search_path = ''
as $$
  select exists (
    select 1 from public.staff_members s where s.user_id = (select auth.uid())
  )
$$;

revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

-- Shared trigger helper; lives outside `public` so the Data API never serves it.
create schema if not exists private;

create function private.touch_updated_at() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;
