import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { createWorker } from 'tesseract.js';
import tesseractWorkerUrl from 'tesseract.js/dist/worker.min.js?url';
import tesseractCoreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';
import * as UTIF from 'utif';
import {
  AlertCircle, ArrowRight, BookOpen, Check, ChevronDown, CloudUpload, FileImage,
  FileText, FolderOpen, HardDrive, ImagePlus, LoaderCircle, LockKeyhole, Plus,
  RefreshCw, ShieldCheck, Trash2, Upload, X,
} from 'lucide-react';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_CHARACTERS = 1_500_000;
const ACCEPTED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.tif', '.tiff'];
const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY ?? '';
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const GOOGLE_APP_ID = import.meta.env.VITE_GOOGLE_APP_ID ?? '';

type DocumentKind = 'pdf' | 'doc' | 'docx' | 'jpeg' | 'png' | 'tiff';
type ImportStage = 'queued' | 'uploading' | 'extracting' | 'ocr' | 'ready' | 'adding' | 'added' | 'error';

interface ExtractedParagraph {
  text: string;
  page_number: number | null;
}

interface ExtractedSection {
  title: string;
  paragraphs: ExtractedParagraph[];
}

interface WisdomImportFile {
  id: string;
  bookId: string;
  file: File;
  kind: DocumentKind;
  stage: ImportStage;
  progress: number;
  driveFileId: string;
  malwareScan: 'clean' | 'not_configured';
  sections: ExtractedSection[];
  pageCount: number | null;
  ocrCompleted: boolean;
  previewUrl: string;
  retryAdd: boolean;
  title: string;
  author: string;
  sourceLanguage: string;
  processedLanguage: string;
  targetLanguage: string;
  documentType: string;
  category: string;
  description: string;
  permissionConfirmed: boolean;
  error: string;
}

interface WisdomImportCenterProps {
  session: Session;
  onBookAdded: () => Promise<void>;
}

interface GooglePickerDocument {
  id: string;
  name: string;
  mimeType: string;
}

interface DriveImportRecord {
  import_id: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes?: number | null;
  status?: 'uploaded' | 'ready' | 'added' | 'dismissed' | 'error';
  title?: string;
  author?: string;
  source_language?: string;
  processed_language?: string;
  target_language?: string;
  document_type?: string;
  category?: string;
  description?: string;
  permission_confirmed?: boolean;
  page_count?: number | null;
  ocr_completed?: boolean;
  malware_scan?: 'clean' | 'not_configured';
  book_id?: string;
  sections?: ExtractedSection[];
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDocument[];
}

interface GooglePickerView {
  setIncludeFolders(include: boolean): GooglePickerView;
  setMimeTypes(types: string): GooglePickerView;
}

interface GooglePickerBuilder {
  setAppId(appId: string): GooglePickerBuilder;
  setDeveloperKey(apiKey: string): GooglePickerBuilder;
  setOAuthToken(token: string): GooglePickerBuilder;
  setOrigin(origin: string): GooglePickerBuilder;
  addView(view: GooglePickerView): GooglePickerBuilder;
  setCallback(callback: (response: GooglePickerResponse) => void): GooglePickerBuilder;
  build(): { setVisible(visible: boolean): void };
}

interface GoogleApi {
  load(module: string, options: { callback: () => void }): void;
  picker: {
    ViewId: { DOCS: string };
    DocsView: new (viewId: string) => GooglePickerView;
    PickerBuilder: new () => GooglePickerBuilder;
    Action: { PICKED: string };
  };
}

interface GoogleTokenClient {
  requestAccessToken(options: { prompt: string }): void;
}

interface GoogleApiClient {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    callback: (response: { access_token?: string; error?: string; error_description?: string }) => void;
  }): GoogleTokenClient;
}

declare global {
  interface Window {
    gapi?: GoogleApi;
    google?: { accounts: { oauth2: GoogleApiClient } };
  }
}

const typeByExtension: Record<string, { kind: DocumentKind; mime: string }> = {
  pdf: { kind: 'pdf', mime: 'application/pdf' },
  doc: { kind: 'doc', mime: 'application/msword' },
  docx: { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  jpg: { kind: 'jpeg', mime: 'image/jpeg' },
  jpeg: { kind: 'jpeg', mime: 'image/jpeg' },
  png: { kind: 'png', mime: 'image/png' },
  tif: { kind: 'tiff', mime: 'image/tiff' },
  tiff: { kind: 'tiff', mime: 'image/tiff' },
};

const documentTypeLabels: Record<DocumentKind, string> = {
  pdf: 'PDF',
  doc: 'Word document (.doc)',
  docx: 'Word document (.docx)',
  jpeg: 'JPEG image',
  png: 'PNG image',
  tiff: 'TIFF image',
};

function extensionOf(name: string) {
  return name.split('.').pop()?.toLowerCase() ?? '';
}

function fileTypeFromSignature(name: string, bytes: Uint8Array, declaredMime = ''): { kind: DocumentKind; mime: string } {
  const declared = typeByExtension[extensionOf(name)];
  if (!declared) throw new Error('Choose a PDF, DOC, DOCX, JPG, JPEG, PNG or TIFF file.');
  const startsWith = (...expected: number[]) => expected.every((value, index) => bytes[index] === value);
  const signatureMatches = {
    pdf: bytes.length >= 8 && new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-',
    doc: startsWith(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
    docx: startsWith(0x50, 0x4b, 0x03, 0x04),
    jpeg: startsWith(0xff, 0xd8, 0xff),
    png: startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    tiff: startsWith(0x49, 0x49, 0x2a, 0x00)
      || startsWith(0x4d, 0x4d, 0x00, 0x2a)
      || startsWith(0x49, 0x49, 0x2b, 0x00)
      || startsWith(0x4d, 0x4d, 0x00, 0x2b),
  }[declared.kind];
  if (!signatureMatches) throw new Error('This file does not match its extension. Choose a valid document or image.');
  if (name.length > 180) throw new Error('File names must be 180 characters or fewer.');
  if (declaredMime && declaredMime !== declared.mime && declaredMime !== 'application/octet-stream') {
    throw new Error('The file MIME type does not match its file contents.');
  }
  return declared;
}

function splitIntoParagraphs(text: string, pageNumber: number | null): ExtractedParagraph[] {
  const chunks = text
    .replace(/\u0000/g, '')
    .split(/\n\s*\n|\r\n|\r|\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  const result: ExtractedParagraph[] = [];
  for (const chunk of chunks) {
    let remaining = chunk;
    while (remaining.length > 15000) {
      let cutAt = remaining.lastIndexOf(' ', 15000);
      if (cutAt < 5000) cutAt = 15000;
      result.push({ text: remaining.slice(0, cutAt).trim(), page_number: pageNumber });
      remaining = remaining.slice(cutAt).trim();
    }
    if (remaining) result.push({ text: remaining, page_number: pageNumber });
  }
  return result;
}

function initialTitle(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled book';
}

function encodeFileName(name: string) {
  return encodeURIComponent(name);
}

function decodeFileName(value: string) {
  try { return decodeURIComponent(value); } catch { return 'imported-document.pdf'; }
}

function loadScript(id: string, source: string) {
  const existing = document.getElementById(id) as HTMLScriptElement | null;
  if (existing?.dataset.loaded === 'true') return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const script = existing ?? document.createElement('script');
    const onLoad = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    const onError = () => reject(new Error('Google Drive tools could not be loaded. Check your network and Google API configuration.'));
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.id = id;
      script.src = source;
      script.async = true;
      document.head.append(script);
    }
  });
}

