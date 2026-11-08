import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { connect } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { createClient } from '@supabase/supabase-js';
import express from 'express';
import WordExtractor from 'word-extractor';
import { randomUUID } from 'node:crypto';

export const MAX_WISDOM_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_FILE_SIZE_ENV = Number(process.env.WISDOM_MAX_FILE_SIZE_BYTES ?? process.env.VITE_WISDOM_MAX_FILE_SIZE_BYTES ?? MAX_WISDOM_DOCUMENT_BYTES);
const MAX_URL_BYTES = MAX_WISDOM_DOCUMENT_BYTES;
const ALLOWED_DOCUMENT_TYPES = new Map([
  ['pdf', { mime: 'application/pdf', extensions: ['pdf'] }],
  ['doc', { mime: 'application/msword', extensions: ['doc'] }],
  ['docx', { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['docx'] }],
  ['jpeg', { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'] }],
  ['png', { mime: 'image/png', extensions: ['png'] }],
  ['tiff', { mime: 'image/tiff', extensions: ['tif', 'tiff'] }],
]);
const EXTENSION_BY_MIME = new Map([
  ['application/pdf', 'pdf'],
  ['application/msword', 'doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/tiff', 'tiff'],
]);

function signatureExtension(buffer) {
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'doc';
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'docx';
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (
    buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00]))
    || buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))
    || buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2b, 0x00]))
    || buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2b]))
  ) return 'tiff';
  return '';
}

function getExtension(fileName = '') {
  return fileName.toLowerCase().split('.').pop() ?? '';
}

function safeFileName(fileName = '') {
  const cleaned = fileName
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 180);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'imported-document';
}

export function detectWisdomDocument(fileName, buffer, declaredMime = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    throw new Error('The selected file is empty or too small to be a supported document.');
  }

  const extension = getExtension(fileName);
  const detectedType = signatureExtension(buffer);
  const normalizedType = detectedType === 'jpg' ? 'jpeg' : detectedType;

  const documentType = ALLOWED_DOCUMENT_TYPES.get(normalizedType);
  if (!documentType || !documentType.extensions.includes(extension)) {
    throw new Error('File extension and file contents do not match a supported PDF, Word, JPEG, PNG or TIFF document.');
  }
  if (declaredMime && declaredMime !== 'application/octet-stream' && declaredMime !== documentType.mime) {
    throw new Error('The file MIME type does not match the detected file contents.');
  }
  return { type: normalizedType, mime: documentType.mime, extension };
}

function isPublicIpv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99) || (b === 168))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a === 255) return false;
  return true;
}

async function resolvePublicIpv4(hostname, resolver = lookup) {
  if (isIP(hostname)) throw new Error('URL imports must use a public DNS hostname, not an IP address.');
  if (/^(localhost|.*\.(local|internal|test|invalid|example))$/i.test(hostname)) {
    throw new Error('Local and reserved network destinations are not allowed.');
  }
  const addresses = await resolver(hostname, { family: 4, all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicIpv4(address))) {
    throw new Error('The URL resolves to a private, reserved or unreachable network address.');
  }
  return addresses[0].address;
}

function requestHttpsDocument(url, pinnedAddress, { timeoutMs = 15000, maxBytes = MAX_URL_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      method: 'GET',
      headers: {
        accept: 'application/pdf, application/msword, application/vnd.openxmlformats-officedocument.wordprocessingml.document, image/jpeg, image/png, image/tiff, application/octet-stream',
        'accept-encoding': 'identity',
        'user-agent': 'AOL-Wisdom-Studio-Importer/1.0',
      },
      lookup: (_hostname, _options, callback) => callback(null, pinnedAddress, 4),
      servername: url.hostname,
      agent: false,
    }, (response) => {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.resume();
        resolve({ redirect: location });
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(status === 404 ? 'The document URL was not found.' : `The document host returned HTTP ${status}.`));
        return;
      }
      const contentEncoding = response.headers['content-encoding'];
      if (contentEncoding && contentEncoding.toLowerCase() !== 'identity') {
        response.destroy();
        reject(new Error('Compressed URL responses are not accepted.'));
        return;
      }
      const declaredLength = Number(response.headers['content-length'] ?? 0);
      if (declaredLength > maxBytes) {
        response.destroy();
        reject(new Error('The document is larger than the 20 MiB import limit.'));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      response.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          response.destroy(new Error('The document is larger than the 20 MiB import limit.'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({
        buffer: Buffer.concat(chunks),
        contentType: String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(),
        contentDisposition: response.headers['content-disposition'] ?? '',
      }));
      response.on('error', reject);
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('The document host took too long to respond.')));
    request.on('error', reject);
    request.end();
  });
}

function fileNameFromResponse(url, contentDisposition) {
  const encoded = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const quoted = contentDisposition.match(/filename="?([^";]+)"?/i)?.[1];
  let value = encoded;
  if (value) {
    try { value = decodeURIComponent(value); } catch { value = ''; }
  }
  if (!value) value = quoted;
  if (!value) {
    const pathPart = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
    try { value = decodeURIComponent(pathPart); } catch { value = ''; }
  }
  return safeFileName(value || 'imported-document.pdf');
}

