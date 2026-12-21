#!/usr/bin/env node
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Zalo, ThreadType, LoginQRCallbackEventType } from "zca-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const KEY = Buffer.from(process.env.TOKEN_ENC_KEY || "", "base64");
const SESSION_MAX_AGE_DAYS = 60;
const QR_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error("Worker configuration missing: Supabase URL/service role.");
  process.exit(1);
}
if (KEY.length !== 32) {
  console.error("TOKEN_ENC_KEY must decode to exactly 32 bytes.");
  process.exit(1);
}

const sb = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const activeApis = new Map();
const loginInFlight = new Set();
const restoreFailures = new Map(); // session id -> số lần khôi phục lỗi liên tiếp
const retryAfter = new Map(); // session id -> thời điểm được phép kết nối lại
const MAX_RESTORE_FAILURES = 5;
const DUPLICATE_BACKOFF_MS = 10 * 60_000;
// Lỗi do chính worker tạo ra; an toàn để hiển thị cho người dùng.
const KNOWN_ERRORS = new Set([
  "session_limit_reached", "missing_login_credentials", "tenant_lookup_failed",
  "session_count_failed", "session_save_failed", "session_lookup_failed",
]);
let draining = false;

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function decrypt(value) {
  const packed = Buffer.from(value || "", "base64");
  if (packed.length < 29) throw new Error("invalid_ciphertext");
  const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, packed.subarray(0, 12));
  decipher.setAuthTag(packed.subarray(12, 28));
  const plaintext = Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]);
  try {
    return JSON.parse(plaintext.toString("utf8"));
  } finally {
    plaintext.fill(0);
    packed.fill(0);
  }
}

function cookieLast4(credentials) {
  const cookies = Array.isArray(credentials?.cookie)
    ? credentials.cookie
    : credentials?.cookie?.cookies;
  const lastValue = [...(cookies || [])].reverse()
    .find((item) => typeof item?.value === "string" && item.value.length >= 4)?.value;
  return lastValue ? lastValue.slice(-4) : null;
}

function safeErrorCode(error) {
  if (KNOWN_ERRORS.has(error?.message)) return error.message;
  const code = String(error?.code || error?.name || "").toLowerCase();
  if (code.includes("timeout")) return "provider_timeout";
  if (code.includes("auth") || code.includes("login")) return "provider_auth_failed";
  if (code.includes("rate") || code.includes("limit")) return "provider_rate_limited";
  return "provider_error";
}

// Chỉ cập nhật yêu cầu còn đang chờ: yêu cầu đã hết hạn, bị từ chối hoặc bị thay thế
// giữ nguyên trạng thái cuối cùng.
async function updateLoginRequest(id, patch) {
  const { error } = await sb.from("login_requests").update({
    ...patch,
    updated_at: new Date().toISOString(),
  }).eq("id", id).eq("status", "awaiting_scan");
  if (error) throw new Error("login_request_update_failed");
}

