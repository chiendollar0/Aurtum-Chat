// Mở app thật trong Chromium (khổ điện thoại) với API Supabase giả. Mọi địa chỉ khác bị chặn,
// nên kiểm thử sẽ lỗi nếu app lại phụ thuộc vào CDN.
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const SHOTS = process.env.SCREENSHOT_DIR;
let server, browser, origin, page, api, external, pageErrors;

before(async () => {
  server = await serve();
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); server?.close(); });
afterEach(async () => { await page?.context().close(); });

const user = { id: 'me', email: 'nv@shop.vn', aud: 'authenticated', role: 'authenticated' };
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: 'me', exp: 4e9 }), 'x'].map((p) => Buffer.from(p).toString('base64url')).join('.');
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user };
const at = (min) => new Date(Date.now() - min * 60_000).toISOString();

async function open(overrides = {}) {
  api = {
    calls: [],
    'POST token': { json: session },
    'GET user': { json: user },
    'GET profiles': { json: [{ id: 'me', display_name: 'Lan', role: 'agent', active: true }] },
    'POST rpc/my_tenant': { json: [{ id: 't1', role: 'owner' }] },
    'POST rpc/my_sessions': { json: [] },
    'POST rpc/mark_conversation_read': { json: true },
    'GET conversations': { json: [
      { id: 'c1', platform: 'facebook', sender_id: 'u1', sender_name: 'Khách cũ', last_message: 'cũ', last_message_at: at(90), updated_at: at(0), unread_count: 0, ai_enabled: true, assigned_to: 'me' },
      { id: 'c2', platform: 'zalo_personal', sender_id: 'u2', sender_name: 'Khách <b>mới</b>', last_message: 'mới', last_message_at: at(1), updated_at: at(1), unread_count: 2, ai_enabled: false, assigned_to: 'other', tenant_id: 't1' },
    ] },
    'GET messages': { json: [
      { id: 'm2', conversation_id: 'c2', direction: 'outbound', sender_type: 'agent', content: 'Tin sau', delivery_status: 'failed', created_at: at(1) },
      { id: 'm1', conversation_id: 'c2', direction: 'inbound', sender_type: 'customer', content: '<img src=x onerror=alert(1)>', delivery_status: 'received', created_at: at(2) },
    ] },
    ...overrides,
  };
  external = [];
  pageErrors = [];
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block',
  });
  page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.route((url) => url.origin !== origin, async (route) => {
    const url = new URL(route.request().url());
    if (!url.host.endsWith('.supabase.co')) { external.push(url.href); return route.abort(); }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const key = `${route.request().method()} ${url.pathname.replace(/^\/(auth|rest|functions)\/v1\//, '')}`;
    api.calls.push({ key, query: url.searchParams, body: route.request().postDataJSON() });
    let reply = api[key];
    if (typeof reply === 'function') reply = reply();
    if (reply === 'offline') return route.abort();
    if (!reply) return route.fulfill({ status: 404, headers, json: { message: `chưa giả lập ${key}` } });
    const single = route.request().headers().accept?.includes('vnd.pgrst.object');
    return route.fulfill({ status: reply.status ?? 200, headers, json: single ? reply.json[0] : reply.json });
  });
  await page.routeWebSocket(/supabase\.co/, () => {}); // Realtime giả: kết nối được nhưng im lặng
  await page.goto(origin);
}
const calls = (key) => api.calls.filter((c) => c.key === key);
const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const toast = (text) => page.locator('#toast.show', { hasText: text }).waitFor();
async function login() {
  await page.fill('#login-email', user.email);
  await page.fill('#login-pass', 'mat-khau-1');
  await page.click('#btn-login');
  await page.waitForSelector('#app-view:not(.hidden)');
}

test('màn hình đăng nhập không tải gì từ CDN và hiện đúng phiên bản', async () => {
  await open();
  assert.match(await page.textContent('.powered-footer'), /v\d+\.\d+\.\d+/);
  await shot('01-dang-nhap');
  assert.deepEqual(external, []);
  assert.deepEqual(pageErrors, []);
});

