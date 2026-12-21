// Pyincc - Autumn Chat — Supabase Edge Function: webhook-handler
// Deploy: supabase functions deploy webhook-handler --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

type Platform = 'facebook' | 'instagram' | 'zalo';

interface NormalizedMessage {
  platform: Platform;
  senderId: string;
  senderName?: string;
  text: string;
  externalMessageId: string;
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const AI_SYSTEM_PROMPT =
  Deno.env.get('AI_SYSTEM_PROMPT') ??
  "Bạn là nhân viên chăm sóc khách hàng của Pyincc - Autumn Chat. Luôn xưng 'em', gọi khách là 'anh/chị'. Trả lời ngắn gọn, lịch sự, hữu ích.";

const META_VERIFY_TOKEN = Deno.env.get('META_VERIFY_TOKEN') ?? '';
const META_APP_SECRET = Deno.env.get('META_APP_SECRET') ?? '';
const META_PAGE_ACCESS_TOKEN = Deno.env.get('META_PAGE_ACCESS_TOKEN') ?? '';

const META_GRAPH_VERSION = Deno.env.get('META_GRAPH_VERSION') ?? 'v25.0';

const ZALO_OA_ACCESS_TOKEN = Deno.env.get('ZALO_OA_ACCESS_TOKEN') ?? '';
const ZALO_APP_ID = Deno.env.get('ZALO_APP_ID') ?? '';
const ZALO_OA_SECRET = Deno.env.get('ZALO_OA_SECRET') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function getZaloAccessToken(): Promise<string> {
  const { data, error } = await supabase
    .from('zalo_tokens')
    .select('access_token')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Load Zalo access token failed: ${error.message}`);
  return data?.access_token || ZALO_OA_ACCESS_TOKEN;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyMetaSignature(rawBody: string, signatureHeader: string | null): Promise<boolean> {
  if (!META_APP_SECRET) throw new Error('META_APP_SECRET is not configured');
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const expectedHex = signatureHeader.slice(7).toLowerCase();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(META_APP_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const actualHex = bytesToHex(sigBuffer).toLowerCase();
  return timingSafeEqualHex(actualHex, expectedHex);
}

async function verifyZaloMac(
  rawBody: string,
  appId: string,
  timestamp: string,
  macHeader: string | null
): Promise<boolean> {
  if (!ZALO_OA_SECRET) throw new Error('ZALO_OA_SECRET is not configured');
  if (!macHeader || !appId || !timestamp) return false;
  if (!ZALO_APP_ID) throw new Error('ZALO_APP_ID is not configured');
  if (appId !== ZALO_APP_ID) return false;

  const payload = `${appId}${rawBody}${timestamp}${ZALO_OA_SECRET}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const actualHex = bytesToHex(digest).toLowerCase();
  const normalizedMac = macHeader.trim().replace(/^mac=/i, '').toLowerCase();
  return timingSafeEqualHex(actualHex, normalizedMac);
}

const ATTACHMENT_LABELS: Record<string, string> = {
  image: '[Hình ảnh]',
  gif: '[Ảnh GIF]',
  sticker: '[Sticker]',
  audio: '[Tin nhắn thoại]',
  video: '[Video]',
  file: '[Tệp đính kèm]',
  link: '[Liên kết]',
  location: '[Vị trí]',
  business_card: '[Danh thiếp]',
  fallback: '[Liên kết]',
  template: '[Tin nhắn mẫu]',
  share: '[Bài viết được chia sẻ]',
  story_mention: '[Nhắc đến trong tin (story)]',
};
const attachmentLabel = (type: unknown): string =>
  ATTACHMENT_LABELS[String(type ?? '')] ?? '[Nội dung chưa hỗ trợ hiển thị]';

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const asList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(asRecord).filter((v) => v !== undefined) : [];
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Chỉ trả về những sự kiện là tin nhắn thật của khách. Các sự kiện khác (đã đọc, đã nhận,
// echo, reaction...) được bỏ qua và webhook vẫn trả 200: nếu trả lỗi, Meta sẽ gửi lại liên
// tục và có thể tắt đăng ký webhook.
function normalizePayload(body: Record<string, unknown>): NormalizedMessage[] {
  const results: NormalizedMessage[] = [];

  // 1. Meta (Facebook Page & Instagram DM)
  if (body.object === 'page' || body.object === 'instagram') {
    const platform: Platform = body.object === 'instagram' ? 'instagram' : 'facebook';
    for (const entry of asList(body.entry)) {
      for (const evt of asList(entry.messaging)) {
        const senderId = asText(asRecord(evt.sender)?.id);
        if (!senderId) continue;

        const message = asRecord(evt.message);
        if (message) {
          if (message.is_echo || message.is_deleted) continue;
          const externalMessageId = asText(message.mid);
          const text = [
            asText(message.text),
            ...asList(message.attachments).map((a) => attachmentLabel(a.type)),
          ].filter(Boolean).join('\n') || attachmentLabel(null);
          if (externalMessageId) results.push({ platform, senderId, text, externalMessageId });
          continue;
        }

        const postback = asRecord(evt.postback);
        if (postback) {
          const text = asText(postback.title) || asText(postback.payload);
          const externalMessageId =
            asText(postback.mid) || (evt.timestamp ? `postback:${senderId}:${evt.timestamp}` : '');
          if (text && externalMessageId) results.push({ platform, senderId, text, externalMessageId });
        }
      }
    }
    return results;
  }

  // 2. Zalo Official Account
  const eventName = asText(body.event_name);
  if (eventName.startsWith('user_send_')) {
    const message = asRecord(body.message);
    const senderId = asText(asRecord(body.sender)?.id);
    const externalMessageId = asText(message?.msg_id);
    if (senderId && externalMessageId) {
      results.push({
        platform: 'zalo',
        senderId,
        text: asText(message?.text) || attachmentLabel(eventName.slice('user_send_'.length)),
        externalMessageId,
      });
    }
  }

  return results;
}

async function askGemini(history: Array<{ direction: string; content: string }>): Promise<string | null> {
  if (!GEMINI_API_KEY) {
    console.warn('GEMINI_API_KEY is not configured');
    return null;
  }

  // Gộp các tin nhắn liên tiếp cùng role để tránh lỗi Gemini 400
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const msg of history) {
    const role: 'user' | 'model' = msg.direction === 'inbound' ? 'user' : 'model';
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += `\n${msg.content}`;
    } else {
      contents.push({ role, parts: [{ text: msg.content }] });
    }
  }

