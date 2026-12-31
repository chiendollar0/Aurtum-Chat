// Chạy worker thật với Supabase và Zalo giả.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';
import { ops, reset } from './fake-supabase.mjs';

const zca = globalThis.fakeZca = {};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@supabase/supabase-js') {
      return { url: new URL('./fake-supabase.mjs', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === 'zca-js') {
      const code = `export const ThreadType = { User: 0, Group: 1 };
        export const LoginQRCallbackEventType = { QRCodeGenerated: 0, QRCodeExpired: 1, QRCodeScanned: 2, QRCodeDeclined: 3, GotLoginInfo: 4 };
        export class Zalo { loginQR(o, cb) { return globalThis.fakeZca.loginQR(cb); } login(c) { return globalThis.fakeZca.login(c); } }`;
      return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true };
    }
    return next(specifier, context);
  },
});
process.env.SUPABASE_URL = 'https://x.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString('base64');

mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
for (const level of ['log', 'warn', 'error']) mock.method(console, level, () => {});
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(setImmediate); };
const tick = async (ms) => { mock.timers.tick(ms); await settle(); };

const makeApi = () => {
  const listener = new EventEmitter();
  listener.start = (options) => { listener.options = options; };
  listener.stop = () => {};
  return { listener, getOwnId: () => 'uid1', sent: [],
    async sendMessage(m, to) { this.sent.push([m.msg, to]); return { message: { msgId: 777 }, attachment: [] }; } };
};
const credentials = { type: 4, data: { cookie: [{ value: 'abcd1234' }], imei: 'i', userAgent: 'u' } };
const tenant = { 'tenants.select': () => ({ data: { max_sessions: 1 } }) };
const oneLogin = () => {
  let taken = false;
  return {
    'login_requests.select': () => ({ data: taken ? [] : [{ id: 'r1', tenant_id: 't' }] }),
    'login_requests.update': (op) => { if (op.filters.status === 'pending') taken = true; return { data: { id: 'r1' } }; },
  };
};

reset();
await import('../worker/zalo.mjs');
await settle();
let api;

test('đăng nhập QR lại cùng tài khoản dùng lại phiên cũ', async () => {
  api = makeApi();
  zca.loginQR = async (cb) => { cb({ type: 0, data: { image: 'AAA' } }); cb(credentials); return api; };
  reset({ ...tenant, ...oneLogin(),
    'sessions.select': (op) => (op.filters.account_id ? { data: { id: 's1' } } : { data: [{ id: 's1' }], count: 0 }),
    'sessions.update': () => ({ data: { id: 's1', tenant_id: 't' } }),
  });
  await tick(2_000);
  assert.equal(ops('sessions', 'insert').length, 0);
  const saved = ops('sessions', 'update').find((o) => o.values.cookie_cipher);
  assert.equal(saved.values.status, 'active');
  assert.ok(!saved.values.cookie_cipher.includes('abcd1234'));
  assert.equal(ops('login_requests', 'update').at(-1).values.status, 'completed');
  assert.deepEqual(api.listener.options, { retryOnClose: true });
});

test('tin đến có ảnh được lưu bằng nhãn, tin nhóm bị bỏ qua', async () => {
  reset({
    'sessions.select': () => ({ data: { id: 's1', status: 'active', tenant_id: 't' } }),
    'conversations.select': () => ({ data: { id: 'c1', tenant_id: 't', session_id: 's1', unread_count: 1 } }),
  });
  api.listener.emit('message', { type: 0, threadId: 'z', data: { msgId: 5, msgType: 'chat.photo', content: {}, dName: 'Lan' } });
  api.listener.emit('message', { type: 1, threadId: 'g', data: { msgId: 6, content: 'nhóm' } });
  await settle();
  assert.deepEqual(ops('messages', 'insert').map((o) => o.values.content), ['[Hình ảnh]']);
  assert.equal(ops('conversations', 'update')[0].values.unread_count, 2);
});

test('hội thoại của workspace khác không bị ghi vào', async () => {
  reset({
    'sessions.select': () => ({ data: { id: 's1', status: 'active', tenant_id: 't' } }),
    'conversations.select': () => ({ data: { id: 'c9', tenant_id: 'khác', session_id: null } }),
  });
  api.listener.emit('message', { type: 0, threadId: 'z', data: { msgId: 8, content: 'hi' } });
  await settle();
  assert.equal(ops('messages', 'insert').length, 0);
});

const outbox = (row) => {
  let done = false;
  return {
    'outbox.select': () => ({ data: done ? [] : [row] }),
    'outbox.update': () => { done = true; return {}; },
    'conversations.select': () => ({ data: { id: 'c1', tenant_id: 't' } }),
  };
};
const row = { id: 'outbox01', tenant_id: 't', session_id: 's1', recipient_id: 'z', content: 'Chào', message_id: 'm1' };

test('gửi tin cập nhật đúng tin đang chờ', async () => {
  reset({ ...outbox(row), 'sessions.select': (op) => ({ data: op.filters.id ? { id: 's1', tenant_id: 't', status: 'active' } : [{ id: 's1' }] }) });
  await tick(3_000);
  assert.deepEqual(api.sent, [['Chào', 'z']]);
  assert.equal(ops('messages', 'insert').length, 0);
  const [update] = ops('messages', 'update');
  assert.equal(update.filters.id, 'm1');
  assert.equal(update.values.delivery_status, 'sent');
  assert.equal(update.values.provider_message_id, '777');
});

test('phiên đã thu hồi: tin chờ chuyển sang gửi thất bại, không gửi đi', async () => {
  await new Promise((r) => setTimeout(r, 250)); // nhịp nghỉ giữa hai tin của lượt trước
  reset({ ...outbox(row), 'sessions.select': (op) => ({ data: op.filters.id ? { id: 's1', tenant_id: 't', status: 'revoked' } : [{ id: 's1' }] }) });
  await tick(3_000);
  assert.equal(api.sent.length, 1);
  assert.equal(ops('messages', 'update')[0].values.delivery_status, 'failed');
});

test('lỗi socket không làm sập worker', () => {
  api.listener.emit('error', new Error('ws'));
});

test('QR hết hạn giữ trạng thái hết hạn', async () => {
  zca.loginQR = async (cb) => { cb({ type: 1, data: null }); throw new Error('Cannot get scan result'); };
  reset(oneLogin());
  await tick(2_000);
  const states = ops('login_requests', 'update').map((o) => o.values.status);
  assert.deepEqual(states, ['awaiting_scan', 'expired']);
});

test('vượt giới hạn phiên báo đúng lý do', async () => {
  zca.loginQR = async (cb) => { cb(credentials); return makeApi(); };
  reset({ ...tenant, ...oneLogin(), 'sessions.select': (op) => (op.filters.account_id ? {} : { data: [], count: 1 }) });
  await tick(2_000);
  assert.equal(ops('login_requests', 'update').at(-1).values.error, 'session_limit_reached');
  // Worker dùng setInterval giả nên tiến trình tự kết thúc sau kiểm thử.
});