function languageCode(language: string) {
  if (language === 'Bengali') return 'ben';
  if (language === 'Hindi') return 'hin';
  return 'eng';
}

async function createOcrWorker(language: string, onProgress: (progress: number) => void) {
  return createWorker(languageCode(language), 1, {
    workerPath: tesseractWorkerUrl,
    workerBlobURL: false,
    corePath: tesseractCoreUrl,
    logger: (event) => {
      if (event.status === 'recognizing text') onProgress(Math.round(event.progress * 100));
    },
  });
}

function addSectionFromHtml(
  sections: ExtractedSection[],
  title: string,
  paragraphs: ExtractedParagraph[],
) {
  if (!paragraphs.length) return;
  sections.push({ title: title || `Chapter ${sections.length + 1}`, paragraphs });
}

async function extractDocx(file: File): Promise<ExtractedSection[]> {
  const arrayBuffer = await file.arrayBuffer();
  const { value, messages } = await mammoth.convertToHtml({ arrayBuffer });
  if (messages.some((message) => message.type === 'error')) {
    throw new Error('Some Word document content could not be read. Try saving a fresh DOCX copy and retry.');
  }
  const parsed = new DOMParser().parseFromString(value, 'text/html');
  const sections: ExtractedSection[] = [];
  let title = 'Document';
  let paragraphs: ExtractedParagraph[] = [];
  for (const node of Array.from(parsed.body.children)) {
    const text = node.textContent?.trim() ?? '';
    if (!text) continue;
    if (/^H[1-6]$/.test(node.tagName)) {
      addSectionFromHtml(sections, title, paragraphs);
      title = text;
      paragraphs = [];
    } else {
      paragraphs.push(...splitIntoParagraphs(text, null));
    }
  }
  addSectionFromHtml(sections, title, paragraphs);
  if (!sections.length) {
    const text = parsed.body.textContent?.trim() ?? '';
    if (text) sections.push({ title: 'Document', paragraphs: splitIntoParagraphs(text, null) });
  }
  if (!sections.length) throw new Error('No readable paragraphs were found in this Word document.');
  return sections;
}

function decodeTiff(bytes: ArrayBuffer) {
  const ifds = UTIF.decode(bytes);
  if (!ifds.length) throw new Error('No readable pages were found in this TIFF image.');
  if (ifds.length > 100) throw new Error('TIFF images may contain up to 100 pages.');
  return ifds.map((ifd) => {
    UTIF.decodeImage(bytes, ifd);
    const rgba = UTIF.toRGBA8(ifd);
    const canvas = document.createElement('canvas');
    canvas.width = ifd.width;
    canvas.height = ifd.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser cannot preview this TIFF image.');
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), ifd.width, ifd.height), 0, 0);
    return canvas;
  });
}

async function imageToCanvases(file: File, kind: DocumentKind) {
  if (kind === 'tiff') return decodeTiff(await file.arrayBuffer());
  const bitmap = await createImageBitmap(file);
  if (bitmap.width * bitmap.height > 40_000_000) {
    bitmap.close();
    throw new Error('Images must be 40 megapixels or smaller to process safely.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    throw new Error('Your browser cannot preview this image.');
  }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return [canvas];
}

async function extractImage(
  file: File,
  kind: DocumentKind,
  language: string,
  onOcrProgress: (progress: number) => void,
  onPreview: (url: string) => void,
) {
  const canvases = await imageToCanvases(file, kind);
  onPreview(canvases[0].toDataURL('image/png'));
  const worker = await createOcrWorker(language, onOcrProgress);
  try {
    const sections: ExtractedSection[] = [];
    for (const [index, canvas] of canvases.entries()) {
      onOcrProgress(Math.round((index / canvases.length) * 100));
      const { data } = await worker.recognize(canvas);
      const paragraphs = splitIntoParagraphs(data.text, index + 1);
      if (paragraphs.length) sections.push({ title: canvases.length > 1 ? `Page ${index + 1}` : 'Image 1', paragraphs });
      canvas.width = 0;
      canvas.height = 0;
    }
    if (!sections.length) throw new Error('OCR could not read text from this image. Try a sharper image or a different source language.');
    return { sections, pageCount: canvases.length };
  } finally {
    await worker.terminate();
  }
}

async function extractPdf(
  file: File,
  language: string,
  onStage: (stage: 'extracting' | 'ocr', progress: number) => void,
) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdfDocument = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
  if (pdfDocument.numPages > 1000) {
    await pdfDocument.destroy();
    throw new Error('PDFs may contain up to 1,000 pages.');
  }
  const sections: ExtractedSection[] = [];
  let worker: Awaited<ReturnType<typeof createOcrWorker>> | null = null;
  let didOcr = false;
  try {
    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
      onStage('extracting', Math.round((pageNumber / pdfDocument.numPages) * 100));
      const page = await pdfDocument.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const text = textContent.items
        .filter((item) => 'str' in item)
        .map((item) => `${item.str}${'hasEOL' in item && item.hasEOL ? '\n' : ' '}`)
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
      let pageText = text;
      if (text.replace(/\s/g, '').length < 20) {
        onStage('ocr', Math.round((pageNumber / pdfDocument.numPages) * 100));
        if (!worker) worker = await createOcrWorker(language, (progress) => onStage('ocr', progress));
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error(`Could not render PDF page ${pageNumber} for OCR.`);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const result = await worker.recognize(canvas);
        pageText = result.data.text.trim();
        didOcr = true;
        canvas.width = 0;
        canvas.height = 0;
      }
      const paragraphs = splitIntoParagraphs(pageText, pageNumber);
      if (paragraphs.length) sections.push({ title: `Page ${pageNumber}`, paragraphs });
      page.cleanup();
    }
  } finally {
    if (worker) await worker.terminate();
    await pdfDocument.destroy();
  }
  if (!sections.length) throw new Error('No readable text was found. Check the source language or use a clearer scan.');
  return { sections, pageCount: pdfDocument.numPages, ocrCompleted: didOcr };
}

async function extractLegacyDoc(file: File, token: string) {
  const response = await fetch('/api/wisdom/import/legacy-doc', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/octet-stream',
      'x-file-name': encodeFileName(file.name),
      'x-file-type': 'application/msword',
    },
    body: file,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error || 'The Word document could not be processed.');
  }
  const body = await response.json() as { paragraphs?: string[] };
  const paragraphs = (body.paragraphs ?? []).flatMap((text) => splitIntoParagraphs(text, null));
  if (!paragraphs.length) throw new Error('No readable paragraphs were found in this Word document.');
  return [{ title: 'Document', paragraphs }];
}

function uploadToGoogleDrive(
  file: File,
  token: string,
  importId: string,
  onProgress: (progress: number) => void,
) {
  return new Promise<{ fileId: string; malwareScan: 'clean' | 'not_configured' }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/wisdom/import/upload');
    xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader('x-file-name', encodeFileName(file.name));
    xhr.setRequestHeader('x-file-type', file.type || typeByExtension[extensionOf(file.name)]?.mime || '');
    xhr.setRequestHeader('x-import-id', importId);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new Error('The source file could not be uploaded. Check your connection and retry.'));
    xhr.onload = () => {
      let body: { fileId?: string; malwareScan?: 'clean' | 'not_configured'; error?: string };
      try { body = JSON.parse(xhr.responseText) as typeof body; } catch { reject(new Error('The upload service returned an unreadable response.')); return; }
      if (xhr.status < 200 || xhr.status >= 300 || !body.fileId) {
        reject(new Error(body.error || 'The original file could not be saved to Google Drive.'));
        return;
      }
      resolve({ fileId: body.fileId, malwareScan: body.malwareScan ?? 'not_configured' });
    };
    xhr.send(file);
  });
}

