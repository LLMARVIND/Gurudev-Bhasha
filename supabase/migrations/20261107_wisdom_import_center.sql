ALTER TABLE public.wisdom_paragraphs
    ADD COLUMN IF NOT EXISTS page_number INTEGER CHECK (page_number IS NULL OR page_number > 0);

CREATE TABLE IF NOT EXISTS public.wisdom_book_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    book_id UUID NOT NULL UNIQUE REFERENCES public.wisdom_books(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL CHECK (btrim(file_name) <> ''),
    mime_type TEXT NOT NULL CHECK (mime_type IN (
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/jpeg',
        'image/png',
        'image/tiff'
    )),
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 20971520),
    document_type TEXT NOT NULL CHECK (btrim(document_type) <> ''),
    category TEXT NOT NULL DEFAULT 'General',
    description TEXT NOT NULL DEFAULT '',
    source_language TEXT NOT NULL CHECK (btrim(source_language) <> ''),
    usage_permission_confirmed BOOLEAN NOT NULL CHECK (usage_permission_confirmed),
    page_count INTEGER CHECK (page_count IS NULL OR page_count > 0),
    extraction_status TEXT NOT NULL DEFAULT 'ready'
        CHECK (extraction_status IN ('ready', 'ocr_completed')),
    malware_scan_status TEXT NOT NULL DEFAULT 'not_configured'
        CHECK (malware_scan_status IN ('clean', 'not_configured')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wisdom_book_sources_owner_created_idx
    ON public.wisdom_book_sources (owner_id, created_at DESC);

ALTER TABLE public.wisdom_book_sources ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.wisdom_book_sources TO authenticated;

DROP POLICY IF EXISTS "Book owners read source documents" ON public.wisdom_book_sources;
CREATE POLICY "Book owners read source documents"
    ON public.wisdom_book_sources FOR SELECT TO authenticated
    USING (
        owner_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.wisdom_books AS book
            WHERE book.id = book_id AND book.owner_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Book owners attach source documents" ON public.wisdom_book_sources;
CREATE POLICY "Book owners attach source documents"
    ON public.wisdom_book_sources FOR INSERT TO authenticated
    WITH CHECK (
        owner_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM public.wisdom_books AS book
            WHERE book.id = book_id AND book.owner_id = auth.uid()
        )
    );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'wisdom-source-documents',
    'wisdom-source-documents',
    false,
    20971520,
    ARRAY[
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/jpeg',
        'image/png',
        'image/tiff'
    ]
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 20971520,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;

DROP POLICY IF EXISTS "Wisdom owners upload source documents" ON storage.objects;
CREATE POLICY "Wisdom owners upload source documents"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'wisdom-source-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Wisdom owners read source documents" ON storage.objects;
CREATE POLICY "Wisdom owners read source documents"
    ON storage.objects FOR SELECT TO authenticated
    USING (
        bucket_id = 'wisdom-source-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "Wisdom owners remove unattached source documents" ON storage.objects;
CREATE POLICY "Wisdom owners remove unattached source documents"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'wisdom-source-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND NOT EXISTS (
            SELECT 1
            FROM public.wisdom_book_sources AS source
            WHERE source.storage_path = name
              AND source.owner_id = auth.uid()
        )
    );

