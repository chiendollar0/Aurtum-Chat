import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ZALO_APP_ID = Deno.env.get('ZALO_APP_ID') ?? '';
const ZALO_APP_SECRET = Deno.env.get('ZALO_APP_SECRET') ?? '';
const REFRESH_TRIGGER_SECRET = Deno.env.get('REFRESH_TRIGGER_SECRET') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function secretsMatch(actual: string, expected: string): boolean {
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < actual.length; i++) {
    difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  if (
    REFRESH_TRIGGER_SECRET.length < 32 ||
    !ZALO_APP_ID ||
    !ZALO_APP_SECRET
  ) {
    return json({ error: 'Token refresh is not configured' }, 503);
  }
  const suppliedSecret = req.headers.get('x-trigger-secret') ?? '';
  if (!secretsMatch(suppliedSecret, REFRESH_TRIGGER_SECRET)) {
    return json({ error: 'Forbidden' }, 401);
  }

  try {
    const { data: tokenRow, error: tokenError } = await supabase
      .from('zalo_tokens')
      .select('refresh_token')
      .eq('id', 1)
      .maybeSingle();

    if (tokenError) throw tokenError;
    const refreshToken = tokenRow?.refresh_token || Deno.env.get('ZALO_REFRESH_TOKEN') || '';
    if (!refreshToken) return json({ error: 'No Zalo refresh token is configured' }, 400);

    const body = new URLSearchParams({
      app_id: ZALO_APP_ID,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const response = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        secret_key: ZALO_APP_SECRET,
      },
      body,
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.access_token || !result.refresh_token) {
      console.error('Zalo token refresh rejected:', response.status, result.error || result.error_description);
      return json({ error: 'Zalo token refresh failed', status: response.status }, 502);
    }

    const { error: saveError } = await supabase.from('zalo_tokens').upsert(
      {
        id: 1,
        access_token: result.access_token,
        refresh_token: result.refresh_token,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (saveError) throw saveError;

    return json({ ok: true, expires_in: result.expires_in ?? null });
  } catch (error) {
    console.error('Zalo token refresh failed:', error);
    return json({ error: 'Zalo token refresh failed' }, 500);
  }
});
