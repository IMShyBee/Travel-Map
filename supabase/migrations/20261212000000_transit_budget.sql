-- Global limits for the shared Web Service key. No locations or routes are recorded.
create table if not exists public.transit_budget (
  bucket text primary key, used integer not null
);
alter table public.transit_budget enable row level security;
revoke all on public.transit_budget from anon, authenticated, public;

create or replace function public.reserve_transit_calls() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  t timestamp := now() at time zone 'Asia/Shanghai';
  k text;
  cap integer;
begin
  for k, cap in select * from (values
    (to_char(t,'YYYYMM'),10000), (to_char(t,'YYYYMMDD'),500), (to_char(t,'YYYYMMDDHH24MI'),20)
  ) as limits(bucket, ceiling) loop
    insert into public.transit_budget as b values (k,4)
    on conflict(bucket) do update set used=b.used+4 where b.used+4<=cap;
    if not found then raise exception 'quota' using errcode='P0001'; end if;
  end loop;
  delete from public.transit_budget where bucket < to_char(t,'YYYYMM');
  return true;
exception when raise_exception then return false;
end $$;
revoke all on function public.reserve_transit_calls() from public, anon, authenticated;
grant execute on function public.reserve_transit_calls() to service_role;
