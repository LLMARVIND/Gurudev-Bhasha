import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {createSevakPhotoRouter} from './server/photo-upload.mjs';
import {createTestAccountRouter} from './server/test-account-router.mjs';
import {createWisdomImportRouter} from './server/wisdom-import.mjs';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), {
      name: 'sevak-photo-api',
      configureServer(server) {
        const api = createSevakPhotoRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '',
        });
        const testAccountApi = createTestAccountRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || env.SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || '',
          serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '',
          csvPath: path.resolve(process.cwd(), 'private', 'hrms-test-accounts.csv'),
          sampleCsvPath: path.resolve(process.cwd(), 'roopantaran-50-sevak-sample.csv'),
        });
        const wisdomImportApi = createWisdomImportRouter({
          supabaseUrl: env.VITE_SUPABASE_URL || '',
          publishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '',
          clamavHost: env.CLAMAV_HOST || '',
          clamavPort: Number(env.CLAMAV_PORT || '3310'),
          maxFileBytes: Number(env.WISDOM_MAX_FILE_SIZE_BYTES || env.VITE_WISDOM_MAX_FILE_SIZE_BYTES || '20971520'),
        });
        const invokeApi = api as unknown as (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: (error?: Error) => void) => void;
        const invokeTestAccountApi = testAccountApi as unknown as (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: (error?: Error) => void) => void;
        const invokeWisdomImportApi = wisdomImportApi as unknown as (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: (error?: Error) => void) => void;
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/wisdom/import/')) return next();
          invokeWisdomImportApi(req, res, next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/sevak-profile-photo')) return next();
          invokeApi(req, res, next);
        });
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/admin/test-accounts/')) return next();
          invokeTestAccountApi(req, res, next);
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
