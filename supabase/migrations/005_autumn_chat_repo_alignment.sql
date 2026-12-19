-- Autumn Chat schema alignment for the existing live project.
-- Additive migration: preserves current tables, users, profiles, and rows.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS sender_id text,
  ADD COLUMN IF NOT EXISTS sender_name text,
  ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS unread_count integer NOT NULL DEFAULT 0;

UPDATE public.conversations
SET sender_id = COALESCE(sender_id, external_id),
    sender_name = COALESCE(sender_name, customer_name)
WHERE sender_id IS NULL OR sender_name IS NULL;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.conversations'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%platform%'
  LOOP
    EXECUTE format('ALTER TABLE public.conversations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

UPDATE public.conversations SET platform = 'facebook' WHERE platform = 'messenger';
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_platform_supported_check
  CHECK (platform IN ('facebook', 'instagram', 'zalo', 'tiktok', 'web'));

CREATE UNIQUE INDEX IF NOT EXISTS conversations_platform_sender_id_uidx
  ON public.conversations(platform, sender_id);
CREATE INDEX IF NOT EXISTS conversations_assigned_updated_idx
  ON public.conversations(assigned_to, updated_at DESC);

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS sender_type text NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS external_message_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.messages'::regclass AND conname = 'messages_sender_type_check'
  ) THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_sender_type_check
      CHECK (sender_type IN ('customer', 'ai', 'agent'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS messages_conversation_created_idx
  ON public.messages(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.webhook_event_receipts (
  platform text NOT NULL CHECK (platform IN ('facebook', 'instagram', 'zalo')),
  external_message_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, external_message_id)
);
ALTER TABLE public.webhook_event_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.webhook_event_receipts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.webhook_event_receipts TO service_role;

CREATE TABLE IF NOT EXISTS public.zalo_tokens (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  access_token text NOT NULL,
  refresh_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.zalo_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zalo_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zalo_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.record_inbound_message(
  p_platform text, p_sender_id text, p_sender_name text, p_text text, p_external_message_id text
)
RETURNS TABLE (conversation_id uuid, ai_enabled boolean, inserted boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE
  v_conversation_id uuid;
  v_ai_enabled boolean;
  v_external_message_id text := NULLIF(BTRIM(p_external_message_id), '');
BEGIN
  IF p_platform NOT IN ('facebook', 'instagram', 'zalo')
     OR NULLIF(BTRIM(p_sender_id), '') IS NULL
     OR NULLIF(BTRIM(p_text), '') IS NULL
     OR v_external_message_id IS NULL THEN
    RAISE EXCEPTION 'invalid_inbound_message' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.webhook_event_receipts(platform, external_message_id)
  VALUES (p_platform, v_external_message_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, false, false;
    RETURN;
  END IF;

  INSERT INTO public.conversations(platform, sender_id, sender_name, last_message, updated_at)
  VALUES (p_platform, p_sender_id, NULLIF(BTRIM(p_sender_name), ''), p_text, now())
  ON CONFLICT (platform, sender_id) DO UPDATE
    SET sender_name = COALESCE(EXCLUDED.sender_name, public.conversations.sender_name),
        last_message = EXCLUDED.last_message, updated_at = now()
  RETURNING id, public.conversations.ai_enabled INTO v_conversation_id, v_ai_enabled;

  INSERT INTO public.messages(
    conversation_id, direction, content, sender_type, external_message_id,
    provider_message_id, delivery_status
  ) VALUES (
    v_conversation_id, 'inbound', p_text, 'customer', v_external_message_id,
    v_external_message_id, 'received'
  );

  UPDATE public.conversations SET unread_count = unread_count + 1
  WHERE id = v_conversation_id;
  RETURN QUERY SELECT v_conversation_id, v_ai_enabled, true;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_inbound_message(text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_inbound_message(text, text, text, text, text)
  TO service_role;

DROP POLICY IF EXISTS messages_select_visible_conversation ON public.messages;
CREATE POLICY messages_select_visible_conversation ON public.messages
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = messages.conversation_id
      AND (
        (SELECT private.is_admin())
        OR ((SELECT private.is_active_user())
            AND (c.assigned_to = (SELECT auth.uid()) OR c.assigned_to IS NULL))
      )
  ));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversations'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.messages; END IF;
END $$;