CREATE OR REPLACE FUNCTION public.create_wisdom_import(
    p_title TEXT,
    p_author TEXT,
    p_source_language TEXT,
    p_target_language TEXT,
    p_document_type TEXT,
    p_category TEXT,
    p_description TEXT,
    p_usage_permission_confirmed BOOLEAN,
    p_storage_path TEXT,
    p_file_name TEXT,
    p_mime_type TEXT,
    p_size_bytes BIGINT,
    p_page_count INTEGER,
    p_extraction_status TEXT,
    p_malware_scan_status TEXT,
    p_sections JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = public, storage, pg_temp
AS $$
DECLARE
    new_book_id UUID;
    new_chapter_id UUID;
    section JSONB;
    paragraph JSONB;
    section_position INTEGER := 0;
    paragraph_position INTEGER;
    imported_paragraph_count INTEGER := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication is required';
    END IF;
    IF btrim(COALESCE(p_title, '')) = ''
        OR btrim(COALESCE(p_source_language, '')) = ''
        OR btrim(COALESCE(p_target_language, '')) = ''
        OR btrim(COALESCE(p_document_type, '')) = '' THEN
        RAISE EXCEPTION 'Book title, source language, target language and document type are required';
    END IF;
    IF p_usage_permission_confirmed IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Confirm that you have permission to use this document before importing it';
    END IF;
    IF p_storage_path NOT LIKE auth.uid()::text || '/%'
        OR p_size_bytes < 1 OR p_size_bytes > 20971520 THEN
        RAISE EXCEPTION 'The source file path or size is invalid';
    END IF;
    IF p_extraction_status NOT IN ('ready', 'ocr_completed')
        OR p_malware_scan_status NOT IN ('clean', 'not_configured') THEN
        RAISE EXCEPTION 'The document processing status is invalid';
    END IF;
    IF jsonb_typeof(p_sections) <> 'array' OR jsonb_array_length(p_sections) < 1 THEN
        RAISE EXCEPTION 'Extract at least one non-empty section before adding the book';
    END IF;
    IF jsonb_array_length(p_sections) > 1000 THEN
        RAISE EXCEPTION 'This import contains too many sections; split the document into smaller files';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM storage.objects AS object
        WHERE object.bucket_id = 'wisdom-source-documents'
          AND object.name = p_storage_path
          AND (storage.foldername(object.name))[1] = auth.uid()::text
    ) THEN
        RAISE EXCEPTION 'The private source document was not uploaded to your account';
    END IF;

    INSERT INTO public.wisdom_books (owner_id, title, author, source_language, target_language)
    VALUES (
        auth.uid(),
        btrim(p_title),
        NULLIF(btrim(COALESCE(p_author, '')), ''),
        btrim(p_source_language),
        btrim(p_target_language)
    )
    RETURNING id INTO new_book_id;

    INSERT INTO public.wisdom_book_sources (
        book_id, owner_id, storage_path, file_name, mime_type, size_bytes,
        document_type, category, description, source_language,
        usage_permission_confirmed, page_count, extraction_status, malware_scan_status
    )
    VALUES (
        new_book_id, auth.uid(), p_storage_path, btrim(p_file_name), p_mime_type, p_size_bytes,
        btrim(p_document_type), COALESCE(NULLIF(btrim(p_category), ''), 'General'),
        COALESCE(btrim(p_description), ''), btrim(p_source_language),
        p_usage_permission_confirmed, p_page_count, p_extraction_status, p_malware_scan_status
    );

    FOR section IN SELECT sections.value FROM jsonb_array_elements(p_sections) AS sections(value) LOOP
        section_position := section_position + 1;
        INSERT INTO public.wisdom_chapters (book_id, title, position)
        VALUES (
            new_book_id,
            COALESCE(NULLIF(btrim(section->>'title'), ''), 'Imported content'),
            section_position
        )
        RETURNING id INTO new_chapter_id;

        paragraph_position := 0;
        FOR paragraph IN
            SELECT paragraphs.value
            FROM jsonb_array_elements(COALESCE(section->'paragraphs', '[]'::jsonb)) AS paragraphs(value)
        LOOP
            IF btrim(COALESCE(paragraph->>'text', '')) <> '' THEN
                paragraph_position := paragraph_position + 1;
                imported_paragraph_count := imported_paragraph_count + 1;
                IF imported_paragraph_count > 10000 THEN
                    RAISE EXCEPTION 'This import contains too many paragraphs; split the document into smaller files';
                END IF;
                INSERT INTO public.wisdom_paragraphs (
                    chapter_id, position, page_number, original_text, final_translation, updated_by
                )
                VALUES (
                    new_chapter_id,
                    paragraph_position,
                    NULLIF(paragraph->>'page_number', '')::INTEGER,
                    paragraph->>'text',
                    '',
                    auth.uid()
                );
            END IF;
        END LOOP;
    END LOOP;

    IF imported_paragraph_count = 0 THEN
        RAISE EXCEPTION 'No readable text was found in the document';
    END IF;
    RETURN new_book_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_wisdom_import(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, BIGINT,
    INTEGER, TEXT, TEXT, JSONB
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wisdom_import(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, BIGINT,
    INTEGER, TEXT, TEXT, JSONB
) TO authenticated;
