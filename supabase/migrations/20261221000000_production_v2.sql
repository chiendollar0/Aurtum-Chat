-- ============================================================
-- Production v2 · Additive, backward compatible
-- Admin bootstrap: chiendollar0@gmail.com
--
-- KHÔNG đụng:
--   conversations_platform_sender_id_uidx
--   record_inbound_message
--   set_conversation_ai_enabled (body/signature/grant) — hash phải giữ
--     e6949baf810abcdfb0fe1895108aef40
--   claim_conversation / release_conversation
--   zalo_tokens, conversations.external_id
--   conversations_update_admin, messages_insert_assigned
--   app_settings_admin_all, profiles_*
--
-- CÓ thay body policy SELECT (giữ nguyên tên):
--   conversations_select_active
--   messages_select_visible_conversation
--
-- 7 lớp is_active_user():
--   1. private.user_in_tenant
--   2. private.is_tenant_admin
--   3. public.create_tenant  (raise 42501)
--   4. public.revoke_session (raise 42501)
--   5. public.my_tenant      (return empty)
--   6. public.my_sessions    (return empty)
--   7. policy tenant_members_read_self (outer)
--
-- Cũng có: messages_select_visible_conversation.outer = is_active_user()
-- Race-safe: create_tenant dùng pg_advisory_xact_lock
-- ============================================================

-- ─────────────────────────────────────────────
-- 1. BẢNG MỚI (additive)
-- ─────────────────────────────────────────────
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid references auth.users(id) on delete set null,
  plan text not null default 'free' check (plan in ('free','pro','business')),
  ai_mode text not null default 'off' check (ai_mode in ('off','byok','system')),
  ai_daily_quota int not null default 0,
  ai_used_today int not null default 0,
  ai_reset_date date not null default current_date,
  max_pages int not null default 1,
  max_sessions int not null default 1,
  ai_approved_by uuid references auth.users(id) on delete set null,
  ai_approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tenants_owner on public.tenants(owner_id);

create table if not exists public.tenant_members (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'agent' check (role in ('owner','admin','agent')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index if not exists idx_tenant_members_user
  on public.tenant_members(user_id, active);

create table if not exists public.meta_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  platform text not null check (platform in ('facebook','instagram')),
  external_id text not null,
  display_name text,
  token_cipher text not null,
  token_expires_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(tenant_id, platform, external_id)
);
create index if not exists idx_meta_accounts_lookup
  on public.meta_accounts(platform, external_id) where active;

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  platform text not null check (platform in ('zalo_personal','zalo_oa','tiktok_personal','tiktok_shop')),
  account_name text,
  account_id text,
  cookie_cipher text not null,
  cookie_last4 text,
  status text not null default 'active' check (status in ('active','expired','revoked')),
  expires_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_sessions_tenant on public.sessions(tenant_id, status);

create table if not exists public.outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid references public.sessions(id) on delete cascade,
  platform text not null,
  recipient_id text not null,
  content text not null,
  sent boolean not null default false,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists idx_outbox_pending
  on public.outbox(sent, created_at) where not sent;

create table if not exists public.system_limits (
  key text primary key,
  value_int int not null
);
insert into public.system_limits (key, value_int) values
  ('max_tenants_total', 500),
  ('max_pages_total', 500),
  ('max_sessions_total', 100),
  ('max_sessions_per_ip', 5),
  ('max_send_per_minute_per_session', 20),
  ('max_ai_tokens_per_day_total', 500000)
on conflict (key) do nothing;

create table if not exists public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);

create table if not exists public.ai_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  model text not null default 'gemini-2.5-flash',
  system_prompt text,
  api_key_cipher text,
  api_key_last4 text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- 2. CỘT MỚI TRÊN conversations (nullable, không backfill)
-- ─────────────────────────────────────────────
alter table public.conversations
  add column if not exists tenant_id uuid,
  add column if not exists account_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.conversations'::regclass
      and conname = 'conversations_tenant_id_fkey'
  ) then
    alter table public.conversations
      add constraint conversations_tenant_id_fkey
      foreign key (tenant_id) references public.tenants(id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.conversations'::regclass
      and conname = 'conversations_account_id_fkey'
  ) then
    alter table public.conversations
      add constraint conversations_account_id_fkey
      foreign key (account_id) references public.meta_accounts(id) on delete set null;
  end if;
end $$;

create index if not exists idx_conv_tenant
  on public.conversations(tenant_id) where tenant_id is not null;

-- ─────────────────────────────────────────────
-- 3. PRIVATE HELPERS (2 lớp — cùng check is_active_user)
-- ─────────────────────────────────────────────
grant usage on schema private to authenticated;

