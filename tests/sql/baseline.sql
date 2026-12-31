-- Mô phỏng phần Supabase cung cấp sẵn và schema gốc của project đang chạy (trước migration 005),
-- để chạy các migration 005 trở đi trên Postgres thường.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema private;
grant usage on schema public, auth to anon, authenticated, service_role;
grant usage on schema private to authenticated;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create publication supabase_realtime;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text, display_name text,
  role text not null default 'agent' check (role in ('admin','agent')),
  active boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.conversations (
  id uuid primary key default gen_random_uuid(), platform text not null, external_id text,
  customer_name text, customer_avatar text,
  assigned_to uuid references public.profiles(id) on delete set null,
  status text not null default 'open' check (status in ('open','pending','closed')),
  last_message text, last_message_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  direction text not null check (direction in ('inbound','outbound','system')),
  content text not null, provider_message_id text,
  delivery_status text not null default 'received'
    check (delivery_status in ('received','queued','sent','delivered','failed')),
  created_at timestamptz not null default now());
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
grant select on public.profiles, public.conversations, public.messages to authenticated;
grant all on public.profiles, public.conversations, public.messages to service_role;
alter default privileges in schema public grant all on tables to service_role;

create function private.is_active_user() returns boolean language sql stable security definer set search_path = pg_catalog as
  $$ select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active) $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = pg_catalog as
  $$ select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.role = 'admin') $$;
create function private.set_updated_at() returns trigger language plpgsql as
  $$ begin new.updated_at = now(); return new; end $$;
create trigger conversations_set_updated_at before update on public.conversations
  for each row execute function private.set_updated_at();
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create function public.claim_conversation(p_conversation_id uuid) returns public.conversations
  language plpgsql security definer as $$ begin raise exception 'replaced'; end $$;
create function public.release_conversation(p_conversation_id uuid) returns public.conversations
  language plpgsql security definer as $$ begin raise exception 'replaced'; end $$;
revoke all on function public.claim_conversation(uuid), public.release_conversation(uuid) from public;
grant execute on function public.claim_conversation(uuid), public.release_conversation(uuid) to authenticated;
