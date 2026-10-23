import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createTestAccountRouter } from '../server/test-account-router.mjs';

async function withServer({ isAdmin = true } = {}, action) {
  const app = express();
  let clientCreations = 0;
  app.use(createTestAccountRouter({
    supabaseUrl: 'https://project.example',
    publishableKey: 'publishable-test-key',
    serviceKey: '',
    clientFactory: () => {
      clientCreations += 1;
      return {
        auth: { getUser: async () => ({ data: { user: { id: 'test-admin' } }, error: null }) },
        rpc: async () => ({ data: isAdmin, error: null }),
      };
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    await action(`http://127.0.0.1:${address.port}`, () => clientCreations);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('test-account API rejects unauthenticated requests before creating Supabase clients', async () => {
  await withServer({}, async (baseUrl, clientCreations) => {
    const response = await fetch(`${baseUrl}/api/admin/test-accounts/preview`);
    assert.equal(response.status, 401);
    assert.equal(clientCreations(), 0);
  });
});

test('test-account API rejects non-admin sessions without creating a service client', async () => {
  await withServer({ isAdmin: false }, async (baseUrl, clientCreations) => {
    const response = await fetch(`${baseUrl}/api/admin/test-accounts/preview`, { headers: { Authorization: 'Bearer valid-user-token' } });
    assert.equal(response.status, 403);
    assert.equal(clientCreations(), 1);
  });
});

test('test-account API fails closed when its server-side Supabase secret is missing', async () => {
  await withServer({}, async (baseUrl, clientCreations) => {
    const response = await fetch(`${baseUrl}/api/admin/test-accounts/preview`, { headers: { Authorization: 'Bearer valid-admin-token' } });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY is missing/);
    assert.equal(clientCreations(), 1);
  });
});
