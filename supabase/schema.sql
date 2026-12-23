-- Merch Inventory cloud sync. Paste all of this into Supabase → SQL Editor → Run, once.
-- Every record (item, box, type, bundle) is one row; each person only ever sees their own rows.

create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users on delete cascade,
  tbl        text        not null check (tbl in ('items', 'containers', 'types', 'bundles')),
  id         text        not null,
  data       jsonb       not null,
  updated_at bigint      not null,              -- the device's own edit time (ms); newer edit wins
  deleted    boolean     not null default false, -- tombstone, so deletions reach other devices
  synced_at  timestamptz not null default clock_timestamp(), -- server time; devices pull what changed since
  primary key (user_id, tbl, id)
);
create index if not exists records_user_synced on public.records (user_id, synced_at);

alter table public.records enable row level security;
drop policy if exists "own records" on public.records;
create policy "own records" on public.records for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Upload many records at once. A row only replaces the stored one if its edit is newer.
create or replace function public.push_records(rows jsonb) returns void
language sql security invoker set search_path = public as $$
  insert into records (user_id, tbl, id, data, updated_at, deleted, synced_at)
  select auth.uid(), r->>'tbl', r->>'id', r->'data', (r->>'updated_at')::bigint,
         coalesce((r->>'deleted')::boolean, false), clock_timestamp()
  from jsonb_array_elements(rows) r
  on conflict (user_id, tbl, id) do update
    set data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted, synced_at = clock_timestamp()
    where records.updated_at < excluded.updated_at;
$$;

-- Newer projects don't open new tables to the API by themselves.
grant select, insert, update, delete on public.records to authenticated;
grant execute on function public.push_records(jsonb) to authenticated;
revoke all on public.records from anon;

-- Photos: a private bucket, one folder per person (photos/<user id>/<photo id>).
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;

drop policy if exists "own photos read" on storage.objects;
drop policy if exists "own photos add" on storage.objects;
drop policy if exists "own photos change" on storage.objects;
drop policy if exists "own photos delete" on storage.objects;
create policy "own photos read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos change" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
