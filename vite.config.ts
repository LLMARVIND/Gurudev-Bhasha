import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {createExpressConnectMiddleware} from './server/express-connect-middleware.mjs';
import {createSevakPhotoRouter} from './server/photo-upload.mjs';
import {createTestAccountRouter} from './server/test-account-router.mjs';
import {createWisdomDriveMiddleware} from './server/wisdom-drive.mjs';
import {createWisdomImportRouter} from './server/wisdom-import.mjs';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), {
      name: 'sevak-photo-api',
      configureServer(server) {
        const api = createExpressConnectMiddleware(createSevakPhotoRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '',
        }));
        const testAccountApi = createExpressConnectMiddleware(createTestAccountRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || env.SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || '',
          serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '',
          csvPath: path.resolve(process.cwd(), 'private', 'hrms-test-accounts.csv'),
          sampleCsvPath: path.resolve(process.cwd(), 'roopantaran-50-sevak-sample.csv'),
        }));
        const wisdomImportApi = createExpressConnectMiddleware(createWisdomImportRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '',
          clamavHost: env.CLAMAV_HOST || '',
          clamavPort: Number(env.CLAMAV_PORT || '3310'),
          maxFileBytes: Number(env.WISDOM_MAX_FILE_SIZE_BYTES || env.VITE_WISDOM_MAX_FILE_SIZE_BYTES || '20971520'),
        }));
        const wisdomDriveApi = createWisdomDriveMiddleware({
          supabaseUrl: env.VITE_SUPABASE_URL || env.SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || '',
          googleClientId: env.GOOGLE_DRIVE_CLIENT_ID || '',
          googleClientSecret: env.GOOGLE_DRIVE_CLIENT_SECRET || '',
          redirectUri: env.GOOGLE_DRIVE_REDIRECT_URI || '',
          tokenEncryptionKey: env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY || '',
          tokenStorePath: env.GOOGLE_DRIVE_TOKEN_STORE_PATH || undefined,
          clamavHost: env.CLAMAV_HOST || '',
          clamavPort: Number(env.CLAMAV_PORT || '3310'),
          maxFileBytes: Number(env.WISDOM_MAX_FILE_SIZE_BYTES || env.VITE_WISDOM_MAX_FILE_SIZE_BYTES || '20971520'),
        });
        server.middlewares.use((req, res, next) => {
          const route = req.url?.split('?')[0] ?? '';
          const isDriveApi = route === '/api/wisdom/drive'
            || route.startsWith('/api/wisdom/drive/')
            || route.startsWith('/api/wisdom/library/')
            || route === '/api/wisdom/import/upload'
            || route.startsWith('/api/wisdom/import/queue');
          if (!isDriveApi) return next();
          wisdomDriveApi(req, res, next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/wisdom/import/')) return next();
          wisdomImportApi(req, res, next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/sevak-profile-photo')) return next();
          api(req, res, next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/admin/test-accounts/')) return next();
          testAccountApi(req, res, next);
        });
      },
    }],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
