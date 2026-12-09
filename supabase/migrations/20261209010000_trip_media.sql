insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-media', 'trip-media', false, 15728640, array['image/jpeg','image/png','image/webp','image/gif','image/avif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.trip_media (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,128}$'),
  trip_id text not null,
  point_id text,
  place_id text,
  name text not null,
  kind text not null default 'photo' check (kind in ('photo', 'cover')),
  deleted boolean not null default false,
  primary key (user_id, id)
);
alter table public.trip_media enable row level security;
revoke all on public.trip_media from anon, authenticated;
grant select, insert on public.trip_media to authenticated;
grant update (deleted) on public.trip_media to authenticated;
drop policy if exists trip_media_read on public.trip_media;
create policy trip_media_read on public.trip_media for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists trip_media_insert on public.trip_media;
create policy trip_media_insert on public.trip_media for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists trip_media_tombstone on public.trip_media;
create policy trip_media_tombstone on public.trip_media for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and deleted);

drop policy if exists trip_media_objects on storage.objects;
create policy trip_media_objects on storage.objects for all to authenticated
using (bucket_id = 'trip-media' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'trip-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