export async function fetchPublicWisdomDocument(inputUrl, {
  resolver = lookup,
  requestDocument = requestHttpsDocument,
  maxRedirects = 3,
  maxBytes = MAX_URL_BYTES,
} = {}) {
  let currentUrl;
  try { currentUrl = new URL(inputUrl); } catch { throw new Error('Enter a valid direct document URL.'); }

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    if (currentUrl.protocol !== 'https:' || currentUrl.username || currentUrl.password || currentUrl.port && currentUrl.port !== '443') {
      throw new Error('Only public HTTPS document URLs on the standard port are allowed.');
    }
    const pinnedAddress = await resolvePublicIpv4(currentUrl.hostname, resolver);
    const response = await requestDocument(currentUrl, pinnedAddress, { maxBytes });
    if (response.redirect) {
      if (redirectCount === maxRedirects) throw new Error('The document URL redirected too many times.');
      currentUrl = new URL(response.redirect, currentUrl);
      continue;
    }
    let fileName = fileNameFromResponse(currentUrl.href, response.contentDisposition);
    if (!['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'tif', 'tiff'].includes(getExtension(fileName))) {
      const signatureType = signatureExtension(response.buffer);
      const signatureMime = ALLOWED_DOCUMENT_TYPES.get(signatureType === 'jpg' ? 'jpeg' : signatureType)?.mime;
      const mimeExtension = EXTENSION_BY_MIME.get(response.contentType);
      const inferredExtension = mimeExtension ?? (response.contentType === 'application/octet-stream' ? signatureType : '');
      if (!inferredExtension || (signatureMime && response.contentType && response.contentType !== 'application/octet-stream' && signatureMime !== response.contentType)) {
        throw new Error('The URL response is not a supported document file.');
      }
      fileName = `${fileName.replace(/\.[^.]+$/, '')}.${inferredExtension}`;
    }
    const detected = detectWisdomDocument(fileName, response.buffer, response.contentType || 'application/octet-stream');
    return { ...response, fileName, detected };
  }
  throw new Error('Unable to safely retrieve this document URL.');
}

