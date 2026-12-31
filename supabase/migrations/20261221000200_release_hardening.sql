-- Release hardening (1.3.0). Additive and backward compatible.
--
-- 1. zalo_personal được phép trong conversations.platform (worker trước đây luôn bị
--    conversations_platform_supported_check từ chối).
-- 2. claim / release / set_conversation_ai_enabled kiểm tra workspace giống hệt
--    policy conversations_select_active. Migration 20261221000000 cố ý giữ nguyên body
--    của ba hàm này; chúng được thay ở đây vì các hàm SECURITY DEFINER bỏ qua RLS, nên
--    một nhân viên có thể nhận hoặc bật/tắt AI trên hội thoại của workspace khác.
--    Tên, chữ ký, kiểu trả về và grant không đổi.
-- 3. RPC mark_conversation_read để xoá badge chưa đọc.
-- 4. record_inbound_message ghi last_message_at (app sắp xếp hộp thư theo cột này vì
--    trigger updated_at chạy cả khi chỉ bật/tắt AI hoặc đánh dấu đã đọc).

-- 1. Nền tảng -------------------------------------------------------------
alter table public.conversations
  drop constraint if exists conversations_platform_supported_check;
alter table public.conversations
  add constraint conversations_platform_supported_check
  check (platform in ('facebook','instagram','zalo','zalo_personal','tiktok','web'));

