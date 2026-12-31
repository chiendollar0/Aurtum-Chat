-- Sessions hardening + Zalo QR login (008 + 012, simplified)
-- Additive only. Keeps existing 007 objects and legacy unique index intact.

alter table public.sessions
  add column if not exists revoked_at timestamptz,
  add column if not exists revoked_reason text;

alter table public.conversations
  add column if not exists session_id uuid
  references public.sessions(id) on delete set null;

create index if not exists idx_conv_session
  on public.conversations(session_id) where session_id is not null;

create table if not exists public.login_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  platform text not null check (platform in ('zalo_personal')),
  requested_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending','awaiting_scan','completed','failed','expired')),
  qr_data text,
  qr_expires_at timestamptz,
  session_id uuid references public.sessions(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_login_req_status
  on public.login_requests(platform, status, created_at);
alter table public.login_requests enable row level security;
revoke all on public.login_requests from public, anon, authenticated;
grant all on public.login_requests to service_role;

create or replace function public.start_zalo_login()
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  new_id uuid;
  t_id uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  select tm.tenant_id into t_id
  from public.tenant_members tm
  join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = auth.uid()
    and tm.role in ('owner','admin')
    and tm.active = true
  order by (tm.role = 'owner') desc, t.created_at asc
  limit 1;

  if t_id is null then
    raise exception 'no_tenant' using errcode = '42501';
  end if;

  insert into public.login_requests (tenant_id, platform, requested_by, status)
  values (t_id, 'zalo_personal', auth.uid(), 'pending')
  returning id into new_id;

  return new_id;
end;
$$;
revoke all on function public.start_zalo_login() from public, anon;
grant execute on function public.start_zalo_login() to authenticated;

create or replace function public.zalo_login_status(p_request_id uuid)
returns table(
  id uuid, status text, qr_data text, qr_expires_at timestamptz,
  session_id uuid, error text
)
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select r.id, r.status, r.qr_data, r.qr_expires_at, r.session_id, r.error
  from public.login_requests r
  where r.id = p_request_id
    and private.is_active_user()
    and private.is_tenant_admin(r.tenant_id);
$$;
revoke all on function public.zalo_login_status(uuid) from public, anon;
grant execute on function public.zalo_login_status(uuid) to authenticated;

create or replace function public.expire_login_requests()
returns int
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare n int;
begin
  update public.login_requests
     set status = 'expired',
         qr_data = null,
         updated_at = now()
   where status in ('pending','awaiting_scan')
     and created_at < now() - interval '5 minutes';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.expire_login_requests() from public, anon, authenticated;
grant execute on function public.expire_login_requests() to service_role;

create or replace function public.revoke_all_sessions()
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare n int;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  update public.sessions s
     set status = 'revoked',
         revoked_at = now(),
         revoked_reason = 'user_revoked',
         updated_at = now()
   where s.status = 'active'
     and private.is_tenant_admin(s.tenant_id);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.revoke_all_sessions() from public, anon;
grant execute on function public.revoke_all_sessions() to authenticated;

create or replace function public.delete_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  delete from public.sessions s
   where s.id = p_session_id
     and private.is_tenant_admin(s.tenant_id);
end;
$$;
revoke all on function public.delete_session(uuid) from public, anon;
grant execute on function public.delete_session(uuid) to authenticated;

create or replace function private.on_profile_deactivate()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  t_id uuid;
  owner_count int;
begin
  if not (old.active is true and new.active is false) then
    return new;
  end if;

  for t_id in
    select tm.tenant_id
    from public.tenant_members tm
    where tm.user_id = new.id
      and tm.role = 'owner'
      and tm.active = true
  loop
    select count(*) into owner_count
    from public.tenant_members tm
    join public.profiles p on p.id = tm.user_id
    where tm.tenant_id = t_id
      and tm.role = 'owner'
      and tm.active = true
      and p.active = true;

    if owner_count = 0 then
      update public.sessions
         set status = 'revoked',
             revoked_at = now(),
             revoked_reason = 'owner_inactive',
             updated_at = now()
       where tenant_id = t_id and status = 'active';
    end if;
  end loop;

  return new;
end;
$$;
revoke all on function private.on_profile_deactivate() from public, anon, authenticated;

drop trigger if exists trg_profile_deactivate on public.profiles;
create trigger trg_profile_deactivate
after update of active on public.profiles
for each row
execute function private.on_profile_deactivate();

drop function if exists public.my_sessions();
create function public.my_sessions()
returns table(
  id uuid, platform text, account_name text, cookie_last4 text,
  status text, created_at timestamptz, expires_at timestamptz, last_ok_at timestamptz,
  revoked_at timestamptz, revoked_reason text
)
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select s.id, s.platform, s.account_name, s.cookie_last4,
         s.status, s.created_at, s.expires_at, s.last_ok_at,
         s.revoked_at, s.revoked_reason
  from public.sessions s
  join public.tenant_members m on m.tenant_id = s.tenant_id
  where private.is_active_user()
    and m.user_id = auth.uid()
    and m.active = true;
$$;
revoke all on function public.my_sessions() from public, anon;
grant execute on function public.my_sessions() to authenticated;
