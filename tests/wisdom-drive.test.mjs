import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import express from 'express';
import test from 'node:test';
import {
  createFileTokenStore,
  createWisdomDriveMiddleware,
  createWisdomDriveRouter,
  encryptGoogleDriveToken,
} from '../server/wisdom-drive.mjs';

const userId = '95e50e75-58d6-4b9d-9f62-ecb260e3d3c4';
const importId = '6b6524ad-c78d-4461-a201-02b9be93eb25';
const encryptionKey = Buffer.alloc(32, 7).toString('base64');
const pdfBytes = Buffer.from('%PDF-1.7\noriginal document bytes');

function makeDriveConnectionHarness({ fetchImpl = globalThis.fetch } = {}) {
  const connections = new Map();
  const mappings = new Map();
  const tokenStore = {
    async get(ownerId) { return connections.get(ownerId) ?? null; },
    async upsert(record) { connections.set(record.owner_id, record); },
    async delete(ownerId) { connections.delete(ownerId); },
  };
  const folderCreateBodies = [];
  const requests = [];
  const router = createWisdomDriveRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    googleClientId: 'client-id',
    googleClientSecret: 'client-secret',
    redirectUri: 'http://localhost:3000/api/wisdom/drive/oauth/callback',
    tokenEncryptionKey: encryptionKey,
    tokenStore,
    clientFactory: () => ({
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from: (table) => ({
        upsert: async (record) => {
          assert.equal(table, 'wisdom_drive_objects');
          mappings.set(`${record.object_type}:${record.logical_id}`, record);
          return { error: null };
        },
      }),
    }),
    fetchImpl: async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (fetchImpl !== globalThis.fetch) return fetchImpl(url, options);
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        const requestBody = new URLSearchParams(options.body);
        return requestBody.get('grant_type') === 'refresh_token'
          ? Response.json({ access_token: 'refreshed-access-token' })
          : Response.json({ access_token: 'short-lived-access-token', refresh_token: 'long-lived-refresh-token' });
      }
      if (String(url).startsWith('https://www.googleapis.com/drive/v3/files?fields=')) {
        folderCreateBodies.push(JSON.parse(options.body));
        return Response.json({ id: 'private-folder-id', name: 'AOL_WISDOM_LIBRARY', mimeType: 'application/vnd.google-apps.folder' });
      }
      if (String(url).startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return Response.json({ files: [] });
      }
      if (String(url) === 'https://oauth2.googleapis.com/revoke') return new Response(null, { status: 200 });
      throw new Error(`Unexpected Google request: ${String(url)}`);
    },
  });
  return {
    router,
    requests,
    folderCreateBodies,
    mappings,
    getConnection: () => connections.get(userId) ?? null,
  };
}

