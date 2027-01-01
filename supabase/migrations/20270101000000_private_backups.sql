-- The owner lives in a schema the API does not expose, so no client can read or
-- change who it is.
create schema private;
revoke all on schema private from public;

-- At most one row. It is set once per project by hand, so a project without it
-- admits nobody.
create table private.backup_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null
);
alter table private.backup_owner enable row level security;

-- Lets the policies read the owner without granting access to the table.
create function private.is_backup_owner() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from private.backup_owner where user_id = (select auth.uid())) $$;
revoke all on function private.is_backup_owner() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_backup_owner() to authenticated;

-- One entry per stored copy. `created_at` is server time and there is no update
-- grant, so an entry cannot be changed after it is written.
create table public.backup_copies (
  owner_id uuid not null default auth.uid(),
  id uuid not null,
  created_at timestamptz not null default now(),
  exported_at timestamptz not null,
  byte_length bigint not null check (byte_length > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  primary key (owner_id, id)
);
alter table public.backup_copies enable row level security;
revoke all on public.backup_copies from public, anon, authenticated;
grant select, delete on public.backup_copies to authenticated;
grant insert (id, exported_at, byte_length, sha256) on public.backup_copies to authenticated;

-- Both the matching user ID and the configured owner, so a second account gets
-- nothing, not even entries of its own.
create policy "Owner lists copies" on public.backup_copies for select to authenticated
  using (owner_id = (select auth.uid()) and (select private.is_backup_owner()));
create policy "Owner adds copies" on public.backup_copies for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select private.is_backup_owner()));
create policy "Owner prunes copies" on public.backup_copies for delete to authenticated
  using (owner_id = (select auth.uid()) and (select private.is_backup_owner()));

-- The files, in a private bucket under `<owner id>/`. There is no update policy,
-- so a stored file cannot be overwritten.
insert into storage.buckets (id, name, public) values ('backups', 'backups', false);
create policy "Owner reads backup files" on storage.objects for select to authenticated
  using (bucket_id = 'backups' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_backup_owner()));
create policy "Owner adds backup files" on storage.objects for insert to authenticated
  with check (bucket_id = 'backups' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_backup_owner()));
create policy "Owner prunes backup files" on storage.objects for delete to authenticated
  using (bucket_id = 'backups' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_backup_owner()));
