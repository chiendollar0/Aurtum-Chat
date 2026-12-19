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
  const code = String(error?.code || error?.name || "").toLowerCase();
  if (code.includes("timeout")) return "provider_timeout";
  if (code.includes("auth") || code.includes("login")) return "provider_auth_failed";
  if (code.includes("rate") || code.includes("limit")) return "provider_rate_limited";
  return "provider_error";
}

async function updateLoginRequest(id, patch) {
  const { error } = await sb.from("login_requests").update({
    ...patch,
    updated_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) throw new Error("login_request_update_failed");
}

async function handleLoginRequest(request) {
  if (loginInFlight.has(request.id)) return;
  loginInFlight.add(request.id);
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
    const zalo = new Zalo({ logging: false });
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
          void updateLoginRequest(request.id, { status: "awaiting_scan" }).catch(() => {});
        } else if (event.type === LoginQRCallbackEventType.QRCodeExpired) {
          void updateLoginRequest(request.id, {
            status: "expired",
            qr_data: null,
            error: "qr_expired",
          }).catch(() => {});
        } else if (event.type === LoginQRCallbackEventType.QRCodeDeclined) {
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

    const { data: tenant, error: tenantError } = await sb
      .from("tenants").select("max_sessions").eq("id", request.tenant_id).maybeSingle();
    if (tenantError || !tenant) throw new Error("tenant_lookup_failed");

    const { count, error: countError } = await sb
      .from("sessions").select("id", { count: "exact", head: true })
      .eq("tenant_id", request.tenant_id).eq("status", "active");
    if (countError) throw new Error("session_count_failed");
    if ((count || 0) >= tenant.max_sessions) throw new Error("session_limit_reached");

    const uid = String(api.getOwnId?.() || "");
    const { data: session, error: insertError } = await sb.from("sessions").insert({
      tenant_id: request.tenant_id,
      platform: "zalo_personal",
      account_name: String(displayName || (uid ? "Zalo cá nhân • " + uid.slice(-4) : "Zalo cá nhân")).slice(0, 120),
      account_id: uid || null,
      cookie_cipher: encrypt(JSON.stringify(credentials)),
      cookie_last4: cookieLast4(credentials),
      status: "active",
      expires_at: new Date(Date.now() + SESSION_MAX_AGE_DAYS * 86_400_000).toISOString(),
      last_ok_at: new Date().toISOString(),
    }).select("id, tenant_id, account_name").single();

    if (insertError || !session) throw new Error("session_save_failed");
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
    if (existing.tenant_id !== session.tenant_id || existing.session_id !== session.id) {
      console.warn("Skipped cross-tenant Zalo thread collision:", threadId.slice(0, 8));
      return null;
    }
    return existing;
  }

  const { data: created, error: insertError } = await sb.from("conversations").insert({
    platform: "zalo_personal",
    sender_id: threadId,
    sender_name: senderName || "Zalo contact",
    tenant_id: session.tenant_id,
    session_id: session.id,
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

function startListener(session, api) {
  if (activeApis.has(session.id)) return;
  const entry = { api, session, credentialTimer: null };
  activeApis.set(session.id, entry);

  api.listener.on("message", async (message) => {
    try {
      if (message.isSelf || message.type !== ThreadType.User) return;
      const content = message.data?.content;
      if (typeof content !== "string" || !content.trim()) return;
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

  api.listener.start();
  entry.credentialTimer = setInterval(() => {
    void persistCredentials(session.id, api);
  }, 5 * 60_000);
  void sb.from("sessions").update({
    last_ok_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", session.id).eq("status", "active");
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
      const api = await new Zalo({ logging: false }).login(credentials);
      startListener(session, api);
    } catch (error) {
      const reason = safeErrorCode(error);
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

async function drainOutbox() {
  if (draining) return;
  draining = true;
  try {
    const { data: rows, error } = await sb.from("outbox")
      .select("id, tenant_id, session_id, recipient_id, content")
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
        await sb.from("outbox").update({ error: "session_inactive" }).eq("id", row.id);
        continue;
      }

      const entry = activeApis.get(row.session_id);
      if (!entry) continue;

      // Revalidate immediately before sending so revoked sessions fail closed.
      const { data: fresh, error: freshError } = await sb.from("sessions")
        .select("status").eq("id", row.session_id).maybeSingle();
      if (freshError) break;
      if (!fresh || fresh.status !== "active") {
        await sb.from("outbox").update({ error: "session_inactive" }).eq("id", row.id);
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
        await sb.from("outbox").update({ error: "conversation_missing" }).eq("id", row.id);
        continue;
      }

      try {
        const result = await entry.api.sendMessage(
          { msg: row.content },
          row.recipient_id,
          ThreadType.User,
        );
        const providerId = result?.messageId ?? result?.data?.messageId ?? null;
        const now = new Date().toISOString();
        const { error: messageError } = await sb.from("messages").insert({
          conversation_id: conversation.id,
          direction: "outbound",
          content: row.content,
          sender_type: "agent",
          external_message_id: providerId == null ? null : String(providerId),
          provider_message_id: providerId == null ? null : String(providerId),
          delivery_status: "sent",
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
          await sb.from("outbox").update({ error: reason }).eq("id", row.id);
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

void safeRun("Initial session boot failed:", bootActiveSessions);
setInterval(() => void safeRun("Session boot failed:", bootActiveSessions), 30_000);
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
  for (const request of data || []) await handleLoginRequest(request);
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
