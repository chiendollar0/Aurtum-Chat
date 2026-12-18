// Pyincc - Autumn Chat — Supabase Edge Function: send-message
// Verify JWT + multi-user role/assignment check + persist outbound message
// Deploy: supabase functions deploy send-message

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const META_PAGE_ACCESS_TOKEN = Deno.env.get('META_PAGE_ACCESS_TOKEN') ?? '';
const ZALO_OA_ACCESS_TOKEN = Deno.env.get('ZALO_OA_ACCESS_TOKEN') ?? '';

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function getZaloAccessToken(): Promise<string> {
  const { data, error } = await adminClient
    .from('zalo_tokens')
    .select('access_token')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Load Zalo access token failed: ${error.message}`);
  return data?.access_token || ZALO_OA_ACCESS_TOKEN;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const { conversationId, platform, recipientId, text } = await req.json();
    const cleanConversationId = String(conversationId ?? '').trim();
    const cleanPlatform = String(platform ?? '').toLowerCase();
    const cleanRecipient = String(recipientId ?? '').trim();
    const cleanText = String(text ?? '').trim();

    if (!cleanConversationId || !cleanPlatform || !cleanRecipient || !cleanText) {
      return json({ error: 'Missing fields' }, 400);
    }
    if (!['facebook', 'instagram', 'zalo'].includes(cleanPlatform)) {
      return json({ error: 'Nền tảng gửi tin chưa được hỗ trợ' }, 400);
    }

    // Check conversation access via RLS
    const { data: conv, error: convError } = await userClient
      .from('conversations')
      .select('id, assigned_to, platform, sender_id')
      .eq('id', cleanConversationId)
      .maybeSingle();

    if (convError || !conv) {
      return json({ error: 'Không có quyền với hội thoại này' }, 403);
    }
    if (conv.platform !== cleanPlatform || conv.sender_id !== cleanRecipient) {
      return json({ error: 'Thông tin người nhận không khớp hội thoại' }, 403);
    }

    // Check active profile & role
    const { data: profile } = await userClient
      .from('profiles')
      .select('role, active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (!profile?.active) {
      return json({ error: 'Tài khoản đã bị khóa hoặc chưa có profile' }, 403);
    }

    // Enforce assignment rules for agents
    if (profile.role !== 'admin') {
      if (conv.assigned_to && conv.assigned_to !== userData.user.id) {
        return json({ error: 'Hội thoại đã giao cho người khác' }, 403);
      }
      if (!conv.assigned_to) {
        const { data: assignedConv, error: assignError } = await userClient
          .from('conversations')
          .update({ assigned_to: userData.user.id })
          .eq('id', cleanConversationId)
          .is('assigned_to', null)
          .select('id')
          .maybeSingle();
        if (assignError || !assignedConv) {
          return json({ error: 'Không thể nhận hội thoại; vui lòng tải lại và thử lại' }, 409);
        }
      }
    }

    // Send to external platform
    let ok = false;
    let errDetail = '';

    if (cleanPlatform === 'facebook' || cleanPlatform === 'instagram') {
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
            recipient: { id: cleanRecipient },
            messaging_type: 'RESPONSE',
            message: { text: cleanText },
          }),
        }
      );
      ok = res.ok;
      if (!ok) errDetail = await res.text();
    } else if (cleanPlatform === 'zalo') {
      const accessToken = await getZaloAccessToken();
      if (!accessToken) {
        return json({ error: 'ZALO_OA_ACCESS_TOKEN chưa được cấu hình' }, 500);
      }
      const res = await fetch('https://openapi.zalo.me/v3.0/oa/message/cs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          access_token: accessToken,
        },
        body: JSON.stringify({
          recipient: { user_id: cleanRecipient },
          message: { text: cleanText },
        }),
      });
      ok = res.ok;
      if (!ok) errDetail = await res.text();
    }

    if (!ok) {
      return json({ error: errDetail || 'Gửi tin nhắn thất bại' }, 502);
    }

    // Persist outbound message & update conversation summary
    const { error: messageError } = await adminClient.from('messages').insert({
      conversation_id: cleanConversationId,
      direction: 'outbound',
      content: cleanText,
      sender_type: 'agent',
    });
    if (messageError) {
      return json({ error: 'Tin nhắn đã gửi nhưng không lưu được vào lịch sử' }, 500);
    }
    const { error: conversationError } = await adminClient
      .from('conversations')
      .update({
        last_message: cleanText,
        unread_count: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', cleanConversationId);
    if (conversationError) {
      return json({ error: 'Tin nhắn đã gửi nhưng không cập nhật được hội thoại' }, 500);
    }

    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