async function handleLoginRequest(request) {
  if (loginInFlight.has(request.id)) return;
  loginInFlight.add(request.id);
  let settled = false; // đã có kết quả cuối (hết hạn/bị từ chối), không ghi đè bằng "failed"
  try {
    const { data: claimed, error: claimError } = await sb
      .from("login_requests")
      .update({ status: "awaiting_scan", updated_at: new Date().toISOString() })
      .eq("id", request.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (claimError || !claimed) return;

    let credentials = null;
    let displayName = null;
    const zalo = new Zalo({ logging: false, checkUpdate: false });
    const api = await zalo.loginQR(
      { userAgent: QR_USER_AGENT, language: "vi" },
      (event) => {
        if (event.type === LoginQRCallbackEventType.QRCodeGenerated) {
          const image = event.data.image.startsWith("data:")
            ? event.data.image
            : "data:image/png;base64," + event.data.image;
          void updateLoginRequest(request.id, {
            status: "awaiting_scan",
            qr_data: image,
            qr_expires_at: new Date(Date.now() + 100_000).toISOString(),
            error: null,
          }).catch(() => {});
        } else if (event.type === LoginQRCallbackEventType.QRCodeScanned) {
          displayName = event.data?.display_name || displayName;
        } else if (event.type === LoginQRCallbackEventType.QRCodeExpired) {
          settled = true;
          void updateLoginRequest(request.id, {
            status: "expired",
            qr_data: null,
            error: "qr_expired",
          }).catch(() => {});
        } else if (event.type === LoginQRCallbackEventType.QRCodeDeclined) {
          settled = true;
          void updateLoginRequest(request.id, {
            status: "failed",
            qr_data: null,
            error: "qr_declined",
          }).catch(() => {});
          try { event.actions?.abort?.(); } catch {}
        } else if (event.type === LoginQRCallbackEventType.GotLoginInfo) {
          credentials = {
            cookie: event.data.cookie,
            imei: event.data.imei,
            userAgent: event.data.userAgent,
            language: "vi",
          };
        }
      },
    );

    if (!credentials) throw new Error("missing_login_credentials");

    const uid = String(api.getOwnId?.() || "");
    const session = await saveSession(request.tenant_id, uid, displayName, credentials);
    await updateLoginRequest(request.id, {
      status: "completed",
      session_id: session.id,
      qr_data: null,
      error: null,
    });
    await persistCredentials(session.id, api);
    startListener(session, api);
    console.log("Zalo session connected:", session.id.slice(0, 8));
  } catch (error) {
    if (settled) return;
    const reason = safeErrorCode(error);
    try {
      await updateLoginRequest(request.id, {
        status: "failed",
        qr_data: null,
        error: reason,
      });
    } catch {}
    console.error("Zalo QR login failed:", reason);
  } finally {
    loginInFlight.delete(request.id);
  }
}

async function saveSession(tenantId, uid, displayName, credentials) {
  const now = new Date();
  const values = {
    account_name: String(displayName || (uid ? "Zalo cá nhân • " + uid.slice(-4) : "Zalo cá nhân")).slice(0, 120),
    cookie_cipher: encrypt(JSON.stringify(credentials)),
    cookie_last4: cookieLast4(credentials),
    status: "active",
    expires_at: new Date(now.getTime() + SESSION_MAX_AGE_DAYS * 86_400_000).toISOString(),
    last_ok_at: now.toISOString(),
    last_error: null,
    revoked_at: null,
    revoked_reason: null,
    created_at: now.toISOString(), // tuổi phiên tính lại từ lần đăng nhập này
    updated_at: now.toISOString(),
  };

  // Đăng nhập lại cùng một tài khoản dùng lại phiên cũ để các hội thoại vẫn gắn đúng phiên.
  let previous = null;
  if (uid) {
    const { data, error } = await sb.from("sessions").select("id")
      .eq("tenant_id", tenantId).eq("platform", "zalo_personal").eq("account_id", uid)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error("session_lookup_failed");
    previous = data;
  }

  const { data: tenant, error: tenantError } = await sb
    .from("tenants").select("max_sessions").eq("id", tenantId).maybeSingle();
  if (tenantError || !tenant) throw new Error("tenant_lookup_failed");
  let countQuery = sb.from("sessions").select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId).eq("status", "active");
  if (previous) countQuery = countQuery.neq("id", previous.id);
  const { count, error: countError } = await countQuery;
  if (countError) throw new Error("session_count_failed");
  if ((count || 0) >= tenant.max_sessions) throw new Error("session_limit_reached");

  if (previous) await stopSession(previous.id);
  const query = previous
    ? sb.from("sessions").update(values).eq("id", previous.id)
    : sb.from("sessions").insert({
      ...values, tenant_id: tenantId, platform: "zalo_personal", account_id: uid || null,
    });
  const { data: session, error } = await query.select("id, tenant_id, account_id, account_name").single();
  if (error || !session) throw new Error("session_save_failed");
  restoreFailures.delete(session.id);
  retryAfter.delete(session.id);
  return session;
}

