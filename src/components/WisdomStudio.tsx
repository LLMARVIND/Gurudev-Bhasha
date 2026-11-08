import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, Clock3, FileText, History, Library,
  LogOut, Plus, Save, Search, Send, Sparkles, X,
} from 'lucide-react';
import { supabase } from '../supabase';
import WisdomImportCenter from './WisdomImportCenter';

interface WisdomBook {
  id: string;
  title: string;
  author: string | null;
  source_language: string;
  target_language: string;
  publication_status: 'draft' | 'in_review' | 'approved' | 'published';
  updated_at: string;
}

interface WisdomChapter {
  id: string;
  title: string;
  position: number;
}

interface WisdomParagraph {
  id: string;
  chapter_id: string;
  position: number;
  page_number: number | null;
  original_text: string;
  ai_translation: string | null;
  final_translation: string;
  status: 'draft' | 'in_review' | 'approved';
  version: number;
  updated_at: string;
}

interface WisdomVersion {
  id: string;
  version: number;
  final_translation: string;
  status: WisdomParagraph['status'];
  created_at: string;
}

interface WisdomStudioProps {
  session: Session;
  bookId?: string;
}

const studioPath = '/wisdom-studio';

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value));
}

export default function WisdomStudio({ session, bookId }: WisdomStudioProps) {
  const isLibrary = window.location.pathname === `${studioPath}/library`;
  const [books, setBooks] = useState<WisdomBook[]>([]);
  const [chapters, setChapters] = useState<WisdomChapter[]>([]);
  const [paragraphs, setParagraphs] = useState<WisdomParagraph[]>([]);
  const [versions, setVersions] = useState<WisdomVersion[]>([]);
  const [book, setBook] = useState<WisdomBook | null>(null);
  const [activeChapterId, setActiveChapterId] = useState('');
  const [activeParagraphId, setActiveParagraphId] = useState('');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [showBookForm, setShowBookForm] = useState(false);
  const [entryForm, setEntryForm] = useState<'chapter' | 'paragraph' | null>(null);
  const [bookTitle, setBookTitle] = useState('');
  const [bookAuthor, setBookAuthor] = useState('');
  const [sourceLanguage, setSourceLanguage] = useState('English');
  const [targetLanguage, setTargetLanguage] = useState('Bengali');
  const [chapterTitle, setChapterTitle] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryText, setEntryText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const activeParagraph = paragraphs.find((paragraph) => paragraph.id === activeParagraphId) ?? null;
  const activeChapter = chapters.find((chapter) => chapter.id === activeChapterId)
    ?? chapters.find((chapter) => chapter.id === activeParagraph?.chapter_id)
    ?? null;
  const visibleBooks = useMemo(() => {
    const query = search.trim().toLowerCase();
    return books.filter((item) => !query || `${item.title} ${item.author ?? ''}`.toLowerCase().includes(query));
  }, [books, search]);

  const loadBooks = async () => {
    const { data, error: queryError } = await supabase
      .from('wisdom_books')
      .select('id, title, author, source_language, target_language, publication_status, updated_at')
      .order('updated_at', { ascending: false });
    if (queryError) throw queryError;
    setBooks((data ?? []) as WisdomBook[]);
  };

  const loadWorkspace = async (targetBookId: string) => {
    const { data: bookData, error: bookError } = await supabase
      .from('wisdom_books')
      .select('id, title, author, source_language, target_language, publication_status, updated_at')
      .eq('id', targetBookId)
      .single();
    if (bookError) throw bookError;
    const workspaceBook = bookData as WisdomBook;
    const { data: chapterData, error: chapterError } = await supabase
      .from('wisdom_chapters')
      .select('id, title, position')
      .eq('book_id', targetBookId)
      .order('position');
    if (chapterError) throw chapterError;
    const workspaceChapters = (chapterData ?? []) as WisdomChapter[];
    const { data: paragraphData, error: paragraphError } = workspaceChapters.length
      ? await supabase.from('wisdom_paragraphs')
        .select('id, chapter_id, position, page_number, original_text, ai_translation, final_translation, status, version, updated_at')
        .in('chapter_id', workspaceChapters.map((chapter) => chapter.id))
        .order('chapter_id')
        .order('position')
        : { data: [], error: null };
    if (paragraphError) throw paragraphError;
    const workspaceParagraphs = (paragraphData ?? []) as WisdomParagraph[];
    setBook(workspaceBook);
    setChapters(workspaceChapters);
    setParagraphs(workspaceParagraphs);
    const selectedParagraph = workspaceParagraphs.find((item) => item.id === activeParagraphId)
      ?? workspaceParagraphs[0];
    setActiveParagraphId(selectedParagraph?.id ?? '');
    setActiveChapterId(selectedParagraph?.chapter_id ?? workspaceChapters[0]?.id ?? '');
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        if (bookId) await loadWorkspace(bookId);
        else await loadBooks();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load your studio data.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [bookId]);

  useEffect(() => {
    setDraft(activeParagraph?.final_translation ?? '');
    setVersions([]);
    if (!activeParagraph) return;
    let active = true;
    void supabase.from('wisdom_paragraph_versions')
      .select('id, version, final_translation, status, created_at')
      .eq('paragraph_id', activeParagraph.id)
      .order('version', { ascending: false })
      .limit(8)
      .then(({ data, error: versionError }) => {
        if (!active) return;
        if (versionError) setError(versionError.message);
        else setVersions((data ?? []) as WisdomVersion[]);
      });
    return () => { active = false; };
  }, [activeParagraph?.id, activeParagraph?.version]);

  const createBook = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { data, error: createError } = await supabase.rpc('create_wisdom_book', {
        p_title: bookTitle.trim(),
        p_author: bookAuthor.trim() || null,
        p_source_language: sourceLanguage.trim(),
        p_target_language: targetLanguage.trim(),
        p_chapter_title: chapterTitle.trim(),
        p_original_text: originalText.trim(),
      });
      if (createError) throw createError;
      if (typeof data !== 'string') throw new Error('The database did not return the new book ID.');
      window.location.assign(`${studioPath}/books/${data}`);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to create the book.');
    } finally {
      setSaving(false);
    }
  };

  const saveParagraph = async (status: WisdomParagraph['status']) => {
    if (!activeParagraph) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { data, error: updateError } = await supabase
        .from('wisdom_paragraphs')
        .update({ final_translation: draft, status })
        .eq('id', activeParagraph.id)
        .eq('version', activeParagraph.version)
        .select('id, chapter_id, position, page_number, original_text, ai_translation, final_translation, status, version, updated_at')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!data) {
        setError('Another editor saved a newer version. Reload this paragraph before saving your changes.');
        return;
      }
      const saved = data as WisdomParagraph;
      setParagraphs((current) => current.map((item) => item.id === saved.id ? saved : item));
      setDraft(saved.final_translation);
      setNotice(status === 'in_review' ? 'Saved and sent for human review.' : 'Your changes are saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save this version.');
    } finally {
      setSaving(false);
    }
  };

  const addChapter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!book) return;
    setSaving(true);
    setError('');
    try {
      const { data, error: insertError } = await supabase.from('wisdom_chapters')
        .insert({ book_id: book.id, title: entryTitle.trim(), position: chapters.length + 1 })
        .select('id, title, position').single();
      if (insertError) throw insertError;
      const newChapter = data as WisdomChapter;
      setChapters((current) => [...current, newChapter]);
      setActiveChapterId(newChapter.id);
      setActiveParagraphId('');
      setEntryTitle('');
      setEntryForm(null);
      setNotice('Chapter added.');
    } catch (insertError) {
      setError(insertError instanceof Error ? insertError.message : 'Unable to add the chapter.');
    } finally {
      setSaving(false);
    }
  };

  const addParagraph = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!book || !activeChapter) return;
    setSaving(true);
    setError('');
    try {
      const chapterParagraphs = paragraphs.filter((paragraph) => paragraph.chapter_id === activeChapter.id);
      const { data, error: insertError } = await supabase.from('wisdom_paragraphs')
        .insert({
          chapter_id: activeChapter.id,
          position: chapterParagraphs.length + 1,
          page_number: null,
          original_text: entryText.trim(),
          final_translation: '',
          status: 'draft',
          updated_by: session.user.id,
        })
        .select('id, chapter_id, position, page_number, original_text, ai_translation, final_translation, status, version, updated_at')
        .single();
      if (insertError) throw insertError;
      const newParagraph = data as WisdomParagraph;
      setParagraphs((current) => [...current, newParagraph]);
      setActiveChapterId(newParagraph.chapter_id);
      setActiveParagraphId(newParagraph.id);
      setEntryText('');
      setEntryForm(null);
      setNotice('Paragraph added. Your original text is preserved.');
    } catch (insertError) {
      setError(insertError instanceof Error ? insertError.message : 'Unable to add the paragraph.');
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    setError('');
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      window.location.assign('/');
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Unable to sign out.');
      setSigningOut(false);
    }
  };

  const header = (
    <header className="sticky top-0 z-20 border-b border-[#e7e1d5] bg-[#f7f4ec]/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-7">
        <a href={studioPath} className="flex items-center gap-3" aria-label="AOL Wisdom Studio home">
          <span className="grid size-10 place-items-center rounded-full bg-[#183d32] text-[#c6a15b]"><BookOpen size={20} /></span>
          <span className="leading-tight"><span className="block font-serif text-base font-semibold text-[#183d32]">AOL Wisdom Studio</span><span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-[#788078] sm:block">Preserve the wisdom. Connect the world.</span></span>
        </a>
        <nav className="flex items-center gap-1 sm:gap-2" aria-label="Studio navigation">
          <a href={studioPath} aria-current={!bookId && !isLibrary ? 'page' : undefined} className="hidden min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-[#51645a] hover:bg-[#ece8dd] sm:inline-flex"><BookOpen size={16} />Overview</a>
          <a href={`${studioPath}/library`} aria-current={isLibrary ? 'page' : undefined} className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-[#51645a] hover:bg-[#ece8dd]"><Library size={16} /><span className="hidden sm:inline">My library</span></a>
          <button type="button" onClick={signOut} disabled={signingOut} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#d9d2c4] px-3 text-sm font-medium text-[#526258] hover:bg-white disabled:opacity-60"><LogOut size={15} /><span className="hidden sm:inline">{signingOut ? 'Signing out…' : 'Sign out'}</span></button>
        </nav>
      </div>
    </header>
  );

  if (loading) {
    return <main className="min-h-screen bg-[#f5f0e6] text-center text-[#183d32]">{header}<p className="py-24 text-sm">Opening your publishing studio…</p></main>;
  }

  if (bookId && book) {
    return (
      <main className="min-h-screen bg-[#f5f0e6] text-[#252b29]">
        {header}
        <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-7">
          <a href={`${studioPath}/library`} className="inline-flex items-center gap-2 text-sm font-semibold text-[#587066] hover:text-[#183d32]"><ArrowLeft size={16} />Back to library</a>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-b border-[#ddd6c9] pb-5">
            <div><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#9a7941]">Book workspace</p><h1 className="mt-1 font-serif text-2xl text-[#183d32] sm:text-3xl">{book.title}</h1><p className="mt-1 text-sm text-[#68746d]">{book.author || 'Author not added'} · {book.source_language} → {book.target_language}</p></div>
            <div className="flex gap-2">
              <button type="button" onClick={() => { setEntryTitle(''); setEntryForm('chapter'); }} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#cfc6b4] bg-white px-3 text-sm font-semibold text-[#405a4f] hover:bg-[#fbfaf6]"><Plus size={16} />Chapter</button>
              <button type="button" disabled={!activeChapter} onClick={() => { setEntryText(''); setEntryForm('paragraph'); }} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#183d32] px-3 text-sm font-semibold text-white hover:bg-[#244e41] disabled:cursor-not-allowed disabled:opacity-50"><Plus size={16} />Paragraph</button>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {chapters.map((chapter) => <button key={chapter.id} type="button" onClick={() => { setActiveChapterId(chapter.id); setActiveParagraphId(paragraphs.find((item) => item.chapter_id === chapter.id)?.id ?? ''); }} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${chapter.id === activeChapter?.id ? 'bg-[#183d32] text-white' : 'border border-[#ddd6c9] bg-white text-[#526258]'}`}>{chapter.title}</button>)}
              {!chapters.length && <span className="text-sm text-[#7b8178]">Add a chapter to begin mapping your book.</span>}
            </div>
            {activeParagraph && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#68746d]"><Clock3 size={14} />Version {activeParagraph.version} · {activeParagraph.status.replace('_', ' ')}</span>}
          </div>

          {activeParagraph ? (
            <div className="mt-5 grid gap-4 xl:grid-cols-3">
              <section className="min-h-[460px] rounded-lg border border-[#e1dbcf] bg-[#fbfaf6]">
                <PanelHeading icon={<FileText size={17} />} title="Original book" caption={`${book.source_language} · preserved source`} />
                <div className="border-b border-[#ebe6dc] px-4 py-3">
                  <label htmlFor="paragraph-picker" className="sr-only">Choose paragraph</label>
                  <select id="paragraph-picker" value={activeParagraphId} onChange={(event) => { setActiveParagraphId(event.target.value); setActiveChapterId(paragraphs.find((item) => item.id === event.target.value)?.chapter_id ?? activeChapterId); }} className="w-full rounded-md border border-[#e3ddd2] bg-white px-3 py-2 text-sm text-[#40534a]">
                    {chapters.map((chapter) => <optgroup key={chapter.id} label={chapter.title}>
                      {paragraphs.filter((item) => item.chapter_id === chapter.id).map((item) => <option key={item.id} value={item.id}>Paragraph {String(item.position).padStart(3, '0')}</option>)}
                    </optgroup>)}
                  </select>
                </div>
                <div className="p-5 sm:p-6"><p className="mb-4 text-[10px] font-bold uppercase tracking-[0.16em] text-[#9a7941]">{activeChapter?.title} · Paragraph {String(activeParagraph?.position ?? '').padStart(3, '0')}{activeParagraph?.page_number ? ` · Source page ${activeParagraph.page_number}` : ''}</p><p className="whitespace-pre-wrap font-serif text-lg leading-8 text-[#303d36]">{activeParagraph?.original_text}</p></div>
              </section>

              <section className="min-h-[460px] rounded-lg border border-[#e1dbcf] bg-[#fbfaf6]">
                <PanelHeading icon={<Sparkles size={17} />} title="AI translation" caption={`${book.target_language} · separate draft`} />
                {activeParagraph?.ai_translation ? <div className="whitespace-pre-wrap p-5 font-serif text-lg leading-8 text-[#303d36] sm:p-6">{activeParagraph.ai_translation}</div> : <div className="flex min-h-[350px] flex-col items-center justify-center px-8 text-center"><span className="grid size-12 place-items-center rounded-full bg-[#efe9dc] text-[#9a7941]"><Sparkles size={20} /></span><p className="mt-4 font-semibold text-[#435a4e]">Translation engine not connected</p><p className="mt-2 max-w-xs text-sm leading-6 text-[#778078]">No AI translation is available for this paragraph yet. Your original text remains untouched.</p></div>}
                {activeParagraph?.ai_translation && <button type="button" onClick={() => setDraft(activeParagraph.ai_translation ?? '')} className="mx-5 mb-5 inline-flex min-h-10 items-center gap-2 rounded-md border border-[#cfc6b4] bg-white px-3 text-sm font-semibold text-[#405a4f] hover:bg-[#f7f4ec]"><Check size={15} />Use AI draft as starting point</button>}
              </section>

              <section className="min-h-[460px] rounded-lg border border-[#d8d0c0] bg-white">
                <PanelHeading icon={<BookOpen size={17} />} title="Human edit" caption="Your version · review before publication" />
                <textarea aria-label="Final translation" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write or edit the final translation here…" className="min-h-[285px] w-full resize-y border-0 bg-transparent p-5 font-serif text-lg leading-8 text-[#303d36] outline-none placeholder:font-sans placeholder:text-sm placeholder:text-[#a0a49c] sm:p-6" />
                <div className="border-t border-[#eee9e0] px-4 py-4">
                  <p className="mb-3 text-xs leading-5 text-[#747d75]">Your edits are saved as a new version. Human review is required before publication.</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void saveParagraph('draft')} disabled={saving} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#d8d0c0] px-3 text-sm font-semibold text-[#405a4f] hover:bg-[#f8f6f0] disabled:opacity-60"><Save size={15} />{saving ? 'Saving…' : 'Save draft'}</button>
                    <button type="button" onClick={() => void saveParagraph('in_review')} disabled={saving || !draft.trim()} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#183d32] px-3 text-sm font-semibold text-white hover:bg-[#244e41] disabled:opacity-50"><Send size={15} />Request review</button>
                  </div>
                </div>
                <details className="border-t border-[#eee9e0] px-4 py-3">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-semibold text-[#64736a]"><History size={15} />Version history</summary>
                  <div className="mt-3 space-y-3">
                    {versions.map((version) => <div key={version.id} className="border-l-2 border-[#d4c396] pl-3"><p className="text-xs font-semibold text-[#405a4f]">Version {version.version} · {version.status.replace('_', ' ')} · {formatDate(version.created_at)}</p><p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs leading-5 text-[#788078]">{version.final_translation || 'Empty draft'}</p></div>)}
                    {!versions.length && <p className="text-xs text-[#788078]">No saved versions yet.</p>}
                  </div>
                </details>
              </section>
            </div>
          ) : <section className="mt-6 grid min-h-[350px] place-items-center rounded-lg border border-dashed border-[#d7cebd] bg-[#fbfaf6] px-6 text-center"><div><FileText className="mx-auto text-[#9a7941]" size={30} /><h2 className="mt-4 font-serif text-2xl text-[#183d32]">{chapters.length ? 'Add your first paragraph' : 'Start with a chapter'}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#738078]">Keep the original passage separate from the AI draft and your final human-edited translation.</p><button type="button" onClick={() => { setEntryTitle(''); setEntryForm(chapters.length ? 'paragraph' : 'chapter'); }} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-md bg-[#183d32] px-4 text-sm font-semibold text-white"><Plus size={16} />{chapters.length ? 'Add paragraph' : 'Add chapter'}</button></div></section>}
          {notice && <p role="status" className="mt-4 rounded-md border border-[#cadbc9] bg-[#edf4eb] px-4 py-3 text-sm text-[#315844]">{notice}</p>}
          {error && <ErrorBanner message={error} />}
          {entryForm && <Dialog title={entryForm === 'chapter' ? 'Add a chapter' : 'Add an original paragraph'} onClose={() => setEntryForm(null)}>
            <form onSubmit={entryForm === 'chapter' ? addChapter : addParagraph} className="space-y-4">
              {entryForm === 'chapter' ? <label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Chapter title<input required maxLength={160} value={entryTitle} onChange={(event) => setEntryTitle(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label> : <label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Original text<textarea required maxLength={20000} rows={7} value={entryText} onChange={(event) => setEntryText(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5 font-serif leading-7" /></label>}
              <button type="submit" disabled={saving} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#183d32] px-4 text-sm font-semibold text-white disabled:opacity-60"><Plus size={15} />{saving ? 'Adding…' : entryForm === 'chapter' ? 'Add chapter' : 'Add paragraph'}</button>
            </form>
          </Dialog>}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f5f0e6] text-[#252b29]">
      {header}
      <div className="mx-auto max-w-[1320px] px-4 py-8 sm:px-7 sm:py-12">
        {bookId && error && <ErrorBanner message={error} />}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#9a7941]">Your editorial workspace</p><h1 className="mt-2 font-serif text-3xl leading-tight text-[#183d32] sm:text-4xl">{isLibrary ? 'Your book library' : `Welcome back${session.user.user_metadata?.full_name ? `, ${session.user.user_metadata.full_name}` : ''}`}</h1><p className="mt-3 max-w-xl text-sm leading-6 text-[#68746d]">{isLibrary ? 'Every book, chapter and translation project in one considered space.' : 'Every language deserves the wisdom. Continue your translation and publishing journey.'}</p></div>
          <button type="button" onClick={() => { setShowBookForm(true); setError(''); }} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-[#183d32] px-4 text-sm font-semibold text-white transition hover:bg-[#244e41]"><Plus size={17} />Create a book</button>
        </div>

        {!isLibrary && <section className="mt-8 grid gap-4 lg:grid-cols-[1.4fr_0.6fr]">
          <div className="relative overflow-hidden rounded-lg bg-[#183d32] px-6 py-7 text-[#f5f0e6] sm:px-9 sm:py-10">
            <div className="relative z-10 max-w-xl"><span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#d9bb7a]"><Sparkles size={14} />AOL Wisdom Studio</span><h2 className="mt-5 max-w-lg font-serif text-3xl leading-tight sm:text-4xl">Every Language Deserves the Wisdom.</h2><p className="mt-3 max-w-md text-sm leading-6 text-[#d0d8ce]">Translate with care. Preserve meaning. Publish with people at the heart of every decision.</p><a href={`${studioPath}/library`} className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-md bg-[#c6a15b] px-4 text-sm font-semibold text-[#183d32] hover:bg-[#d4b674]">Open my library <ArrowRight size={16} /></a></div>
            <div aria-hidden="true" className="absolute -right-10 -top-20 size-72 rounded-full border border-white/10" /><div aria-hidden="true" className="absolute -right-2 -top-12 size-56 rounded-full border border-[#c6a15b]/30" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <StatCard label="My books" value={String(books.length).padStart(2, '0')} detail="Personal translation projects" icon={<Library size={18} />} />
            <div className="rounded-lg border border-[#e1dbcf] bg-[#fbfaf6] p-5"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9a7941]">Editorial principle</p><p className="mt-3 font-serif text-lg leading-7 text-[#31443a]">AI can assist the work. People approve the meaning.</p><p className="mt-2 text-xs leading-5 text-[#7a8179]">Original text, machine draft and human edits stay separate.</p></div>
          </div>
        </section>}

        {isLibrary && <WisdomImportCenter session={session} onBookAdded={loadBooks} />}

        <section className="mt-9">
          <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9a7941]">{isLibrary ? 'All projects' : 'Pick up where you left off'}</p><h2 className="mt-1 font-serif text-2xl text-[#183d32]">{isLibrary ? 'Book library' : 'Recent books'}</h2></div><div className="flex items-center gap-3">{(isLibrary || books.length > 3) && <label className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#899187]" size={16} /><span className="sr-only">Search books</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search books" className="min-h-10 w-48 rounded-md border border-[#ddd6c9] bg-[#fbfaf6] pl-9 pr-3 text-sm outline-none focus:border-[#9a7941]" /></label>}{!isLibrary && books.length > 0 && <a href={`${studioPath}/library`} className="text-sm font-semibold text-[#52685b] hover:text-[#183d32]">View all <ArrowRight className="inline" size={15} /></a>}</div></div>
          {error && !bookId && <ErrorBanner message={error} />}
          {visibleBooks.length ? <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{(isLibrary ? visibleBooks : visibleBooks.slice(0, 3)).map((item) => <BookCard key={item.id} book={item} />)}</div> : <div className="mt-5 rounded-lg border border-dashed border-[#d7cebd] bg-[#fbfaf6] px-6 py-12 text-center"><BookOpen className="mx-auto text-[#9a7941]" size={30} /><h3 className="mt-4 font-serif text-xl text-[#183d32]">{search ? 'No matching books' : 'Your library is ready'}</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#778078]">{search ? 'Try another title or author.' : 'Create your first book to start working with original passages and human-reviewed translations.'}</p>{!search && <button type="button" onClick={() => setShowBookForm(true)} className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-md border border-[#cfc6b4] bg-white px-4 text-sm font-semibold text-[#405a4f] hover:bg-[#f8f6f0]"><Plus size={16} />Create a book</button>}</div>}
        </section>
        {!isLibrary && <section className="mt-9 rounded-lg border border-[#e1dbcf] bg-[#fbfaf6] px-5 py-5 sm:px-7"><div className="flex items-start gap-4"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#efe9dc] text-[#92713b]"><Clock3 size={18} /></span><div><h2 className="font-semibold text-[#31443a]">Built for thoughtful publishing</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-[#778078]">Translation memory, team reviews, the AoL glossary and publication exports are planned next. Approved human work will remain separate from any future training dataset.</p></div></div></section>}
      </div>
      {showBookForm && <Dialog title="Create a translation project" onClose={() => setShowBookForm(false)}>
        <form onSubmit={createBook} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2"><label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Book title<input required maxLength={180} value={bookTitle} onChange={(event) => setBookTitle(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label><label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Author (optional)<input maxLength={180} value={bookAuthor} onChange={(event) => setBookAuthor(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label></div>
          <div className="grid gap-4 sm:grid-cols-2"><label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Original language<input required maxLength={50} value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label><label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Translation language<input required maxLength={50} value={targetLanguage} onChange={(event) => setTargetLanguage(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label></div>
          <label className="block space-y-1.5 text-sm font-medium text-[#46584e]">First chapter<input required maxLength={160} value={chapterTitle} onChange={(event) => setChapterTitle(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5" /></label>
          <label className="block space-y-1.5 text-sm font-medium text-[#46584e]">Original passage <span className="font-normal text-[#7b8178]">(optional)</span><textarea maxLength={20000} rows={4} value={originalText} onChange={(event) => setOriginalText(event.target.value)} className="w-full rounded-md border border-[#d9d2c4] bg-white px-3 py-2.5 font-serif leading-7" /></label>
          <p className="text-xs leading-5 text-[#778078]">The original passage is stored separately and cannot be changed in the editing workspace.</p>
          <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-[#183d32] px-4 text-sm font-semibold text-white disabled:opacity-60"><Plus size={16} />{saving ? 'Creating…' : 'Create and open workspace'}</button>
        </form>
      </Dialog>}
    </main>
  );
}

function PanelHeading({ icon, title, caption }: { icon: ReactNode; title: string; caption: string }) {
  return <div className="border-b border-[#ebe6dc] px-4 py-4"><div className="flex items-center gap-2 text-sm font-bold text-[#31483c]">{icon}{title}</div><p className="mt-1 pl-6 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#899187]">{caption}</p></div>;
}

function StatCard({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: ReactNode }) {
  return <div className="rounded-lg border border-[#e1dbcf] bg-[#fbfaf6] p-5"><div className="flex items-center justify-between text-[#9a7941]"><p className="text-[10px] font-bold uppercase tracking-[0.16em]">{label}</p>{icon}</div><p className="mt-3 font-serif text-3xl text-[#183d32]">{value}</p><p className="mt-1 text-xs text-[#7a8179]">{detail}</p></div>;
}

function BookCard({ book }: { book: WisdomBook }) {
  const statusLabel = book.publication_status.replace('_', ' ');
  return <a href={`${studioPath}/books/${book.id}`} className="group flex min-h-48 flex-col rounded-lg border border-[#e1dbcf] bg-[#fbfaf6] p-5 transition hover:-translate-y-0.5 hover:border-[#c6a15b] hover:shadow-[0_8px_24px_rgba(54,58,47,0.07)]"><div className="flex items-start justify-between gap-3"><span className="grid size-11 place-items-center rounded-md bg-[#e8ecdf] text-[#375848]"><BookOpen size={20} /></span><span className="rounded-full bg-[#f0ecdf] px-2.5 py-1 text-[10px] font-bold capitalize text-[#77623a]">{statusLabel}</span></div><h3 className="mt-5 font-serif text-xl text-[#183d32] group-hover:text-[#536d48]">{book.title}</h3><p className="mt-1 text-sm text-[#748078]">{book.author || 'Author not added'}</p><div className="mt-auto flex items-center justify-between pt-5 text-xs text-[#8a8e84]"><span>{book.source_language} → {book.target_language}</span><span>Edited {formatDate(book.updated_at)}</span></div></a>;
}

function ErrorBanner({ message }: { message: string }) {
  return <p role="alert" className="mt-4 rounded-md border border-[#e7c9bd] bg-[#fff4ee] px-4 py-3 text-sm text-[#8c4739]">{message}</p>;
}

function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-[#17241f]/55 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section role="dialog" aria-modal="true" aria-labelledby="wisdom-dialog-title" className="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#e1dbcf] bg-[#f8f6f0] p-5 shadow-2xl sm:p-7"><div className="mb-5 flex items-center justify-between gap-4"><h2 id="wisdom-dialog-title" className="font-serif text-2xl text-[#183d32]">{title}</h2><button type="button" onClick={onClose} aria-label="Close dialog" className="grid size-9 place-items-center rounded-md text-[#5f6b62] hover:bg-[#ece8dd]"><X size={18} /></button></div>{children}</section></div>;
}