function makeDriveLibraryHarness(shared = {}) {
  const files = shared.files ??= new Map();
  const tokenStore = shared.tokenStore ??= {
    records: new Map(),
    async get(ownerId) { return this.records.get(ownerId) ?? null; },
    async upsert(record) { this.records.set(record.owner_id, record); },
    async delete(ownerId) { this.records.delete(ownerId); },
  };
  if (!tokenStore.records.has(userId)) {
    const encrypted = encryptGoogleDriveToken('long-lived-refresh-token', Buffer.from(encryptionKey, 'base64'));
    tokenStore.records.set(userId, {
      owner_id: userId,
      refresh_token_ciphertext: encrypted.ciphertext,
      refresh_token_iv: encrypted.iv,
      refresh_token_tag: encrypted.tag,
      root_folder_id: 'private-folder-id',
      connected_at: new Date().toISOString(),
    });
  }
  const uploadSessions = new Map();
  let nextFileId = 1;
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      return Response.json({ access_token: 'short-lived-access-token' });
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/files' && options.method !== 'POST') {
      const query = url.searchParams.get('q') ?? '';
      const propertyFilters = [...query.matchAll(/appProperties has \{ key='([^']+)' and value='([^']+)' \}/g)];
      const name = query.match(/name = '([^']+)'/)?.[1];
      const matching = [...files.values()].filter((file) => (!query.includes("'private-folder-id' in parents")
        || file.parents.includes('private-folder-id'))
        && propertyFilters.every(([, key, value]) => file.appProperties?.[key] === value)
        && (!name || file.name === name));
      return Response.json({ files: matching.map(({ content, ...metadata }) => metadata) });
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/files' && options.method === 'POST') {
      const metadata = JSON.parse(options.body);
      const file = {
        ...metadata,
        id: `${metadata.mimeType === 'application/vnd.google-apps.folder' ? 'drive-folder' : 'drive-shortcut'}-${nextFileId++}`,
        parents: metadata.parents ?? [],
      };
      files.set(file.id, file);
      return Response.json(file);
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/drive/v3/files/')) {
      const fileId = decodeURIComponent(url.pathname.split('/').at(-1));
      if (options.method === 'DELETE') {
        files.delete(fileId);
        return new Response(null, { status: 204 });
      }
      const file = files.get(fileId);
      if (!file) return new Response(null, { status: 404 });
      if (options.method === 'PATCH') {
        Object.assign(file.appProperties, JSON.parse(options.body).appProperties);
        const { content, ...metadata } = file;
        return Response.json(metadata);
      }
      if (url.searchParams.has('fields')) {
        const { content, ...metadata } = file;
        return Response.json(metadata);
      }
      return new Response(file.content, { headers: { 'content-type': file.mimeType } });
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/upload/drive/v3/files')) {
      const isUpdate = options.method === 'PATCH';
      const fileId = isUpdate ? decodeURIComponent(url.pathname.split('/').at(-1)) : `drive-file-${nextFileId++}`;
      const metadata = JSON.parse(options.body);
      const location = `https://upload.test/session/${fileId}`;
      uploadSessions.set(location, {
        id: fileId,
        metadata,
        parents: metadata.parents ?? files.get(fileId)?.parents ?? ['private-folder-id'],
      });
      return new Response(null, { status: 200, headers: { location } });
    }
    if (url.hostname === 'upload.test') {
      const session = uploadSessions.get(url.href);
      if (!session) throw new Error('Unexpected upload session.');
      const file = {
        id: session.id,
        name: session.metadata.name,
        mimeType: session.metadata.mimeType,
        appProperties: session.metadata.appProperties,
        parents: session.parents,
        content: Buffer.from(options.body),
      };
      files.set(file.id, file);
      const { content, ...metadata } = file;
      return Response.json(metadata);
    }
    throw new Error(`Unexpected Drive API request: ${url.href}`);
  };
  const router = createWisdomDriveRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    googleClientId: 'client-id',
    googleClientSecret: 'client-secret',
    redirectUri: 'http://localhost:3000/api/wisdom/drive/oauth/callback',
    tokenEncryptionKey: encryptionKey,
    tokenStore,
    clientFactory: () => ({
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from: (table) => ({
        upsert: async () => {
          assert.equal(table, 'wisdom_drive_objects');
          return { error: null };
        },
      }),
    }),
    fetchImpl,
    maxFileBytes: 1024 * 1024,
  });
  return { router, files, tokenStore };
}

