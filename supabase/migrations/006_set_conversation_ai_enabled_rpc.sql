-- Allow agents to toggle AI only on conversations they are allowed to handle.
-- Keep the table-wide UPDATE policy admin-only; expose this narrow operation via RPC.

CREATE OR REPLACE FUNCTION public.set_conversation_ai_enabled(
  p_conversation_id uuid,
  p_enabled boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_updated_id uuid;
BEGIN
  IF NOT private.is_active_user() THEN
    RAISE EXCEPTION 'account_inactive' USING ERRCODE = '42501';
  END IF;

  UPDATE public.conversations
  SET ai_enabled = p_enabled
  WHERE id = p_conversation_id
    AND (
      private.is_admin()
      OR assigned_to = (SELECT auth.uid())
      OR assigned_to IS NULL
    )
  RETURNING id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    RAISE EXCEPTION 'conversation_unavailable' USING ERRCODE = '42501';
  END IF;

  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_conversation_ai_enabled(uuid, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_conversation_ai_enabled(uuid, boolean)
  TO authenticated;
