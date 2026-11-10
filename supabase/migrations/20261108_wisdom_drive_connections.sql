CREATE TABLE IF NOT EXISTS public.wisdom_drive_connections (
    owner_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    refresh_token_ciphertext TEXT NOT NULL,
    refresh_token_iv TEXT NOT NULL,
    refresh_token_tag TEXT NOT NULL,
    root_folder_id TEXT NOT NULL,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.wisdom_drive_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wisdom_drive_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wisdom_drive_connections TO service_role;