async function persistCredentials(sessionId, api) {
  try {
    const context = api.getContext?.();
    const serialized = context?.cookie?.serializeSync?.();
    if (!serialized?.cookies?.length || !context?.imei || !context?.userAgent) return;
    const credentials = {
      cookie: serialized.cookies,
      imei: context.imei,
      userAgent: context.userAgent,
      language: context.language || "vi",
    };
    const { error } = await sb.from("sessions").update({
      cookie_cipher: encrypt(JSON.stringify(credentials)),
      cookie_last4: cookieLast4(credentials),
      last_ok_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", sessionId).eq("status", "active");
    if (error) throw new Error("credential_refresh_failed");
  } catch {
    console.warn("Session credential refresh skipped:", sessionId.slice(0, 8));
  }
}

async function getOrCreateConversation(session, threadId, senderName) {
  const { data: existing, error: lookupError } = await sb
    .from("conversations")
    .select("id, tenant_id, unread_count, session_id")
    .eq("platform", "zalo_personal")
    .eq("sender_id", threadId)
    .maybeSingle();
  if (lookupError) throw new Error("conversation_lookup_failed");

  if (existing) {
    // The legacy unique index is global. Never move an existing conversation
    // between tenants; that would expose one workspace's history to another.
    if (existing.tenant_id !== session.tenant_id) {
      console.warn("Skipped cross-tenant Zalo thread collision:", threadId.slice(0, 8));
      return null;
    }
    if (existing.session_id === session.id) return existing;
    // Phiên cũ đã bị xoá: nhận lại hội thoại cho phiên hiện tại của cùng workspace.
    // Nếu hội thoại vẫn thuộc một phiên khác (tài khoản Zalo khác) thì không chuyển.
    if (existing.session_id !== null) {
      console.warn("Skipped Zalo thread owned by another session:", threadId.slice(0, 8));
      return null;
    }
    const { error: adoptError } = await sb.from("conversations")
      .update({ session_id: session.id })
      .eq("id", existing.id).eq("tenant_id", session.tenant_id).is("session_id", null);
    if (adoptError) throw new Error("conversation_adopt_failed");
    return existing;
  }

  const { data: created, error: insertError } = await sb.from("conversations").insert({
    platform: "zalo_personal",
    sender_id: threadId,
    sender_name: senderName || "Zalo contact",
    tenant_id: session.tenant_id,
    session_id: session.id,
    ai_enabled: false, // AI tự động chỉ chạy cho webhook chính thức, không cho Zalo cá nhân
    last_message: "",
    last_message_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).select("id, tenant_id, unread_count").single();

  if (!insertError && created) return created;
  if (insertError?.code === "23505") {
    const { data: raced } = await sb.from("conversations")
      .select("id, tenant_id, unread_count, session_id")
      .eq("platform", "zalo_personal").eq("sender_id", threadId).maybeSingle();
    return raced?.tenant_id === session.tenant_id && raced?.session_id === session.id ? raced : null;
  }
  throw new Error("conversation_insert_failed");
}

function attachmentLabel(msgType) {
  const type = String(msgType || "");
  if (type.includes("photo")) return "[Hình ảnh]";
  if (type.includes("sticker")) return "[Sticker]";
  if (type.includes("voice")) return "[Tin nhắn thoại]";
  if (type.includes("video")) return "[Video]";
  if (type.includes("file")) return "[Tệp đính kèm]";
  if (type.includes("location")) return "[Vị trí]";
  if (type.includes("link") || type.includes("recommended")) return "[Liên kết]";
  return "[Nội dung chưa hỗ trợ hiển thị]";
}

function startListener(session, api) {
  if (activeApis.has(session.id)) return;
  const entry = { api, session, credentialTimer: null };
  activeApis.set(session.id, entry);

  api.listener.on("message", async (message) => {
    try {
      if (message.isSelf || message.type !== ThreadType.User) return;
      const raw = message.data?.content;
      const content = typeof raw === "string" ? raw.trim() : attachmentLabel(message.data?.msgType);
      if (!content) return;
      const threadId = String(message.threadId || "");
      if (!threadId) return;

      const { data: liveSession, error: sessionError } = await sb.from("sessions")
        .select("id, status, tenant_id")
        .eq("id", session.id).maybeSingle();
      if (sessionError || !liveSession || liveSession.status !== "active") return;

      const externalId = message.data?.msgId == null ? null : String(message.data.msgId);
      const senderName = String(message.data?.dName || "Zalo contact").slice(0, 120);
      const conversation = await getOrCreateConversation(session, threadId, senderName);
      if (!conversation) return;

      if (externalId) {
        const { data: duplicate, error: duplicateError } = await sb.from("messages")
          .select("id").eq("conversation_id", conversation.id)
          .eq("external_message_id", externalId).maybeSingle();
        if (duplicateError) throw new Error("message_dedupe_failed");
        if (duplicate) return;
      }

      const now = new Date().toISOString();
      const { error: messageError } = await sb.from("messages").insert({
        conversation_id: conversation.id,
        direction: "inbound",
        content,
        sender_type: "customer",
        external_message_id: externalId,
        provider_message_id: externalId,
        delivery_status: "received",
      });
      if (messageError) throw new Error("inbound_message_insert_failed");

      const { error: updateError } = await sb.from("conversations").update({
        sender_name: senderName,
        last_message: content,
        last_message_at: now,
        unread_count: (conversation.unread_count || 0) + 1,
        session_id: session.id,
        updated_at: now,
      }).eq("id", conversation.id).eq("tenant_id", session.tenant_id);
      if (updateError) throw new Error("conversation_update_failed");
    } catch (error) {
      console.error("Zalo inbound handler failed:", safeErrorCode(error));
    }
  });

  // EventEmitter ném ngoại lệ và làm sập worker nếu không có listener cho "error".
  api.listener.on("error", () => console.warn("Zalo socket error:", session.id.slice(0, 8)));
  api.listener.on("closed", (code) => {
    if (activeApis.get(session.id) !== entry) return;
    // 3000/3003: tài khoản đang mở Zalo Web ở nơi khác. Chờ lâu hơn để không giành phiên liên tục.
    if (code === 3000 || code === 3003) retryAfter.set(session.id, Date.now() + DUPLICATE_BACKOFF_MS);
    console.warn("Zalo listener closed:", session.id.slice(0, 8), code);
    void stopSession(session.id);
    void sb.from("sessions").update({
      last_error: code === 3000 || code === 3003 ? "duplicate_connection" : "connection_closed",
    }).eq("id", session.id).eq("status", "active").then(() => {});
  });
  api.listener.start({ retryOnClose: true });
  entry.credentialTimer = setInterval(() => {
    void persistCredentials(session.id, api);
  }, 5 * 60_000);
  // Truy vấn Supabase chỉ được gửi khi có await/then.
  void sb.from("sessions").update({
    last_ok_at: new Date().toISOString(),
    last_error: null,
    updated_at: new Date().toISOString(),
  }).eq("id", session.id).eq("status", "active").then(() => {});
  console.log("Zalo listener started:", session.id.slice(0, 8));
}

async function stopSession(id) {
  const entry = activeApis.get(id);
  if (!entry) return;
  if (entry.credentialTimer) clearInterval(entry.credentialTimer);
  try { await entry.api.listener?.stop?.(); } catch {}
  activeApis.delete(id);
  console.log("Zalo listener stopped:", id.slice(0, 8));
}

async function bootActiveSessions() {
  const { data: sessions, error } = await sb.from("sessions")
    .select("id, tenant_id, account_name, cookie_cipher, expires_at, created_at")
    .eq("platform", "zalo_personal").eq("status", "active");
  if (error) {
    console.error("Session scan failed; fail-closed:", error.code || "database_error");
    return;
  }

  for (const session of sessions || []) {
    if (activeApis.has(session.id)) continue;
    if ((retryAfter.get(session.id) || 0) > Date.now()) continue;
    if (session.expires_at && new Date(session.expires_at).getTime() <= Date.now()) {
      await sb.from("sessions").update({
        status: "expired",
        revoked_at: new Date().toISOString(),
        revoked_reason: "session_expired",
        updated_at: new Date().toISOString(),
      }).eq("id", session.id).eq("status", "active");
      continue;
    }

    const ageDays = (Date.now() - new Date(session.created_at || Date.now()).getTime()) / 86_400_000;
    if (ageDays > SESSION_MAX_AGE_DAYS) {
      await sb.from("sessions").update({
        status: "expired",
        revoked_at: new Date().toISOString(),
        revoked_reason: "max_age_exceeded",
        updated_at: new Date().toISOString(),
      }).eq("id", session.id).eq("status", "active");
      continue;
    }

    try {
      const credentials = decrypt(session.cookie_cipher);
      const api = await new Zalo({ logging: false, checkUpdate: false }).login(credentials);
      startListener(session, api);
      restoreFailures.delete(session.id);
    } catch (error) {
      const reason = safeErrorCode(error);
      // Mất mạng tạm thời không được làm mất phiên: chỉ huỷ sau nhiều lần lỗi liên tiếp.
      const failures = (restoreFailures.get(session.id) || 0) + 1;
      restoreFailures.set(session.id, failures);
      if (failures < MAX_RESTORE_FAILURES) {
        retryAfter.set(session.id, Date.now() + failures * 60_000);
        console.warn("Zalo session restore retry:", session.id.slice(0, 8), reason, failures);
        continue;
      }
      restoreFailures.delete(session.id);
      await sb.from("sessions").update({
        status: "expired",
        last_error: reason,
        revoked_at: new Date().toISOString(),
        revoked_reason: "restore_failed",
        updated_at: new Date().toISOString(),
      }).eq("id", session.id).eq("status", "active");
      console.error("Zalo session restore failed:", session.id.slice(0, 8), reason);
    }
  }
}

async function stopRevokedSessions() {
  const { data, error } = await sb.from("sessions")
    .select("id").eq("platform", "zalo_personal").eq("status", "active");
  if (error) {
    console.error("Session status check failed; outbound paused:", error.code || "database_error");
    return null;
  }
  const live = new Set((data || []).map((row) => row.id));
  for (const id of [...activeApis.keys()]) {
    if (!live.has(id)) await stopSession(id);
  }
  return live;
}

async function failOutbox(row, reason) {
  await sb.from("outbox").update({ error: reason }).eq("id", row.id);
  if (row.message_id) {
    await sb.from("messages").update({ delivery_status: "failed" }).eq("id", row.message_id);
  }
}

async function drainOutbox() {
  if (draining) return;
  draining = true;
  try {
    const { data: rows, error } = await sb.from("outbox")
      .select("id, tenant_id, session_id, recipient_id, content, message_id")
      .eq("platform", "zalo_personal").eq("sent", false).is("error", null)
      .order("created_at", { ascending: true }).limit(10);
    if (error) {
      console.error("Outbox read failed:", error.code || "database_error");
      return;
    }

    for (const row of rows || []) {
      const { data: session, error: statusError } = await sb.from("sessions")
        .select("id, tenant_id, status")
        .eq("id", row.session_id).maybeSingle();
      if (statusError) break;
      if (!session || session.status !== "active" || session.tenant_id !== row.tenant_id) {
        await failOutbox(row, "session_inactive");
        continue;
      }

      const entry = activeApis.get(row.session_id);
      if (!entry) continue;

      // Revalidate immediately before sending so revoked sessions fail closed.
      const { data: fresh, error: freshError } = await sb.from("sessions")
        .select("status").eq("id", row.session_id).maybeSingle();
      if (freshError) break;
      if (!fresh || fresh.status !== "active") {
        await failOutbox(row, "session_inactive");
        continue;
      }

      const { data: conversation, error: convError } = await sb.from("conversations")
        .select("id, tenant_id")
        .eq("tenant_id", row.tenant_id)
        .eq("platform", "zalo_personal")
        .eq("sender_id", row.recipient_id)
        .eq("session_id", row.session_id)
        .maybeSingle();
      if (convError || !conversation) {
        await failOutbox(row, "conversation_missing");
        continue;
      }

      try {
        const result = await entry.api.sendMessage(
          { msg: row.content },
          row.recipient_id,
          ThreadType.User,
        );
        const providerId = result?.message?.msgId ?? null;
        const now = new Date().toISOString();
        const delivery = {
          external_message_id: providerId == null ? null : String(providerId),
          provider_message_id: providerId == null ? null : String(providerId),
          delivery_status: "sent",
        };
        const { error: messageError } = row.message_id
          ? await sb.from("messages").update(delivery).eq("id", row.message_id)
          : await sb.from("messages").insert({
            ...delivery,
            conversation_id: conversation.id,
            direction: "outbound",
            content: row.content,
            sender_type: "agent",
          });
        if (messageError) {
          await sb.from("outbox").update({
            sent: true, sent_at: now, error: "sent_history_write_failed",
          }).eq("id", row.id);
          console.error("Zalo sent but history insert failed:", row.id.slice(0, 8));
          continue;
        }
        await sb.from("conversations").update({
          last_message: row.content,
          last_message_at: now,
          unread_count: 0,
          updated_at: now,
        }).eq("id", conversation.id).eq("tenant_id", row.tenant_id);
        await sb.from("outbox").update({
          sent: true, sent_at: now, error: null,
        }).eq("id", row.id);
        await new Promise((resolve) => setTimeout(resolve, 200));
      } catch (error) {
        const reason = safeErrorCode(error);
        if (reason === "provider_rate_limited") {
          console.warn("Zalo provider rate limited; backing off.");
          await new Promise((resolve) => setTimeout(resolve, 5000));
        } else {
          await failOutbox(row, reason);
          console.error("Zalo outbound failed:", row.id.slice(0, 8), reason);
        }
      }
    }
  } finally {
    draining = false;
  }
}

async function safeRun(label, fn) {
  try { await fn(); }
  catch (error) { console.error(label, safeErrorCode(error)); }
}

// Hai lượt quét không được chạy chồng nhau, nếu không một phiên có thể đăng nhập hai lần.
let booting = false;
async function bootOnce() {
  if (booting) return;
  booting = true;
  try { await bootActiveSessions(); } finally { booting = false; }
}

void safeRun("Initial session boot failed:", bootOnce);
setInterval(() => void safeRun("Session boot failed:", bootOnce), 30_000);
setInterval(() => void safeRun("Session revoke scan failed:", stopRevokedSessions), 10_000);
setInterval(() => void safeRun("Outbox drain failed:", drainOutbox), 3_000);
setInterval(() => void safeRun("QR expiry scan failed:", async () => {
  const { error } = await sb.rpc("expire_login_requests");
  if (error) throw new Error("expire_requests_failed");
}), 60_000);
setInterval(() => void safeRun("Login request scan failed:", async () => {
  const { data, error } = await sb.from("login_requests")
    .select("id, tenant_id, created_at")
    .eq("platform", "zalo_personal").eq("status", "pending")
    .order("created_at", { ascending: true }).limit(1);
  if (error) throw new Error("login_request_scan_failed");
  // Không await: mỗi yêu cầu chờ người dùng quét tối đa 100 giây, không được chặn yêu cầu khác.
  for (const request of data || []) void handleLoginRequest(request);
}), 2_000);

process.on("SIGINT", async () => {
  for (const id of [...activeApis.keys()]) await stopSession(id);
  process.exit(0);
});
process.on("SIGTERM", async () => {
  for (const id of [...activeApis.keys()]) await stopSession(id);
  process.exit(0);
});

console.log("Aurtum Zalo worker started.");
