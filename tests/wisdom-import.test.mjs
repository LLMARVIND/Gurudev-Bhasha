import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import test from 'node:test';
import {
  createWisdomImportRouter,
  detectWisdomDocument,
  fetchPublicWisdomDocument,
  MAX_WISDOM_DOCUMENT_BYTES,
} from '../server/wisdom-import.mjs';

const userId = '95e50e75-58d6-4b9d-9f62-ecb260e3d3c4';
const pdfBytes = Buffer.from('%PDF-1.7\nimport fixture');

function fakeSupabase({ user = { id: userId }, uploadError = null } = {}) {
  const uploaded = [];
  const removed = [];
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    storage: {
      from(bucket) {
        return {
          async upload(path, bytes, options) {
            uploaded.push({ bucket, path, size: bytes.length, options });
            return { error: uploadError };
          },
          async remove(paths) {
            removed.push(...paths);
            return { error: null };
          },
        };
      },
    },
  };
  return { client, uploaded, removed };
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

function authorization(token = 'valid-session') {
  return { authorization: `Bearer ${token}` };
}

test('validates document signatures, extensions and MIME types', () => {
  const cases = [
    ['book.pdf', Buffer.from('%PDF-1.7\n'), 'application/pdf', 'pdf'],
    ['book.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'application/msword', 'doc'],
    ['book.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0x00, 0x00]), 'image/jpeg', 'jpeg'],
    ['photo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png', 'png'],
    ['photo.tiff', Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x00, 0x00, 0x00, 0x00]), 'image/tiff', 'tiff'],
  ];
  for (const [fileName, bytes, mime, type] of cases) {
    assert.equal(detectWisdomDocument(fileName, bytes, mime).type, type);
  }
  assert.throws(() => detectWisdomDocument('book.pdf', Buffer.from('<html>nope!'), 'application/pdf'), /do not match/);
  assert.throws(() => detectWisdomDocument('book.png', pdfBytes, 'image/png'), /do not match/);
  assert.throws(() => detectWisdomDocument('book.pdf', pdfBytes, 'image/png'), /MIME type/);
});

test('rejects private, localhost, IP-literal and insecure URL import destinations before requesting them', async () => {
  let requestCount = 0;
  const requestDocument = async () => {
    requestCount += 1;
    return { buffer: pdfBytes, contentType: 'application/pdf' };
  };
  await assert.rejects(
    fetchPublicWisdomDocument('https://localhost/book.pdf', { requestDocument }),
    /Local and reserved/,
  );
  await assert.rejects(
    fetchPublicWisdomDocument('http://public.example/book.pdf', { requestDocument }),
    /Only public HTTPS/,
  );
  await assert.rejects(
    fetchPublicWisdomDocument('https://8.8.8.8/book.pdf', { requestDocument }),
    /not an IP address/,
  );
  await assert.rejects(
    fetchPublicWisdomDocument('https://books.google.com/book.pdf', {
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      requestDocument,
    }),
    /private, reserved/,
  );
  await assert.rejects(
    fetchPublicWisdomDocument('https://books.google.com/book.pdf', {
      resolver: async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }],
      requestDocument,
    }),
    /private, reserved/,
  );
  assert.equal(requestCount, 0);
});

test('revalidates every HTTPS redirect and pins public DNS before fetching', async () => {
  const resolvedHosts = [];
  const requestHosts = [];
  const result = await fetchPublicWisdomDocument('https://books.google.com/download', {
    resolver: async (hostname) => {
      resolvedHosts.push(hostname);
      return [{ address: '8.8.8.8', family: 4 }];
    },
    requestDocument: async (url, address) => {
      requestHosts.push({ host: url.hostname, address });
      return { buffer: pdfBytes, contentType: 'application/pdf', contentDisposition: '' };
    },
  });
  assert.deepEqual(resolvedHosts, ['books.google.com']);
  assert.deepEqual(requestHosts, [{ host: 'books.google.com', address: '8.8.8.8' }]);
  assert.equal(result.fileName, 'download.pdf');
  assert.equal(result.detected.type, 'pdf');

  await assert.rejects(
    fetchPublicWisdomDocument('https://books.google.com/start.pdf', {
      resolver: async () => [{ address: '8.8.8.8', family: 4 }],
      requestDocument: async () => ({ redirect: 'http://127.0.0.1/private.pdf' }),
    }),
    /Only public HTTPS/,
  );
});