function scanWithClamAv(buffer, { host, port }) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    let response = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    socket.setTimeout(10000, () => finish(new Error('ClamAV scan timed out.')));
    socket.on('error', (error) => finish(error));
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8');
      if (response.includes('\0') || /(?:OK|FOUND|ERROR)\s*$/.test(response)) {
        const result = response.trim().replace(/\0/g, '');
        if (/\bFOUND\b/.test(result)) finish(new Error('Malware was detected in this document.'));
        else if (/\bOK\b/.test(result)) finish(null, true);
        else finish(new Error('ClamAV could not verify the document.'));
      }
    });
    socket.on('connect', () => {
      socket.write(Buffer.from('zINSTREAM\0'));
      for (let offset = 0; offset < buffer.length; offset += 64 * 1024) {
        const chunk = buffer.subarray(offset, Math.min(offset + 64 * 1024, buffer.length));
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}

function createAuthedSupabaseClient(supabaseUrl, publishableKey, token, clientFactory) {
  if (!supabaseUrl || !publishableKey) throw new Error('Supabase server configuration is missing.');
  return clientFactory(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

async function authenticate(req, res, settings) {
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    res.status(401).json({ error: 'Sign in to import a document.' });
    return null;
  }
  let client;
  try {
    client = createAuthedSupabaseClient(
      settings.supabaseUrl, settings.publishableKey, token, settings.clientFactory,
    );
  } catch (error) {
    res.status(503).json({ error: error.message });
    return null;
  }
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) {
      res.status(401).json({ error: 'Your sign-in session has expired. Sign in again.' });
      return null;
    }
    return { client, user: data.user };
  } catch {
    res.status(503).json({ error: 'Could not verify your session with Supabase. Try again.' });
    return null;
  }
}

async function ensureClean(buffer, settings) {
  if (!settings.clamavHost) return { malwareScan: 'not_configured' };
  try {
    await settings.scanBuffer(buffer, { host: settings.clamavHost, port: settings.clamavPort });
    return { malwareScan: 'clean' };
  } catch (error) {
    if (error.message.includes('Malware was detected')) throw error;
    const scannerError = new Error('Malware scanning is configured but currently unavailable. The upload was blocked.');
    scannerError.statusCode = 503;
    throw scannerError;
  }
}

function readDocumentBody(maxFileBytes) {
  return (req, res, next) => {
    express.raw({ type: () => true, limit: maxFileBytes })(req, res, next);
  };
}

export function createWisdomImportRouter({
  supabaseUrl = '',
  publishableKey = '',
  clamavHost = '',
  clamavPort = 3310,
  maxFileBytes = MAX_FILE_SIZE_ENV,
  clientFactory = createClient,
  remoteFetcher = fetchPublicWisdomDocument,
  scanBuffer = scanWithClamAv,
  wordExtractorFactory = () => new WordExtractor(),
} = {}) {
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1024 || maxFileBytes > MAX_WISDOM_DOCUMENT_BYTES) {
    throw new RangeError(`WISDOM_MAX_FILE_SIZE_BYTES must be between 1024 and ${MAX_WISDOM_DOCUMENT_BYTES}.`);
  }
  const router = express.Router();
  const settings = { supabaseUrl, publishableKey, clamavHost, clamavPort, maxFileBytes, clientFactory, scanBuffer };

  router.get('/api/wisdom/import/config', (_req, res) => {
    res.json({ malwareScanningAvailable: Boolean(clamavHost), maxFileBytes });
  });

  router.post('/api/wisdom/import/upload', readDocumentBody(maxFileBytes), async (req, res) => {
    const auth = await authenticate(req, res, settings);
    if (!auth) return;
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length > maxFileBytes) {
        return res.status(413).json({ error: `Documents must be ${Math.ceil(maxFileBytes / (1024 * 1024))} MiB or smaller.` });
      }
      const fileName = safeFileName(req.get('x-file-name') ?? '');
      const detected = detectWisdomDocument(fileName, req.body, req.get('x-file-type') ?? '');
      const scan = await ensureClean(req.body, settings);
      const storagePath = `${auth.user.id}/${randomUUID()}.${detected.extension}`;
      const { error } = await auth.client.storage.from('wisdom-source-documents').upload(storagePath, req.body, {
        cacheControl: '3600',
        contentType: detected.mime,
        upsert: false,
      });
      if (error) return res.status(502).json({ error: `Could not save the original to private storage: ${error.message}` });
      return res.status(201).json({
        storagePath,
        fileName,
        fileType: detected.type,
        mimeType: detected.mime,
        sizeBytes: req.body.length,
        ...scan,
      });
    } catch (error) {
      const status = error.statusCode ?? (error.message.includes('Malware was detected') ? 422 : 415);
      return res.status(status).json({ error: error.message });
    }
  });

  router.post('/api/wisdom/import/url', express.json({ limit: '8kb' }), async (req, res) => {
    const auth = await authenticate(req, res, settings);
    if (!auth) return;
    try {
      if (typeof req.body?.url !== 'string' || req.body.url.length > 2048) {
        return res.status(400).json({ error: 'Enter a direct HTTPS document URL.' });
      }
      const document = await remoteFetcher(req.body.url, { maxBytes: maxFileBytes });
      res.status(200);
      res.set('Content-Type', document.detected.mime);
      res.set('Content-Length', String(document.buffer.length));
      res.set('X-File-Name', encodeURIComponent(document.fileName));
      res.set('X-File-Type', document.detected.type);
      res.set('Cache-Control', 'no-store');
      return res.end(document.buffer);
    } catch (error) {
      const status = error.message.includes('larger than') ? 413 : 400;
      return res.status(status).json({ error: error.message });
    }
  });

  router.post('/api/wisdom/import/legacy-doc', readDocumentBody(maxFileBytes), async (req, res) => {
    const auth = await authenticate(req, res, settings);
    if (!auth) return;
    try {
      const fileName = safeFileName(req.get('x-file-name') ?? '');
      const detected = detectWisdomDocument(fileName, req.body, req.get('x-file-type') ?? '');
      if (detected.type !== 'doc') return res.status(415).json({ error: 'This endpoint only processes legacy .doc Word documents.' });
      await ensureClean(req.body, settings);
      const document = await wordExtractorFactory().extract(req.body);
      const paragraphs = document.getBody().split(/\r\n|\r|\n/).map((text) => text.trim()).filter(Boolean);
      if (!paragraphs.length) return res.status(422).json({ error: 'No readable paragraphs were found in this Word document.' });
      return res.json({ paragraphs });
    } catch (error) {
      const status = error.statusCode ?? (error.message.includes('Malware was detected') ? 422 : 415);
      return res.status(status).json({ error: error.message });
    }
  });

  router.post('/api/wisdom/import/delete', express.json({ limit: '4kb' }), async (req, res) => {
    const auth = await authenticate(req, res, settings);
    if (!auth) return;
    const storagePath = req.body?.storagePath;
    const ownedObjectPath = typeof storagePath === 'string'
      && new RegExp(`^${auth.user.id}/[0-9a-f-]{36}\\.(pdf|doc|docx|jpg|jpeg|png|tif|tiff)$`, 'i').test(storagePath);
    if (!ownedObjectPath) {
      return res.status(400).json({ error: 'Only your own imported file can be removed.' });
    }
    const { error } = await auth.client.storage.from('wisdom-source-documents').remove([storagePath]);
    if (error) return res.status(502).json({ error: `Could not remove the private source file: ${error.message}` });
    return res.status(200).json({ removed: true });
  });

  router.use((error, _req, res, _next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: `Documents must be ${Math.ceil(maxFileBytes / (1024 * 1024))} MiB or smaller.` });
    return res.status(400).json({ error: 'The import request could not be read.' });
  });
  return router;
}