  // Gemini yêu cầu message đầu tiên phải là user
  while (contents.length > 0 && contents[0].role !== 'user') {
    contents.shift();
  }
  if (contents.length === 0) return null;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:generateContent`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
      contents,
      // Token suy luận cũng tính vào giới hạn này, nên cần rộng hơn độ dài câu trả lời.
      generationConfig: { maxOutputTokens: 2048 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`Gemini error ${res.status}:`, errText);
    return null;
  }

  const data = await res.json();
  const reply = asList(data?.candidates?.[0]?.content?.parts)
    .filter((part) => !part.thought)
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  return reply || null;
}

async function sendToPlatform(platform: Platform, recipientId: string, text: string): Promise<boolean> {
  if (platform === 'facebook' || platform === 'instagram') {
    if (!META_PAGE_ACCESS_TOKEN) {
      console.warn('META_PAGE_ACCESS_TOKEN not set');
      return false;
    }
    const res = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(
        META_PAGE_ACCESS_TOKEN
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: recipientId },
          messaging_type: 'RESPONSE',
          message: { text },
        }),
      }
    );
    if (!res.ok) {
      console.error(`Meta send error (${platform}):`, await res.text());
      return false;
    }
    return true;
  }

  if (platform === 'zalo') {
    const accessToken = await getZaloAccessToken();
    if (!accessToken) {
      console.warn('ZALO_OA_ACCESS_TOKEN not set');
      return false;
    }
    const res = await fetch('https://openapi.zalo.me/v3.0/oa/message/cs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: accessToken,
      },
      body: JSON.stringify({
        recipient: { user_id: recipientId },
        message: { text },
      }),
    });
    // Zalo trả HTTP 200 kèm `error` khác 0 khi từ chối tin nhắn.
    const result = await res.json().catch(() => null);
    if (!res.ok || !result || Number(result.error ?? 0) !== 0) {
      console.error('Zalo send error:', res.status, result?.error, result?.message);
      return false;
    }
    return true;
  }

  return false;
}

interface RecordedMessage {
  conversationId: string;
  aiEnabled: boolean;
}

/** Lưu tin nhắn; trả về null khi sự kiện đã được xử lý trước đó. */
async function recordMessage(msg: NormalizedMessage): Promise<RecordedMessage | null> {
  const { data, error } = await supabase.rpc('record_inbound_message', {
    p_platform: msg.platform,
    p_sender_id: msg.senderId,
    p_sender_name: msg.senderName ?? `${msg.platform.toUpperCase()} #${msg.senderId.slice(-4)}`,
    p_text: msg.text,
    p_external_message_id: msg.externalMessageId,
  });
  if (error) throw new Error(`Record inbound message failed: ${error.message}`);

  const conv = Array.isArray(data) ? data[0] : data;
  if (!conv?.inserted || !conv.conversation_id) return null;
  return { conversationId: conv.conversation_id, aiEnabled: !!conv.ai_enabled };
}