-- 2. Quyền theo workspace --------------------------------------------------
create or replace function private.can_manage_conversation(p_tenant_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog
as $$
  select case
    when p_tenant_id is null then private.is_admin()
    else private.is_tenant_admin(p_tenant_id)
  end;
$$;
revoke all on function private.can_manage_conversation(uuid) from public, anon;
grant execute on function private.can_manage_conversation(uuid) to authenticated;

create or replace function private.can_access_conversation(p_tenant_id uuid, p_assigned_to uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog
as $$
  select private.is_active_user()
     and (p_tenant_id is null or private.user_in_tenant(p_tenant_id))
     and (
       p_assigned_to is null
       or p_assigned_to = (select auth.uid())
       or private.can_manage_conversation(p_tenant_id)
     );
$$;
revoke all on function private.can_access_conversation(uuid, uuid) from public, anon;
grant execute on function private.can_access_conversation(uuid, uuid) to authenticated;

create or replace function public.claim_conversation(p_conversation_id uuid)
returns public.conversations language plpgsql security definer
set search_path = pg_catalog
as $$
declare v_row public.conversations;
begin
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  update public.conversations
    set assigned_to = (select auth.uid()), status = 'open'
    where id = p_conversation_id
      and assigned_to is null
      and status <> 'closed'
      and private.can_access_conversation(tenant_id, assigned_to)
    returning * into v_row;
  if v_row.id is null then
    raise exception 'conversation_unavailable' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

create or replace function public.release_conversation(p_conversation_id uuid)
returns public.conversations language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_row public.conversations;
  v_tenant uuid;
begin
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  select tenant_id into v_tenant from public.conversations where id = p_conversation_id;
  -- Không tìm thấy và không có quyền trả về cùng một lỗi khi hội thoại thuộc workspace khác.
  if not private.can_manage_conversation(v_tenant) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  update public.conversations set assigned_to = null
    where id = p_conversation_id
    returning * into v_row;
  if v_row.id is null then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

create or replace function public.set_conversation_ai_enabled(
  p_conversation_id uuid,
  p_enabled boolean
)
returns boolean language plpgsql security definer
set search_path = pg_catalog
as $$
declare v_updated_id uuid;
begin
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  update public.conversations
    set ai_enabled = p_enabled
    where id = p_conversation_id
      and private.can_access_conversation(tenant_id, assigned_to)
    returning id into v_updated_id;
  if v_updated_id is null then
    raise exception 'conversation_unavailable' using errcode = '42501';
  end if;
  return true;
end;
$$;

-- 3. Đánh dấu đã đọc --------------------------------------------------------
create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns boolean language plpgsql security definer
set search_path = pg_catalog
as $$
begin
  if not private.is_active_user() then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  -- unread_count > 0 tránh UPDATE thừa (mỗi UPDATE phát một sự kiện Realtime).
  update public.conversations
    set unread_count = 0
    where id = p_conversation_id
      and unread_count > 0
      and private.can_access_conversation(tenant_id, assigned_to);
  return found;
end;
$$;
revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

-- 4. Tin nhắn đến ------------------------------------------------------------
create or replace function public.record_inbound_message(
  p_platform text, p_sender_id text, p_sender_name text, p_text text, p_external_message_id text
)
returns table (conversation_id uuid, ai_enabled boolean, inserted boolean)
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  v_conversation_id uuid;
  v_ai_enabled boolean;
  v_external_message_id text := nullif(btrim(p_external_message_id), '');
begin
  if p_platform is null
     or p_platform not in ('facebook', 'instagram', 'zalo')
     or nullif(btrim(p_sender_id), '') is null
     or nullif(btrim(p_text), '') is null
     or v_external_message_id is null then
    raise exception 'invalid_inbound_message' using errcode = '22023';
  end if;

  insert into public.webhook_event_receipts(platform, external_message_id)
  values (p_platform, v_external_message_id) on conflict do nothing;
  if not found then
    return query select null::uuid, false, false;
    return;
  end if;

  insert into public.conversations as c (
    platform, sender_id, sender_name, last_message, last_message_at, unread_count, updated_at
  )
  values (
    p_platform, p_sender_id, nullif(btrim(p_sender_name), ''), p_text, now(), 1, now()
  )
  on conflict (platform, sender_id) do update
    set sender_name = coalesce(c.sender_name, excluded.sender_name),
        last_message = excluded.last_message,
        last_message_at = excluded.last_message_at,
        unread_count = c.unread_count + 1,
        updated_at = now()
  returning c.id, c.ai_enabled into v_conversation_id, v_ai_enabled;

  insert into public.messages(
    conversation_id, direction, content, sender_type, external_message_id,
    provider_message_id, delivery_status
  ) values (
    v_conversation_id, 'inbound', p_text, 'customer', v_external_message_id,
    v_external_message_id, 'received'
  );

  return query select v_conversation_id, v_ai_enabled, true;
end;
$$;

update public.conversations
  set last_message_at = updated_at
  where last_message_at is null and last_message is not null;

-- 5. Yêu cầu QR mới thay thế yêu cầu cũ chưa hoàn tất -------------------------
create or replace function public.start_zalo_login()
returns uuid language plpgsql security definer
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

  update public.login_requests
     set status = 'expired', qr_data = null, error = 'superseded', updated_at = now()
   where tenant_id = t_id
     and platform = 'zalo_personal'
     and status in ('pending','awaiting_scan');

  insert into public.login_requests (tenant_id, platform, requested_by, status)
  values (t_id, 'zalo_personal', auth.uid(), 'pending')
  returning id into new_id;

  return new_id;
end;
$$;

-- 6. Model Gemini: gemini-2.5-flash đã ngừng -----------------------------------
alter table public.ai_settings alter column model set default 'gemini-3.5-flash-lite';
update public.ai_settings set model = 'gemini-3.5-flash-lite', updated_at = now()
  where model = 'gemini-2.5-flash';

-- 7. Tin Zalo cá nhân đang chờ gửi hiện ngay trong hội thoại; worker cập nhật trạng thái
--    gửi thành công/thất bại trên chính tin đó.
alter table public.outbox
  add column if not exists message_id uuid references public.messages(id) on delete set null;
create index if not exists idx_outbox_message
  on public.outbox(message_id) where message_id is not null;

-- 8. Người dùng tự xoá tài khoản trong app (yêu cầu của App Store và Google Play).
--    Workspace chỉ có một mình họ bị xoá cùng hội thoại của nó: nếu chỉ xoá workspace,
--    conversations.tenant_id thành null và hội thoại sẽ lộ ra pool chung.
create or replace function public.delete_my_account(p_confirm_email text)
returns void language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_solo uuid[];
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null or lower(btrim(p_confirm_email)) is distinct from lower(v_email) then
    raise exception 'confirmation_mismatch' using errcode = '22023';
  end if;

  -- Khoá để hai quản trị viên cuối cùng không thể cùng lúc xoá tài khoản.
  perform pg_advisory_xact_lock(hashtext('public.delete_my_account'));

  if exists (select 1 from public.profiles where id = v_uid and role = 'admin' and active)
     and not exists (select 1 from public.profiles where id <> v_uid and role = 'admin' and active) then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.tenant_members me
    where me.user_id = v_uid and me.role = 'owner'
      and exists (select 1 from public.tenant_members o
                  where o.tenant_id = me.tenant_id and o.user_id <> v_uid)
      and not exists (select 1 from public.tenant_members o
                      where o.tenant_id = me.tenant_id and o.user_id <> v_uid
                        and o.role = 'owner' and o.active)
  ) then
    raise exception 'owns_workspace' using errcode = 'P0001';
  end if;

  select array_agg(me.tenant_id) into v_solo
  from public.tenant_members me
  where me.user_id = v_uid
    and not exists (select 1 from public.tenant_members o
                    where o.tenant_id = me.tenant_id and o.user_id <> v_uid);

  delete from public.conversations where tenant_id = any(v_solo);
  delete from public.tenants where id = any(v_solo);
  delete from auth.users where id = v_uid;
end;
$$;
revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
