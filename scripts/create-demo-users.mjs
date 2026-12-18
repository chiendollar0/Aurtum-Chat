#!/usr/bin/env node

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const users = [
  {
    email: 'admin@pyincc.com',
    displayName: 'Admin',
    role: 'admin',
    password: process.env.DEMO_ADMIN_PASSWORD,
  },
  {
    email: 'agent1@pyincc.com',
    displayName: 'Agent 1',
    role: 'agent',
    password: process.env.DEMO_AGENT1_PASSWORD,
  },
  {
    email: 'agent2@pyincc.com',
    displayName: 'Agent 2',
    role: 'agent',
    password: process.env.DEMO_AGENT2_PASSWORD,
  },
];

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

let parsedUrl;
try {
  parsedUrl = new URL(supabaseUrl);
} catch {
  console.error('SUPABASE_URL không hợp lệ.');
  process.exit(1);
}
if (
  parsedUrl.protocol !== 'https:' &&
  !['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname)
) {
  console.error('Chỉ gửi service-role key qua HTTPS (ngoại trừ localhost).');
  process.exit(1);
}

for (const user of users) {
  if (!user.password || user.password.length < 16) {
    console.error(`Đặt mật khẩu riêng tối thiểu 16 ký tự trong biến môi trường cho ${user.email}.`);
    process.exit(1);
  }
}
if (new Set(users.map((user) => user.password)).size !== users.length) {
  console.error('Mỗi tài khoản demo phải có mật khẩu khác nhau.');
  process.exit(1);
}

const baseUrl = parsedUrl.origin;
const headers = {
  apikey: serviceRoleKey,
  Authorization: `Bearer ${serviceRoleKey}`,
  'Content-Type': 'application/json',
};

async function createAuthUser(user) {
  const response = await fetch(`${baseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      email: user.email,
      password: user.password,
      email_confirm: true,
      user_metadata: { display_name: user.displayName },
    }),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      `Không tạo được ${user.email} (HTTP ${response.status}): ${
        body.msg || body.message || 'yêu cầu bị từ chối'
      }`
    );
  }

  const body = await response.json();
  if (!body.id) throw new Error(`Supabase không trả user ID cho ${user.email}.`);
  return body.id;
}

async function updateProfile(userId, user) {
  const response = await fetch(`${baseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      role: user.role,
      active: true,
      display_name: user.displayName,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Không cập nhật được profile ${user.email} (HTTP ${response.status}): ${await response.text()}`
    );
  }

  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error(`Không tìm thấy profile của ${user.email}; hãy áp dụng migration trước.`);
  }
}

let failures = 0;
for (const user of users) {
  try {
    const userId = await createAuthUser(user);
    await updateProfile(userId, user);
    console.log(`Đã tạo ${user.email} với role=${user.role}; user ID=${userId}`);
  } catch (error) {
    failures++;
    console.error(error instanceof Error ? error.message : 'Tạo tài khoản thất bại.');
  }
}

if (failures > 0) {
  console.error(`${failures} tài khoản chưa được tạo/cấu hình thành công.`);
  process.exitCode = 1;
} else {
  console.log('Đã tạo và cấu hình đủ 3 tài khoản demo.');
}
