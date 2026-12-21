import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { loadFunction } from './load-function.mjs';
import { ops, reset } from './fake-supabase.mjs';

const env = {
  SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'k',
  META_APP_SECRET: 'meta-secret', META_VERIFY_TOKEN: 'verify', META_PAGE_ACCESS_TOKEN: 'page-token',
  ZALO_APP_ID: 'app1', ZALO_OA_SECRET: 'zalo-secret', ZALO_OA_ACCESS_TOKEN: 'zalo-token', GEMINI_API_KEY: 'gem',
};
const webhook = await loadFunction('webhook-handler', env);
const sendMessage = await loadFunction('send-message', env);

let requests, replies;
beforeEach(() => {
  requests = [];
  replies = {};
  globalThis.fetch = async (url, init) => {
    const host = new URL(url).host;
    requests.push({ host, url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    const { status = 200, body = {} } = replies[host] ?? {};
    return new Response(JSON.stringify(body), { status });
  };
});

const META = 'graph.facebook.com', ZALO = 'openapi.zalo.me', GEMINI = 'generativelanguage.googleapis.com';
const recorded = (ai = false) => ({
  'rpc.record_inbound_message': () => ({ data: [{ conversation_id: 'c1', ai_enabled: ai, inserted: true }] }),
  'messages.select': () => ({ data: [{ direction: 'inbound', content: 'Còn hàng không?' }] }),
});
const metaRequest = (messaging, { object = 'page', secret = env.META_APP_SECRET } = {}) => {
  const body = JSON.stringify({ object, entry: [{ id: 'p', messaging }] });
  return new Request('https://f/webhook', {
    method: 'POST', body,
    headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') },
  });
};
const zaloRequest = (payload) => {
  const body = JSON.stringify({ app_id: 'app1', timestamp: '123', ...payload });
  const mac = createHash('sha256').update(`app1${body}123${env.ZALO_OA_SECRET}`).digest('hex');
  return new Request('https://f/webhook', { method: 'POST', body, headers: { 'x-zevent-signature': `mac=${mac}` } });
};
const inbound = () => ops('record_inbound_message', 'rpc').map((o) => [o.args.p_text, o.args.p_external_message_id]);

test('webhook: Meta xác minh đăng ký', async () => {
  const url = (t) => `https://f/?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`;
  assert.equal(await (await webhook(new Request(url('verify')))).text(), '42');
  assert.equal((await webhook(new Request(url('sai')))).status, 403);
});

test('webhook: chữ ký sai bị từ chối và không lưu gì', async () => {
  reset(recorded());
  const res = await webhook(metaRequest([{ sender: { id: 'u' }, message: { mid: 'm', text: 'x' } }], { secret: 'sai' }));
  assert.equal(res.status, 401);
  assert.deepEqual(inbound(), []);
});

test('webhook: một lô nhiều loại sự kiện lưu đủ tin của khách và trả 200', async () => {
  reset(recorded());
  const res = await webhook(metaRequest([
    { sender: { id: 'u' }, message: { mid: 'm1', text: ' Chào shop ' } },
    { sender: { id: 'u' }, message: { mid: 'm2', attachments: [{ type: 'image' }] } },
    { sender: { id: 'u' }, timestamp: 9, postback: { title: 'Bắt đầu' } },
    { sender: { id: 'p' }, message: { mid: 'm3', text: 'echo', is_echo: true } },
    { sender: { id: 'u' }, read: { watermark: 1 } },
    { sender: { id: 'u' }, reaction: { emoji: '❤' } },
  ]));
  assert.equal(res.status, 200);
  assert.deepEqual(inbound(), [['Chào shop', 'm1'], ['[Hình ảnh]', 'm2'], ['Bắt đầu', 'postback:u:9']]);
});

test('webhook: lỗi database trả 500 để nền tảng gửi lại, các tin khác vẫn được lưu', async () => {
  let n = 0;
  reset({ 'rpc.record_inbound_message': () => n++ === 0
    ? { error: { message: 'down' } }
    : { data: [{ conversation_id: 'c1', ai_enabled: false, inserted: true }] } });
  const res = await webhook(metaRequest([
    { sender: { id: 'u' }, message: { mid: 'm1', text: 'a' } },
    { sender: { id: 'u' }, message: { mid: 'm2', text: 'b' } },
  ]));
  assert.equal(res.status, 500);
  assert.equal(inbound().length, 2);
});

test('webhook: Zalo OA lưu tin và bỏ qua sự kiện khác với mã 200', async () => {
  reset(recorded());
  assert.equal((await webhook(zaloRequest({ event_name: 'user_send_image', sender: { id: 'z' }, message: { msg_id: 'q' } }))).status, 200);
  assert.equal((await webhook(zaloRequest({ event_name: 'follow', follower: { id: 'z' } }))).status, 200);
  assert.deepEqual(inbound(), [['[Hình ảnh]', 'q']]);
});

test('webhook: AI trả lời, bỏ phần suy luận và lưu trạng thái đã gửi', async () => {
  reset(recorded(true));
  replies[GEMINI] = { body: { candidates: [{ content: { parts: [{ text: 'nháp', thought: true }, { text: 'Dạ còn ạ' }] } }] } };
  await webhook(metaRequest([{ sender: { id: 'u' }, message: { mid: 'm1', text: 'Còn hàng không?' } }]));
  const gemini = requests.find((r) => r.host === GEMINI);
  assert.match(gemini.url, /gemini-3\.5-flash-lite:generateContent$/); // không để lộ key trong URL
  assert.equal(requests.find((r) => r.host === META).body.message.text, 'Dạ còn ạ');
  const [saved] = ops('messages', 'insert');
  assert.equal(saved.values.content, 'Dạ còn ạ');
  assert.equal(saved.values.delivery_status, 'sent');
});

test('webhook: Zalo từ chối bằng HTTP 200 thì không ghi là đã gửi', async () => {
  reset(recorded(true));
  replies[GEMINI] = { body: { candidates: [{ content: { parts: [{ text: 'Dạ' }] } }] } };
  replies[ZALO] = { body: { error: -216, message: 'Access token is invalid' } };
  await webhook(zaloRequest({ event_name: 'user_send_text', sender: { id: 'z' }, message: { msg_id: 'q', text: 'hi' } }));
  assert.equal(ops('messages', 'insert').length, 0);
});

test('webhook: tin trùng không gọi AI lần hai', async () => {
  reset({ 'rpc.record_inbound_message': () => ({ data: [{ conversation_id: null, ai_enabled: false, inserted: false }] }) });
  await webhook(metaRequest([{ sender: { id: 'u' }, message: { mid: 'm1', text: 'a' } }]));
  assert.equal(requests.length, 0);
});

const agent = (conv, extra = {}) => ({
  user: () => ({ data: { user: { id: 'me' } }, error: null }),
  'conversations.select': () => ({ data: { id: 'c1', assigned_to: 'me', sender_id: 'u', ...conv } }),
  'profiles.select': () => ({ data: { role: 'agent', active: true } }),
  ...extra,
});
const send = async (platform) => {
  const res = await sendMessage(new Request('https://f/send', {
    method: 'POST', headers: { Authorization: 'Bearer t' },
    body: JSON.stringify({ conversationId: 'c1', platform, recipientId: 'u', text: 'Chào' }),
  }));
  return { status: res.status, body: await res.json() };
};

test('send: chưa đăng nhập bị từ chối', async () => {
  reset();
  assert.equal((await send('facebook')).status, 401);
});

test('send: Facebook gửi thành công và lưu lịch sử', async () => {
  reset(agent({ platform: 'facebook' }));
  replies[META] = { body: { message_id: 'mid1' } };
  assert.deepEqual(await send('facebook'), { status: 200, body: { ok: true } });
  assert.match(requests[0].url, /\/v25\.0\/me\/messages/);
  const [saved] = ops('messages', 'insert');
  assert.equal(saved.values.sender_id, 'me');
  assert.equal(saved.values.external_message_id, 'mid1');
  assert.ok(ops('conversations', 'update')[0].values.last_message_at);
});

test('send: lỗi quá 24 giờ của Meta hiện thành câu dễ hiểu', async () => {
  reset(agent({ platform: 'facebook' }));
  replies[META] = { status: 400, body: { error: { code: 10, error_subcode: 2018278, message: 'outside window' } } };
  const { status, body } = await send('facebook');
  assert.equal(status, 502);
  assert.match(body.error, /24 giờ/);
  assert.equal(ops('messages', 'insert').length, 0);
});

test('send: Zalo OA từ chối bằng HTTP 200 được báo là lỗi', async () => {
  reset(agent({ platform: 'zalo' }));
  replies[ZALO] = { body: { error: -201, message: 'Params is invalid' } };
  assert.equal((await send('zalo')).status, 502);
  assert.equal(ops('messages', 'insert').length, 0);
});

test('send: hội thoại đã giao người khác bị chặn', async () => {
  reset(agent({ platform: 'facebook', assigned_to: 'other' }));
  assert.equal((await send('facebook')).status, 403);
  assert.equal(requests.length, 0);
});

test('send: Zalo cá nhân vào hàng chờ và gắn với tin đang chờ', async () => {
  reset(agent({ platform: 'zalo_personal', tenant_id: 't', session_id: 's' }, {
    'sessions.select': () => ({ data: { id: 's', tenant_id: 't', status: 'active' } }),
    'messages.insert': () => ({ data: { id: 'msg1' } }),
  }));
  assert.deepEqual((await send('zalo_personal')).body, { ok: true, queued: true });
  assert.equal(ops('messages', 'insert')[0].values.delivery_status, 'queued');
  assert.equal(ops('outbox', 'insert')[0].values.message_id, 'msg1');
});
