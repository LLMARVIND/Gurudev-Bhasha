import { createHmac, createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import express from 'express';
import { createExpressConnectMiddleware } from './express-connect-middleware.mjs';
import { detectWisdomDocument, safeFileName, scanWithClamAv, MAX_WISDOM_DOCUMENT_BYTES } from './wisdom-import.mjs';

const ROOT_FOLDER_NAME = 'AOL_WISDOM_LIBRARY';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME_TYPE = 'application/vnd.google-apps.shortcut';
const STATE_COOKIE = 'wisdom_drive_oauth_state';
const STATE_TTL_SECONDS = 600;
const DEFAULT_TOKEN_STORE_PATH = path.resolve(process.cwd(), 'private', 'wisdom-drive-connections.json');

export function createFileTokenStore(filePath = DEFAULT_TOKEN_STORE_PATH) {
  let writeQueue = Promise.resolve();

  const serialize = (operation) => {
    const result = writeQueue.then(operation);
    writeQueue = result.catch(() => {});
    return result;
  };

  const readRecords = async () => {
    try {
      const contents = await readFile(filePath, 'utf8');
      const records = JSON.parse(contents);
      if (!Array.isArray(records) || records.some((record) => !record || typeof record.owner_id !== 'string')) {
        throw new Error('Google Drive token store has an invalid format.');
      }
      return records;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };

  const writeRecords = async (records) => {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporaryPath = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
    let handle;
    try {
      handle = await open(temporaryPath, 'wx', 0o600);
      await handle.writeFile(`${JSON.stringify(records)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(temporaryPath, filePath);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await unlink(temporaryPath).catch(() => {});
      throw error;
    }
  };

  return {
    get(ownerId) {
      return serialize(async () => (await readRecords()).find((record) => record.owner_id === ownerId) ?? null);
    },
    upsert(record) {
      return serialize(async () => {
        const records = await readRecords();
        const existingIndex = records.findIndex((entry) => entry.owner_id === record.owner_id);
        if (existingIndex < 0) records.push(record);
        else records[existingIndex] = record;
        await writeRecords(records);
      });
    },
    delete(ownerId) {
      return serialize(async () => {
        const records = await readRecords();
        const retained = records.filter((record) => record.owner_id !== ownerId);
        if (retained.length !== records.length) await writeRecords(retained);
      });
    },
  };
}

function readEncryptionKey(value) {
  if (!value) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) {
    throw new Error('GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

export function encryptGoogleDriveToken(token, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptGoogleDriveToken(encrypted, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function createSignedState(userId, clientSecret, now) {
  const payload = Buffer.from(JSON.stringify({
    userId,
    nonce: randomBytes(32).toString('base64url'),
    expiresAt: now + STATE_TTL_SECONDS * 1000,
  })).toString('base64url');
  const signature = createHmac('sha256', clientSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySignedState(state, clientSecret, now) {
  if (typeof state !== 'string' || state.length > 2048) return null;
  const [payload, signature, extra] = state.split('.');
  if (!payload || !signature || extra) return null;
  const expected = createHmac('sha256', clientSecret).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof parsed.userId !== 'string' || !parsed.userId || parsed.expiresAt < now) return null;
    return parsed;
  } catch {
    return null;
  }
}

function cookieValue(req, name) {
  const cookies = req.get('cookie')?.split(';') ?? [];
  const cookie = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : '';
}

function secureCookie(req) {
  return req.secure || req.get('x-forwarded-proto')?.split(',')[0].trim() === 'https';
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function createUserClient(settings, token) {
  if (!settings.supabaseUrl || !settings.publishableKey) {
    throw new Error('Supabase server configuration is missing.');
  }
  return settings.clientFactory(settings.supabaseUrl, settings.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

async function authenticate(req, res, settings) {
  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    res.status(401).json({ error: 'Sign in to connect Google Drive.' });
    return null;
  }
  try {
    const client = createUserClient(settings, token);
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

async function syncDriveObject(client, ownerId, {
  objectType,
  logicalId,
  driveFileId,
  driveFolderId = null,
  connectionStatus = null,
  connectedAt = null,
}) {
  const { error } = await client.from('wisdom_drive_objects').upsert({
    owner_id: ownerId,
    object_type: objectType,
    logical_id: logicalId,
    drive_file_id: driveFileId,
    drive_folder_id: driveFolderId,
    connection_status: connectionStatus,
    connected_at: connectedAt,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'owner_id,object_type,logical_id' });
  if (error) {
    throw new Error(`Could not save Google Drive ownership metadata: ${error.message}`);
  }
}

function callbackUrl(settings) {
  return settings.redirectUri;
}

function studioRedirect(settings, status) {
  return new URL(`/wisdom-studio/library?drive=${status}`, new URL(settings.redirectUri).origin).toString();
}

function setStateCookie(req, res, state) {
  const secure = secureCookie(req) ? '; Secure' : '';
  res.set('Set-Cookie', `${STATE_COOKIE}=${state}; HttpOnly; SameSite=Lax; Path=/api/wisdom/drive/oauth/callback; Max-Age=${STATE_TTL_SECONDS}${secure}`);
}

function clearStateCookie(req, res) {
  const secure = secureCookie(req) ? '; Secure' : '';
  res.set('Set-Cookie', `${STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/wisdom/drive/oauth/callback; Max-Age=0${secure}`);
}

async function googleJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error('Google Drive could not complete the requested operation.');
  return body ?? {};
}

async function ensureRootFolder(fetchImpl, accessToken, userId) {
  const query = `name = '${ROOT_FOLDER_NAME}' and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false and appProperties has { key='aolWisdomOwner' and value='${userId}' }`;
  const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
  listUrl.searchParams.set('q', query);
  listUrl.searchParams.set('spaces', 'drive');
  listUrl.searchParams.set('pageSize', '10');
  listUrl.searchParams.set('fields', 'files(id,name,mimeType)');
  const headers = { authorization: `Bearer ${accessToken}` };
  const existing = await googleJson(fetchImpl, listUrl, { headers });
  const match = existing.files?.find((file) => file.mimeType === FOLDER_MIME_TYPE && typeof file.id === 'string');
  if (match) return match.id;

  const created = await googleJson(fetchImpl, 'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: ROOT_FOLDER_NAME,
      mimeType: FOLDER_MIME_TYPE,
      appProperties: { aolWisdomOwner: userId },
    }),
  });
  if (typeof created.id !== 'string' || created.mimeType !== FOLDER_MIME_TYPE) {
    throw new Error('Google Drive did not return the new library folder.');
  }
  return created.id;
}

async function driveRequest(fetchImpl, accessToken, url, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    headers: { ...options.headers, authorization: `Bearer ${accessToken}` },
    signal: options.signal ?? AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Google Drive could not complete the requested operation.');
  if (response.status === 204) return null;
  return response.json();
}

async function refreshAccessToken(settings, connection) {
  const refreshToken = decryptGoogleDriveToken({
    ciphertext: connection.refresh_token_ciphertext,
    iv: connection.refresh_token_iv,
    tag: connection.refresh_token_tag,
  }, settings.encryptionKey);
  const tokens = await googleJson(settings.fetchImpl, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: settings.googleClientId,
      client_secret: settings.googleClientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (typeof tokens.access_token !== 'string') {
    throw new Error('Google did not return an access token.');
  }
  if (typeof tokens.refresh_token === 'string') {
    const encrypted = encryptGoogleDriveToken(tokens.refresh_token, settings.encryptionKey);
    await settings.tokenStore.upsert({
      ...connection,
      refresh_token_ciphertext: encrypted.ciphertext,
      refresh_token_iv: encrypted.iv,
      refresh_token_tag: encrypted.tag,
    });
  }
  return tokens.access_token;
}

async function listDriveFiles(settings, accessToken, rootFolderId, predicate) {
  const files = [];
  let pageToken = '';
  do {
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('q', `'${rootFolderId}' in parents and trashed = false and ${predicate}`);
    url.searchParams.set('spaces', 'drive');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,appProperties,webViewLink)');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const result = await driveRequest(settings.fetchImpl, accessToken, url);
    files.push(...(result.files ?? []));
    pageToken = result.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

async function createBookFolder(settings, accessToken, rootFolderId, userId, bookId) {
  const existingFolders = await listDriveFiles(
    settings,
    accessToken,
    rootFolderId,
    `name = 'book-${bookId}' and mimeType = '${FOLDER_MIME_TYPE}' and appProperties has { key='aolWisdomType' and value='book-folder' } and appProperties has { key='aolWisdomBookId' and value='${bookId}' }`,
  );
  const existing = existingFolders.find((file) => file.appProperties?.aolWisdomOwner === userId);
  if (existing) return existing;
  const folder = await driveRequest(
    settings.fetchImpl,
    accessToken,
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,parents,appProperties',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `book-${bookId}`,
        mimeType: FOLDER_MIME_TYPE,
        parents: [rootFolderId],
        appProperties: { aolWisdomOwner: userId, aolWisdomType: 'book-folder', aolWisdomBookId: bookId },
      }),
    },
  );
  if (!folder.id || folder.mimeType !== FOLDER_MIME_TYPE) {
    throw new Error('Google Drive did not return the new book folder.');
  }
  return folder;
}

async function createBookSourceShortcut(settings, accessToken, folderId, userId, bookId, sourceFile) {
  const existingShortcuts = await listDriveFiles(
    settings,
    accessToken,
    folderId,
    `mimeType = '${SHORTCUT_MIME_TYPE}' and appProperties has { key='aolWisdomType' and value='source-shortcut' } and appProperties has { key='aolWisdomBookId' and value='${bookId}' }`,
  );
  const existing = existingShortcuts.find((file) => file.appProperties?.aolWisdomOwner === userId
    && file.appProperties?.aolWisdomSourceFileId === sourceFile.id);
  if (existing) return existing;
  const shortcut = await driveRequest(
    settings.fetchImpl,
    accessToken,
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,parents,appProperties,shortcutDetails',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: sourceFile.name,
        mimeType: SHORTCUT_MIME_TYPE,
        parents: [folderId],
        shortcutDetails: { targetId: sourceFile.id },
        appProperties: {
          aolWisdomOwner: userId,
          aolWisdomType: 'source-shortcut',
          aolWisdomBookId: bookId,
          aolWisdomSourceFileId: sourceFile.id,
        },
      }),
    },
  );
  if (shortcut.mimeType !== SHORTCUT_MIME_TYPE || shortcut.shortcutDetails?.targetId !== sourceFile.id) {
    throw new Error('Google Drive did not return the source shortcut for this book.');
  }
  return shortcut;
}

async function searchDriveFiles(settings, accessToken, predicate) {
  const files = [];
  let pageToken = '';
  do {
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('q', `trashed = false and ${predicate}`);
    url.searchParams.set('spaces', 'drive');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,appProperties,webViewLink)');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const result = await driveRequest(settings.fetchImpl, accessToken, url);
    files.push(...(result.files ?? []));
    pageToken = result.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

async function readDriveBytes(settings, accessToken, fileId) {
  const response = await settings.fetchImpl(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30000) },
  );
  if (!response.ok) throw new Error('Google Drive could not read this source document.');
  return Buffer.from(await response.arrayBuffer());
}

async function updateDriveAppProperties(settings, accessToken, fileId, appProperties) {
  return driveRequest(
    settings.fetchImpl,
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,appProperties`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appProperties }),
    },
  );
}

async function uploadDriveFile(settings, accessToken, {
  id,
  name,
  mimeType,
  parentId,
  appProperties,
  bytes,
}) {
  const metadata = { name, mimeType, appProperties };
  if (parentId && !id) metadata.parents = [parentId];
  const endpoint = new URL(id
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}`
    : 'https://www.googleapis.com/upload/drive/v3/files');
  endpoint.searchParams.set('uploadType', 'resumable');
  endpoint.searchParams.set('fields', 'id,name,mimeType,parents,appProperties');
  const start = await settings.fetchImpl(endpoint, {
    method: id ? 'PATCH' : 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-type': mimeType,
      'x-upload-content-length': String(bytes.length),
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(30000),
  });
  if (!start.ok) throw new Error('Google Drive could not start saving the file.');
  const uploadUrl = start.headers.get('location');
  if (!uploadUrl) throw new Error('Google Drive did not return a file upload session.');
  const uploaded = await settings.fetchImpl(uploadUrl, {
    method: 'PUT',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': mimeType },
    body: bytes,
    signal: AbortSignal.timeout(120000),
  });
  if (!uploaded.ok) throw new Error('Google Drive could not save the file.');
  return uploaded.json();
}

async function readDriveJson(settings, accessToken, fileId) {
  const response = await settings.fetchImpl(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30000) },
  );
  if (!response.ok) throw new Error('Google Drive could not read this library document.');
  try {
    return await response.json();
  } catch {
    throw new Error('A library JSON document in Google Drive is invalid.');
  }
}

const LIBRARY_SCHEMA_VERSION = 1;
const LIBRARY_INDEX_NAME = 'aol-wisdom-library-index.json';

async function getLibraryIndex(settings, accessToken, rootFolderId, userId) {
  const files = await listDriveFiles(
    settings,
    accessToken,
    rootFolderId,
    `name = '${LIBRARY_INDEX_NAME}' and appProperties has { key='aolWisdomType' and value='library-index' }`,
  );
  const indexFile = files.find((file) => file.appProperties?.aolWisdomOwner === userId);
  if (!indexFile) {
    return {
      file: null,
      data: { schemaVersion: LIBRARY_SCHEMA_VERSION, books: [] },
    };
  }
  const data = await readDriveJson(settings, accessToken, indexFile.id);
  if (data.schemaVersion !== LIBRARY_SCHEMA_VERSION || !Array.isArray(data.books)) {
    throw new Error('The AOL Wisdom library index has an unsupported format.');
  }
  return { file: indexFile, data };
}

async function saveLibraryIndex(settings, accessToken, rootFolderId, userId, index, client = null) {
  const bytes = Buffer.from(JSON.stringify(index.data), 'utf8');
  const saved = await uploadDriveFile(settings, accessToken, {
    id: index.file?.id,
    name: LIBRARY_INDEX_NAME,
    mimeType: 'application/json',
    parentId: rootFolderId,
    appProperties: { aolWisdomOwner: userId, aolWisdomType: 'library-index' },
    bytes,
  });
  if (client) {
    await syncDriveObject(client, userId, {
      objectType: 'library_index',
      logicalId: 'index',
      driveFileId: saved.id,
      driveFolderId: rootFolderId,
    });
  }
  return saved;
}

async function getBookDocument(settings, accessToken, rootFolderId, userId, bookId) {
  if (!/^[0-9a-f-]{36}$/i.test(bookId)) return null;
  const files = await listDriveFiles(
    settings,
    accessToken,
    rootFolderId,
    `name = 'book-${bookId}.json' and appProperties has { key='aolWisdomType' and value='book' }`,
  );
  let file = files.find((entry) => entry.appProperties?.aolWisdomOwner === userId);
  if (!file) {
    const { data: index } = await getLibraryIndex(settings, accessToken, rootFolderId, userId);
    const summary = index.books.find((entry) => entry.id === bookId);
    if (typeof summary?.drive_file_id !== 'string') return null;
    const metadata = await driveRequest(
      settings.fetchImpl,
      accessToken,
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(summary.drive_file_id)}?fields=id,name,mimeType,parents,appProperties`,
    );
    if (metadata.appProperties?.aolWisdomOwner !== userId
      || metadata.appProperties?.aolWisdomType !== 'book'
      || metadata.appProperties?.aolWisdomBookId !== bookId) return null;
    file = metadata;
  }
  const data = await readDriveJson(settings, accessToken, file.id);
  if (data.schemaVersion !== LIBRARY_SCHEMA_VERSION || data.book?.id !== bookId
    || !Array.isArray(data.chapters) || !Array.isArray(data.paragraphs)) {
    throw new Error('A book document in Google Drive has an unsupported format.');
  }
  data.paragraphs = data.paragraphs.map((paragraph) => {
    if (Array.isArray(paragraph.versions)) return paragraph;
    const version = Number.isSafeInteger(paragraph.version) && paragraph.version > 0 ? paragraph.version : 1;
    const status = ['draft', 'in_review', 'approved'].includes(paragraph.status) ? paragraph.status : 'draft';
    return {
      ...paragraph,
      version,
      status,
      final_translation: typeof paragraph.final_translation === 'string' ? paragraph.final_translation : '',
      versions: [{
        id: `legacy-${paragraph.id}-${version}`,
        version,
        final_translation: typeof paragraph.final_translation === 'string' ? paragraph.final_translation : '',
        status,
        created_at: typeof paragraph.updated_at === 'string' ? paragraph.updated_at : new Date(0).toISOString(),
      }],
    };
  });
  return { file, data };
}

