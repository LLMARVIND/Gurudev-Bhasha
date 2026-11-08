CREATE TABLE IF NOT EXISTS public.wisdom_books (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    author TEXT,
    source_language TEXT NOT NULL DEFAULT 'English' CHECK (btrim(source_language) <> ''),
    target_language TEXT NOT NULL DEFAULT 'Bengali' CHECK (btrim(target_language) <> ''),
    publication_status TEXT NOT NULL DEFAULT 'draft'
        CHECK (publication_status IN ('draft', 'in_review', 'approved', 'published')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.wisdom_chapters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    book_id UUID NOT NULL REFERENCES public.wisdom_books(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    position INTEGER NOT NULL CHECK (position > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (book_id, position)
);

CREATE TABLE IF NOT EXISTS public.wisdom_paragraphs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chapter_id UUID NOT NULL REFERENCES public.wisdom_chapters(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    original_text TEXT NOT NULL DEFAULT '',
    ai_translation TEXT,
    final_translation TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (chapter_id, position)
);

CREATE TABLE IF NOT EXISTS public.wisdom_paragraph_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    paragraph_id UUID NOT NULL REFERENCES public.wisdom_paragraphs(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    final_translation TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'in_review', 'approved')),
    changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (paragraph_id, version)
);

CREATE INDEX IF NOT EXISTS wisdom_books_owner_updated_idx
    ON public.wisdom_books (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS wisdom_chapters_book_position_idx
    ON public.wisdom_chapters (book_id, position);
CREATE INDEX IF NOT EXISTS wisdom_paragraphs_chapter_position_idx
    ON public.wisdom_paragraphs (chapter_id, position);
CREATE INDEX IF NOT EXISTS wisdom_paragraph_versions_paragraph_version_idx
    ON public.wisdom_paragraph_versions (paragraph_id, version DESC);

ALTER TABLE public.wisdom_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wisdom_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wisdom_paragraphs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wisdom_paragraph_versions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.wisdom_books TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.wisdom_chapters TO authenticated;
GRANT SELECT, INSERT ON public.wisdom_paragraphs TO authenticated;
GRANT UPDATE (final_translation, status) ON public.wisdom_paragraphs TO authenticated;
GRANT SELECT ON public.wisdom_paragraph_versions TO authenticated;

DROP POLICY IF EXISTS "Book owners manage wisdom books" ON public.wisdom_books;
CREATE POLICY "Book owners manage wisdom books"
    ON public.wisdom_books FOR ALL TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Book owners manage wisdom chapters" ON public.wisdom_chapters;
CREATE POLICY "Book owners manage wisdom chapters"
    ON public.wisdom_chapters FOR ALL TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.wisdom_books AS book
            WHERE book.id = book_id AND book.owner_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.wisdom_books AS book
            WHERE book.id = book_id AND book.owner_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Book owners manage wisdom paragraphs" ON public.wisdom_paragraphs;
CREATE POLICY "Book owners manage wisdom paragraphs"
    ON public.wisdom_paragraphs FOR ALL TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.wisdom_chapters AS chapter
            JOIN public.wisdom_books AS book ON book.id = chapter.book_id
            WHERE chapter.id = chapter_id AND book.owner_id = auth.uid()
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.wisdom_chapters AS chapter
            JOIN public.wisdom_books AS book ON book.id = chapter.book_id
            WHERE chapter.id = chapter_id AND book.owner_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Book owners read paragraph versions" ON public.wisdom_paragraph_versions;
CREATE POLICY "Book owners read paragraph versions"
    ON public.wisdom_paragraph_versions FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.wisdom_paragraphs AS paragraph
            JOIN public.wisdom_chapters AS chapter ON chapter.id = paragraph.chapter_id
            JOIN public.wisdom_books AS book ON book.id = chapter.book_id
            WHERE paragraph.id = paragraph_id AND book.owner_id = auth.uid()
        )
    );

CREATE OR REPLACE FUNCTION public.set_wisdom_book_owner_and_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.owner_id := auth.uid();
        NEW.publication_status := 'draft';
    ELSE
        IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
            RAISE EXCEPTION 'Book ownership cannot be changed';
        END IF;
        IF NEW.publication_status IN ('approved', 'published') THEN
            RAISE EXCEPTION 'A human reviewer must approve a book before publication';
        END IF;
        NEW.updated_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_wisdom_book_owner_and_timestamp_trigger ON public.wisdom_books;
CREATE TRIGGER set_wisdom_book_owner_and_timestamp_trigger
    BEFORE INSERT OR UPDATE ON public.wisdom_books
    FOR EACH ROW EXECUTE FUNCTION public.set_wisdom_book_owner_and_timestamp();
