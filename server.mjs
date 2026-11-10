import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSevakPhotoRouter } from './server/photo-upload.mjs';
import { createTestAccountRouter } from './server/test-account-router.mjs';
import { createWisdomDriveRouter } from './server/wisdom-drive.mjs';
import { createWisdomImportRouter } from './server/wisdom-import.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const supabaseUrl = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? '';

app.use(createSevakPhotoRouter({ supabaseUrl, publishableKey }));
app.use(createTestAccountRouter({ supabaseUrl, publishableKey, serviceKey }));
app.use(createWisdomImportRouter({
  supabaseUrl,
  publishableKey,
  clamavHost: process.env.CLAMAV_HOST ?? '',
  clamavPort: Number(process.env.CLAMAV_PORT ?? '3310'),
  maxFileBytes: Number(process.env.WISDOM_MAX_FILE_SIZE_BYTES ?? process.env.VITE_WISDOM_MAX_FILE_SIZE_BYTES ?? '20971520'),
}));
app.use(createWisdomDriveRouter({
  supabaseUrl,
  publishableKey,
  googleClientId: process.env.GOOGLE_DRIVE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET ?? '',
  redirectUri: process.env.GOOGLE_DRIVE_REDIRECT_URI ?? '',
  tokenEncryptionKey: process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY ?? '',
  tokenStorePath: process.env.GOOGLE_DRIVE_TOKEN_STORE_PATH,
  clamavHost: process.env.CLAMAV_HOST ?? '',
  clamavPort: Number(process.env.CLAMAV_PORT ?? '3310'),
  maxFileBytes: Number(process.env.WISDOM_MAX_FILE_SIZE_BYTES ?? process.env.VITE_WISDOM_MAX_FILE_SIZE_BYTES ?? '20971520'),
}));
// Retain read access to bundled legacy/test portraits while new profile photos
// are saved in the private Supabase bucket.
const legacySampleImageDirectory = path.join(root, 'public', 'sample-sevak');
app.use('/sample-sevak', express.static(legacySampleImageDirectory, { fallthrough: false, immutable: true, maxAge: '1y' }));
app.use(express.static(path.join(root, 'dist')));
app.get('*', (_req, res) => res.sendFile(path.join(root, 'dist', 'index.html')));

const port = Number(process.env.PORT ?? 3001);
app.listen(port, '0.0.0.0', () => console.log(`BigBro server listening on ${port}`));