async function saveBookDocument(settings, accessToken, rootFolderId, userId, book, document, existingFile = null, client = null) {
  const bytes = Buffer.from(JSON.stringify(document), 'utf8');
  const saved = await uploadDriveFile(settings, accessToken, {
    id: existingFile?.id,
    name: `book-${book.id}.json`,
    mimeType: 'application/json',
    parentId: book.drive_folder_id || rootFolderId,
    appProperties: {
      aolWisdomOwner: userId,
      aolWisdomType: 'book',
      aolWisdomBookId: book.id,
      ...(book.import_id ? { aolWisdomImportId: book.import_id } : {}),
      ...(book.request_id ? { aolWisdomRequestId: book.request_id } : {}),
    },
    bytes,
  });
  if (client) {
    await syncDriveObject(client, userId, {
      objectType: 'book',
      logicalId: book.id,
      driveFileId: saved.id,
      driveFolderId: rootFolderId,
    });
  }
  return saved;
}

function bookSummary(book, fileId = null) {
  const { id, title, author, source_language, target_language, publication_status, updated_at } = book;
  return {
    id,
    title,
    author,
    source_language,
    target_language,
    publication_status,
    updated_at,
    ...(fileId ? { drive_file_id: fileId } : {}),
    ...(book.drive_folder_id ? { drive_folder_id: book.drive_folder_id } : {}),
    ...(book.source_file?.fileId ? { source_file_id: book.source_file.fileId } : {}),
    ...(book.import_id ? { import_id: book.import_id } : {}),
    ...(book.request_id ? { request_id: book.request_id } : {}),
  };
}