function makeImportFile(file: File, kind: DocumentKind): WisdomImportFile {
  return {
    id: crypto.randomUUID(),
    bookId: '',
    file,
    kind,
    stage: 'queued',
    progress: 0,
    driveFileId: '',
    malwareScan: 'not_configured',
    sections: [],
    pageCount: null,
    ocrCompleted: false,
    previewUrl: URL.createObjectURL(file),
    retryAdd: false,
    title: initialTitle(file.name),
    author: '',
    sourceLanguage: 'English',
    processedLanguage: '',
    targetLanguage: 'Bengali',
    documentType: documentTypeLabels[kind],
    category: 'General',
    description: '',
    permissionConfirmed: false,
    error: '',
  };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'The document could not be processed.';
}

async function saveImportQueueRecord(
  token: string,
  item: WisdomImportFile,
  status: 'uploaded' | 'ready' | 'added' | 'dismissed' | 'error',
  bookId = item.bookId,
) {
  if (!item.driveFileId) return;
  const response = await fetch('/api/wisdom/import/queue', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      import_id: item.id,
      file_id: item.driveFileId,
      status,
      title: item.title,
      author: item.author,
      source_language: item.sourceLanguage,
      processed_language: item.processedLanguage,
      target_language: item.targetLanguage,
      document_type: item.documentType,
      category: item.category,
      description: item.description,
      permission_confirmed: item.permissionConfirmed,
      size_bytes: item.file.size,
      page_count: item.pageCount,
      ocr_completed: item.ocrCompleted,
      malware_scan: item.malwareScan,
      book_id: bookId,
      sections: item.sections,
    }),
  });
  const body = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(body?.error || 'Could not save the import queue record to Google Drive.');
}

