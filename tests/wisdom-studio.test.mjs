import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const auth = await readFile(new URL('../src/components/UnifiedAuth.tsx', import.meta.url), 'utf8');
const protectedRoute = await readFile(new URL('../src/components/ProtectedRoute.tsx', import.meta.url), 'utf8');
const studio = await readFile(new URL('../src/components/WisdomStudio.tsx', import.meta.url), 'utf8');
test('Wisdom Studio routes use the existing protected Supabase session', () => {
  assert.match(app, /protectedPaths\.includes\(pathname\) \|\| wisdomBookPath/);
  assert.match(app, /<WisdomStudio session=\{session\} bookId=\{wisdomBookPath\?\.\[1\]\} \/>/);
  assert.match(protectedRoute, /currentPath === '\/wisdom-studio\/library'/);
  assert.match(auth, /isWisdomStudioPath/);
  assert.match(studio, /supabase\.auth\.signOut\(\)/);
  assert.doesNotMatch(studio, /supabase\s*\.\s*from\('wisdom_/);
  assert.doesNotMatch(studio, /supabase\.rpc\('create_wisdom_/);
  assert.match(studio, /\/api\/wisdom\/library\/books/);
  assert.match(studio, /method: 'PATCH'/);
});

test('studio preserves originals and separates human translations from source text', async () => {
  const importCenter = await readFile(new URL('../src/components/WisdomImportCenter.tsx', import.meta.url), 'utf8');
  assert.match(studio, /Original book/);
  assert.match(studio, /AI translation/);
  assert.match(studio, /Human edit/);
  assert.match(studio, /Request review/);
  assert.match(importCenter, /\/api\/wisdom\/import\/upload/);
  assert.doesNotMatch(importCenter, /supabase\.from|supabase\.rpc|wisdom_book_sources|wisdom-source-documents/);
  assert.match(importCenter, /\/api\/wisdom\/import\/queue/);
  assert.match(importCenter, /\/api\/wisdom\/library\/import/);
  assert.doesNotMatch(importCenter, /item\.fileId/);
  assert.match(importCenter, /item\.driveFileId/);
});

test('studio overview reflects library records and links to the existing import center', async () => {
  assert.match(studio, /const booksInReview = books\.filter\(\(item\) => item\.publication_status === 'in_review'\)\.length/);
  assert.match(studio, /const publishedBooks = books\.filter\(\(item\) => item\.publication_status === 'published'\)\.length/);
  assert.match(studio, /const recentBooks = useMemo\(\s*\(\) => \[\.\.\.books\]\.sort/);
  assert.match(studio, /href=\{`\$\{studioPath\}\/library#import-center`\}/);
  const importCenter = await readFile(new URL('../src/components/WisdomImportCenter.tsx', import.meta.url), 'utf8');
  assert.match(importCenter, /id="import-center"/);
});