-- Lớp 1: user_in_tenant
create or replace function private.user_in_tenant(t uuid)
returns boolean language sql stable security definer
set search_path = public, private
as $$
  select private.is_active_user()
     and exists (
       select 1 from public.tenant_members
       where tenant_id = t
         and user_id = auth.uid()
         and active = true
     );
$$;
revoke all on function private.user_in_tenant(uuid) from anon, public;
grant execute on function private.user_in_tenant(uuid) to authenticated;

-- Lớp 2: is_tenant_admin
create or replace function private.is_tenant_admin(t uuid)
returns boolean language sql stable security definer
set search_path = public, private
as $$
  select private.is_active_user()
     and exists (
       select 1 from public.tenant_members
       where tenant_id = t
         and user_id = auth.uid()
         and active = true
         and role in ('owner','admin')
     );
$$;
revoke all on function private.is_tenant_admin(uuid) from anon, public;
grant execute on function private.is_tenant_admin(uuid) to authenticated;

-- ─────────────────────────────────────────────
-- 4. PUBLIC RPC
-- ─────────────────────────────────────────────

-- Lớp 5: my_tenant — trả rỗng khi inactive
create or replace function public.my_tenant()
returns table(id uuid, name text, owner_id uuid, plan text, ai_mode text,
              ai_daily_quota int, ai_used_today int, ai_reset_date date,
              max_pages int, max_sessions int, role text)
language sql stable security definer
set search_path = public, private
as $$
  select t.id, t.name, t.owner_id, t.plan, t.ai_mode,
         t.ai_daily_quota, t.ai_used_today, t.ai_reset_date,
         t.max_pages, t.max_sessions, m.role
  from public.tenants t
  join public.tenant_members m on m.tenant_id = t.id
  where private.is_active_user()
    and m.user_id = auth.uid()
    and m.active = true
  order by m.role = 'owner' desc, t.created_at asc
  limit 1;
$$;
revoke all on function public.my_tenant() from anon, public;
grant execute on function public.my_tenant() to authenticated;

-- Lớp 6: my_sessions — trả rỗng khi inactive
create or replace function public.my_sessions()
returns table(id uuid, platform text, account_name text, cookie_last4 text,
              status text, expires_at timestamptz, last_ok_at timestamptz)
language sql stable security definer
set search_path = public, private
as $$
  select s.id, s.platform, s.account_name, s.cookie_last4,
         s.status, s.expires_at, s.last_ok_at
  from public.sessions s
  join public.tenant_members m on m.tenant_id = s.tenant_id
  where private.is_active_user()
    and m.user_id = auth.uid()
    and m.active = true;
$$;
revoke all on function public.my_sessions() from anon, public;
grant execute on function public.my_sessions() to authenticated;

-- Lớp 4: revoke_session — raise 42501 khi inactive
create or replace function public.revoke_session(p_session_id uuid)
returns void language plpgsql security definer
set search_path = public, private
as $$
begin
  if auth.uid() is null then
    raise exception 'unauthenticated'
      using errcode = '42501';
  end if;

  if not private.is_active_user() then
    raise exception 'account_inactive'
      using errcode = '42501';
  end if;

  update public.sessions
  set status = 'revoked', updated_at = now()
  where id = p_session_id
    and private.is_tenant_admin(tenant_id);
end;
$$;
revoke all on function public.revoke_session(uuid) from anon, public;
grant execute on function public.revoke_session(uuid) to authenticated;

-- Lớp 3: create_tenant — raise 42501 khi inactive + advisory lock chống race
create or replace function public.create_tenant(p_name text)
returns uuid language plpgsql security definer
set search_path = public, private
as $$
declare
  new_id uuid;
  current_total int;
  max_total int;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated'
      using errcode = '42501';
  end if;

  if not private.is_active_user() then
    raise exception 'account_inactive'
      using errcode = '42501';
  end if;

  -- Serialize toàn bộ luồng tạo tenant (chống race vượt max_tenants_total)
  perform pg_advisory_xact_lock(hashtext('public.create_tenant.quota'));

  select value_int into max_total
  from public.system_limits
  where key = 'max_tenants_total';

  select count(*) into current_total from public.tenants;
  if max_total is not null and current_total >= max_total then
    raise exception 'workspace_limit_reached'
      using errcode = '53400';
  end if;

  insert into public.tenants (name, owner_id, plan, ai_mode, max_pages, max_sessions)
  values (coalesce(nullif(trim(p_name),''), 'My Workspace'),
          auth.uid(), 'free', 'off', 1, 1)
  returning id into new_id;

  insert into public.tenant_members (tenant_id, user_id, role, active)
  values (new_id, auth.uid(), 'owner', true);

  return new_id;
