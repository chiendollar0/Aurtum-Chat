-- Service-role-only storage for rotating Zalo OA tokens.
CREATE TABLE IF NOT EXISTS public.zalo_tokens (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.zalo_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zalo_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zalo_tokens TO service_role;
