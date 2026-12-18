// Pyincc - Autumn Chat — Supabase Edge Function: webhook-handler
// Deploy: supabase functions deploy webhook-handler --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type Platform = 'facebook' | 'instagram' | 'zalo';

interface NormalizedMessage {
  platform: Platform;
  senderId: string;
  senderName?: string;
  text: string;
  externalMessageId?: string;
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';
const AI_SYSTEM_PROMPT =
  Deno.env.get('AI_SYSTEM_PROMPT') ??
  "Bạn là nhân viên chăm sóc khách hàng của Pyincc - Autumn Chat. Luôn xưng 'em', gọi khách là 'anh/chị'. Trả lời ngắn gọn, lịch sự, hữu ích.";

const META_VERIFY_TOKEN = Deno.env.get('META_VERIFY_TOKEN') ?? '';
const META_APP_SECRET = Deno.env.get('META_APP_SECRET') ?? '';
const META_PAGE_ACCESS_TOKEN = Deno.env.get('META_PAGE_ACCESS_TOKEN') ?? '';

const ZALO_OA_ACCESS_TOKEN = Deno.env.get('ZALO_OA_ACCESS_TOKEN') ?? '';
const ZALO_OA_SECRET = Deno.env.get('ZALO_OA_SECRET') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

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
  if (!META_APP_SECRET) return true; // Bỏ qua nếu chưa cấu hình secret (chỉ dùng khi test)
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
  if (!ZALO_OA_SECRET) return true;
  if (!macHeader) return false;

  const payload = `${appId}${rawBody}${timestamp}${ZALO_OA_SECRET}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const actualHex = bytesToHex(digest).toLowerCase();
  const normalizedMac = macHeader.trim().replace(/^mac=/i, '').toLowerCase();
  return timingSafeEqualHex(actualHex, normalizedMac);
}

function normalizePayload(body: Record<string, unknown>): NormalizedMessage[] {
  const results: NormalizedMessage[] = [];

  // 1. Meta (Facebook Page & Instagram DM)
  if (body.object === 'page' || body.object === 'instagram') {
    const platform: Platform = body.object === 'instagram' ? 'instagram' : 'facebook';
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      const messaging = Array.isArray((entry as Record<string, unknown>).messaging)
        ? ((entry as Record<string, unknown>).messaging as Array<Record<string, unknown>>)
        : [];
      for (const evt of messaging) {
        const message = evt.message as Record<string, unknown> | undefined;
        const sender = evt.sender as Record<string, unknown> | undefined;
        if (message?.is_echo) continue;
        const text = typeof message?.text === 'string' ? message.text.trim() : '';
        const senderId = typeof sender?.id === 'string' ? sender.id : '';
        if (senderId && text) {
          results.push({
            platform,
            senderId,
            text,
            externalMessageId: typeof message?.mid === 'string' ? message.mid : undefined,
          });
        }
      }
    }
    return results;
  }

  // 2. Zalo Official Account
  if (typeof body.event_name === 'string' && body.event_name.startsWith('user_send_')) {
    const sender = body.sender as Record<string, unknown> | undefined;
    const message = body.message as Record<string, unknown> | undefined;
    const senderId = typeof sender?.id === 'string' ? sender.id : '';
    const text =
      typeof message?.text === 'string' && message.text.trim()
        ? message.text.trim()
        : `[${body.event_name.replace('user_send_', '').toUpperCase()}]`;
    if (senderId) {
      results.push({
        platform: 'zalo',
        senderId,
        text,
        externalMessageId: typeof message?.msg_id === 'string' ? message.msg_id : undefined,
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
  )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 512,
        topP: 0.95,
        topK: 40,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`Gemini error ${res.status}:`, errText);
    return null;
  }

  const data = await res.json();
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return typeof reply === 'string' && reply.trim() ? reply.trim() : null;
}

async function sendToPlatform(platform: Platform, recipientId: string, text: string): Promise<boolean> {
  if (platform === 'facebook' || platform === 'instagram') {
    if (!META_PAGE_ACCESS_TOKEN) {
      console.warn('META_PAGE_ACCESS_TOKEN not set');
      return false;
    }
    const res = await fetch(
      `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(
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
    if (!ZALO_OA_ACCESS_TOKEN) {
      console.warn('ZALO_OA_ACCESS_TOKEN not set');
      return false;
    }
    const res = await fetch('https://openapi.zalo.me/v3.0/oa/message/cs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: ZALO_OA_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        recipient: { user_id: recipientId },
        message: { text },
      }),
    });
    if (!res.ok) {
      console.error('Zalo send error:', await res.text());
      return false;
    }
    return true;
  }

  return false;
}

async function processMessage(msg: NormalizedMessage): Promise<void> {
  // 1. Upsert conversation
  const { data: conv, error: convErr } = await supabase
    .from('conversations')
    .upsert(
      {
        platform: msg.platform,
        sender_id: msg.senderId,
        sender_name: msg.senderName ?? `${msg.platform.toUpperCase()} #${msg.senderId.slice(-4)}`,
        last_message: msg.text,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'platform,sender_id' }
    )
    .select('id, ai_enabled, unread_count')
    .single();

  if (convErr || !conv) {
    console.error('Upsert conversation error:', convErr);
    return;
  }

  // 2. Insert inbound message
  const { error: msgErr } = await supabase.from('messages').insert({
    conversation_id: conv.id,
    direction: 'inbound',
    content: msg.text,
    sender_type: 'customer',
    external_message_id: msg.externalMessageId ?? null,
  });

  if (msgErr) {
    console.error('Insert inbound error:', msgErr);
    return;
  }

  // Increment unread_count
  await supabase
    .from('conversations')
    .update({ unread_count: (conv.unread_count ?? 0) + 1 })
    .eq('id', conv.id);

  // 3. Auto-reply with Gemini if enabled
  if (!conv.ai_enabled) return;

  const { data: recentRows } = await supabase
    .from('messages')
    .select('direction, content')
    .eq('conversation_id', conv.id)
    .order('created_at', { ascending: false })
    .limit(6);

  const history = (recentRows ?? []).reverse();
  const aiReply = await askGemini(history);
  if (!aiReply) return;

  // 4. Send reply to platform & save outbound message
  const sent = await sendToPlatform(msg.platform, msg.senderId, aiReply);
  if (sent || msg.senderId.startsWith('test_')) {
    await supabase.from('messages').insert({
      conversation_id: conv.id,
      direction: 'outbound',
      content: aiReply,
      sender_type: 'ai',
    });
    await supabase
      .from('conversations')
      .update({
        last_message: aiReply,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conv.id);
  }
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
    body = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  // Verify signature per platform
  const isMeta = body.object === 'page' || body.object === 'instagram';
  const isZalo = typeof body.event_name === 'string' && body.event_name.startsWith('user_send_');

  if (isMeta) {
    const sig = req.headers.get('x-hub-signature-256');
    const valid = await verifyMetaSignature(rawBody, sig);
    if (!valid) {
      return new Response('Invalid Meta signature', { status: 401 });
    }
  } else if (isZalo) {
    const appId = String(body.app_id ?? '');
    const timestamp = String(body.timestamp ?? '');
    const mac = req.headers.get('x-zevent-signature') ?? url.searchParams.get('mac');
    if (mac) {
      const valid = await verifyZaloMac(rawBody, appId, timestamp, mac);
      if (!valid) {
        return new Response('Invalid Zalo MAC', { status: 401 });
      }
    }
  }

  const messages = normalizePayload(body);
  for (const m of messages) {
    await processMessage(m);
  }

  return new Response(JSON.stringify({ ok: true, processed: messages.length }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
