// Pyincc - Autumn Chat — Supabase Edge Function: send-message
// Verify JWT + multi-user role/assignment check + persist outbound message
// Deploy: supabase functions deploy send-message

import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const META_PAGE_ACCESS_TOKEN = Deno.env.get('META_PAGE_ACCESS_TOKEN') ?? '';
const META_GRAPH_VERSION = Deno.env.get('META_GRAPH_VERSION') ?? 'v25.0';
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

// Đổi lỗi của Meta/Zalo thành câu nhân viên hiểu được; chi tiết nằm trong log của function.
function providerError(platform: string, status: number, data: any): string {
  const metaCode = Number(data?.error?.code);
  const metaSubcode = Number(data?.error?.error_subcode);
  const isMeta = platform === 'facebook' || platform === 'instagram';
  console.error('Provider rejected message:', platform, status,
    isMeta ? `${metaCode}/${metaSubcode} ${data?.error?.message ?? ''}` : `${data?.error} ${data?.message ?? ''}`);
  if (isMeta) {
    if (metaSubcode === 2018278) {
      return 'Khách đã nhắn quá 24 giờ trước nên Meta không cho gửi. Hãy chờ khách nhắn lại.';
    }
    if (metaCode === 190) return 'Page Access Token của Meta đã hết hạn hoặc không hợp lệ. Báo quản trị viên cập nhật.';
    if (metaCode === 551) return 'Khách hiện không nhận được tin nhắn từ Page.';
    return `Meta từ chối tin nhắn (mã ${data?.error?.code ?? status})`;
  }
  return `Zalo từ chối tin nhắn (mã ${data?.error ?? status}${data?.message ? ': ' + data.message : ''})`;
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
    if (!['facebook', 'instagram', 'zalo', 'zalo_personal'].includes(cleanPlatform)) {
      return json({ error: 'Nền tảng gửi tin chưa được hỗ trợ' }, 400);
    }

    // Check conversation access via RLS
    const { data: conv, error: convError } = await userClient
      .from('conversations')
      .select('id, assigned_to, platform, sender_id, tenant_id, session_id')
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
        const { error: assignError } = await userClient.rpc('claim_conversation', {
          p_conversation_id: cleanConversationId,
        });
        if (assignError) {
          return json({ error: 'Không thể nhận hội thoại; vui lòng tải lại và thử lại' }, 409);
        }
      }
    }

    // Zalo personal sessions are handled by the private worker via outbox.
    if (cleanPlatform === 'zalo_personal') {
      if (!conv.tenant_id || !conv.session_id) {
        return json({ error: 'Hội thoại chưa được gắn workspace/session Zalo' }, 409);
      }

      const { data: session, error: sessionError } = await adminClient
        .from('sessions')
        .select('id, tenant_id, status')
        .eq('id', conv.session_id)
        .maybeSingle();

      if (sessionError) {
        return json({ error: 'Không thể xác minh phiên Zalo' }, 500);
      }
      if (!session || session.tenant_id !== conv.tenant_id || session.status !== 'active') {
        return json({ error: 'Phiên Zalo không hoạt động' }, 409);
      }

      const { data: queuedMessage, error: queuedMessageError } = await adminClient
        .from('messages')
        .insert({
          conversation_id: cleanConversationId,
          direction: 'outbound',
          content: cleanText,
          sender_type: 'agent',
          sender_id: userData.user.id,
          delivery_status: 'queued',
        })
        .select('id')
        .single();
      if (queuedMessageError || !queuedMessage) {
        console.error('Zalo queued message insert failed:', queuedMessageError?.code || 'database_error');
        return json({ error: 'Không thể đưa tin nhắn vào hàng chờ Zalo' }, 500);
      }

      const { error: queueError } = await adminClient.from('outbox').insert({
        message_id: queuedMessage.id,
        tenant_id: conv.tenant_id,
        session_id: conv.session_id,
        platform: 'zalo_personal',
        recipient_id: cleanRecipient,
        content: cleanText,
      });
      if (queueError) {
        console.error('Zalo outbox insert failed:', queueError.code || 'database_error');
        await adminClient.from('messages').update({ delivery_status: 'failed' }).eq('id', queuedMessage.id);
        return json({ error: 'Không thể đưa tin nhắn vào hàng chờ Zalo' }, 500);
      }

      const now = new Date().toISOString();
      await adminClient
        .from('conversations')
        .update({ last_message: cleanText, last_message_at: now, unread_count: 0, updated_at: now })
        .eq('id', cleanConversationId);

      return json({ ok: true, queued: true });
    }

    // Send to external platform
    let ok = false;
    let errDetail = '';
    let providerMessageId: string | null = null;

    if (cleanPlatform === 'facebook' || cleanPlatform === 'instagram') {
      if (!META_PAGE_ACCESS_TOKEN) {
        return json({ error: 'META_PAGE_ACCESS_TOKEN chưa được cấu hình' }, 500);
      }
      const res = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(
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
      const responseBody = await res.text();
      let responseData: any = null;
      try { responseData = responseBody ? JSON.parse(responseBody) : null; } catch {}
      ok = res.ok;
      if (!ok) {
        errDetail = providerError(cleanPlatform, res.status, responseData);
      } else {
        const id = responseData?.message_id ?? responseData?.data?.message_id ?? responseData?.message?.mid;
        providerMessageId = id == null ? null : String(id);
      }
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
      const responseBody = await res.text();
      let responseData: any = null;
      try { responseData = responseBody ? JSON.parse(responseBody) : null; } catch {}
      // Zalo trả HTTP 200 kèm `error` khác 0 khi từ chối tin nhắn.
      ok = res.ok && responseData !== null && Number(responseData.error ?? 0) === 0;
      if (!ok) {
        errDetail = providerError(cleanPlatform, res.status, responseData);
      } else {
        const id = responseData?.data?.message_id ?? responseData?.message_id;
        providerMessageId = id == null ? null : String(id);
      }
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
      sender_id: userData.user.id,
      external_message_id: providerMessageId,
      provider_message_id: providerMessageId,
      delivery_status: 'sent',
    });
    if (messageError) {
      return json({ error: 'Tin nhắn đã gửi nhưng không lưu được vào lịch sử' }, 500);
    }
    const { error: conversationError } = await adminClient
      .from('conversations')
      .update({
        last_message: cleanText,
        last_message_at: new Date().toISOString(),
        unread_count: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('id', cleanConversationId);
    if (conversationError) {
      return json({ error: 'Tin nhắn đã gửi nhưng không cập nhật được hội thoại' }, 500);
    }

    return json({ ok: true });
  } catch (e) {
    console.error('send-message failed:', e);
    return json({ error: 'Máy chủ gặp lỗi khi gửi tin. Vui lòng thử lại.' }, 500);
  }
});
