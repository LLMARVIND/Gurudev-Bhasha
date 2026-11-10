import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';

test('Vite mounts Express APIs with valid responses and handles parser errors as JSON', async () => {
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'wisdom-vite-test-'));
  const vite = await createServer({
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    cacheDir,
    server: { host: '127.0.0.1', port: 0 },
  });

  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const configResponse = await fetch(`${baseUrl}/api/wisdom/import/config`);
    assert.equal(configResponse.status, 200);
    assert.match(configResponse.headers.get('content-type'), /application\/json/);
    assert.equal(typeof (await configResponse.json()).maxFileBytes, 'number');

    const malformedBodyResponse = await fetch(`${baseUrl}/api/wisdom/import/url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(malformedBodyResponse.status, 400);
    assert.match(malformedBodyResponse.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await malformedBodyResponse.json(), { error: 'The import request could not be read.' });

    const driveResponse = await fetch(`${baseUrl}/api/wisdom/drive`);
    assert.equal(driveResponse.status, 401);
    assert.match(driveResponse.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await driveResponse.json(), { error: 'Sign in to connect Google Drive.' });

    const libraryResponse = await fetch(`${baseUrl}/api/wisdom/library/books`);
    assert.equal(libraryResponse.status, 401);
    assert.match(libraryResponse.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await libraryResponse.json(), { error: 'Sign in to connect Google Drive.' });

    const uploadResponse = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'book.pdf', 'x-file-type': 'application/pdf' },
      body: Buffer.from('%PDF-1.7\nfixture'),
    });
    assert.equal(uploadResponse.status, 401);
    assert.match(uploadResponse.headers.get('content-type'), /application\/json/);
    assert.match((await uploadResponse.json()).error, /sign in/i);

    const callbackResponse = await fetch(`${baseUrl}/api/wisdom/drive/oauth/callback?code=missing-state`);
    assert.ok([400, 503].includes(callbackResponse.status));
    assert.match(callbackResponse.headers.get('content-type'), /application\/json/);
    assert.equal(typeof (await callbackResponse.json()).error, 'string');

    const recoveryResponse = await fetch(`${baseUrl}/api/wisdom/import/config`);
    assert.equal(recoveryResponse.status, 200);
    assert.match(recoveryResponse.headers.get('content-type'), /application\/json/);
  } finally {
    vite.httpServer?.closeAllConnections();
    await vite.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
