-- ============================================================
-- Pyincc - Autumn Chat: Nâng cấp Multi-User + RLS + Phân quyền
-- Chạy trong Supabase Dashboard -> SQL Editor -> Run
-- ============================================================

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  role text not null default 'agent' check (role in ('admin', 'agent')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Tự tạo profile khi có user mới
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)),
    'agent'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Hàm kiểm tra admin
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and active = true
  );
$$;
grant execute on function public.is_admin() to authenticated;

-- Chặn nhân viên tự nâng quyền hoặc tự mở khóa
create or replace function public.prevent_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Chỉ admin được đổi role';
    end if;
    if new.active is distinct from old.active then
      raise exception 'Chỉ admin được đổi active';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_role on public.profiles;
create trigger trg_prevent_role
before update on public.profiles
for each row execute function public.prevent_role_escalation();

alter table public.profiles enable row level security;

drop policy if exists "profiles self read" on public.profiles;
create policy "profiles self read" on public.profiles
for select to authenticated
using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles self update" on public.profiles;
create policy "profiles self update" on public.profiles
for update to authenticated
using (id = auth.uid() or public.is_admin())
with check (id = auth.uid() or public.is_admin());

-- 2. CONVERSATIONS: THÊM assigned_to
alter table public.conversations
add column if not exists assigned_to uuid references auth.users(id) on delete set null;

create index if not exists idx_conversations_assigned
on public.conversations(assigned_to, updated_at desc);

-- 3. XÓA POLICY DEMO CŨ (nếu có)
drop policy if exists "anon read conversations" on public.conversations;
drop policy if exists "anon update ai_enabled" on public.conversations;
drop policy if exists "anon update conversations" on public.conversations;
drop policy if exists "anon insert conversations" on public.conversations;
drop policy if exists "anon read messages" on public.messages;
drop policy if exists "anon insert messages" on public.messages;
drop policy if exists "auth insert conversations" on public.conversations;
drop policy if exists "auth insert messages" on public.messages;

-- 4. RLS MỚI (MULTI-USER)
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Conversations: admin thấy tất cả; agent thấy hội thoại của mình hoặc chưa nhận
drop policy if exists "auth read conversations" on public.conversations;
create policy "auth read conversations" on public.conversations
for select to authenticated
using (
  public.is_admin()
  or assigned_to = auth.uid()
  or assigned_to is null
);

-- Conversations: update tương tự
drop policy if exists "auth update conversations" on public.conversations;
create policy "auth update conversations" on public.conversations
for update to authenticated
using (
  public.is_admin()
  or assigned_to = auth.uid()
  or assigned_to is null
)
with check (
  public.is_admin()
  or assigned_to = auth.uid()
  or assigned_to is null
);

-- Messages: chỉ đọc được tin của hội thoại mình có quyền
drop policy if exists "auth read messages" on public.messages;
create policy "auth read messages" on public.messages
for select to authenticated
using (
  exists (
    select 1 from public.conversations c
    where c.id = messages.conversation_id
      and (public.is_admin() or c.assigned_to = auth.uid() or c.assigned_to is null)
  )
);

-- Messages: agent/admin chỉ insert tin outbound
drop policy if exists "auth insert outbound messages" on public.messages;
create policy "auth insert outbound messages" on public.messages
for insert to authenticated
with check (
  direction = 'outbound'
  and exists (
    select 1 from public.conversations c
    where c.id = conversation_id
      and (public.is_admin() or c.assigned_to = auth.uid() or c.assigned_to is null)
  )
);

-- Backfill profiles cho các user đã tạo trước đó (nếu có)
insert into public.profiles (id, email, display_name, role)
select
  u.id,
  u.email,
  coalesce(u.raw_user_meta_data->>'display_name', split_part(u.email, '@', 1)),
  'agent'
from auth.users u
on conflict (id) do nothing;
