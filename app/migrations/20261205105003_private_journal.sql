-- private journal
--
-- Owner-only. Staff get no policy here: clinical staff have no stated need to
-- read patients' private notes, so access is denied by default.
-- owner_id is not in any column grant, so a client can neither choose the
-- owner on insert nor move an entry to another user on update.

create table public.journal_entries (
  id         bigint generated always as identity primary key,
  owner_id   text not null default auth.uid() references auth."user"(id) on delete cascade,
  title      varchar(120) not null check (length(btrim(title)) between 1 and 120),
  body       text not null check (length(btrim(body)) between 1 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index journal_entries_owner_created_idx on public.journal_entries (owner_id, created_at desc);

alter table public.journal_entries enable row level security;

create policy "journal_select_own" on public.journal_entries for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "journal_insert_own" on public.journal_entries for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "journal_update_own" on public.journal_entries for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "journal_delete_own" on public.journal_entries for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, delete on public.journal_entries to authenticated;
grant insert (title, body), update (title, body) on public.journal_entries to authenticated;

create trigger journal_entries_touch before update on public.journal_entries
  for each row execute function private.touch_updated_at();