test('xem thử: mọi tab mở được, không tràn ngang', async () => {
  await open();
  await page.click('#btn-demo');
  await page.waitForTimeout(3000); // chờ thông báo tắt
  await shot('02-hop-thu');
  await page.click('.conv-item >> nth=0');
  await page.fill('#composer-input', 'Dạ còn ạ');
  await page.click('#composer-form button');
  await page.locator('.bubble', { hasText: 'Dạ còn ạ' }).waitFor();
  const box = await page.locator('.bubble', { hasText: 'Dạ còn ạ' }).boundingBox();
  assert.ok(box.height < 80, `bong bóng một dòng cao ${box.height}px`);
  await page.waitForTimeout(3000);
  await shot('03-hoi-thoai');
  for (const [i, tab] of ['channels', 'ai', 'entertainment', 'settings'].entries()) {
    await page.click(`.nav-btn[data-tab="${tab}"]`);
    await page.waitForSelector(`#tab-${tab}.active`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, tab);
    await shot(`0${i + 4}-${tab}`);
  }
  assert.deepEqual(calls('GET conversations'), []);
  assert.deepEqual(pageErrors, []);
});

test('đăng nhập sai báo lỗi tiếng Việt', async () => {
  await open({ 'POST token': { status: 400, json: { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' } } });
  await page.fill('#login-email', user.email);
  await page.fill('#login-pass', 'sai');
  await page.press('#login-pass', 'Enter');
  await toast('Email hoặc mật khẩu không đúng');
});

test('tài khoản chưa kích hoạt không vào được app', async () => {
  await open({ 'GET profiles': { json: [{ id: 'me', role: 'agent', active: false }] } });
  await page.fill('#login-email', user.email);
  await page.fill('#login-pass', 'mat-khau-1');
  await page.click('#btn-login');
  await toast('chờ quản trị viên kích hoạt');
  assert.ok(await page.isVisible('#login-view'));
});

test('đăng ký: báo rõ từng kết quả và giữ thông báo trên màn hình', async () => {
  const notice = (text) => page.locator('#signup-notice:not(.hidden)', { hasText: text }).waitFor();
  await open({ 'POST signup': { json: { ...user, identities: [{ id: 'i' }] } } });
  await page.click('#btn-signup');
  await notice('Nhập email và mật khẩu');
  assert.equal(calls('POST signup').length, 0);

  await page.fill('#login-email', user.email);
  await page.fill('#login-pass', 'mat-khau-1');
  await page.click('#btn-signup');
  await notice('Mở email gửi tới nv@shop.vn');
  await shot('dang-ky');

  api['POST signup'] = { json: { ...user, identities: [] } };
  await page.click('#btn-signup');
  await notice('có thể đã có tài khoản');

  api['POST signup'] = { status: 400, json: { code: 'email_address_not_authorized', error_code: 'email_address_not_authorized', msg: 'Email address not authorized' } };
  await page.click('#btn-signup');
  await notice('liên hệ quản trị viên để được cấp tài khoản');

  api['POST signup'] = 'offline';
  await page.click('#btn-signup');
  await notice('Không kết nối được máy chủ');

  // Khi dự án tắt xác nhận email, đăng ký trả về phiên ngay nhưng tài khoản chưa kích hoạt.
  api['POST signup'] = { json: session };
  api['POST logout'] = { json: {} };
  api['GET profiles'] = { json: [{ id: 'me', role: 'agent', active: false }] };
  await page.click('#btn-signup');
  await notice('Quản trị viên cần kích hoạt');
  assert.ok(await page.isVisible('#login-view'));
  assert.deepEqual(pageErrors, []);
});

test('hộp thư: sắp theo tin mới nhất, mở ra thì đánh dấu đã đọc, nội dung không chạy mã', async () => {
  await open();
  await login();
  assert.deepEqual(await page.locator('.conv-name').allTextContents(), ['Khách <b>mới</b>', 'Khách cũ']);
  assert.equal(await page.textContent('.badge-unread'), '2');
  await page.click('.conv-item >> nth=0');
  await page.waitForSelector('.bubble');
  assert.deepEqual(await page.locator('.bubble-text').allTextContents(), ['<img src=x onerror=alert(1)>', 'Tin sau']);
  assert.match(await page.locator('.bubble.failed').textContent(), /Gửi thất bại/);
  assert.equal(calls('GET messages')[0].query.get('order'), 'created_at.desc');
  assert.deepEqual(calls('POST rpc/mark_conversation_read').map((c) => c.body), [{ p_conversation_id: 'c2' }]);
  assert.ok(await page.isVisible('#btn-release'), 'chủ workspace trả được hội thoại');
  assert.ok(await page.isHidden('#btn-toggle-ai'), 'Zalo cá nhân không có AI');
  await page.click('#btn-back');
  await page.click('.conv-item >> nth=1');
  assert.ok(await page.isVisible('#btn-toggle-ai'));
  assert.deepEqual(pageErrors, []);
});

test('gửi tin: lỗi từ máy chủ hiện nguyên văn và giữ nội dung đang soạn', async () => {
  await open({ 'POST send-message': { status: 502, json: { error: 'Khách đã nhắn quá 24 giờ trước' } } });
  await login();
  await page.click('.conv-item >> nth=1');
  await page.fill('#composer-input', 'Chào anh');
  await page.click('#composer-form button');
  await toast('quá 24 giờ');
  assert.equal(await page.inputValue('#composer-input'), 'Chào anh');
});

test('đăng xuất xoá dữ liệu của người trước', async () => {
  await open({ 'POST logout': { json: {} } });
  await login();
  await page.click('.conv-item >> nth=0');
  await page.click('.nav-btn[data-tab="settings"]');
  await page.click('#btn-logout');
  await page.waitForSelector('#login-view:not(.hidden)');
  assert.equal(await page.locator('.conv-item').count(), 0);
  assert.ok(await page.locator('#thread-active').evaluate((el) => el.classList.contains('hidden')));
});

test('mất mạng khi mở lại app vẫn giữ phiên đăng nhập', async () => {
  await open();
  await login();
  api['GET profiles'] = 'offline';
  await page.reload();
  await toast('Không khôi phục được phiên');
  api['GET profiles'] = { json: [{ id: 'me', display_name: 'Lan', role: 'agent', active: true }] };
  await page.reload();
  await page.waitForSelector('#app-view:not(.hidden)');
});

test('quên mật khẩu: dán liên kết trong email rồi đặt mật khẩu mới', async () => {
  await open({ 'POST recover': { json: {} }, 'POST verify': { json: session }, 'PUT user': { json: user } });
  await page.fill('#login-email', user.email);
  await page.click('#btn-forgot');
  await page.waitForSelector('#passModal:not(.hidden)');
  await page.fill('#pass-code', 'https://x.supabase.co/auth/v1/verify?token=HASH&type=recovery');
  await page.fill('#pass-new', 'mat-khau-moi-1');
  await shot('08-dat-lai-mat-khau');
  await page.click('#pass-submit');
  await page.waitForSelector('#app-view:not(.hidden)');
  assert.equal(calls('POST verify')[0].body.token_hash, 'HASH');
  assert.equal(calls('PUT user')[0].body.password, 'mat-khau-moi-1');
  assert.ok(await page.isHidden('#passModal'));
});

test('Zalo QR: báo rõ khi máy chủ Zalo chưa chạy, hiện mã khi có', async () => {
  await open({
    'POST rpc/start_zalo_login': { json: 'req1' },
    'POST rpc/zalo_login_status': { json: [{ id: 'req1', status: 'pending' }] },
  });
  await login();
  await page.clock.install();
  await page.click('.nav-btn[data-tab="channels"]');
  await page.click('#zaloLoginBtn');
  await page.waitForFunction(() => document.getElementById('qrStatus').textContent.includes('Đang chờ'));
  await page.clock.runFor(23_000);
  await page.locator('#qrStatus', { hasText: 'chưa chạy' }).waitFor();
  await page.click('#qrClose');

  api['POST rpc/zalo_login_status'] = { json: [{ id: 'req1', status: 'awaiting_scan', qr_data: 'data:image/png;base64,AAAA' }] };
  await page.click('#zaloLoginBtn');
  await page.waitForSelector('#qrArea img');
  assert.deepEqual(pageErrors, []);
});

test('xoá tài khoản gửi đúng email xác nhận', async () => {
  await open({ 'POST rpc/delete_my_account': { status: 204, json: null }, 'POST logout': { json: {} } });
  await login();
  page.on('dialog', (d) => d.accept());
  await page.click('.nav-btn[data-tab="settings"]');
  await page.click('#btn-delete-account');
  await page.waitForSelector('#login-view:not(.hidden)');
  assert.deepEqual(calls('POST rpc/delete_my_account')[0].body, { p_confirm_email: user.email });
});