export default function WisdomImportCenter({ session, onBookAdded }: WisdomImportCenterProps) {
  const [files, setFiles] = useState<WisdomImportFile[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlError, setUrlError] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [googleScriptsReady, setGoogleScriptsReady] = useState(false);
  const [driveConnection, setDriveConnection] = useState<{ configured: boolean; connected: boolean; loading: boolean; metadataReady: boolean; rootFolderName?: string | null }>({ configured: false, connected: false, loading: true, metadataReady: false });
  const [driveConnectionBusy, setDriveConnectionBusy] = useState(false);
  const [driveConnectionMessage, setDriveConnectionMessage] = useState('');
  const [integrationMessage, setIntegrationMessage] = useState('');
  const [malwareScanningAvailable, setMalwareScanningAvailable] = useState(false);
  const [maxFileBytes, setMaxFileBytes] = useState(DEFAULT_MAX_FILE_BYTES);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const restoredStoragePaths = useRef(new Set<string>());
  const selectedFile = files.find((item) => item.id === selectedId) ?? null;
  const googleConfigured = Boolean(GOOGLE_API_KEY && GOOGLE_CLIENT_ID && GOOGLE_APP_ID);
  const filesRef = useRef(files);
  filesRef.current = files;

  useEffect(() => {
    let active = true;
    void fetch('/api/wisdom/import/config')
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not read the file-scanning configuration.');
        return response.json() as Promise<{ malwareScanningAvailable: boolean; maxFileBytes: number }>;
      })
      .then((config) => {
        if (!active) return;
        setMalwareScanningAvailable(config.malwareScanningAvailable);
        if (Number.isSafeInteger(config.maxFileBytes) && config.maxFileBytes >= 1024 && config.maxFileBytes <= DEFAULT_MAX_FILE_BYTES) {
          setMaxFileBytes(config.maxFileBytes);
        }
      })
      .catch(() => { if (active) setMalwareScanningAvailable(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!googleConfigured) return;
    let active = true;
    void Promise.all([
      loadScript('google-api-script', 'https://apis.google.com/js/api.js'),
      loadScript('google-identity-script', 'https://accounts.google.com/gsi/client'),
    ]).then(() => {
      if (active) setGoogleScriptsReady(true);
    }).catch((loadError: unknown) => {
      if (active) setIntegrationMessage(errorText(loadError));
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const callbackStatus = new URLSearchParams(window.location.search).get('drive');
    if (callbackStatus === 'connected') {
      setDriveConnectionMessage('Google Drive is connected and your private AOL_WISDOM_LIBRARY folder is ready.');
    } else if (callbackStatus === 'error') {
      setDriveConnectionMessage('Google Drive could not be connected. Check the server setup and try again.');
    }
    if (callbackStatus) {
      const callbackUrl = new URL(window.location.href);
      callbackUrl.searchParams.delete('drive');
      window.history.replaceState(window.history.state, '', callbackUrl);
    }

    void fetch('/api/wisdom/drive/status', {
      headers: { authorization: `Bearer ${session.access_token}` },
      cache: 'no-store',
    })
      .then(async (response) => {
        const body = await response.json() as { configured?: boolean; connected?: boolean; metadataReady?: boolean; rootFolderName?: string | null; error?: string };
        if (!response.ok) throw new Error(body.error || 'Could not read the Google Drive connection status.');
        return body;
      })
      .then((status) => {
        if (active) setDriveConnection({
          configured: status.configured === true,
          connected: status.connected === true,
          loading: false,
          metadataReady: status.metadataReady === true,
          rootFolderName: status.rootFolderName,
        });
        if (status.error) setDriveConnectionMessage(status.error);
      })
      .catch((statusError: unknown) => {
        if (active) {
          setDriveConnection((current) => ({ ...current, loading: false }));
          setDriveConnectionMessage(errorText(statusError));
        }
      });
    return () => { active = false; };
  }, [session.access_token]);

  useEffect(() => () => {
    filesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
  }, []);

  const updateFile = (id: string, changes: Partial<WisdomImportFile>) => {
    setFiles((current) => current.map((item) => item.id === id ? { ...item, ...changes } : item));
  };

  const processLocalFile = async (item: WisdomImportFile) => {
    updateFile(item.id, { stage: 'queued', error: '', progress: 0, retryAdd: false });
    try {
      if (item.file.size < 8) throw new Error('The selected file is empty or too small.');
      if (item.file.size > maxFileBytes) throw new Error(`Files must be ${formatBytes(maxFileBytes)} or smaller.`);
      const bytes = new Uint8Array(await item.file.slice(0, 16).arrayBuffer());
      const detected = fileTypeFromSignature(item.file.name, bytes, item.file.type);
      if (detected.kind !== item.kind) throw new Error('The selected file type changed. Choose the file again.');
      let driveFileId = item.driveFileId;
      let malwareScan = item.malwareScan;
      if (!driveFileId) {
        updateFile(item.id, { stage: 'uploading' });
        const uploaded = await uploadToGoogleDrive(item.file, session.access_token, item.id, (progress) => updateFile(item.id, { progress }));
        driveFileId = uploaded.fileId;
        malwareScan = uploaded.malwareScan;
        updateFile(item.id, { driveFileId, malwareScan, stage: 'uploading', progress: 100 });
      }
      updateFile(item.id, { stage: 'extracting', progress: 0 });
      let sections: ExtractedSection[];
      let pageCount: number | null = null;
      let ocrCompleted = false;
      if (item.kind === 'pdf') {
        const result = await extractPdf(item.file, item.sourceLanguage, (stage, progress) => updateFile(item.id, { stage, progress }));
        sections = result.sections;
        pageCount = result.pageCount;
        ocrCompleted = result.ocrCompleted;
      } else if (item.kind === 'docx') {
        sections = await extractDocx(item.file);
      } else if (item.kind === 'doc') {
        sections = await extractLegacyDoc(item.file, session.access_token);
      } else {
        const result = await extractImage(item.file, item.kind, item.sourceLanguage, (progress) => updateFile(item.id, { stage: 'ocr', progress }), (previewUrl) => updateFile(item.id, { previewUrl }));
        sections = result.sections;
        pageCount = result.pageCount;
        ocrCompleted = true;
      }
      const extractedCharacters = sections.reduce((total, section) => total + section.paragraphs.reduce((sum, paragraph) => sum + paragraph.text.length, 0), 0);
      if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
        throw new Error('The extracted text exceeds 1.5 million characters. Split the document into smaller files.');
      }
      const processedItem = {
        ...item,
        driveFileId,
        malwareScan,
        stage: 'ready' as const,
        progress: 100,
        sections,
        pageCount,
        ocrCompleted,
        processedLanguage: item.sourceLanguage,
        retryAdd: false,
        error: '',
      };
      await saveImportQueueRecord(session.access_token, processedItem, 'ready');
      updateFile(item.id, processedItem);
    } catch (processError) {
      updateFile(item.id, { stage: 'error', error: errorText(processError) });
    }
  };

  useEffect(() => {
    let active = true;
    const restorePendingUploads = async () => {
      try {
        const response = await fetch('/api/wisdom/import/queue', {
          headers: { authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
        });
        const body = await response.json().catch(() => null) as { imports?: DriveImportRecord[]; error?: string } | null;
        if (!response.ok || !body?.imports) throw new Error(body?.error || 'Could not read the Google Drive import queue.');
        for (const record of body.imports) {
          if (!active) return;
          if (!record.file_id || !record.file_name) continue;
          if (restoredStoragePaths.current.has(record.file_id)
            || filesRef.current.some((item) => item.driveFileId === record.file_id)) continue;
          const fileResponse = await fetch(
            `/api/wisdom/import/queue/${encodeURIComponent(record.import_id)}/file`,
            { headers: { authorization: `Bearer ${session.access_token}` }, cache: 'no-store' },
          );
          if (!fileResponse.ok) {
            const fileError = await fileResponse.json().catch(() => null) as { error?: string } | null;
            throw new Error(fileError?.error || `The source file "${record.file_name}" could not be restored.`);
          }
          const blob = await fileResponse.blob();
          const file = new File([blob], record.file_name, {
            type: blob.type || record.mime_type || typeByExtension[extensionOf(record.file_name)]?.mime || '',
          });
          const signature = fileTypeFromSignature(file.name, new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type);
          const item = makeImportFile(file, signature.kind);
          item.id = /^[0-9a-f-]{36}$/i.test(record.import_id) ? record.import_id : crypto.randomUUID();
          item.driveFileId = record.file_id;
          item.malwareScan = record.malware_scan === 'clean' ? 'clean' : 'not_configured';
          item.title = record.title || initialTitle(record.file_name);
          item.author = record.author || '';
          item.sourceLanguage = record.source_language || 'English';
          item.processedLanguage = record.processed_language || '';
          item.targetLanguage = record.target_language || 'Bengali';
          item.documentType = record.document_type || documentTypeLabels[signature.kind];
          item.category = record.category || 'General';
          item.description = record.description || '';
          item.permissionConfirmed = record.permission_confirmed === true;
          item.pageCount = Number.isSafeInteger(record.page_count) ? record.page_count ?? null : null;
          item.ocrCompleted = record.ocr_completed === true;
          item.sections = Array.isArray(record.sections) ? record.sections : [];
          item.bookId = record.book_id || '';
          const hasReviewData = item.sections.some((section) => section.paragraphs.length);
          item.stage = record.status === 'added' && item.bookId
            ? 'added'
            : hasReviewData ? 'ready' : 'queued';
          restoredStoragePaths.current.add(record.file_id);
          setFiles((current) => current.some((existing) => existing.driveFileId === record.file_id)
            ? current
            : [...current, item]);
          setSelectedId((current) => current || item.id);
          if (item.stage === 'queued') await processLocalFile(item);
        }
      } catch (restoreError) {
        if (active) setError(`Could not restore pending uploads: ${errorText(restoreError)}`);
      }
    };
    void restorePendingUploads();
    return () => { active = false; };
  }, [session.access_token]);

  const enqueueFiles = async (incoming: FileList | File[]) => {
    const selected = Array.from(incoming);
    if (!selected.length) return;
    const additions: WisdomImportFile[] = [];
    for (const file of selected) {
      try {
        if (file.size < 8) throw new Error('The selected file is empty or too small.');
        if (file.size > maxFileBytes) throw new Error(`Files must be ${formatBytes(maxFileBytes)} or smaller.`);
        const signature = fileTypeFromSignature(file.name, new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type);
        additions.push(makeImportFile(file, signature.kind));
      } catch (validationError) {
        additions.push({
          ...makeImportFile(file, typeByExtension[extensionOf(file.name)]?.kind ?? 'pdf'),
          stage: 'error',
          error: errorText(validationError),
        });
      }
    }
    setFiles((current) => [...current, ...additions]);
    setSelectedId((current) => current || additions[0].id);
    for (const item of additions) {
      if (item.stage === 'error') continue;
      await processLocalFile(item);
    }
  };

  const handleFileSelection = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.currentTarget.files;
    if (selected) void enqueueFiles(selected);
    event.currentTarget.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void enqueueFiles(event.dataTransfer.files);
  };

  const importFromUrl = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setUrlBusy(true);
    setUrlError('');
    setNotice('');
    try {
      const response = await fetch('/api/wisdom/import/url', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error || 'The document could not be imported from this URL.');
      }
      const fileName = decodeFileName(response.headers.get('x-file-name') ?? 'imported-document.pdf');
      const file = new File([await response.blob()], fileName, { type: response.headers.get('content-type') ?? '' });
      setUrl('');
      await enqueueFiles([file]);
    } catch (importError) {
      setUrlError(errorText(importError));
    } finally {
      setUrlBusy(false);
    }
  };

  const importFromGoogleDrive = async () => {
    if (!googleConfigured) {
      setIntegrationMessage('Google Picker is not configured. Set VITE_GOOGLE_API_KEY, VITE_GOOGLE_CLIENT_ID and VITE_GOOGLE_APP_ID, then restart the app.');
      return;
    }
    setDriveBusy(true);
    setIntegrationMessage('');
    try {
      const googleApi = window.gapi;
      const googleIdentity = window.google?.accounts.oauth2;
      if (!googleApi || !googleIdentity) throw new Error('Google Picker and OAuth did not load. Check the Google API setup.');
      const tokenClient = googleIdentity.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        callback: (tokenResponse) => {
          if (!tokenResponse.access_token) {
            setIntegrationMessage(tokenResponse.error_description || 'Google Drive permission was not granted.');
            setDriveBusy(false);
            return;
          }
          googleApi.load('picker', {
            callback: () => {
              const view = new googleApi.picker.DocsView(googleApi.picker.ViewId.DOCS)
                .setIncludeFolders(false)
                .setMimeTypes('application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/tiff,application/vnd.google-apps.document');
              new googleApi.picker.PickerBuilder()
                .setAppId(GOOGLE_APP_ID)
                .setDeveloperKey(GOOGLE_API_KEY)
                .setOAuthToken(tokenResponse.access_token ?? '')
                .setOrigin(window.location.origin)
                .addView(view)
                .setCallback((pickerResponse) => {
                  if (pickerResponse.action !== googleApi.picker.Action.PICKED || !pickerResponse.docs?.length) {
                    setDriveBusy(false);
                    return;
                  }
                  void Promise.all(pickerResponse.docs.map(async (doc) => {
                    const metaResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?fields=name,mimeType`, {
                      headers: { authorization: `Bearer ${tokenResponse.access_token}` },
                    });
                    if (!metaResponse.ok) throw new Error(`Could not read the selected Drive file "${doc.name}".`);
                    const metadata = await metaResponse.json() as { name: string; mimeType: string };
                    const nativeDoc = metadata.mimeType === 'application/vnd.google-apps.document';
                    const downloadUrl = nativeDoc
                      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}/export?mimeType=application/vnd.openxmlformats-officedocument.wordprocessingml.document`
                      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`;
                    const download = await fetch(downloadUrl, { headers: { authorization: `Bearer ${tokenResponse.access_token}` } });
                    if (!download.ok) throw new Error(`Could not download "${metadata.name}" from Drive.`);
                    const ext = nativeDoc ? '.docx' : '';
                    const fileName = nativeDoc && !/\.docx$/i.test(metadata.name) ? `${metadata.name}.docx` : metadata.name;
                    const driveFile = new File([await download.blob()], fileName, {
                      type: nativeDoc ? typeByExtension.docx.mime : metadata.mimeType,
                    });
                    return driveFile;
                  }))
                    .then((driveFiles) => enqueueFiles(driveFiles))
                    .catch((driveError) => setIntegrationMessage(errorText(driveError)))
                    .finally(() => setDriveBusy(false));
                })
                .build()
                .setVisible(true);
            },
          });
        },
      });
      tokenClient.requestAccessToken({ prompt: 'consent' });
    } catch (driveError) {
      setIntegrationMessage(errorText(driveError));
      setDriveBusy(false);
    }
  };

  const connectGoogleDrive = async () => {
    setDriveConnectionBusy(true);
    setDriveConnectionMessage('');
    try {
      const response = await fetch('/api/wisdom/drive/connect', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}` },
      });
      const body = await response.json() as { authorizationUrl?: string; error?: string };
      if (!response.ok || !body.authorizationUrl) {
        throw new Error(body.error || 'Could not start Google Drive authorization.');
      }
      window.location.assign(body.authorizationUrl);
    } catch (connectError) {
      setDriveConnectionMessage(errorText(connectError));
      setDriveConnectionBusy(false);
    }
  };

  const disconnectGoogleDrive = async () => {
    setDriveConnectionBusy(true);
    setDriveConnectionMessage('');
    try {
      const response = await fetch('/api/wisdom/drive/disconnect', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}` },
      });
      const body = await response.json() as { connected?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not disconnect Google Drive.');
      setDriveConnection({ configured: true, connected: body.connected === true, loading: false, metadataReady: false });
      setDriveConnectionMessage('Google Drive has been disconnected.');
    } catch (disconnectError) {
      setDriveConnectionMessage(errorText(disconnectError));
    } finally {
      setDriveConnectionBusy(false);
    }
  };

  const addToLibrary = async (item: WisdomImportFile) => {
    if (!item.permissionConfirmed) {
      updateFile(item.id, { error: 'Confirm that you have permission to use this document before adding it.' });
      return;
    }
    if (!item.sections.some((section) => section.paragraphs.length)) {
      updateFile(item.id, { error: 'Extract some text before adding this document to your library.' });
      return;
    }
    if (!item.driveFileId) {
      updateFile(item.id, { error: 'The source file has not finished saving to Google Drive.' });
      return;
    }
    updateFile(item.id, { stage: 'adding', error: '' });
    try {
      const response = await fetch('/api/wisdom/library/import', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          import_id: item.id,
          fileId: item.driveFileId,
          title: item.title.trim(),
          author: item.author.trim() || null,
          source_language: item.sourceLanguage,
          target_language: item.targetLanguage,
          document_type: item.documentType,
          category: item.category.trim() || 'General',
          description: item.description.trim(),
          usage_permission_confirmed: item.permissionConfirmed,
          size_bytes: item.file.size,
          page_count: item.pageCount,
          extraction_status: item.ocrCompleted ? 'ocr_completed' : 'ready',
          malware_scan_status: item.malwareScan,
          sections: item.sections,
        }),
      });
      const body = await response.json().catch(() => null) as { id?: string; error?: string } | null;
      if (!response.ok || !body?.id) throw new Error(body?.error || 'The book could not be saved to Google Drive.');
      const completedItem = { ...item, stage: 'added' as const, bookId: body.id, progress: 100, retryAdd: false, error: '' };
      await saveImportQueueRecord(session.access_token, completedItem, 'added', body.id);
      updateFile(item.id, completedItem);
      try {
        await onBookAdded();
      } catch {
        setNotice('Book imported successfully. The library list could not refresh; reload the page to see it.');
      }
    } catch (addError) {
      updateFile(item.id, { stage: 'error', retryAdd: true, error: errorText(addError) });
    }
  };

  const retryFile = async (item: WisdomImportFile) => {
    if (item.retryAdd && item.sections.length && item.driveFileId) {
      updateFile(item.id, { stage: 'ready', retryAdd: false, error: '' });
      return;
    }
    await processLocalFile(item);
  };

  const removeFile = async (item: WisdomImportFile) => {
    setError('');
    if (item.driveFileId) {
      try {
        await saveImportQueueRecord(session.access_token, item, 'dismissed');
      } catch (removeError) {
        setError(errorText(removeError));
        return;
      }
    }
    URL.revokeObjectURL(item.previewUrl);
    setFiles((current) => current.filter((entry) => entry.id !== item.id));
    setSelectedId((current) => current === item.id ? '' : current);
  };

  const updateMetadata = (changes: Partial<WisdomImportFile>) => {
    if (selectedFile) updateFile(selectedFile.id, changes);
  };

  const changeSourceLanguage = (value: string) => {
    if (!selectedFile) return;
    updateFile(selectedFile.id, { sourceLanguage: value });
  };

  const updateSectionText = (index: number, value: string) => {
    if (!selectedFile) return;
    const sections = selectedFile.sections.map((section, sectionIndex) => sectionIndex === index
      ? { ...section, paragraphs: splitIntoParagraphs(value, section.paragraphs[0]?.page_number ?? null) }
      : section);
    updateFile(selectedFile.id, { sections });
  };

  const selectedText = selectedFile?.sections.flatMap((section) => section.paragraphs).reduce((total, paragraph) => total + paragraph.text.length, 0) ?? 0;

  return (
    <section id="import-center" className="mt-8 scroll-mt-24 rounded-xl border border-[#ded6c6] bg-[#fbfaf6] shadow-[0_8px_28px_rgba(54,58,47,0.045)]" aria-labelledby="wisdom-import-heading">
      <div className="border-b border-[#e8e2d6] px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#183d32] text-[#c6a15b]"><CloudUpload size={20} /></span><div><p className="text-[10px] font-bold uppercase tracking-[0.17em] text-[#9a7941]">Import center</p><h2 id="wisdom-import-heading" className="mt-1 font-serif text-2xl text-[#183d32]">Bring your book into the studio</h2><p className="mt-1 max-w-2xl text-sm leading-6 text-[#748078]">Your original file is saved privately. Extracted text and human edits are stored separately.</p><p className="mt-1 max-w-2xl text-xs leading-5 text-[#85887f]">OCR runs in your browser. Its language model is downloaded from the Tesseract CDN; document contents are not sent to that service.</p></div></div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#dce4d9] bg-[#f0f5ee] px-3 py-1.5 text-xs font-semibold text-[#426147]"><LockKeyhole size={13} />Private to your account</div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          <ImportMethod icon={<HardDrive size={17} />} title="Computer" detail="PDF, Word, JPG, PNG, TIFF" />
          <ImportMethod icon={<FolderOpen size={17} />} title="Google Drive" detail={googleConfigured ? 'Secure Picker sign-in' : 'Setup required'} />
          <ImportMethod icon={<ShieldCheck size={17} />} title="Private source copy" detail={malwareScanningAvailable ? 'Malware scan enabled' : 'Malware scan not configured'} />
        </div>
      </div>

      <div className="grid gap-0 xl:grid-cols-[0.8fr_1.2fr]">
        <div className="border-b border-[#e8e2d6] p-5 sm:p-7 xl:border-b-0 xl:border-r">
          <div
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed px-5 py-8 text-center transition sm:px-7 ${dragging ? 'border-[#9a7941] bg-[#f1eddf]' : 'border-[#d9d2c4] bg-white/70 hover:border-[#b8aa89]'}`}
          >
            <span className="mx-auto grid size-12 place-items-center rounded-full bg-[#efe9dc] text-[#8b7141]"><Upload size={21} /></span>
            <h3 className="mt-4 font-serif text-xl text-[#183d32]">Upload from your device</h3>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#788078]">Drag and drop one or more files here, or browse to choose from your computer.</p>
            <p className="mt-3 text-[11px] font-medium text-[#92958b]">PDF · DOC · DOCX · JPG · PNG · TIFF · up to {formatBytes(maxFileBytes)} each</p>
            <button type="button" onClick={() => fileInput.current?.click()} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-md bg-[#183d32] px-5 text-sm font-semibold text-white hover:bg-[#244e41]"><FolderOpen size={16} />Choose files</button>
            <input ref={fileInput} type="file" multiple accept={ACCEPTED_EXTENSIONS.join(',')} onChange={handleFileSelection} className="sr-only" aria-label="Choose documents to import" />
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={handleFileSelection} className="sr-only" aria-label="Take a document photo with your camera" />
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <button type="button" onClick={() => void importFromGoogleDrive()} disabled={driveBusy || (googleConfigured && !googleScriptsReady)} className="flex min-h-12 items-center justify-between gap-3 rounded-lg border border-[#e0d9ca] bg-white px-4 text-left text-sm font-semibold text-[#40574b] hover:border-[#bdaa7f] disabled:cursor-wait disabled:opacity-60"><span className="flex items-center gap-3"><span className="grid size-8 place-items-center rounded-md bg-[#f3f1e9] text-[#6c7068]"><FolderOpen size={16} /></span><span>{driveBusy ? 'Connecting to Google Drive…' : googleConfigured && !googleScriptsReady ? 'Loading Google Picker…' : 'Import from Google Drive'}</span></span><ArrowRight size={15} /></button>
            <button type="button" onClick={() => cameraInput.current?.click()} className="flex min-h-12 items-center justify-between gap-3 rounded-lg border border-[#e0d9ca] bg-white px-4 text-left text-sm font-semibold text-[#40574b] hover:border-[#bdaa7f]"><span className="flex items-center gap-3"><span className="grid size-8 place-items-center rounded-md bg-[#f3f1e9] text-[#6c7068]"><ImagePlus size={16} /></span><span>Scan with camera</span></span><ArrowRight size={15} /></button>
          </div>
          <div className="mt-4 rounded-lg border border-[#dce4d9] bg-[#f4f7f1] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-sm font-semibold text-[#40574b]">Google Drive knowledge library</p><p className="mt-1 text-xs leading-5 text-[#788078]">Original files, extracted text, books, edits, translations, and import history are stored in your private Google Drive library. Supabase verifies sign-in and ownership.{driveConnection.loading ? ' Checking connection status…' : driveConnection.connected && !driveConnection.metadataReady ? ' Drive is connected, but the ownership-metadata migration must be applied before library operations are enabled.' : driveConnection.connected ? ` ${driveConnection.rootFolderName || 'AOL_WISDOM_LIBRARY'} is connected.` : driveConnection.configured ? ' Connect your Google Drive to continue.' : ' Server-side Google Drive setup is required.'}</p></div>
              <div className="flex flex-wrap gap-2">
                {!driveConnection.connected && <button type="button" onClick={() => void connectGoogleDrive()} disabled={driveConnection.loading || driveConnectionBusy || !driveConnection.configured} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#183d32] px-3 text-xs font-semibold text-white hover:bg-[#244e41] disabled:cursor-not-allowed disabled:opacity-50">{driveConnectionBusy ? <LoaderCircle size={14} className="animate-spin" /> : <FolderOpen size={14} />}{driveConnection.loading ? 'Checking…' : driveConnection.configured ? 'Connect Google Drive' : 'Setup required'}</button>}
                {driveConnection.connected && <button type="button" onClick={() => void connectGoogleDrive()} disabled={driveConnectionBusy} className="min-h-10 rounded-md border border-[#cfc5b2] bg-white px-3 text-xs font-semibold text-[#40574b] disabled:opacity-50">{driveConnectionBusy ? 'Connecting…' : 'Reconnect'}</button>}
                {driveConnection.connected && <button type="button" onClick={() => void disconnectGoogleDrive()} disabled={driveConnectionBusy} className="min-h-10 rounded-md border border-[#cfc5b2] bg-white px-3 text-xs font-semibold text-[#7b4c42] disabled:opacity-50">Disconnect</button>}
              </div>
            </div>
            {driveConnectionMessage && <p role="status" className="mt-3 text-xs leading-5 text-[#775e2b]">{driveConnectionMessage}</p>}
            {!driveConnection.configured && <p className="mt-2 text-[11px] leading-5 text-[#878b82]">Set the Google Drive OAuth credentials and token encryption key on the server. Supabase is used only to verify your sign-in.</p>}
          </div>
          <form onSubmit={importFromUrl} className="mt-5 rounded-lg border border-[#e4ded2] bg-white p-4">
            <label htmlFor="wisdom-import-url" className="block text-sm font-semibold text-[#40574b]">Import from a public document URL</label>
            <p className="mt-1 text-xs leading-5 text-[#83877e]">Only direct HTTPS document links to public servers are accepted. Private and local networks are blocked.</p>
            <div className="mt-3 flex gap-2"><input id="wisdom-import-url" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.org/book.pdf" className="min-h-10 min-w-0 flex-1 rounded-md border border-[#dcd5c7] px-3 text-sm outline-none focus:border-[#9a7941]" /><button type="submit" disabled={urlBusy} className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-md border border-[#d6c9aa] bg-[#f7f3e8] px-3 text-sm font-semibold text-[#6c5835] hover:bg-[#f1ebda] disabled:opacity-60">{urlBusy ? <LoaderCircle size={15} className="animate-spin" /> : <ArrowRight size={15} />}<span className="hidden sm:inline">Fetch</span></button></div>
            {urlError && <p role="alert" className="mt-2 text-xs leading-5 text-[#934b3e]">{urlError}</p>}
          </form>
          <div className="mt-4 rounded-lg border border-[#eee8dd] bg-[#f6f3eb] p-4">
            <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#667269]">Optional connections</p><ChevronDown size={15} className="text-[#909288]" /></div>
            <div className="mt-3 flex flex-wrap gap-2"><OptionalIntegration label="OneDrive" /><OptionalIntegration label="Dropbox" /></div>
            <p className="mt-2 text-[11px] leading-5 text-[#878b82]">These connectors are not configured. Use computer upload or the official Google Picker instead.</p>
          </div>
          {integrationMessage && <p role="status" className="mt-3 rounded-md border border-[#ead9b5] bg-[#fff9e8] px-3 py-2.5 text-xs leading-5 text-[#775e2b]">{integrationMessage}</p>}
          {notice && <p role="status" className="mt-3 rounded-md border border-[#cadbc9] bg-[#edf4eb] px-3 py-2.5 text-xs leading-5 text-[#315844]">{notice}</p>}
          {error && <p role="alert" className="mt-3 rounded-md border border-[#e7c9bd] bg-[#fff4ee] px-3 py-2.5 text-xs leading-5 text-[#8c4739]">{error}</p>}
        </div>

        <div className="p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#9a7941]">Import queue</p><h3 className="mt-1 font-serif text-xl text-[#183d32]">Review before adding</h3></div>{files.length > 0 && <span className="rounded-full bg-[#efe9dc] px-3 py-1 text-xs font-semibold text-[#756340]">{files.filter((item) => item.stage === 'added').length} added · {files.filter((item) => item.stage !== 'added').length} in queue</span>}</div>
          {!files.length ? <div className="mt-5 grid min-h-[245px] place-items-center rounded-lg border border-dashed border-[#e0d9ca] bg-white/60 px-6 text-center"><div><BookOpen className="mx-auto text-[#a28a56]" size={28} /><p className="mt-3 font-serif text-lg text-[#40574b]">Your import preview appears here</p><p className="mt-1 max-w-sm text-xs leading-5 text-[#8a8d83]">Add a document to review its pages, extracted text and book details before saving.</p></div></div> : (
            <div className="mt-5 grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
              <div className="space-y-2" aria-label="Import queue files">
                {files.map((item) => <div key={item.id} className={`rounded-lg border p-3 transition ${selectedId === item.id ? 'border-[#af9967] bg-[#f6f2e7]' : 'border-[#e5dfd3] bg-white'}`}>
                  <button type="button" onClick={() => setSelectedId(item.id)} className="flex w-full items-start gap-3 text-left">
                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-[#f0eee6] text-[#6f766b]">{item.kind === 'jpeg' || item.kind === 'png' || item.kind === 'tiff' ? <FileImage size={16} /> : <FileText size={16} />}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-[#40574b]">{item.file.name}</span><span className={`mt-1 block text-[10px] font-medium capitalize ${item.stage === 'error' ? 'text-[#a14d3e]' : item.stage === 'added' ? 'text-[#49734f]' : 'text-[#898d83]'}`}>{stageLabel(item.stage, item.ocrCompleted)}</span></span>
                  </button>
                  {(item.stage === 'uploading' || item.stage === 'ocr') && <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#e8e2d6]"><div className="h-full bg-[#9a7941] transition-all" style={{ width: `${item.progress}%` }} /></div>}
                </div>)}
              </div>
              {selectedFile && <div className="min-w-0 space-y-4">
                <StatusTimeline item={selectedFile} />
                {selectedFile.error && <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e8c9bc] bg-[#fff4ee] px-3 py-2.5 text-xs leading-5 text-[#8b473a]"><AlertCircle className="mt-0.5 shrink-0" size={15} /><span>{selectedFile.error}</span></div>}
                <div className="grid gap-4 2xl:grid-cols-[0.9fr_1.1fr]">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#667269]">Original file preview</p><span className="text-[10px] text-[#898d83]">{formatBytes(selectedFile.file.size)}</span></div>
                    <FilePreview item={selectedFile} />
                    <p className="flex items-center gap-1.5 text-[10px] leading-4 text-[#83877e]"><LockKeyhole size={12} />The original is never edited; stored privately under your account.</p>
                  </div>
                  <div className="space-y-3">
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#667269]">Book details</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <MetadataInput label="Book title" value={selectedFile.title} onChange={(value) => updateMetadata({ title: value })} required />
                      <MetadataInput label="Author" value={selectedFile.author} onChange={(value) => updateMetadata({ author: value })} />
                      <MetadataSelect label="Source language" value={selectedFile.sourceLanguage} onChange={changeSourceLanguage} options={['English', 'Bengali', 'Hindi', 'Other']} />
                      <MetadataSelect label="Translation language" value={selectedFile.targetLanguage} onChange={(value) => updateMetadata({ targetLanguage: value })} options={['Bengali', 'English', 'Hindi', 'Other']} />
                      <MetadataSelect label="Document type" value={selectedFile.documentType} onChange={(value) => updateMetadata({ documentType: value })} options={[documentTypeLabels[selectedFile.kind], 'Book', 'Chapter', 'Article', 'Other']} />
                      <MetadataSelect label="Category" value={selectedFile.category} onChange={(value) => updateMetadata({ category: value })} options={['General', 'Spirituality', 'Meditation', 'Knowledge', 'Education', 'Other']} />
                    </div>
                    {selectedFile.ocrCompleted && selectedFile.processedLanguage !== selectedFile.sourceLanguage && selectedFile.stage === 'ready' && <button type="button" onClick={() => void processLocalFile({ ...selectedFile, sourceLanguage: selectedFile.sourceLanguage })} className="inline-flex min-h-9 items-center gap-2 rounded-md border border-[#ded4be] bg-white px-3 text-xs font-semibold text-[#56644e] hover:bg-[#f8f5ec]"><RefreshCw size={13} />Re-run OCR in {selectedFile.sourceLanguage}</button>}
                    <label className="block space-y-1 text-xs font-semibold text-[#627067]">Description<textarea value={selectedFile.description} onChange={(event) => updateMetadata({ description: event.target.value })} maxLength={2000} rows={2} placeholder="Optional notes about this source…" className="w-full resize-y rounded-md border border-[#ddd6c9] bg-white px-3 py-2 text-sm font-normal text-[#34453b] outline-none focus:border-[#9a7941]" /></label>
                  </div>
                </div>

                <div className="rounded-lg border border-[#e2dccf] bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eee9e0] px-4 py-3"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#667269]">Extracted text preview</p><p className="mt-1 text-[10px] text-[#898d83]">{selectedText.toLocaleString()} characters · editable review copy</p></div>{selectedFile.pageCount && <span className="rounded-full bg-[#f2efe5] px-2.5 py-1 text-[10px] font-semibold text-[#716342]">{selectedFile.pageCount} {selectedFile.pageCount === 1 ? 'page' : 'pages'}</span>}</div>
                  {selectedFile.sections.length ? <div className="max-h-[380px] space-y-4 overflow-y-auto p-4">
                    {selectedFile.sections.map((section, index) => <label key={`${section.title}-${index}`} className="block space-y-1.5"><span className="flex items-center justify-between gap-3 text-xs font-semibold text-[#40574b]">{section.title}{section.paragraphs[0]?.page_number && <span className="text-[10px] font-medium text-[#96978e]">Source page {section.paragraphs[0].page_number}</span>}</span><textarea value={section.paragraphs.map((paragraph) => paragraph.text).join('\n\n')} onChange={(event) => updateSectionText(index, event.target.value)} rows={Math.min(8, Math.max(3, section.paragraphs.length + 1))} className="w-full resize-y rounded-md border border-[#e2dccf] bg-[#fdfcf9] px-3 py-2.5 font-serif text-sm leading-6 text-[#34453b] outline-none focus:border-[#9a7941]" /></label>)}
                  </div> : <p className="p-4 text-xs text-[#8a8d83]">Text preview will appear after extraction.</p>}
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#e7dfd0] bg-[#f8f5ec] p-3 text-xs leading-5 text-[#526258]"><input type="checkbox" checked={selectedFile.permissionConfirmed} onChange={(event) => updateMetadata({ permissionConfirmed: event.target.checked })} className="mt-0.5 accent-[#183d32]" /><span>I confirm that I own this content or have permission to upload and use it in this workspace.</span></label>
                {selectedFile.malwareScan === 'not_configured' && selectedFile.driveFileId && <p className="text-[10px] leading-4 text-[#8b7752]">Malware scanning is not configured on this server. File type and size checks are still enforced.</p>}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eee9e0] pt-3">
                  <button type="button" onClick={() => void removeFile(selectedFile)} disabled={selectedFile.stage === 'adding'} className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-xs font-semibold text-[#8b5a4b] hover:bg-[#fff1ec] disabled:opacity-50"><Trash2 size={14} />Remove from queue</button>
                  <div className="flex flex-wrap gap-2">
                    {selectedFile.stage === 'error' && <button type="button" onClick={() => void retryFile(selectedFile)} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#ded4be] bg-white px-3 text-xs font-semibold text-[#56644e] hover:bg-[#f8f5ec]"><RefreshCw size={14} />Retry</button>}
                    {selectedFile.stage === 'ready' && <button type="button" onClick={() => void addToLibrary(selectedFile)} disabled={!selectedFile.title.trim() || !selectedFile.permissionConfirmed} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#183d32] px-4 text-xs font-semibold text-white hover:bg-[#244e41] disabled:cursor-not-allowed disabled:opacity-50"><Plus size={15} />Add to library</button>}
                    {selectedFile.stage === 'added' && <a href={`/wisdom-studio/books/${selectedFile.bookId}`} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#eaf2e8] px-4 text-xs font-semibold text-[#3d6847]"><Check size={15} />Added to library<ArrowRight size={14} /></a>}
                  </div>
                </div>
              </div>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function stageLabel(stage: ImportStage, ocrCompleted: boolean) {
  if (stage === 'queued') return 'Queued';
  if (stage === 'uploading') return 'Uploading original';
  if (stage === 'extracting') return 'Extracting text';
  if (stage === 'ocr') return 'OCR in progress';
  if (stage === 'ready') return ocrCompleted ? 'Ready for review · OCR complete' : 'Ready for review';
  if (stage === 'adding') return 'Adding to library';
  if (stage === 'added') return 'Added to library';
  return 'Needs attention';
}

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

function ImportMethod({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <div className="flex min-h-14 items-center gap-3 rounded-md border border-[#e9e3d8] bg-white/70 px-3"><span className="text-[#8f7540]">{icon}</span><span><span className="block text-xs font-semibold text-[#506258]">{title}</span><span className="mt-0.5 block text-[10px] text-[#92948b]">{detail}</span></span></div>;
}

function OptionalIntegration({ label }: { label: string }) {
  return <span className="inline-flex min-h-8 items-center gap-2 rounded-md border border-[#ded9cf] bg-white/80 px-2.5 text-xs font-medium text-[#777a71]"><HardDrive size={13} />{label}<span className="text-[9px] uppercase tracking-wide text-[#99998f]">Not connected</span></span>;
}

function MetadataInput({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  return <label className="block space-y-1 text-xs font-semibold text-[#627067]">{label}<input required={required} maxLength={180} value={value} onChange={(event) => onChange(event.target.value)} className="w-full rounded-md border border-[#ddd6c9] bg-white px-3 py-2 text-sm font-normal text-[#34453b] outline-none focus:border-[#9a7941]" /></label>;
}

function MetadataSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return <label className="block space-y-1 text-xs font-semibold text-[#627067]">{label}<select value={value} onChange={(event) => onChange(event.target.value)} className="w-full rounded-md border border-[#ddd6c9] bg-white px-2.5 py-2 text-sm font-normal text-[#34453b] outline-none focus:border-[#9a7941]">{options.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>;
}

function FilePreview({ item }: { item: WisdomImportFile }) {
  if (item.kind === 'pdf') return <iframe title={`PDF preview of ${item.file.name}`} src={item.previewUrl} className="h-[260px] w-full rounded-md border border-[#e3ddd2] bg-[#f0eee8] sm:h-[320px]" />;
  if (item.kind === 'jpeg' || item.kind === 'png' || item.kind === 'tiff') return <img src={item.previewUrl} alt={`Preview of ${item.file.name}`} className="h-[260px] w-full rounded-md border border-[#e3ddd2] bg-[#f0eee8] object-contain sm:h-[320px]" />;
  return <div className="flex h-[260px] flex-col items-center justify-center rounded-md border border-[#e3ddd2] bg-[#f5f2ea] px-5 text-center sm:h-[320px]"><FileText className="text-[#8d7749]" size={34} /><p className="mt-3 max-w-xs break-words text-sm font-semibold text-[#4c5c51]">{item.file.name}</p><p className="mt-1 text-xs text-[#898d83]">Word document · extracted paragraph preview appears below</p></div>;
}

function StatusTimeline({ item }: { item: WisdomImportFile }) {
  const uploaded = Boolean(item.driveFileId);
  const extracted = ['ocr', 'ready', 'adding', 'added'].includes(item.stage);
  const reviewed = ['ready', 'adding', 'added'].includes(item.stage);
  const added = item.stage === 'added';
  const steps = [
    { title: 'Uploaded', done: uploaded, active: item.stage === 'uploading' },
    { title: 'Extracting', done: extracted, active: item.stage === 'extracting' },
    { title: item.ocrCompleted || item.stage === 'ocr' ? 'OCR checked' : 'OCR if needed', done: item.ocrCompleted || (item.pageCount !== null && !item.ocrCompleted), active: item.stage === 'ocr' },
    { title: 'Ready for review', done: reviewed, active: item.stage === 'ready' },
    { title: 'Added to library', done: added, active: item.stage === 'adding' },
  ];
  return <ol className="grid grid-cols-2 gap-2 rounded-lg border border-[#eee8dd] bg-[#f7f4ec] p-3 sm:grid-cols-5">
    {steps.map((step) => <li key={step.title} className={`flex items-center gap-1.5 text-[10px] font-medium ${step.done ? 'text-[#43694b]' : step.active ? 'text-[#8d7141]' : 'text-[#a2a198]'}`}><span className={`grid size-5 shrink-0 place-items-center rounded-full ${step.done ? 'bg-[#e2eedf]' : step.active ? 'bg-[#f0e8d6]' : 'bg-[#ece9e1]'}`}>{step.done ? <Check size={11} /> : step.active ? <LoaderCircle size={11} className="animate-spin" /> : <span className="size-1 rounded-full bg-current" />}</span>{step.title}</li>)}
  </ol>;
}
