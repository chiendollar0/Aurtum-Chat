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
            externalMessageId:
              typeof message?.mid === 'string' && message.mid.trim() ? message.mid : undefined,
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
        externalMessageId:
          typeof message?.msg_id === 'string' && message.msg_id.trim()
            ? message.msg_id
            : undefined,
      });
    }
  }

  return results;
}

function hasUnsupportedMetaEvent(body: Record<string, unknown>): boolean {
  const entries = Array.isArray(body.entry) ? body.entry : [];
  if (entries.length === 0) return true;
  return entries.some((entry) => {
    if (!entry || typeof entry !== 'object') return true;
    const messaging = Array.isArray((entry as Record<string, unknown>).messaging)
      ? ((entry as Record<string, unknown>).messaging as Array<Record<string, unknown>>)
      : [];
    if (messaging.length === 0) return true;
    return messaging.some((event) => {
      if (!event || typeof event !== 'object') return true;
      if (event.read || event.delivery) return false;
      const message = event.message as Record<string, unknown> | undefined;
      if (!message) return true;
      if (message.is_echo) return false;
      const sender = event.sender as Record<string, unknown> | undefined;
      return (
        typeof message.text !== 'string' ||
        !message.text.trim() ||
        typeof message.mid !== 'string' ||
        !message.mid.trim() ||
        typeof sender?.id !== 'string' ||
        !sender.id
      );
    });
  });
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
    if (!res.ok) {
      console.error('Zalo send error:', await res.text());
      return false;
    }
    return true;
  }

  return false;
}

async function processMessage(msg: NormalizedMessage): Promise<boolean> {
  const { data, error } = await supabase.rpc('record_inbound_message', {
    p_platform: msg.platform,
    p_sender_id: msg.senderId,
    p_sender_name: msg.senderName ?? `${msg.platform.toUpperCase()} #${msg.senderId.slice(-4)}`,
    p_text: msg.text,
    p_external_message_id: msg.externalMessageId ?? null,
  });
  if (error) throw new Error(`Record inbound message failed: ${error.message}`);

  const conv = Array.isArray(data) ? data[0] : data;
  if (!conv?.inserted || !conv.conversation_id) return false;

  // 3. Auto-reply with Gemini if enabled
  if (!conv.ai_enabled) return true;

  const { data: recentRows } = await supabase
    .from('messages')
    .select('direction, content')
    .eq('conversation_id', conv.conversation_id)
    .order('created_at', { ascending: false })
    .limit(6);

  const history = (recentRows ?? []).reverse();
  const aiReply = await askGemini(history);
  if (!aiReply) return true;

  // 4. Send reply to platform & save outbound message
  const sent = await sendToPlatform(msg.platform, msg.senderId, aiReply);
  if (sent || msg.senderId.startsWith('test_')) {
    const { error: replyError } = await supabase.from('messages').insert({
      conversation_id: conv.conversation_id,
      direction: 'outbound',
      content: aiReply,
      sender_type: 'ai',
    });
    if (replyError) {
      console.error('Save AI reply failed:', replyError);
      return true;
    }
    await supabase
      .from('conversations')
      .update({
        last_message: aiReply,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conv.conversation_id);
  }
  return true;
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

  const messages = normalizePayload(body);
  if (
    (isMeta && hasUnsupportedMetaEvent(body)) ||
    (isZalo && (messages.length === 0 || messages.some((message) => !message.externalMessageId)))
  ) {
    return new Response('Unsupported inbound message payload', { status: 422 });
  }

  let processed = 0;
  try {
    for (const message of messages) {
      if (await processMessage(message)) processed++;
    }
  } catch (error) {
    console.error('Webhook processing failed:', error);
    return new Response('Webhook processing failed', { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true, processed }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
