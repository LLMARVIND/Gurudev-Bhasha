import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const auth = await readFile(new URL('../src/components/UnifiedAuth.tsx', import.meta.url), 'utf8');
const protectedRoute = await readFile(new URL('../src/components/ProtectedRoute.tsx', import.meta.url), 'utf8');
const studio = await readFile(new URL('../src/components/WisdomStudio.tsx', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261107_create_wisdom_studio.sql', import.meta.url), 'utf8');

test('Wisdom Studio routes use the existing protected Supabase session', () => {
  assert.match(app, /protectedPaths\.includes\(pathname\) \|\| wisdomBookPath/);
  assert.match(app, /<WisdomStudio session=\{session\} bookId=\{wisdomBookPath\?\.\[1\]\} \/>/);
  assert.match(protectedRoute, /currentPath === '\/wisdom-studio\/library'/);
  assert.match(auth, /isWisdomStudioPath/);
  assert.match(studio, /import \{ supabase \} from '\.\.\/supabase'/);
  assert.match(studio, /supabase\.auth\.signOut\(\)/);
});

test('studio preserves originals and requires a separate human review before approval', () => {
  assert.match(studio, /Original book/);
  assert.match(studio, /AI translation/);
  assert.match(studio, /Human edit/);
  assert.match(studio, /Request review/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /Original text and AI draft are immutable/);
  assert.match(migration, /A human reviewer must approve a translation/);
  assert.match(migration, /wisdom_paragraph_versions/);
  assert.match(migration, /owner_id = auth\.uid\(\)/);
  assert.match(migration, /NEW\.version := OLD\.version \+ 1/);
});