REVOKE ALL ON FUNCTION public.set_wisdom_book_owner_and_timestamp() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_wisdom_chapter_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_wisdom_chapter_timestamp_trigger ON public.wisdom_chapters;
CREATE TRIGGER set_wisdom_chapter_timestamp_trigger
    BEFORE UPDATE ON public.wisdom_chapters
    FOR EACH ROW EXECUTE FUNCTION public.set_wisdom_chapter_timestamp();
REVOKE ALL ON FUNCTION public.set_wisdom_chapter_timestamp() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prepare_wisdom_paragraph()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.version := 1;
        NEW.status := 'draft';
        NEW.updated_by := auth.uid();
        NEW.updated_at := now();
    ELSE
        IF NEW.chapter_id IS DISTINCT FROM OLD.chapter_id
            OR NEW.position IS DISTINCT FROM OLD.position
            OR NEW.original_text IS DISTINCT FROM OLD.original_text
            OR NEW.ai_translation IS DISTINCT FROM OLD.ai_translation THEN
            RAISE EXCEPTION 'Original text and AI draft are immutable';
        END IF;
        IF NEW.status = 'approved' THEN
            RAISE EXCEPTION 'A human reviewer must approve a translation';
        END IF;
        IF NEW.final_translation IS DISTINCT FROM OLD.final_translation
            OR NEW.status IS DISTINCT FROM OLD.status THEN
            NEW.version := OLD.version + 1;
            NEW.updated_by := auth.uid();
            NEW.updated_at := now();
        ELSE
            NEW.version := OLD.version;
            NEW.updated_by := OLD.updated_by;
            NEW.updated_at := OLD.updated_at;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prepare_wisdom_paragraph_trigger ON public.wisdom_paragraphs;
CREATE TRIGGER prepare_wisdom_paragraph_trigger
    BEFORE INSERT OR UPDATE ON public.wisdom_paragraphs
    FOR EACH ROW EXECUTE FUNCTION public.prepare_wisdom_paragraph();
REVOKE ALL ON FUNCTION public.prepare_wisdom_paragraph() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_wisdom_paragraph_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.version IS DISTINCT FROM OLD.version THEN
        INSERT INTO public.wisdom_paragraph_versions
            (paragraph_id, version, final_translation, status, changed_by)
        VALUES (NEW.id, NEW.version, NEW.final_translation, NEW.status, NEW.updated_by);
        UPDATE public.wisdom_books AS book
        SET updated_at = now()
        FROM public.wisdom_chapters AS chapter
        WHERE chapter.id = NEW.chapter_id
          AND book.id = chapter.book_id;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_wisdom_paragraph_version() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS record_wisdom_paragraph_version_trigger ON public.wisdom_paragraphs;
CREATE TRIGGER record_wisdom_paragraph_version_trigger
    AFTER INSERT OR UPDATE ON public.wisdom_paragraphs
    FOR EACH ROW EXECUTE FUNCTION public.record_wisdom_paragraph_version();

CREATE OR REPLACE FUNCTION public.create_wisdom_book(
    p_title TEXT,
    p_author TEXT,
    p_source_language TEXT,
    p_target_language TEXT,
    p_chapter_title TEXT,
    p_original_text TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    new_book_id UUID;
    new_chapter_id UUID;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication is required';
    END IF;
    IF btrim(COALESCE(p_title, '')) = '' OR btrim(COALESCE(p_chapter_title, '')) = '' THEN
        RAISE EXCEPTION 'Book and chapter titles are required';
    END IF;
    IF btrim(COALESCE(p_source_language, '')) = '' OR btrim(COALESCE(p_target_language, '')) = '' THEN
        RAISE EXCEPTION 'Source and target languages are required';
    END IF;

    INSERT INTO public.wisdom_books (owner_id, title, author, source_language, target_language)
    VALUES (auth.uid(), btrim(p_title), NULLIF(btrim(COALESCE(p_author, '')), ''),
        btrim(p_source_language), btrim(p_target_language))
    RETURNING id INTO new_book_id;

    INSERT INTO public.wisdom_chapters (book_id, title, position)
    VALUES (new_book_id, btrim(p_chapter_title), 1)
    RETURNING id INTO new_chapter_id;

    IF btrim(COALESCE(p_original_text, '')) <> '' THEN
        INSERT INTO public.wisdom_paragraphs
            (chapter_id, position, original_text, final_translation, updated_by)
        VALUES (new_chapter_id, 1, p_original_text, '', auth.uid());
    END IF;

    RETURN new_book_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_wisdom_book(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wisdom_book(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