async function autoReply(msg: NormalizedMessage, conversationId: string): Promise<void> {
  const { data: recentRows } = await supabase
    .from('messages')
    .select('direction, content')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(6);

  const aiReply = await askGemini((recentRows ?? []).reverse());
  if (!aiReply) return;
  if (!(await sendToPlatform(msg.platform, msg.senderId, aiReply))) return;

  const now = new Date().toISOString();
  const { error: replyError } = await supabase.from('messages').insert({
    conversation_id: conversationId,
    direction: 'outbound',
    content: aiReply,
    sender_type: 'ai',
    delivery_status: 'sent',
  });
  if (replyError) console.error('Save AI reply failed:', replyError.message);
  const { error: convError } = await supabase
    .from('conversations')
    .update({ last_message: aiReply, last_message_at: now, updated_at: now })
    .eq('id', conversationId);
  if (convError) console.error('Update conversation after AI reply failed:', convError.message);
}

// Trả 200 cho Meta/Zalo ngay sau khi lưu tin; phần gọi AI chạy nền để không quá hạn webhook.
async function runInBackground(task: Promise<void>): Promise<void> {
  const guarded = task.catch((error) => console.error('Auto reply failed:', error));
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(guarded);
  else await guarded;
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);

  // GET: Meta Webhook Verification & Zalo health check
  if (req.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');

    if (mode === 'subscribe' && challenge !== null) {
      if (META_VERIFY_TOKEN && token === META_VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response('Forbidden', { status: 403 });
    }

    return new Response(JSON.stringify({ error: 0, message: 'success', service: 'autumn-chat' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const rawBody = await req.text();
  let body: Record<string, unknown>;
  try {
    body = asRecord(JSON.parse(rawBody)) ?? {};
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  // Verify signature per platform
  const isMeta = body.object === 'page' || body.object === 'instagram';
  const isZalo = !isMeta && typeof body.event_name === 'string';
  if (!isMeta && !isZalo) {
    return new Response('Unsupported webhook payload', { status: 400 });
  }

  if (isMeta) {
    const sig = req.headers.get('x-hub-signature-256');
    if (!META_APP_SECRET) return new Response('Meta webhook is not configured', { status: 503 });
    const valid = await verifyMetaSignature(rawBody, sig);
    if (!valid) {
      return new Response('Invalid Meta signature', { status: 401 });
    }
  } else if (isZalo) {
    const appId = String(body.app_id ?? '');
    const timestamp = String(body.timestamp ?? '');
    const mac = req.headers.get('x-zevent-signature') ?? url.searchParams.get('mac');
    if (!ZALO_OA_SECRET || !ZALO_APP_ID) {
      return new Response('Zalo webhook is not configured', { status: 503 });
    }
    const valid = await verifyZaloMac(rawBody, appId, timestamp, mac);
    if (!valid) {
      return new Response('Invalid Zalo MAC', { status: 401 });
    }
  }

  let processed = 0;
  let failed = 0;
  for (const message of normalizePayload(body)) {
    try {
      const recorded = await recordMessage(message);
      if (!recorded) continue;
      processed++;
      if (recorded.aiEnabled) await runInBackground(autoReply(message, recorded.conversationId));
    } catch (error) {
      failed++;
      console.error('Webhook processing failed:', error);
    }
  }
  // Báo lỗi để nền tảng gửi lại; tin đã lưu được bỏ qua nhờ webhook_event_receipts.
  if (failed) return new Response('Webhook processing failed', { status: 500 });

  return new Response(JSON.stringify({ ok: true, processed }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
