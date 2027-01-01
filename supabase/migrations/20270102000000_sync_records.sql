-- One row per synced record, the record itself as JSON, so that a new field or a
-- later edit needs no migration. `seq` is the server's order of stored versions,
-- which a device follows to download what it has not seen. The constraint holds
-- for every writer: a workout in progress stays on the phone.
create table public.sync_records (
  owner_id uuid not null,
  table_name text not null check (table_name in (
    'customExercises', 'exerciseMeta', 'programs', 'programDays', 'programExercises',
    'workouts', 'workoutExercises', 'sets', 'bodyMetrics', 'settings'
  )),
  record_id text not null,
  updated_at bigint not null,
  schema_version integer not null,
  data jsonb not null,
  seq bigint generated always as identity,
  primary key (owner_id, table_name, record_id),
  constraint no_open_workout check (
    not (table_name = 'workouts' and data ->> 'status' = 'in_progress' and data ->> 'deletedAt' is null)
  )
);
create index sync_records_owner_seq on public.sync_records (owner_id, seq);

-- There is no write grant, so every write goes through `push_records` and its
-- ordering rule. `service_role` is revoked too: Supabase grants it everything on
-- a new table and it bypasses row security, so it could change a record without
-- a new `seq`.
alter table public.sync_records enable row level security;
revoke all on public.sync_records from public, anon, authenticated, service_role;
grant select on public.sync_records to authenticated;
create policy "Owner reads records" on public.sync_records for select to authenticated
  using (owner_id = (select auth.uid()) and (select private.is_backup_owner()));

-- Stores each upload that is new or later than the stored record, and returns
-- the stored version of every other one. All or nothing.
--
-- Duplicates are refused first, because `on conflict` raises no error when it
-- skips both copies.
--
-- The lock comes before the write and is held until the commit is visible, so
-- `seq` order is commit order and a download that follows `seq` misses nothing.
-- It is its own statement, because the write needs a snapshot taken after the
-- lock is held.
--
-- The reply is one JSON value, because `max_rows` would cut a longer set of rows
-- without an error.
create function public.push_records(records jsonb) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  caller uuid := auth.uid();
  kept jsonb;
begin
  if not private.is_backup_owner() then
    raise exception 'Only the owner can store records' using errcode = '42501';
  end if;

  if exists (
    select from jsonb_to_recordset(records) as upload (table_name text, data jsonb)
    group by table_name, data ->> 'id'
    having count(*) > 1
  ) then
    raise exception 'The same record is in the upload twice' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sync_records ' || caller, 0));

  with uploads as (
    select table_name, data ->> 'id' as record_id, (data ->> 'updatedAt')::bigint as updated_at, schema_version, data
    from jsonb_to_recordset(records) as upload (table_name text, schema_version integer, data jsonb)
  ), written as (
    insert into public.sync_records as stored (owner_id, table_name, record_id, updated_at, schema_version, data)
    select caller, table_name, record_id, updated_at, schema_version, data from uploads
    on conflict (owner_id, table_name, record_id) do update
      set updated_at = excluded.updated_at, schema_version = excluded.schema_version, data = excluded.data, seq = default
      where stored.updated_at < excluded.updated_at
    returning stored.table_name, stored.record_id
  )
  select jsonb_agg(to_jsonb(stored) - 'owner_id') into kept
  from public.sync_records stored
  join uploads using (table_name, record_id)
  where stored.owner_id = caller
    and not exists (
      select from written
      where written.table_name = stored.table_name and written.record_id = stored.record_id
    );

  return coalesce(kept, '[]');
end
$$;
revoke all on function public.push_records(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.push_records(jsonb) to authenticated;