end;
$$;
revoke all on function public.create_tenant(text) from anon, public;
grant execute on function public.create_tenant(text) to authenticated;

-- ─────────────────────────────────────────────
-- 5. RLS CHO BẢNG MỚI
-- ─────────────────────────────────────────────
alter table public.tenants        enable row level security;
alter table public.tenant_members enable row level security;
alter table public.meta_accounts  enable row level security;
alter table public.sessions       enable row level security;
alter table public.outbox         enable row level security;
alter table public.system_limits  enable row level security;
alter table public.ai_requests    enable row level security;
alter table public.ai_settings    enable row level security;

-- Bảng nội bộ: chỉ service_role + RPC SECURITY DEFINER chạm
revoke all on public.tenants        from anon, authenticated;
revoke all on public.meta_accounts  from anon, authenticated;
revoke all on public.sessions       from anon, authenticated;
revoke all on public.outbox         from anon, authenticated;
revoke all on public.system_limits  from anon, authenticated;
revoke all on public.ai_requests    from anon, authenticated;
revoke all on public.ai_settings    from anon, authenticated;

-- tenant_members: client ĐỌC được (qua RLS); KHÔNG ghi
revoke all on public.tenant_members from anon, authenticated;
grant select on public.tenant_members to authenticated;

-- Lớp 7: policy SELECT với is_active_user() ở outer
drop policy if exists tenant_members_read_self on public.tenant_members;
create policy tenant_members_read_self on public.tenant_members
for select to authenticated
using (
  private.is_active_user()
  and (user_id = auth.uid() or private.user_in_tenant(tenant_id))
);

-- ─────────────────────────────────────────────
-- 6. THAY 2 POLICY SELECT TRÊN conversations / messages
--    (conversations_update_admin, messages_insert_assigned giữ nguyên)
-- ─────────────────────────────────────────────
drop policy if exists conversations_select_active on public.conversations;
create policy conversations_select_active on public.conversations
for select to authenticated
using (
  private.is_active_user()
  and (
    (tenant_id is null and (
      private.is_admin()
      or assigned_to = auth.uid()
      or assigned_to is null
    ))
    or
    (tenant_id is not null and private.user_in_tenant(tenant_id) and (
      private.is_tenant_admin(tenant_id)
      or assigned_to = auth.uid()
      or assigned_to is null
    ))
  )
);

-- is_active_user ở outer — chặn tài khoản inactive đọc qua tenant
drop policy if exists messages_select_visible_conversation on public.messages;
create policy messages_select_visible_conversation on public.messages
for select to authenticated
using (
  private.is_active_user()
  and exists (
    select 1 from public.conversations c
    where c.id = messages.conversation_id
      and (
        (c.tenant_id is null and (
          private.is_admin()
          or c.assigned_to = auth.uid()
          or c.assigned_to is null
        ))
        or
        (c.tenant_id is not null and private.user_in_tenant(c.tenant_id) and (
          private.is_tenant_admin(c.tenant_id)
          or c.assigned_to = auth.uid()
          or c.assigned_to is null
        ))
      )
  )
);

-- ─────────────────────────────────────────────
-- 7. BOOTSTRAP ADMIN (chỉ 1 tenant, không gom user khác, không backfill)
-- ─────────────────────────────────────────────
do $$
declare
  admin_id uuid;
  t_id uuid;
begin
  select id into admin_id from auth.users
  where email = 'chiendollar0@gmail.com' limit 1;

  if admin_id is null then
    raise notice 'Bootstrap skipped: chiendollar0@gmail.com không có trong auth.users';
    return;
  end if;

  select id into t_id from public.tenants
  where owner_id = admin_id limit 1;

  if t_id is null then
    insert into public.tenants (name, owner_id, plan, ai_mode, max_pages, max_sessions)
    values ('Legacy Workspace', admin_id, 'pro', 'off', 10, 5)
    returning id into t_id;
    raise notice 'Đã tạo tenant default % cho admin', t_id;
  end if;

  insert into public.tenant_members (tenant_id, user_id, role, active)
  values (t_id, admin_id, 'owner', true)
  on conflict (tenant_id, user_id) do update set role='owner', active=true;
end $$;

-- ─────────────────────────────────────────────
-- 8. REALTIME sessions
-- ─────────────────────────────────────────────
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'sessions'
  ) then
    alter publication supabase_realtime add table public.sessions;
  end if;
end $$;
