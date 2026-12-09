create table if not exists public.trip_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  schema_version integer not null default 1 check (schema_version > 0),
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

alter table public.trip_state enable row level security;

revoke all on table public.trip_state from anon, authenticated;
grant select, insert, update, delete on table public.trip_state to authenticated;

drop policy if exists "Users can access their own trip state" on public.trip_state;
create policy "Users can access their own trip state"
on public.trip_state
for all
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);
