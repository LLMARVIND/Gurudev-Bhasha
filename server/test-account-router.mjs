import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectTestAccountPlan, provisionTestAccounts } from './test-account-provisioning.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function createTestAccountRouter({
  supabaseUrl,
  publishableKey,
  serviceKey,
  csvPath = path.join(root, 'private', 'hrms-test-accounts.csv'),
  sampleCsvPath = path.join(root, 'roopantaran-50-sevak-sample.csv'),
  clientFactory = createClient,
}) {
  const router = express.Router();
  let provisioning = false;

  async function authorize(req, res) {
    const token = (req.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) { res.status(401).json({ error: 'Sign in with a trusted Sevak Admin account.' }); return null; }
    if (!supabaseUrl || !publishableKey) { res.status(503).json({ error: 'Supabase URL and publishable key are required on the server.' }); return null; }
    const userClient = clientFactory(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: auth, error: authError } = await userClient.auth.getUser(token);
    if (authError || !auth.user) { res.status(401).json({ error: 'The Supabase session is invalid or expired. Sign in again.' }); return null; }
    const { data: isAdmin, error: roleError } = await userClient.rpc('has_sevak_admin_role');
    if (roleError || isAdmin !== true) {
      res.status(403).json({ error: roleError ? `Could not verify the trusted Admin role: ${roleError.message}` : 'Only an authorized Sevak Admin can manage test accounts.' });
      return null;
    }
    const secret = serviceKey;
    if (!secret) { res.status(503).json({ error: 'Server-side SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY is missing. Auth Admin operations are disabled.' }); return null; }
    const adminClient = clientFactory(supabaseUrl, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    return { userClient, adminClient };
  }

  router.get('/api/admin/test-accounts/preview', async (req, res) => {
    try {
      const clients = await authorize(req, res);
      if (!clients) return;
      const result = await inspectTestAccountPlan({ ...clients, csvPath, sampleCsvPath });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ planned: result.planned, conflicts: result.conflicts, counts: { admins: 3, leaders: 5, sevaks: 50, profiles: 55, accounts: 58 }, csvAvailable: true });
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : 'Could not inspect the test account plan.' });
    }
  });

  router.get('/api/admin/test-accounts/credentials', async (req, res) => {
    try {
      const clients = await authorize(req, res);
      if (!clients) return;
      const content = await readFile(csvPath);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="roopantaran-hrms-test-accounts.csv"');
      return res.send(content);
    } catch (error) {
      if (error?.code === 'ENOENT') return res.status(404).json({ error: 'No test-account credential file is available yet.' });
      return res.status(500).json({ error: error instanceof Error ? error.message : 'Could not read the private test-account credentials.' });
    }
  });

  router.post('/api/admin/test-accounts/create', async (req, res) => {
    let ownsProvisioningLock = false;
    try {
      const clients = await authorize(req, res);
      if (!clients) return;
      if (provisioning) return res.status(409).json({ error: 'A test-account setup is already running. Wait for it to finish before retrying.' });
      provisioning = true;
      ownsProvisioningLock = true;
      const inspection = await inspectTestAccountPlan({ ...clients, csvPath, sampleCsvPath });
      if (inspection.conflicts.length) return res.status(409).json({ error: 'Resolve the existing-account conflicts before starting.', conflicts: inspection.conflicts, planned: inspection.planned });
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders?.();
      res.write(`${JSON.stringify({ type: 'start', total: 58, planned: inspection.planned })}\n`);
      try {
        const result = await provisionTestAccounts({ ...clients, csvPath, sampleCsvPath, onProgress: (progress) => res.write(`${JSON.stringify({ type: 'progress', ...progress })}\n`) });
        res.write(`${JSON.stringify({ type: 'complete', completed: result.completed, verification: result.verification })}\n`);
      } catch (error) {
        res.write(`${JSON.stringify({ type: 'error', error: error instanceof Error ? error.message : 'Test account setup failed after a partial or zero number of writes.' })}\n`);
      }
      return res.end();
    } catch (error) {
      if (!res.headersSent) return res.status(400).json({ error: error instanceof Error ? error.message : 'Could not start the test account setup.' });
      return res.end();
    } finally {
      if (ownsProvisioningLock) provisioning = false;
    }
  });
  return router;
}
