// Aurtum Chat (Powered by Pyincc) — Supabase Edge Function: send-message
// Deploy: supabase functions deploy send-message

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const META_PAGE_ACCESS_TOKEN = Deno.env.get('META_PAGE_ACCESS_TOKEN') ?? '';
const ZALO_OA_ACCESS_TOKEN = Deno.env.get('ZALO_OA_ACCESS_TOKEN') ?? '';

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method Not Allowed' }, 405);
  }

  // Verify user JWT from Authorization header
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json({ error: 'Missing Authorization header' }, 401);
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let body: {
    conversationId?: string;
    platform?: string;
    recipientId?: string;
    text?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const platform = String(body.platform ?? '').toLowerCase();
  const recipientId = String(body.recipientId ?? '').trim();
  const text = String(body.text ?? '').trim();

  if (!platform || !recipientId || !text) {
    return json({ error: 'Missing platform, recipientId, or text' }, 400);
  }

  // Send message to external platform
  let externalSent = false;
  let platformError: string | null = null;

  if (platform === 'facebook' || platform === 'instagram') {
    if (!META_PAGE_ACCESS_TOKEN) {
      return json({ error: 'META_PAGE_ACCESS_TOKEN chưa được cấu hình' }, 500);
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
    if (res.ok) {
      externalSent = true;
    } else {
      platformError = await res.text();
    }
  } else if (platform === 'zalo') {
    if (!ZALO_OA_ACCESS_TOKEN) {
      return json({ error: 'ZALO_OA_ACCESS_TOKEN chưa được cấu hình' }, 500);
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
    if (res.ok) {
      externalSent = true;
    } else {
      platformError = await res.text();
    }
  } else {
    // Web / internal channels lưu trực tiếp DB
    externalSent = true;
  }

  if (!externalSent) {
    return json({ error: platformError ?? 'Gửi tin nhắn thất bại' }, 502);
  }

  // Persist outbound message using service role
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  if (body.conversationId) {
    await adminClient.from('messages').insert({
      conversation_id: body.conversationId,
      direction: 'outbound',
      content: text,
      sender_type: 'agent',
    });
    await adminClient
      .from('conversations')
      .update({
        last_message: text,
        unread_count: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', body.conversationId);
  }

  return json({ ok: true });
});