async function withRouter(router, action) {
  const app = express();
  app.use(router);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    await action(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const authorization = { authorization: 'Bearer valid-session' };

test('requires a verified signed-in session for Drive connection endpoints', async () => {
  const { router } = makeDriveConnectionHarness();
  await withRouter(router, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/wisdom/drive/connect`, { method: 'POST' });
    assert.equal(response.status, 401);
  });
});

test('Vite adapter returns JSON for the Drive root and OAuth callback without crashing', async () => {
  const driveMiddleware = createWisdomDriveMiddleware({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    clientFactory: () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) } }),
    googleClientId: 'client-id',
    googleClientSecret: 'client-secret',
    redirectUri: 'http://localhost:3000/api/wisdom/drive/oauth/callback',
    tokenEncryptionKey: encryptionKey,
  });
  const server = createServer((req, res) => driveMiddleware(req, res, (error) => {
    if (error && !res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'The request could not be completed.' }));
    }
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    const rootResponse = await fetch(`http://127.0.0.1:${address.port}/api/wisdom/drive`);
    assert.equal(rootResponse.status, 401);
    assert.match(rootResponse.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await rootResponse.json(), { error: 'Sign in to connect Google Drive.' });

    const callbackResponse = await fetch(`http://127.0.0.1:${address.port}/api/wisdom/drive/oauth/callback?code=missing-state`);
    assert.equal(callbackResponse.status, 400);
    assert.match(callbackResponse.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await callbackResponse.json(), {
      error: 'The Google Drive authorization could not be verified. Start the connection again.',
    });

    const followupResponse = await fetch(`http://127.0.0.1:${address.port}/api/wisdom/drive`);
    assert.equal(followupResponse.status, 401);
    assert.deepEqual(await followupResponse.json(), { error: 'Sign in to connect Google Drive.' });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('rejects invalid Supabase tokens through Auth without querying connection storage', async () => {
  let authCalls = 0;
  let storageQueries = 0;
  const router = createWisdomDriveRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    googleClientId: 'client-id',
    googleClientSecret: 'client-secret',
    redirectUri: 'http://localhost:3000/api/wisdom/drive/oauth/callback',
    tokenEncryptionKey: encryptionKey,
    clientFactory: () => ({
      auth: {
        getUser: async () => {
          authCalls += 1;
          return { data: { user: null }, error: new Error('Invalid JWT') };
        },
      },
    }),
    tokenStore: {
      async get() { storageQueries += 1; throw new Error('Unauthenticated requests must not access token storage.'); },
      async upsert() { storageQueries += 1; },
      async delete() { storageQueries += 1; },
    },
  });
  await withRouter(router, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/wisdom/drive`, { headers: authorization });
    assert.equal(response.status, 401);
    assert.equal(authCalls, 1);
    assert.equal(storageQueries, 0);
  });
});

test('uses server OAuth credentials and creates an encrypted-token private Drive root folder', async () => {
  const harness = makeDriveConnectionHarness();
  await withRouter(harness.router, async (baseUrl) => {
    const startResponse = await fetch(`${baseUrl}/api/wisdom/drive/connect`, {
      method: 'POST',
      headers: { ...authorization, 'x-forwarded-proto': 'https' },
    });
    assert.equal(startResponse.status, 200);
    const { authorizationUrl } = await startResponse.json();
    const authorize = new URL(authorizationUrl);
    assert.equal(authorize.searchParams.get('client_id'), 'client-id');
    assert.equal(authorize.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
    assert.equal(authorize.searchParams.get('access_type'), 'offline');
    assert.equal(authorize.searchParams.get('prompt'), 'consent');
    const cookieHeader = startResponse.headers.get('set-cookie');
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Lax/);
    assert.match(cookieHeader, /Secure/);
    const cookie = cookieHeader.split(';')[0];

    const callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.protocol = new URL(baseUrl).protocol;
    callback.host = new URL(baseUrl).host;
    callback.searchParams.set('code', 'one-time-code');
    callback.searchParams.set('state', authorize.searchParams.get('state'));
    const callbackResponse = await fetch(callback, {
      headers: { cookie },
      redirect: 'manual',
    });
    assert.equal(callbackResponse.status, 302);
    assert.match(callbackResponse.headers.get('location'), /wisdom-studio\/library\?drive=connected$/);
    assert.match(callbackResponse.headers.get('set-cookie'), /Max-Age=0/);

    const tokenRequest = harness.requests.find(({ url }) => url === 'https://oauth2.googleapis.com/token');
    assert.match(String(tokenRequest.options.body), /client_secret=client-secret/);
    assert.deepEqual(harness.folderCreateBodies, [{
      name: 'AOL_WISDOM_LIBRARY',
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { aolWisdomOwner: userId },
    }]);
    assert.equal(harness.getConnection().root_folder_id, 'private-folder-id');
    assert.notEqual(harness.getConnection().refresh_token_ciphertext, 'long-lived-refresh-token');
    assert.equal(harness.getConnection().refresh_token_ciphertext.includes('long-lived-refresh-token'), false);

    const refreshResponse = await fetch(`${baseUrl}/api/wisdom/drive/refresh`, {
      method: 'POST',
      headers: authorization,
    });
    assert.equal(refreshResponse.status, 200);
    assert.deepEqual(await refreshResponse.json(), { connected: true });
    const refreshRequest = harness.requests.filter(({ url }) => url === 'https://oauth2.googleapis.com/token').at(-1);
    const refreshBody = new URLSearchParams(refreshRequest.options.body);
    assert.equal(refreshBody.get('grant_type'), 'refresh_token');
    assert.equal(refreshBody.get('refresh_token'), 'long-lived-refresh-token');

    const status = await fetch(`${baseUrl}/api/wisdom/drive/status`, { headers: authorization }).then((response) => response.json());
    assert.deepEqual(status, {
      configured: true,
      connected: true,
      rootFolderName: 'AOL_WISDOM_LIBRARY',
      connectedAt: status.connectedAt,
      metadataReady: true,
    });
    assert.equal(typeof status.connectedAt, 'string');

    const disconnectResponse = await fetch(`${baseUrl}/api/wisdom/drive/disconnect`, {
      method: 'POST',
      headers: authorization,
    });
    assert.equal(disconnectResponse.status, 200);
    assert.deepEqual(await disconnectResponse.json(), { connected: false });
    assert.equal(harness.getConnection(), null);
    const revokeRequest = harness.requests.find(({ url }) => url === 'https://oauth2.googleapis.com/revoke');
    assert.match(String(revokeRequest.options.body), /long-lived-refresh-token/);

    const reconnectStart = await fetch(`${baseUrl}/api/wisdom/drive/connect`, {
      method: 'POST',
      headers: authorization,
    });
    const reconnectBody = await reconnectStart.json();
    const reconnectAuthorize = new URL(reconnectBody.authorizationUrl);
    const reconnectCallback = new URL(reconnectAuthorize.searchParams.get('redirect_uri'));
    reconnectCallback.protocol = new URL(baseUrl).protocol;
    reconnectCallback.host = new URL(baseUrl).host;
    reconnectCallback.searchParams.set('code', 'reconnect-code');
    reconnectCallback.searchParams.set('state', reconnectAuthorize.searchParams.get('state'));
    const reconnectResponse = await fetch(reconnectCallback, {
      headers: { cookie: reconnectStart.headers.get('set-cookie').split(';')[0] },
      redirect: 'manual',
    });
    assert.equal(reconnectResponse.status, 302);
    assert.match(reconnectResponse.headers.get('location'), /drive=connected$/);
    assert.equal(harness.getConnection().root_folder_id, 'private-folder-id');
  });
});

test('rejects a mismatched OAuth state before exchanging any credentials', async () => {
  const harness = makeDriveConnectionHarness();
  await withRouter(harness.router, async (baseUrl) => {
    const startResponse = await fetch(`${baseUrl}/api/wisdom/drive/connect`, {
      method: 'POST',
      headers: authorization,
    });
    const { authorizationUrl } = await startResponse.json();
    const authorize = new URL(authorizationUrl);
    const callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.protocol = new URL(baseUrl).protocol;
    callback.host = new URL(baseUrl).host;
    callback.searchParams.set('code', 'one-time-code');
    callback.searchParams.set('state', 'invalid-state');
    const response = await fetch(callback, {
      headers: { cookie: startResponse.headers.get('set-cookie').split(';')[0] },
      redirect: 'manual',
    });
    assert.equal(response.status, 400);
    assert.equal(harness.requests.length, 0);
    assert.equal(harness.getConnection(), null);
  });
});

test('encrypted token file persists connections across restarts without plaintext tokens', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'wisdom-drive-tokens-'));
  const filePath = path.join(directory, 'connections.json');
  try {
    const store = createFileTokenStore(filePath);
    const encryptedToken = encryptGoogleDriveToken('fake-refresh-token', Buffer.from(encryptionKey, 'base64'));
    const connection = {
      owner_id: userId,
      refresh_token_ciphertext: encryptedToken.ciphertext,
      refresh_token_iv: encryptedToken.iv,
      refresh_token_tag: encryptedToken.tag,
      root_folder_id: 'private-folder-id',
      connected_at: '2026-11-08T00:00:00.000Z',
    };
    await store.upsert(connection);

    const restartedStore = createFileTokenStore(filePath);
    assert.deepEqual(await restartedStore.get(userId), connection);
    const storedContents = await readFile(filePath, 'utf8');
    assert.doesNotMatch(storedContents, /fake-refresh-token/);

    await restartedStore.delete(userId);
    assert.equal(await store.get(userId), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('uploads exact originals to Drive and persists/searches book JSON across router restarts', async () => {
  const shared = {};
  const first = makeDriveLibraryHarness(shared);
  const context = {};
  await withRouter(first.router, async (baseUrl) => {
    const uploaded = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: {
        ...authorization,
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('original wisdom book.pdf'),
        'x-file-type': 'application/pdf',
        'x-import-id': importId,
      },
      body: pdfBytes,
    });
    assert.equal(uploaded.status, 201);
    const source = await uploaded.json();
    context.fileId = source.fileId;
    const sourceFile = first.files.get(source.fileId);
    assert.equal(sourceFile.name, 'original wisdom book.pdf');
    assert.deepEqual(sourceFile.content, pdfBytes);
    assert.equal(sourceFile.parents[0], 'private-folder-id');

    const retryUpload = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: {
        ...authorization,
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('original wisdom book.pdf'),
        'x-file-type': 'application/pdf',
        'x-import-id': importId,
      },
      body: pdfBytes,
    });
    assert.equal(retryUpload.status, 200);
    assert.equal((await retryUpload.json()).fileId, source.fileId);
    assert.equal([...first.files.values()].filter((file) => file.appProperties.aolWisdomType === 'source').length, 1);

    const queueRecord = {
      import_id: importId,
      file_id: source.fileId,
      status: 'ready',
      title: 'Wisdom Book',
      author: 'A. Teacher',
      source_language: 'English',
      target_language: 'Bengali',
      permission_confirmed: true,
      sections: [{ title: 'Page 1', paragraphs: [{ text: 'Original paragraph', page_number: 1 }] }],
    };
    const queued = await fetch(`${baseUrl}/api/wisdom/import/queue`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify(queueRecord),
    });
    assert.equal(queued.status, 200);
    const pending = await fetch(`${baseUrl}/api/wisdom/import/queue`, { headers: authorization });
    assert.equal((await pending.json()).imports[0].sections[0].paragraphs[0].text, 'Original paragraph');
    const restoredFile = await fetch(`${baseUrl}/api/wisdom/import/queue/${importId}/file`, { headers: authorization });
    assert.deepEqual(Buffer.from(await restoredFile.arrayBuffer()), pdfBytes);

    sourceFile.appProperties.aolWisdomOwner = '4c4ac510-9a89-4f48-960a-fc85d9100071';
    const otherOwnerQueue = await fetch(`${baseUrl}/api/wisdom/import/queue`, { headers: authorization });
    assert.deepEqual((await otherOwnerQueue.json()).imports, []);
    const otherOwnerFile = await fetch(`${baseUrl}/api/wisdom/import/queue/${importId}/file`, { headers: authorization });
    assert.equal(otherOwnerFile.status, 404);
    sourceFile.appProperties.aolWisdomOwner = userId;

    const imported = await fetch(`${baseUrl}/api/wisdom/library/import`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        import_id: importId,
        title: 'Wisdom Book',
        author: 'A. Teacher',
        source_language: 'English',
        target_language: 'Bengali',
        document_type: 'PDF',
        category: 'General',
        description: '',
        usage_permission_confirmed: true,
        fileId: source.fileId,
        size_bytes: pdfBytes.length,
        page_count: 1,
        extraction_status: 'ready',
        malware_scan_status: 'not_configured',
        sections: [{ title: 'Page 1', paragraphs: [{ text: 'Original paragraph', page_number: 1 }] }],
      }),
    });
    assert.equal(imported.status, 201);
    context.bookId = (await imported.json()).id;
    const libraryIndex = [...first.files.values()].find((file) => file.appProperties.aolWisdomType === 'library-index');
    const indexedBook = JSON.parse(libraryIndex.content.toString('utf8')).books.find((book) => book.id === context.bookId);
    const bookDocument = first.files.get(indexedBook.drive_file_id);
    const bookFolder = first.files.get(indexedBook.drive_folder_id);
    const sourceShortcut = [...first.files.values()].find((file) => file.appProperties.aolWisdomType === 'source-shortcut');
    assert.equal(bookFolder.appProperties.aolWisdomType, 'book-folder');
    assert.equal(bookFolder.parents[0], 'private-folder-id');
    assert.equal(bookDocument.parents[0], bookFolder.id);
    assert.equal(sourceShortcut.parents[0], bookFolder.id);
    assert.equal(sourceShortcut.shortcutDetails.targetId, source.fileId);
    assert.equal(sourceFile.parents[0], 'private-folder-id');

    const retriedImport = await fetch(`${baseUrl}/api/wisdom/library/import`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        import_id: importId,
        title: 'Wisdom Book',
        author: 'A. Teacher',
        source_language: 'English',
        target_language: 'Bengali',
        usage_permission_confirmed: true,
        fileId: source.fileId,
        sections: [{ title: 'Page 1', paragraphs: [{ text: 'Original paragraph', page_number: 1 }] }],
      }),
    });
    assert.equal(retriedImport.status, 200);
    assert.equal((await retriedImport.json()).id, context.bookId);

    const markedAdded = await fetch(`${baseUrl}/api/wisdom/import/queue`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ ...queueRecord, status: 'added', book_id: context.bookId }),
    });
    assert.equal(markedAdded.status, 200);
    const dismissed = await fetch(`${baseUrl}/api/wisdom/import/queue`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ ...queueRecord, status: 'dismissed', book_id: context.bookId }),
    });
    assert.equal(dismissed.status, 200);
    const dismissedQueue = await fetch(`${baseUrl}/api/wisdom/import/queue`, { headers: authorization });
    assert.deepEqual((await dismissedQueue.json()).imports, []);
    assert.equal(first.files.get(source.fileId).content.equals(pdfBytes), true);
    await fetch(`${baseUrl}/api/wisdom/import/queue`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ ...queueRecord, status: 'added', book_id: context.bookId }),
    });

    const listed = await fetch(`${baseUrl}/api/wisdom/library/books`, { headers: authorization });
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).books[0].title, 'Wisdom Book');

    const workspace = await fetch(`${baseUrl}/api/wisdom/library/books/${context.bookId}`, { headers: authorization });
    const bookData = await workspace.json();
    assert.equal(bookData.paragraphs[0].original_text, 'Original paragraph');
    assert.equal(bookData.paragraphs[0].page_number, 1);
    assert.equal(bookData.paragraphs[0].version, 1);

    const paragraph = bookData.paragraphs[0];
    const saved = await fetch(`${baseUrl}/api/wisdom/library/books/${context.bookId}/paragraphs/${paragraph.id}`, {
      method: 'PATCH',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ final_translation: 'Human translation', status: 'in_review', version: 1 }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).paragraph.version, 2);
    for (let version = 2; version <= 102; version += 1) {
      const revision = await fetch(`${baseUrl}/api/wisdom/library/books/${context.bookId}/paragraphs/${paragraph.id}`, {
        method: 'PATCH',
        headers: { ...authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ final_translation: `Human translation ${version}`, status: 'draft', version }),
      });
      assert.equal(revision.status, 200);
    }

    const newChapter = await fetch(`${baseUrl}/api/wisdom/library/books/${context.bookId}/chapters`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Second chapter' }),
    });
    assert.equal(newChapter.status, 201);
  });

  const restarted = makeDriveLibraryHarness(shared);
  await withRouter(restarted.router, async (baseUrl) => {
    const listed = await fetch(`${baseUrl}/api/wisdom/library/books`, { headers: authorization });
    const books = (await listed.json()).books;
    assert.equal(books.length, 1);
    assert.equal(books[0].id, context.bookId);
    const workspace = await fetch(`${baseUrl}/api/wisdom/library/books/${context.bookId}`, { headers: authorization });
    const data = await workspace.json();
    assert.equal(data.paragraphs[0].final_translation, 'Human translation 102');
    assert.equal(data.paragraphs[0].version, 103);
    assert.equal(data.chapters.length, 2);
    const storedBook = JSON.parse(restarted.files.get(books[0].drive_file_id).content.toString('utf8'));
    assert.equal(storedBook.paragraphs[0].versions.length, 103);
    const restoredQueue = await fetch(`${baseUrl}/api/wisdom/import/queue`, { headers: authorization });
    const imports = (await restoredQueue.json()).imports;
    assert.equal(imports.length, 1);
    assert.equal(imports[0].status, 'added');
    assert.equal(imports[0].book_id, context.bookId);
    const versions = await fetch(
      `${baseUrl}/api/wisdom/library/books/${context.bookId}/paragraphs/${data.paragraphs[0].id}/versions`,
      { headers: authorization },
    );
    assert.equal((await versions.json()).versions[0].final_translation, 'Human translation 102');
    assert.equal([...restarted.files.values()].filter((file) => file.appProperties.aolWisdomType === 'book').length, 1);
    assert.equal([...restarted.files.values()].filter((file) => file.appProperties.aolWisdomType === 'library-index').length, 1);
  });
});

test('book creation retries reuse the same Drive book and per-book folder', async () => {
  const { router, files } = makeDriveLibraryHarness();
  const requestId = 'c0d638e7-880a-468b-9955-a5274f421ada';
  await withRouter(router, async (baseUrl) => {
    const create = () => fetch(`${baseUrl}/api/wisdom/library/books`, {
      method: 'POST',
      headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        request_id: requestId,
        title: 'Untitled wisdom book',
        author: null,
        source_language: 'English',
        target_language: 'Bengali',
        chapter_title: 'Opening',
        original_text: '',
      }),
    });
    const first = await create();
    assert.equal(first.status, 201);
    const firstBook = await first.json();
    const retry = await create();
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).id, firstBook.id);
    assert.equal([...files.values()].filter((file) => file.appProperties.aolWisdomType === 'book').length, 1);
    assert.equal([...files.values()].filter((file) => file.appProperties.aolWisdomType === 'book-folder').length, 1);
    const list = await fetch(`${baseUrl}/api/wisdom/library/books`, { headers: authorization });
    assert.equal((await list.json()).books.length, 1);
  });
});
