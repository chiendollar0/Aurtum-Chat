-- ============================================================
-- Aurtum Chat (Powered by Pyincc) — Supabase Database Schema
-- Chạy trong Supabase Dashboard -> SQL Editor -> Run
-- ============================================================

-- 1. BẢNG HỘI THOẠI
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

-- 2. BẢNG TIN NHẮN
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
    content TEXT NOT NULL,
    sender_type TEXT NOT NULL DEFAULT 'customer' CHECK (sender_type IN ('customer', 'ai', 'agent')),
    external_message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. INDEX TĂNG TỐC TRUY VẤN
CREATE INDEX IF NOT EXISTS idx_messages_conv_created
    ON public.messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_updated
    ON public.conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_platform
    ON public.conversations(platform, updated_at DESC);

-- 4. BẬT REALTIME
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
END $$;

-- 5. BẬT ROW LEVEL SECURITY (RLS)
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Policy Production: Chỉ tài khoản đã đăng nhập (Supabase Auth) mới đọc/ghi được
-- Edge Functions dùng SUPABASE_SERVICE_ROLE_KEY nên tự động bypass RLS an toàn.
DROP POLICY IF EXISTS "auth read conversations" ON public.conversations;
CREATE POLICY "auth read conversations"
    ON public.conversations FOR SELECT
    TO authenticated
    USING (true);

DROP POLICY IF EXISTS "auth update conversations" ON public.conversations;
CREATE POLICY "auth update conversations"
    ON public.conversations FOR UPDATE
    TO authenticated
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS "auth insert conversations" ON public.conversations;
CREATE POLICY "auth insert conversations"
    ON public.conversations FOR INSERT
    TO authenticated
    WITH CHECK (true);

DROP POLICY IF EXISTS "auth read messages" ON public.messages;
CREATE POLICY "auth read messages"
    ON public.messages FOR SELECT
    TO authenticated
    USING (true);

DROP POLICY IF EXISTS "auth insert messages" ON public.messages;
CREATE POLICY "auth insert messages"
    ON public.messages FOR INSERT
    TO authenticated
    WITH CHECK (true);