test('authenticated upload stores validated originals under the signed-in user and applies size config', async () => {
  const storage = fakeSupabase();
  let scanCount = 0;
  const router = createWisdomImportRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    clamavHost: 'clamav',
    maxFileBytes: 1024,
    clientFactory: () => storage.client,
    scanBuffer: async () => { scanCount += 1; },
  });
  await withRouter(router, async (baseUrl) => {
    const config = await fetch(`${baseUrl}/api/wisdom/import/config`).then((response) => response.json());
    assert.deepEqual(config, { malwareScanningAvailable: true, maxFileBytes: 1024 });

    const response = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: {
        ...authorization(),
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('original book.pdf'),
        'x-file-type': 'application/pdf',
      },
      body: pdfBytes,
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.match(result.storagePath, new RegExp(`^${userId}/[0-9a-f-]{36}\\.pdf$`, 'i'));
    assert.equal(result.malwareScan, 'clean');
    assert.equal(result.sizeBytes, pdfBytes.length);
    assert.equal(storage.uploaded[0].bucket, 'wisdom-source-documents');
    assert.equal(storage.uploaded[0].options.contentType, 'application/pdf');
    assert.equal(scanCount, 1);

    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const imageResponse = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: {
        ...authorization(),
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('cover.png'),
        'x-file-type': 'image/png',
      },
      body: imageBytes,
    });
    assert.equal(imageResponse.status, 201);
    const imageResult = await imageResponse.json();
    assert.match(imageResult.storagePath, new RegExp(`^${userId}/[0-9a-f-]{36}\\.png$`, 'i'));
    assert.notEqual(imageResult.storagePath, result.storagePath);
    assert.equal(storage.uploaded.length, 2);
    assert.equal(scanCount, 2);
  });
});

test('rejects unauthorized uploads, invalid signatures, and configured size overflows', async () => {
  const storage = fakeSupabase();
  const router = createWisdomImportRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    maxFileBytes: 1024,
    clientFactory: () => storage.client,
  });
  await withRouter(router, async (baseUrl) => {
    const unauthorized = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'book.pdf' },
      body: pdfBytes,
    });
    assert.equal(unauthorized.status, 401);

    const invalid = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: { ...authorization(), 'content-type': 'application/octet-stream', 'x-file-name': 'book.pdf', 'x-file-type': 'application/pdf' },
      body: Buffer.from('<html>invalid document'),
    });
    assert.equal(invalid.status, 415);

    const tooLarge = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: { ...authorization(), 'content-type': 'application/octet-stream', 'x-file-name': 'book.pdf', 'x-file-type': 'application/pdf' },
      body: Buffer.alloc(2048, 0x41),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(storage.uploaded.length, 0);
  });
});

test('public PDF URL endpoint returns bytes only after authenticated safe-fetch validation', async () => {
  const storage = fakeSupabase();
  const router = createWisdomImportRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    clientFactory: () => storage.client,
    remoteFetcher: async () => ({
      buffer: pdfBytes,
      fileName: 'book.pdf',
      detected: { mime: 'application/pdf', type: 'pdf' },
    }),
  });
  await withRouter(router, async (baseUrl) => {
    const unauthorized = await fetch(`${baseUrl}/api/wisdom/import/url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://books.google.com/book.pdf' }),
    });
    assert.equal(unauthorized.status, 401);

    const imported = await fetch(`${baseUrl}/api/wisdom/import/url`, {
      method: 'POST',
      headers: { ...authorization(), 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://books.google.com/book.pdf' }),
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.headers.get('content-type'), 'application/pdf');
    assert.equal(decodeURIComponent(imported.headers.get('x-file-name')), 'book.pdf');
    assert.deepEqual(Buffer.from(await imported.arrayBuffer()), pdfBytes);
  });
});

test('legacy Word documents use authenticated extraction and unsupported file types cannot reach storage', async () => {
  const storage = fakeSupabase();
  const docBytes = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
  const router = createWisdomImportRouter({
    supabaseUrl: 'https://project.supabase.co',
    publishableKey: 'publishable',
    clientFactory: () => storage.client,
    wordExtractorFactory: () => ({ extract: async () => ({ getBody: () => 'A heading\nFirst paragraph\nSecond paragraph' }) }),
  });
  await withRouter(router, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/wisdom/import/legacy-doc`, {
      method: 'POST',
      headers: { ...authorization(), 'content-type': 'application/octet-stream', 'x-file-name': 'book.doc', 'x-file-type': 'application/msword' },
      body: docBytes,
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).paragraphs, ['A heading', 'First paragraph', 'Second paragraph']);

    const upload = await fetch(`${baseUrl}/api/wisdom/import/upload`, {
      method: 'POST',
      headers: { ...authorization(), 'content-type': 'application/octet-stream', 'x-file-name': 'book.exe', 'x-file-type': 'application/octet-stream' },
      body: Buffer.alloc(8, 0x41),
    });
    assert.equal(upload.status, 415);
    assert.equal(storage.uploaded.length, 0);
  });
});

test('default size configuration does not exceed the storage hard limit', () => {
  assert.equal(MAX_WISDOM_DOCUMENT_BYTES, 20 * 1024 * 1024);
  assert.throws(() => createWisdomImportRouter({ maxFileBytes: MAX_WISDOM_DOCUMENT_BYTES + 1 }), /must be between/);
});
