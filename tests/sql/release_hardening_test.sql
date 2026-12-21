\set ON_ERROR_STOP on
-- a: admin toàn cục + chủ workspace A; b: nhân viên A; c: chủ workspace B; d: chưa kích hoạt; e: nhân viên không workspace
insert into auth.users(id, email) values
 ('00000000-0000-0000-0000-00000000000a','a@x'),('00000000-0000-0000-0000-00000000000b','b@x'),
 ('00000000-0000-0000-0000-00000000000c','c@x'),('00000000-0000-0000-0000-00000000000d','d@x'),
 ('00000000-0000-0000-0000-00000000000e','e@x');
insert into public.profiles(id,email,role,active) select id,email,case email when 'a@x' then 'admin' else 'agent' end, email<>'d@x' from auth.users;
insert into public.tenants(id,name,owner_id) values
 ('10000000-0000-0000-0000-00000000000a','A','00000000-0000-0000-0000-00000000000a'),
 ('10000000-0000-0000-0000-00000000000c','B','00000000-0000-0000-0000-00000000000c');
insert into public.tenant_members(tenant_id,user_id,role) values
 ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','owner'),
 ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b','agent'),
 ('10000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000c','owner');
insert into public.conversations(id,platform,sender_id,tenant_id,unread_count) values
 ('20000000-0000-0000-0000-000000000001','zalo_personal','z1','10000000-0000-0000-0000-00000000000a',3),
 ('20000000-0000-0000-0000-000000000002','zalo_personal','z2','10000000-0000-0000-0000-00000000000c',3),
 ('20000000-0000-0000-0000-000000000003','facebook','f1',null,3);

create function pg_temp.act(who text) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000'||who, false) $$;
create function pg_temp.fails(cmd text, expected text) returns void language plpgsql as $$
begin
  execute cmd;
  raise exception 'KHÔNG bị chặn: %', cmd;
exception when others then
  if sqlerrm <> expected then raise exception 'mong đợi %, nhận được % (%)', expected, sqlerrm, cmd; end if;
end $$;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as
  $$ begin if cond is not true then raise exception 'SAI: %', what; end if; end $$;
grant execute on all functions in schema pg_temp to authenticated;
\set c1 '''20000000-0000-0000-0000-000000000001'''
\set c2 '''20000000-0000-0000-0000-000000000002'''
\set c3 '''20000000-0000-0000-0000-000000000003'''

set role authenticated;
-- Khác workspace: không nhận, không bật/tắt AI, không đánh dấu đã đọc, kể cả admin toàn cục
select pg_temp.act('b');
select pg_temp.fails($$select public.claim_conversation('20000000-0000-0000-0000-000000000002')$$,'conversation_unavailable');
select pg_temp.fails($$select public.set_conversation_ai_enabled('20000000-0000-0000-0000-000000000002',false)$$,'conversation_unavailable');
select pg_temp.ok(not public.mark_conversation_read(:c2),'không đánh dấu đã đọc ở workspace khác');
select pg_temp.fails($$select public.release_conversation('20000000-0000-0000-0000-000000000001')$$,'admin_required');
select pg_temp.act('a');
select pg_temp.fails($$select public.claim_conversation('20000000-0000-0000-0000-000000000002')$$,'conversation_unavailable');
select pg_temp.fails($$select public.release_conversation('20000000-0000-0000-0000-000000000002')$$,'admin_required');
select pg_temp.act('e');
select pg_temp.fails($$select public.claim_conversation('20000000-0000-0000-0000-000000000001')$$,'conversation_unavailable');
-- Chưa kích hoạt
select pg_temp.act('d');
select pg_temp.fails($$select public.claim_conversation('20000000-0000-0000-0000-000000000003')$$,'account_inactive');
select pg_temp.fails($$select public.mark_conversation_read('20000000-0000-0000-0000-000000000003')$$,'account_inactive');
-- Trong workspace
select pg_temp.act('b');
select pg_temp.ok((public.claim_conversation(:c1)).assigned_to = auth.uid(),'nhân viên A nhận hội thoại A');
select pg_temp.ok(public.mark_conversation_read(:c1),'đánh dấu đã đọc');
select pg_temp.ok(not public.mark_conversation_read(:c1),'lần hai không cập nhật thừa');
select pg_temp.ok((select unread_count=0 from public.conversations where id=:c1),'unread = 0');
select pg_temp.ok(public.set_conversation_ai_enabled(:c1,false),'tắt AI');
select pg_temp.act('a');
select pg_temp.ok((public.release_conversation(:c1)).assigned_to is null,'chủ workspace trả pool');
-- Hội thoại chung (không workspace) giữ hành vi cũ
select pg_temp.act('e');
select pg_temp.ok((public.claim_conversation(:c3)).assigned_to = auth.uid(),'nhân viên nhận hội thoại chung');
select pg_temp.act('b');
select pg_temp.fails($$select public.set_conversation_ai_enabled('20000000-0000-0000-0000-000000000003',false)$$,'conversation_unavailable');
select pg_temp.act('a');
select pg_temp.ok((public.release_conversation(:c3)).assigned_to is null,'admin trả hội thoại chung');
-- QR mới thay thế QR cũ
select public.start_zalo_login() as q1 \gset
select public.start_zalo_login() as q2 \gset
select pg_temp.ok((select status='expired' and error='superseded' from public.zalo_login_status(:'q1')),'QR cũ hết hiệu lực');
select pg_temp.ok((select status='pending' from public.zalo_login_status(:'q2')),'QR mới đang chờ');
select pg_temp.fails($$select public.record_inbound_message('facebook','x','x','x','x')$$,'permission denied for function record_inbound_message');
reset role;

-- Tin đến: chống trùng, tăng chưa đọc, ghi last_message_at, giữ tên đã biết
set role service_role;
select pg_temp.ok((select inserted from public.record_inbound_message('facebook','f9','Lan','chào','m1')),'tin mới');
select pg_temp.ok((select not inserted from public.record_inbound_message('facebook','f9','Lan','chào','m1')),'tin trùng bị bỏ qua');
select pg_temp.ok((select inserted from public.record_inbound_message('facebook','f9','FACEBOOK #0009','lần 2','m2')),'tin thứ hai');
select pg_temp.ok((select unread_count=2 and last_message='lần 2' and last_message_at is not null and sender_name='Lan'
  from public.conversations where sender_id='f9'),'tóm tắt hội thoại');
reset role;

-- Xoá tài khoản
set role authenticated;
select pg_temp.act('a');
select pg_temp.fails($$select public.delete_my_account('a@x')$$,'last_admin');
select pg_temp.fails($$select public.delete_my_account('sai@x')$$,'confirmation_mismatch');
reset role;
update public.profiles set role='admin' where email='e@x';
set role authenticated;
select pg_temp.fails($$select public.delete_my_account('a@x')$$,'owns_workspace');
select pg_temp.act('c');
select public.delete_my_account('C@x');
reset role;
select pg_temp.ok(not exists(select 1 from auth.users where email='c@x'),'tài khoản đã xoá');
select pg_temp.ok(not exists(select 1 from public.conversations where id=:c2),'hội thoại của workspace riêng bị xoá, không rơi vào pool chung');
select pg_temp.ok((select count(*)=1 from public.tenants),'workspace khác còn nguyên');
\echo 'SQL: tất cả kiểm tra đạt'
