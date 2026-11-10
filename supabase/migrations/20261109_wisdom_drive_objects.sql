CREATE TABLE IF NOT EXISTS public.wisdom_drive_objects (
    owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    object_type TEXT NOT NULL CHECK (object_type IN (
        'library_root',
        'import_source',
        'import_record',
        'book_folder',
        'source_shortcut',
        'book',
        'library_index'
    )),
    logical_id TEXT NOT NULL,
    drive_file_id TEXT NOT NULL,
    drive_folder_id TEXT,
    connection_status TEXT CHECK (connection_status IN ('connected', 'disconnected')),
    connected_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, object_type, logical_id),
    UNIQUE (owner_id, drive_file_id)
);

ALTER TABLE public.wisdom_drive_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wisdom_drive_objects FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.wisdom_drive_objects TO authenticated;

CREATE POLICY "Users can read their own Google Drive mappings"
    ON public.wisdom_drive_objects FOR SELECT
    TO authenticated
    USING (owner_id = (SELECT auth.uid()));

CREATE POLICY "Users can create their own Google Drive mappings"
    ON public.wisdom_drive_objects FOR INSERT
    TO authenticated
    WITH CHECK (owner_id = (SELECT auth.uid()));

CREATE POLICY "Users can update their own Google Drive mappings"
    ON public.wisdom_drive_objects FOR UPDATE
    TO authenticated
    USING (owner_id = (SELECT auth.uid()))
    WITH CHECK (owner_id = (SELECT auth.uid()));
