-- ============================================================
-- Pyincc - Autumn Chat — Supabase Database Schema
-- Fresh install: run this file once in Supabase SQL Editor.
-- Existing installs: apply migrations in order instead.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'zalo', 'tiktok', 'web')),
    sender_id TEXT NOT NULL,
    sender_name TEXT,
    last_message TEXT,
    ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    unread_count INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(platform, sender_id)
);

ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS unread_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.messages (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
    content TEXT NOT NULL,
    sender_type TEXT NOT NULL DEFAULT 'customer' CHECK (sender_type IN ('customer', 'ai', 'agent')),
    external_message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS sender_type TEXT NOT NULL DEFAULT 'customer',
    ADD COLUMN IF NOT EXISTS external_message_id TEXT;

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT,
    display_name TEXT,
    role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'agent')),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created
    ON public.messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_updated
    ON public.conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_platform
    ON public.conversations(platform, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_assigned
    ON public.conversations(assigned_to, updated_at DESC);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, display_name, role)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
        'agent'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND active = TRUE
    );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'admin' AND active = TRUE
    );
$$;

CREATE OR REPLACE FUNCTION public.prevent_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND auth.uid() IS NOT NULL
       AND NOT public.is_admin() THEN
        IF NEW.role IS DISTINCT FROM OLD.role OR NEW.active IS DISTINCT FROM OLD.active THEN
            RAISE EXCEPTION 'Only an active admin can change role or active status';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_role ON public.profiles;
CREATE TRIGGER trg_prevent_role
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.prevent_role_escalation();

INSERT INTO public.profiles (id, email, display_name, role)
SELECT
    u.id,
    u.email,
    COALESCE(u.raw_user_meta_data->>'display_name', split_part(u.email, '@', 1)),
    'agent'
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.webhook_event_receipts (
    platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'zalo')),
    external_message_id TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (platform, external_message_id)
);

CREATE TABLE IF NOT EXISTS public.zalo_tokens (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.webhook_event_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.webhook_event_receipts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.webhook_event_receipts TO service_role;
ALTER TABLE public.zalo_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zalo_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zalo_tokens TO service_role;

INSERT INTO public.webhook_event_receipts (platform, external_message_id)
SELECT DISTINCT c.platform, m.external_message_id
FROM public.messages m
JOIN public.conversations c ON c.id = m.conversation_id
WHERE m.external_message_id IS NOT NULL
  AND c.platform IN ('facebook', 'instagram', 'zalo')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.record_inbound_message(
    p_platform TEXT,
    p_sender_id TEXT,
    p_sender_name TEXT,
    p_text TEXT,
    p_external_message_id TEXT
)
RETURNS TABLE (conversation_id UUID, ai_enabled BOOLEAN, inserted BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_conversation_id UUID;
    v_ai_enabled BOOLEAN;
    v_external_message_id TEXT := NULLIF(BTRIM(p_external_message_id), '');
BEGIN
    IF p_platform IS NULL
       OR p_platform NOT IN ('facebook', 'instagram', 'zalo')
       OR NULLIF(BTRIM(p_sender_id), '') IS NULL
       OR NULLIF(BTRIM(p_text), '') IS NULL
       OR v_external_message_id IS NULL THEN
        RAISE EXCEPTION 'Invalid inbound message';
    END IF;

    INSERT INTO public.webhook_event_receipts (platform, external_message_id)
    VALUES (p_platform, v_external_message_id)
    ON CONFLICT DO NOTHING;

    IF NOT FOUND THEN
        RETURN QUERY SELECT NULL::UUID, FALSE, FALSE;
        RETURN;
    END IF;

    INSERT INTO public.conversations (
        platform, sender_id, sender_name, last_message, updated_at
    )
    VALUES (
        p_platform,
        p_sender_id,
        p_sender_name,
        p_text,
        NOW()
    )
    ON CONFLICT (platform, sender_id) DO UPDATE
    SET sender_name = COALESCE(EXCLUDED.sender_name, conversations.sender_name),
        last_message = EXCLUDED.last_message,
        updated_at = EXCLUDED.updated_at
    RETURNING id, conversations.ai_enabled
    INTO v_conversation_id, v_ai_enabled;

    INSERT INTO public.messages (
        conversation_id, direction, content, sender_type, external_message_id
    )
    VALUES (
        v_conversation_id, 'inbound', p_text, 'customer', v_external_message_id
    );

    UPDATE public.conversations
    SET unread_count = unread_count + 1
    WHERE id = v_conversation_id;

    RETURN QUERY SELECT v_conversation_id, v_ai_enabled, TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_inbound_message(TEXT, TEXT, TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.conversations, public.messages, public.profiles
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.conversations, public.messages, public.profiles
    TO authenticated;
GRANT UPDATE (assigned_to, ai_enabled, unread_count)
    ON public.conversations TO authenticated;
GRANT ALL ON public.conversations, public.messages, public.profiles
    TO service_role;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message(TEXT, TEXT, TEXT, TEXT, TEXT)
    TO service_role;

DO $$
DECLARE
    policy RECORD;
BEGIN
    FOR policy IN
        SELECT schemaname, tablename, policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('conversations', 'messages', 'profiles')
    LOOP
        EXECUTE format(
            'DROP POLICY %I ON %I.%I',
            policy.policyname,
            policy.schemaname,
            policy.tablename
        );
    END LOOP;
END;
$$;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles self read"
    ON public.profiles FOR SELECT TO authenticated
    USING (id = auth.uid() OR public.is_admin());

CREATE POLICY "active users read conversations"
    ON public.conversations FOR SELECT TO authenticated
    USING (
        public.is_active_user()
        AND (
            public.is_admin()
            OR assigned_to = auth.uid()
            OR assigned_to IS NULL
        )
    );

CREATE POLICY "active users update conversations"
    ON public.conversations FOR UPDATE TO authenticated
    USING (
        public.is_active_user()
        AND (
            public.is_admin()
            OR assigned_to = auth.uid()
            OR assigned_to IS NULL
        )
    )
    WITH CHECK (
        public.is_active_user()
        AND (
            public.is_admin()
            OR assigned_to = auth.uid()
            OR assigned_to IS NULL
        )
    );

CREATE POLICY "active users read messages"
    ON public.messages FOR SELECT TO authenticated
    USING (
        public.is_active_user()
        AND EXISTS (
            SELECT 1 FROM public.conversations c
            WHERE c.id = messages.conversation_id
              AND (
                  public.is_admin()
                  OR c.assigned_to = auth.uid()
                  OR c.assigned_to IS NULL
              )
        )
    );

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'conversations'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    END IF;
END;
$$;