function newParagraph(chapterId, position, originalText, pageNumber = null) {
  const now = new Date().toISOString();
  const paragraph = {
    id: randomUUID(),
    chapter_id: chapterId,
    position,
    page_number: pageNumber,
    original_text: originalText,
    ai_translation: null,
    final_translation: '',
    status: 'draft',
    version: 1,
    updated_at: now,
  };
  return {
    ...paragraph,
    versions: [{
      id: randomUUID(),
      version: 1,
      final_translation: '',
      status: 'draft',
      created_at: now,
    }],
  };
}

async function serializeByKey(locks, key, operation) {
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  locks.set(key, current);
  try {
    return await current;
  } finally {
    if (locks.get(key) === current) locks.delete(key);
  }
}

function validateBookInput(input) {
  if (!input || typeof input.title !== 'string' || !input.title.trim()
    || typeof input.source_language !== 'string' || !input.source_language.trim()
    || typeof input.target_language !== 'string' || !input.target_language.trim()) {
    throw Object.assign(new Error('Book title and both languages are required.'), { statusCode: 400 });
  }
}

export function createWisdomDriveRouter({
  supabaseUrl = '',
  publishableKey = '',
  googleClientId = '',
  googleClientSecret = '',
  redirectUri = '',
  tokenEncryptionKey = '',
  tokenStorePath = DEFAULT_TOKEN_STORE_PATH,
  tokenStore = createFileTokenStore(tokenStorePath),
  clamavHost = '',
  clamavPort = 3310,
  maxFileBytes = MAX_WISDOM_DOCUMENT_BYTES,
  scanBuffer = scanWithClamAv,
  clientFactory = createClient,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  const encryptionKey = readEncryptionKey(tokenEncryptionKey);
  let redirectUrl = '';
  if (redirectUri) {
    try {
      const parsed = new URL(redirectUri);
      const localHttp = parsed.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
      if ((!localHttp && parsed.protocol !== 'https:') || parsed.username || parsed.password || parsed.hash) {
        throw new Error();
      }
      redirectUrl = parsed.toString();
    } catch {
      throw new Error('GOOGLE_DRIVE_REDIRECT_URI must be an absolute HTTP(S) callback URL.');
    }
  }
  const settings = {
    supabaseUrl,
    publishableKey,
    googleClientId,
    googleClientSecret,
    redirectUri: redirectUrl,
    encryptionKey,
    tokenStore,
    clamavHost,
    clamavPort,
    maxFileBytes,
    scanBuffer,
    clientFactory,
    fetchImpl,
  };
  const missingConfiguration = [
    ...(!supabaseUrl ? ['SUPABASE_URL or VITE_SUPABASE_URL'] : []),
    ...(!publishableKey ? ['SUPABASE_PUBLISHABLE_KEY or VITE_SUPABASE_PUBLISHABLE_KEY'] : []),
    ...(!googleClientId ? ['GOOGLE_DRIVE_CLIENT_ID'] : []),
    ...(!googleClientSecret ? ['GOOGLE_DRIVE_CLIENT_SECRET'] : []),
    ...(!redirectUrl ? ['GOOGLE_DRIVE_REDIRECT_URI'] : []),
    ...(!encryptionKey ? ['GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY'] : []),
    ...(!tokenStore ? ['GOOGLE_DRIVE_TOKEN_STORE_PATH'] : []),
    ...(typeof fetchImpl !== 'function' ? ['server fetch support'] : []),
  ];
  const configured = missingConfiguration.length === 0;
  const router = express.Router();
  const importLocks = new Map();
  settings.fetchImpl = fetchImpl;
  const getDriveContext = async (req, res) => {
    const identity = await authenticate(req, res, settings);
    if (!identity) return null;
    const { user, client } = identity;
    if (!configured) {
      res.status(503).json({ error: 'Google Drive connection is not configured on the server.' });
      return null;
    }
    let connection;
    try {
      connection = await tokenStore.get(user.id);
    } catch {
      res.status(503).json({ error: 'Could not read your Google Drive connection.' });
      return null;
    }
    if (!connection) {
      res.status(409).json({ error: 'Connect Google Drive before using the Wisdom library.' });
      return null;
    }
    let accessToken;
    try {
      accessToken = await refreshAccessToken(settings, connection);
    } catch {
      res.status(502).json({ error: 'Could not refresh your Google Drive connection.' });
      return null;
    }
    try {
      await syncDriveObject(client, user.id, {
        objectType: 'library_root',
        logicalId: 'root',
        driveFileId: connection.root_folder_id,
        connectionStatus: 'connected',
        connectedAt: connection.connected_at,
      });
      return { user, client, connection, accessToken, rootFolderId: connection.root_folder_id };
    } catch (error) {
      res.status(503).json({ error: error.message || 'Could not verify Google Drive ownership metadata.' });
      return null;
    }
  };

  router.post('/api/wisdom/import/upload', express.raw({ type: () => true, limit: maxFileBytes }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length < 8 || req.body.length > maxFileBytes) {
        return res.status(413).json({ error: `Documents must be between 8 bytes and ${Math.ceil(maxFileBytes / (1024 * 1024))} MiB.` });
      }
      let rawName;
      try {
        rawName = decodeURIComponent(req.get('x-file-name') ?? '');
      } catch {
        return res.status(400).json({ error: 'The file name is invalid.' });
      }
      const fileName = safeFileName(rawName);
      const detected = detectWisdomDocument(fileName, req.body, req.get('x-file-type') ?? '');
      const importId = req.get('x-import-id');
      if (typeof importId !== 'string' || !/^[0-9a-f-]{36}$/i.test(importId)) {
        return res.status(400).json({ error: 'A valid import ID is required for safe retries.' });
      }
      let malwareScan = 'not_configured';
      if (settings.clamavHost) {
        try {
          await settings.scanBuffer(req.body, { host: settings.clamavHost, port: settings.clamavPort });
          malwareScan = 'clean';
        } catch (error) {
          const status = error.message.includes('Malware was detected') ? 422 : 503;
          return res.status(status).json({
            error: status === 422 ? error.message : 'Malware scanning is configured but currently unavailable. The upload was blocked.',
          });
        }
      }
      const existing = await listDriveFiles(
        settings,
        context.accessToken,
        context.rootFolderId,
        `appProperties has { key='aolWisdomImportId' and value='${importId}' } and appProperties has { key='aolWisdomType' and value='source' }`,
      );
      let uploaded;
      if (existing.length) {
        const source = existing.find((file) => file.appProperties?.aolWisdomOwner === context.user.id);
        if (!source) return res.status(409).json({ error: 'This import ID is already associated with another Drive object.' });
        const existingBytes = await readDriveBytes(settings, context.accessToken, source.id);
        if (!existingBytes.equals(req.body)) {
          return res.status(409).json({ error: 'This import ID already belongs to a different source document.' });
        }
        uploaded = source;
      } else {
        uploaded = await uploadDriveFile(settings, context.accessToken, {
          name: fileName,
          mimeType: detected.mime,
          parentId: context.rootFolderId,
          appProperties: {
            aolWisdomOwner: context.user.id,
            aolWisdomType: 'source',
            aolWisdomImportId: importId,
          },
          bytes: req.body,
        });
      }
      await syncDriveObject(context.client, context.user.id, {
        objectType: 'import_source',
        logicalId: uploaded.id,
        driveFileId: uploaded.id,
        driveFolderId: context.rootFolderId,
      });
      return res.status(existing.length ? 200 : 201).json({
        fileId: uploaded.id,
        fileName,
        fileType: detected.type,
        mimeType: detected.mime,
        sizeBytes: req.body.length,
        malwareScan,
        reused: existing.length > 0,
      });
    } catch (error) {
      const status = error.statusCode ?? (error.message.includes('Malware was detected') ? 422 : 502);
      return res.status(status).json({ error: error.message || 'The original document could not be saved to Google Drive.' });
    }
  });

  router.get('/api/wisdom/import/queue', async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const [sourceFiles, recordFiles] = await Promise.all([
        listDriveFiles(
          settings,
          context.accessToken,
          context.rootFolderId,
          `appProperties has { key='aolWisdomType' and value='source' }`,
        ),
        listDriveFiles(
          settings,
          context.accessToken,
          context.rootFolderId,
          `appProperties has { key='aolWisdomType' and value='import-record' }`,
        ),
      ]);
      const records = new Map();
      for (const recordFile of recordFiles) {
        if (recordFile.appProperties?.aolWisdomOwner !== context.user.id) continue;
        const record = await readDriveJson(settings, context.accessToken, recordFile.id);
        if (record.owner_id === context.user.id && typeof record.import_id === 'string') {
          records.set(record.import_id, record);
        }
      }
      const queue = sourceFiles
        .filter((file) => file.appProperties?.aolWisdomOwner === context.user.id)
        .map((file) => {
          const importId = file.appProperties?.aolWisdomImportId || file.id;
          const record = records.get(importId);
          return {
            import_id: importId,
            file_id: file.id,
            file_name: file.name,
            mime_type: file.mimeType,
            size_bytes: record?.size_bytes ?? null,
            status: record?.status ?? 'uploaded',
            ...(record ?? {}),
          };
        })
        .filter((record) => record.status !== 'dismissed');
      return res.set('Cache-Control', 'no-store').json({ imports: queue });
    } catch (error) {
      console.error('Wisdom Studio import queue read failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.status(502).json({ error: 'Could not restore pending uploads from Google Drive.' });
    }
  });

  router.get('/api/wisdom/import/queue/:importId/file', async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const files = await listDriveFiles(
        settings,
        context.accessToken,
        context.rootFolderId,
        `appProperties has { key='aolWisdomType' and value='source' }`,
      );
      const source = files.find((file) => file.appProperties?.aolWisdomOwner === context.user.id
        && (file.appProperties?.aolWisdomImportId === req.params.importId || file.id === req.params.importId));
      if (!source) return res.status(404).json({ error: 'The source file was not found in your private library.' });
      const bytes = await readDriveBytes(settings, context.accessToken, source.id);
      res.set('Cache-Control', 'no-store');
      res.set('Content-Type', source.mimeType || 'application/octet-stream');
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(source.name)}`);
      return res.send(bytes);
    } catch (error) {
      console.error('Wisdom Studio source document restore failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.status(502).json({ error: 'Could not restore the original document from Google Drive.' });
    }
  });

  router.post('/api/wisdom/import/queue', express.json({ limit: '10mb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    const input = req.body;
    if (!input || typeof input.import_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.import_id)
      || typeof input.file_id !== 'string' || typeof input.status !== 'string') {
      return res.status(400).json({ error: 'The import queue record is invalid.' });
    }
    try {
      const sourceFiles = await listDriveFiles(
        settings,
        context.accessToken,
        context.rootFolderId,
        `appProperties has { key='aolWisdomType' and value='source' }`,
      );
      const source = sourceFiles.find((file) => file.id === input.file_id
        && file.appProperties?.aolWisdomOwner === context.user.id);
      if (!source) return res.status(404).json({ error: 'The source document is not owned by this account.' });
      const allowedStatuses = new Set(['uploaded', 'ready', 'added', 'dismissed', 'error']);
      if (!allowedStatuses.has(input.status)
        || (input.sections !== undefined && (!Array.isArray(input.sections) || input.sections.length > 1000))) {
        return res.status(400).json({ error: 'The import queue record contains invalid processing data.' });
      }
      if (source.appProperties?.aolWisdomImportId !== input.import_id) {
        await updateDriveAppProperties(settings, context.accessToken, source.id, {
          ...source.appProperties,
          aolWisdomImportId: input.import_id,
        });
      }
      const record = {
        schema_version: 1,
        owner_id: context.user.id,
        import_id: input.import_id,
        file_id: source.id,
        file_name: source.name,
        mime_type: source.mimeType,
        size_bytes: Number.isSafeInteger(input.size_bytes) ? input.size_bytes : 0,
        status: input.status,
        title: typeof input.title === 'string' ? input.title.slice(0, 300) : '',
        author: typeof input.author === 'string' ? input.author.slice(0, 300) : '',
        source_language: typeof input.source_language === 'string' ? input.source_language.slice(0, 100) : 'English',
        processed_language: typeof input.processed_language === 'string' ? input.processed_language.slice(0, 100) : '',
        target_language: typeof input.target_language === 'string' ? input.target_language.slice(0, 100) : 'Bengali',
        document_type: typeof input.document_type === 'string' ? input.document_type.slice(0, 100) : '',
        category: typeof input.category === 'string' ? input.category.slice(0, 100) : 'General',
        description: typeof input.description === 'string' ? input.description.slice(0, 2000) : '',
        permission_confirmed: input.permission_confirmed === true,
        page_count: Number.isSafeInteger(input.page_count) ? input.page_count : null,
        ocr_completed: input.ocr_completed === true,
        malware_scan: input.malware_scan === 'clean' ? 'clean' : 'not_configured',
        book_id: typeof input.book_id === 'string' ? input.book_id : '',
        sections: Array.isArray(input.sections) ? input.sections : [],
        updated_at: new Date().toISOString(),
      };
      const records = await listDriveFiles(
        settings,
        context.accessToken,
        context.rootFolderId,
        `appProperties has { key='aolWisdomType' and value='import-record' } and appProperties has { key='aolWisdomImportId' and value='${input.import_id}' }`,
      );
      const existing = records.find((file) => file.appProperties?.aolWisdomOwner === context.user.id);
      const saved = await uploadDriveFile(settings, context.accessToken, {
        id: existing?.id,
        name: `import-${input.import_id}.json`,
        mimeType: 'application/json',
        parentId: context.rootFolderId,
        appProperties: {
          aolWisdomOwner: context.user.id,
          aolWisdomType: 'import-record',
          aolWisdomImportId: input.import_id,
        },
        bytes: Buffer.from(JSON.stringify(record), 'utf8'),
      });
      await syncDriveObject(context.client, context.user.id, {
        objectType: 'import_record',
        logicalId: input.import_id,
        driveFileId: saved.id,
        driveFolderId: context.rootFolderId,
      });
      return res.json({ saved: true });
    } catch (error) {
      console.error('Wisdom Studio import queue save failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.status(502).json({ error: 'Could not save the import record in Google Drive.' });
    }
  });

  router.get('/api/wisdom/library/books', async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const { data } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      return res.set('Cache-Control', 'no-store').json({
        books: [...data.books].sort((left, right) => right.updated_at.localeCompare(left.updated_at)),
      });
    } catch {
      return res.status(502).json({ error: 'Unable to load your studio data from Google Drive.' });
    }
  });

  router.post('/api/wisdom/library/books', express.json({ limit: '2mb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const input = req.body;
      validateBookInput(input);
      if (typeof input.chapter_title !== 'string' || !input.chapter_title.trim()) {
        return res.status(400).json({ error: 'A first chapter title is required.' });
      }
      if (typeof input.original_text !== 'string' || input.original_text.length > 1_500_000) {
        return res.status(400).json({ error: 'The original text is invalid or too large.' });
      }
      if (input.request_id !== undefined && (typeof input.request_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.request_id))) {
        return res.status(400).json({ error: 'The create request ID is invalid.' });
      }
      const { data: indexData, file: indexFile } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      if (input.request_id) {
        const indexed = indexData.books.find((summary) => summary.request_id === input.request_id);
        if (indexed) return res.json({ id: indexed.id, fileId: indexed.drive_file_id, existing: true });
        const requestFiles = await searchDriveFiles(
          settings,
          context.accessToken,
          `appProperties has { key='aolWisdomRequestId' and value='${input.request_id}' } and appProperties has { key='aolWisdomType' and value='book' }`,
        );
        const orphan = requestFiles.find((file) => file.appProperties?.aolWisdomOwner === context.user.id);
        if (orphan) {
          const recovered = await readDriveJson(settings, context.accessToken, orphan.id);
          if (recovered.book?.request_id === input.request_id) {
            indexData.books.push(bookSummary(recovered.book, orphan.id));
            await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
            await syncDriveObject(context.client, context.user.id, {
              objectType: 'book',
              logicalId: recovered.book.id,
              driveFileId: orphan.id,
              driveFolderId: context.rootFolderId,
            });
            return res.json({ id: recovered.book.id, fileId: orphan.id, existing: true });
          }
        }
      }
      const now = new Date().toISOString();
      const bookId = input.request_id || randomUUID();
      const bookFolder = await createBookFolder(
        settings,
        context.accessToken,
        context.rootFolderId,
        context.user.id,
        bookId,
      );
      await syncDriveObject(context.client, context.user.id, {
        objectType: 'book_folder',
        logicalId: bookId,
        driveFileId: bookFolder.id,
        driveFolderId: context.rootFolderId,
      });
      const book = {
        id: bookId,
        drive_folder_id: bookFolder.id,
        title: input.title.trim(),
        author: typeof input.author === 'string' && input.author.trim() ? input.author.trim() : null,
        source_language: input.source_language.trim(),
        target_language: input.target_language.trim(),
        publication_status: 'draft',
        created_at: now,
        updated_at: now,
        ...(input.request_id ? { request_id: input.request_id } : {}),
      };
      const chapter = {
        id: randomUUID(),
        book_id: book.id,
        title: input.chapter_title.trim(),
        position: 1,
        created_at: now,
        updated_at: now,
      };
      const document = {
        schemaVersion: LIBRARY_SCHEMA_VERSION,
        book,
        chapters: [chapter],
        paragraphs: input.original_text.trim() ? [newParagraph(chapter.id, 1, input.original_text.trim())] : [],
      };
      const bookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, book, document, null, context.client);
      indexData.books.push(bookSummary(book, bookFile.id));
      await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
      return res.status(201).json({ id: book.id, fileId: bookFile.id });
    } catch (error) {
      return res.status(error.statusCode ?? 502).json({ error: error.statusCode ? error.message : 'Unable to create the book in Google Drive.' });
    }
  });

  router.post('/api/wisdom/library/import', express.json({ limit: '10mb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const input = req.body;
      validateBookInput(input);
      if (input.usage_permission_confirmed !== true
        || typeof input.import_id !== 'string'
        || !/^[0-9a-f-]{36}$/i.test(input.import_id)
        || typeof input.fileId !== 'string'
        || !Array.isArray(input.sections)
        || !input.sections.length
        || input.sections.length > 1000) {
        return res.status(400).json({ error: 'Confirm document permission and provide a valid import ID, source file and extracted sections.' });
      }
      const sourceFiles = await listDriveFiles(
        settings,
        context.accessToken,
        context.rootFolderId,
        `appProperties has { key='aolWisdomType' and value='source' }`,
      );
      const sourceFile = sourceFiles.find((file) => file.id === input.fileId
        && file.appProperties?.aolWisdomOwner === context.user.id);
      if (!sourceFile) return res.status(400).json({ error: 'The original document is not in your private Google Drive library.' });
      if (sourceFile.appProperties?.aolWisdomImportId !== input.import_id) {
        await updateDriveAppProperties(settings, context.accessToken, sourceFile.id, {
          ...sourceFile.appProperties,
          aolWisdomImportId: input.import_id,
        });
      }

      const imported = await serializeByKey(
        importLocks,
        `${context.user.id}:${input.import_id}`,
        async () => {
          const { data: indexData, file: indexFile } = await getLibraryIndex(
            settings,
            context.accessToken,
            context.rootFolderId,
            context.user.id,
          );
          const indexed = indexData.books.find((summary) => summary.import_id === input.import_id
            || summary.source_file_id === sourceFile.id);
          if (indexed) return { id: indexed.id, existing: true };

          const importFiles = await searchDriveFiles(
            settings,
            context.accessToken,
            `appProperties has { key='aolWisdomImportId' and value='${input.import_id}' } and appProperties has { key='aolWisdomType' and value='book' }`,
          );
          for (const candidate of importFiles) {
            if (candidate.appProperties?.aolWisdomOwner !== context.user.id) continue;
            const recovered = await readDriveJson(settings, context.accessToken, candidate.id);
            if (recovered.book?.source_file?.fileId !== sourceFile.id
              && recovered.book?.import_id !== input.import_id) continue;
            indexData.books.push(bookSummary(recovered.book, candidate.id));
            await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
            await syncDriveObject(context.client, context.user.id, {
              objectType: 'book',
              logicalId: recovered.book.id,
              driveFileId: candidate.id,
              driveFolderId: context.rootFolderId,
            });
            return { id: recovered.book.id, existing: true };
          }

          const now = new Date().toISOString();
          const bookFolder = await createBookFolder(
            settings,
            context.accessToken,
            context.rootFolderId,
            context.user.id,
            input.import_id,
          );
          await syncDriveObject(context.client, context.user.id, {
            objectType: 'book_folder',
            logicalId: input.import_id,
            driveFileId: bookFolder.id,
            driveFolderId: context.rootFolderId,
          });
          const sourceShortcut = await createBookSourceShortcut(
            settings,
            context.accessToken,
            bookFolder.id,
            context.user.id,
            input.import_id,
            sourceFile,
          );
          await syncDriveObject(context.client, context.user.id, {
            objectType: 'source_shortcut',
            logicalId: input.import_id,
            driveFileId: sourceShortcut.id,
            driveFolderId: bookFolder.id,
          });
          const book = {
            id: input.import_id,
            drive_folder_id: bookFolder.id,
            import_id: input.import_id,
            title: input.title.trim(),
            author: typeof input.author === 'string' && input.author.trim() ? input.author.trim() : null,
            source_language: input.source_language.trim(),
            target_language: input.target_language.trim(),
            publication_status: 'draft',
            updated_at: now,
            created_at: now,
            document_type: typeof input.document_type === 'string' ? input.document_type : '',
            category: typeof input.category === 'string' ? input.category : 'General',
            description: typeof input.description === 'string' ? input.description : '',
            usage_permission_confirmed: true,
            source_file: {
              fileId: sourceFile.id,
              fileName: sourceFile.name,
              mimeType: sourceFile.mimeType,
              sizeBytes: Number.isSafeInteger(input.size_bytes) ? input.size_bytes : 0,
              pageCount: Number.isSafeInteger(input.page_count) ? input.page_count : null,
              extractionStatus: input.extraction_status === 'ocr_completed' ? 'ocr_completed' : 'ready',
              malwareScanStatus: input.malware_scan_status === 'clean' ? 'clean' : 'not_configured',
            },
          };
          const chapters = [];
          const paragraphs = [];
          let characterCount = 0;
          for (const [sectionIndex, section] of input.sections.entries()) {
            if (!section || typeof section.title !== 'string' || !Array.isArray(section.paragraphs)) {
              throw Object.assign(new Error('An extracted section has an invalid format.'), { statusCode: 400 });
            }
            const chapter = {
              id: randomUUID(),
              book_id: book.id,
              title: section.title.slice(0, 300),
              position: sectionIndex + 1,
              created_at: now,
              updated_at: now,
            };
            chapters.push(chapter);
            for (const entry of section.paragraphs) {
              if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) continue;
              characterCount += entry.text.length;
              if (characterCount > 1_500_000) {
                throw Object.assign(new Error('The extracted text exceeds 1.5 million characters.'), { statusCode: 413 });
              }
              paragraphs.push(newParagraph(chapter.id, paragraphs.filter((item) => item.chapter_id === chapter.id).length + 1,
                entry.text, Number.isSafeInteger(entry.page_number) && entry.page_number > 0 ? entry.page_number : null));
            }
          }
          if (!paragraphs.length) {
            throw Object.assign(new Error('Extract at least one non-empty paragraph before adding the book.'), { statusCode: 400 });
          }
          const document = { schemaVersion: LIBRARY_SCHEMA_VERSION, book, chapters, paragraphs };
          const bookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, book, document, null, context.client);
          indexData.books.push(bookSummary(book, bookFile.id));
          await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
          return { id: book.id, existing: false };
        },
      );
      return res.status(imported.existing ? 200 : 201).json(imported);
    } catch (error) {
      console.error('Wisdom Studio book import failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.status(error.statusCode ?? 502).json({ error: error.statusCode ? error.message : 'Unable to add the book to your Google Drive library.' });
    }
  });

  router.get('/api/wisdom/library/books/:bookId', async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const { book, chapters, paragraphs } = result.data;
      return res.set('Cache-Control', 'no-store').json({ book, chapters, paragraphs });
    } catch {
      return res.status(502).json({ error: 'Unable to load the book from Google Drive.' });
    }
  });

  router.patch('/api/wisdom/library/books/:bookId', express.json({ limit: '32kb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const { book } = result.data;
      for (const field of ['title', 'source_language', 'target_language']) {
        if (typeof req.body[field] === 'string' && req.body[field].trim()) book[field] = req.body[field].trim();
      }
      if (typeof req.body.author === 'string' || req.body.author === null) book.author = req.body.author?.trim() || null;
      book.updated_at = new Date().toISOString();
      const savedBookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, book, result.data, result.file, context.client);
      const { data: indexData, file: indexFile } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      indexData.books = indexData.books.map((summary) => summary.id === book.id ? bookSummary(book, savedBookFile.id) : summary);
      await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
      return res.json({ book: bookSummary(book) });
    } catch {
      return res.status(502).json({ error: 'Unable to update the book in Google Drive.' });
    }
  });

  router.post('/api/wisdom/library/books/:bookId/chapters', express.json({ limit: '32kb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    if (typeof req.body?.title !== 'string' || !req.body.title.trim()) {
      return res.status(400).json({ error: 'A chapter title is required.' });
    }
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const now = new Date().toISOString();
      const chapter = {
        id: randomUUID(),
        book_id: result.data.book.id,
        title: req.body.title.trim(),
        position: result.data.chapters.length + 1,
        created_at: now,
        updated_at: now,
      };
      result.data.chapters.push(chapter);
      result.data.book.updated_at = now;
      const savedBookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, result.data.book, result.data, result.file, context.client);
      const { data: indexData, file: indexFile } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      indexData.books = indexData.books.map((summary) => summary.id === chapter.book_id ? bookSummary(result.data.book, savedBookFile.id) : summary);
      await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
      return res.status(201).json({ chapter });
    } catch {
      return res.status(502).json({ error: 'Unable to add the chapter in Google Drive.' });
    }
  });

  router.post('/api/wisdom/library/books/:bookId/paragraphs', express.json({ limit: '2mb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    if (typeof req.body?.chapter_id !== 'string' || typeof req.body?.original_text !== 'string'
      || !req.body.original_text.trim() || req.body.original_text.length > 1_500_000) {
      return res.status(400).json({ error: 'A valid chapter and non-empty original text are required.' });
    }
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const chapter = result.data.chapters.find((entry) => entry.id === req.body.chapter_id);
      if (!chapter) return res.status(400).json({ error: 'The chapter does not belong to this book.' });
      const position = result.data.paragraphs.filter((entry) => entry.chapter_id === chapter.id).length + 1;
      const paragraph = newParagraph(chapter.id, position, req.body.original_text.trim());
      result.data.paragraphs.push(paragraph);
      const now = new Date().toISOString();
      result.data.book.updated_at = now;
      const savedBookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, result.data.book, result.data, result.file, context.client);
      const { data: indexData, file: indexFile } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      indexData.books = indexData.books.map((summary) => summary.id === result.data.book.id ? bookSummary(result.data.book, savedBookFile.id) : summary);
      await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
      const { versions, ...paragraphResponse } = paragraph;
      return res.status(201).json({ paragraph: paragraphResponse });
    } catch {
      return res.status(502).json({ error: 'Unable to add the paragraph in Google Drive.' });
    }
  });

  router.get('/api/wisdom/library/books/:bookId/paragraphs/:paragraphId/versions', async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const paragraph = result.data.paragraphs.find((entry) => entry.id === req.params.paragraphId);
      if (!paragraph) return res.status(404).json({ error: 'The paragraph was not found in this book.' });
      return res.json({ versions: paragraph.versions.slice(-8).reverse() });
    } catch {
      return res.status(502).json({ error: 'Unable to load translation history from Google Drive.' });
    }
  });

  router.patch('/api/wisdom/library/books/:bookId/paragraphs/:paragraphId', express.json({ limit: '64kb' }), async (req, res) => {
    const context = await getDriveContext(req, res);
    if (!context) return;
    if (typeof req.body?.final_translation !== 'string'
      || !['draft', 'in_review'].includes(req.body?.status)
      || !Number.isSafeInteger(req.body?.version)) {
      return res.status(400).json({ error: 'The translation update is invalid.' });
    }
    try {
      const result = await getBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, req.params.bookId);
      if (!result) return res.status(404).json({ error: 'The book was not found in your library.' });
      const paragraph = result.data.paragraphs.find((entry) => entry.id === req.params.paragraphId);
      if (!paragraph) return res.status(404).json({ error: 'The paragraph was not found in this book.' });
      if (paragraph.version !== req.body.version) {
        return res.status(409).json({ error: 'Another editor saved a newer version. Reload this paragraph before saving your changes.' });
      }
      const now = new Date().toISOString();
      paragraph.version += 1;
      paragraph.final_translation = req.body.final_translation;
      paragraph.status = req.body.status;
      paragraph.updated_at = now;
      paragraph.versions.push({
        id: randomUUID(),
        version: paragraph.version,
        final_translation: paragraph.final_translation,
        status: paragraph.status,
        created_at: now,
      });
      result.data.book.updated_at = now;
      const savedBookFile = await saveBookDocument(settings, context.accessToken, context.rootFolderId, context.user.id, result.data.book, result.data, result.file, context.client);
      const { data: indexData, file: indexFile } = await getLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id);
      indexData.books = indexData.books.map((summary) => summary.id === result.data.book.id ? bookSummary(result.data.book, savedBookFile.id) : summary);
      await saveLibraryIndex(settings, context.accessToken, context.rootFolderId, context.user.id, { data: indexData, file: indexFile }, context.client);
      const { versions, ...paragraphResponse } = paragraph;
      return res.json({ paragraph: paragraphResponse });
    } catch {
      return res.status(502).json({ error: 'Unable to save the translation in Google Drive.' });
    }
  });

  const getStatus = async (req, res) => {
    const identity = await authenticate(req, res, settings);
    if (!identity) return;
    const { user, client } = identity;
    if (!configured) return res.json({ configured: false, connected: false, missingConfiguration });
    try {
      const connection = await tokenStore.get(user.id);
      let metadataError = '';
      if (connection) {
        try {
          await syncDriveObject(client, user.id, {
            objectType: 'library_root',
            logicalId: 'root',
            driveFileId: connection.root_folder_id,
            connectionStatus: 'connected',
            connectedAt: connection.connected_at,
          });
        } catch (error) {
          metadataError = error.message || 'Could not verify Google Drive ownership metadata.';
        }
      }
      return res.set('Cache-Control', 'no-store').json({
        configured: true,
        connected: Boolean(connection),
        rootFolderName: connection ? ROOT_FOLDER_NAME : null,
        connectedAt: connection?.connected_at ?? null,
        metadataReady: Boolean(connection) ? !metadataError : false,
        ...(metadataError ? { error: metadataError } : {}),
      });
    } catch {
      return res.status(503).json({ error: 'Could not read your Google Drive connection or verify ownership metadata.' });
    }
  };
  router.get(['/api/wisdom/drive', '/api/wisdom/drive/status'], getStatus);

  router.post('/api/wisdom/drive/connect', async (req, res) => {
    const identity = await authenticate(req, res, settings);
    if (!identity) return;
    const { user } = identity;
    if (!configured) return res.status(503).json({ error: 'Google Drive connection is not configured on the server.' });
    const state = createSignedState(user.id, googleClientSecret, now());
    const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorization.searchParams.set('client_id', googleClientId);
    authorization.searchParams.set('redirect_uri', callbackUrl(settings));
    authorization.searchParams.set('response_type', 'code');
    authorization.searchParams.set('scope', 'https://www.googleapis.com/auth/drive.file');
    authorization.searchParams.set('access_type', 'offline');
    authorization.searchParams.set('prompt', 'consent');
    authorization.searchParams.set('include_granted_scopes', 'true');
    authorization.searchParams.set('state', state);
    setStateCookie(req, res, state);
    return res.set('Cache-Control', 'no-store').json({ authorizationUrl: authorization.toString() });
  });

  router.get('/api/wisdom/drive/oauth/callback', async (req, res) => {
    if (!configured) return res.status(503).json({ error: 'Google Drive connection is not configured on the server.' });
    const state = req.query.state;
    const cookieState = cookieValue(req, STATE_COOKIE);
    const stateData = verifySignedState(state, googleClientSecret, now());
    if (!stateData || !constantTimeEqual(cookieState, state)) {
      return res.status(400).json({ error: 'The Google Drive authorization could not be verified. Start the connection again.' });
    }
    clearStateCookie(req, res);
    if (req.query.error) return res.redirect(studioRedirect(settings, 'error'));
    if (typeof req.query.code !== 'string' || req.query.code.length > 4096) {
      return res.status(400).json({ error: 'Google did not return a valid authorization code.' });
    }

    try {
      const tokenBody = new URLSearchParams({
        code: req.query.code,
        client_id: googleClientId,
        client_secret: googleClientSecret,
        redirect_uri: callbackUrl(settings),
        grant_type: 'authorization_code',
      });
      const tokens = await googleJson(fetchImpl, 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: tokenBody,
      });
      if (typeof tokens.access_token !== 'string') {
        throw new Error('Google did not return an access token.');
      }

      const previous = await tokenStore.get(stateData.userId);
      const refreshToken = typeof tokens.refresh_token === 'string'
        ? tokens.refresh_token
        : previous && decryptGoogleDriveToken({
          ciphertext: previous.refresh_token_ciphertext,
          iv: previous.refresh_token_iv,
          tag: previous.refresh_token_tag,
        }, encryptionKey);
      if (!refreshToken) throw new Error('Google did not return a refresh token. Reconnect and grant offline access.');

      const rootFolderId = await ensureRootFolder(fetchImpl, tokens.access_token, stateData.userId);
      const encrypted = encryptGoogleDriveToken(refreshToken, encryptionKey);
      await tokenStore.upsert({
        owner_id: stateData.userId,
        refresh_token_ciphertext: encrypted.ciphertext,
        refresh_token_iv: encrypted.iv,
        refresh_token_tag: encrypted.tag,
        root_folder_id: rootFolderId,
        connected_at: new Date(now()).toISOString(),
      });
      return res.redirect(studioRedirect(settings, 'connected'));
    } catch (error) {
      console.error('Wisdom Studio Google Drive connection failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.redirect(studioRedirect(settings, 'error'));
    }
  });

  router.post('/api/wisdom/drive/disconnect', async (req, res) => {
    const identity = await authenticate(req, res, settings);
    if (!identity) return;
    const { user, client } = identity;
    if (!configured) return res.status(503).json({ error: 'Google Drive connection is not configured on the server.' });
    try {
      const connection = await tokenStore.get(user.id);
      if (!connection) return res.json({ connected: false });
      const refreshToken = decryptGoogleDriveToken({
        ciphertext: connection.refresh_token_ciphertext,
        iv: connection.refresh_token_iv,
        tag: connection.refresh_token_tag,
      }, encryptionKey);
      const revokeResponse = await fetchImpl('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
        signal: AbortSignal.timeout(15000),
      });
      if (!revokeResponse.ok) return res.status(502).json({ error: 'Google could not revoke the Drive connection. It remains connected.' });
      await tokenStore.delete(user.id);
      try {
        await syncDriveObject(client, user.id, {
          objectType: 'library_root',
          logicalId: 'root',
          driveFileId: connection.root_folder_id,
          connectionStatus: 'disconnected',
          connectedAt: connection.connected_at,
        });
      } catch {
        return res.status(503).json({ connected: false, error: 'Google Drive was disconnected, but Supabase connection status could not be updated.' });
      }
      return res.json({ connected: false });
    } catch {
      return res.status(503).json({ error: 'Could not disconnect Google Drive.' });
    }
  });

  router.post('/api/wisdom/drive/refresh', async (req, res) => {
    const identity = await authenticate(req, res, settings);
    if (!identity) return;
    const { user } = identity;
    if (!configured) return res.status(503).json({ error: 'Google Drive connection is not configured on the server.' });
    try {
      const connection = await tokenStore.get(user.id);
      if (!connection) return res.status(404).json({ error: 'Google Drive is not connected.' });
      const refreshToken = decryptGoogleDriveToken({
        ciphertext: connection.refresh_token_ciphertext,
        iv: connection.refresh_token_iv,
        tag: connection.refresh_token_tag,
      }, encryptionKey);
      const tokens = await googleJson(fetchImpl, 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: googleClientId,
          client_secret: googleClientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (typeof tokens.access_token !== 'string') {
        throw new Error('Google did not return a refreshed access token.');
      }
      if (typeof tokens.refresh_token === 'string') {
        const encrypted = encryptGoogleDriveToken(tokens.refresh_token, encryptionKey);
        await tokenStore.upsert({
          ...connection,
          refresh_token_ciphertext: encrypted.ciphertext,
          refresh_token_iv: encrypted.iv,
          refresh_token_tag: encrypted.tag,
        });
      }
      return res.set('Cache-Control', 'no-store').json({ connected: true });
    } catch {
      return res.status(502).json({ error: 'Could not refresh the Google Drive connection.' });
    }
  });

  return router;
}

export function createWisdomDriveMiddleware(options) {
  return createExpressConnectMiddleware(createWisdomDriveRouter(options));
}
