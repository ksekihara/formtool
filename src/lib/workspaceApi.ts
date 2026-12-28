import type {
  HrCareerEntry,
  HrEmploymentStatus,
  HrEmploymentType,
  HrProfileRecord,
  PageBlock,
  PageSettings,
  PublicSharedPayload,
  TaskPriority,
  TaskStatus,
  TaskSubtask,
  WorkspaceCollaboratorUser,
  WorkspaceCollaboratorView,
  WorkspaceFileRecord,
  WorkspaceFolderRecord,
  WorkspaceInvoiceLineItem,
  WorkspaceInvoiceRecord,
  WorkspaceInvoiceStatus,
  WorkspaceInvoiceType,
  WorkspacePageRecord,
  WorkspaceResourceType,
  WorkspaceTaskRecord,
  WorkspaceTaxMode,
  WorkspaceTaxRounding,
} from '../types/workspace';

function buildHeaders(token: string | null, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function reqJson<T>(url: string, init: RequestInit, token: string | null): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: buildHeaders(token, init.headers as Record<string, string> | undefined),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `通信エラーが発生しました（${res.status}）。`;
    throw new Error(errMsg);
  }
  return data as T;
}

export interface ResumableUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  etaSec: number | null;
  chunkBytes: number;
  status:
    | 'uploading'
    | 'retrying'
    | 'waiting_online'
    | 'paused'
    | 'finalizing'
    | 'complete';
  attempt: number;
  resumedFromBytes: number;
  uploadId: string;
}

export interface ResumableUploadSessionInfo {
  uploadId: string;
  folderId: string | null;
  filename: string;
  contentType: string;
  totalBytes: number;
  receivedBytes: number;
  clientFingerprint: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CachedResumableSession {
  uploadId: string;
  sessionUri: string;
  filename: string;
  fileSize: number;
  folderId: string | null;
  receivedBytes: number;
  expiresAt: string | null;
  updatedAt: string;
}

const RESUMABLE_CACHE_KEY = 'kikuform_resumable_uploads_v1';

function readAllCachedResumableSessions(): Record<string, CachedResumableSession> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(RESUMABLE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedResumableSession>) : {};
  } catch {
    return {};
  }
}

function writeAllCachedResumableSessions(map: Record<string, CachedResumableSession>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RESUMABLE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

function readCachedResumableSession(fingerprint: string): CachedResumableSession | null {
  const all = readAllCachedResumableSessions();
  const item = all[fingerprint];
  if (!item || !item.uploadId || !item.sessionUri) return null;
  if (item.expiresAt && new Date(item.expiresAt).getTime() < Date.now()) {
    delete all[fingerprint];
    writeAllCachedResumableSessions(all);
    return null;
  }
  return item;
}

function saveCachedResumableSession(fingerprint: string, session: CachedResumableSession): void {
  const all = readAllCachedResumableSessions();
  all[fingerprint] = session;
  writeAllCachedResumableSessions(all);
}

function removeCachedResumableSession(fingerprint: string): void {
  const all = readAllCachedResumableSessions();
  if (fingerprint in all) {
    delete all[fingerprint];
    writeAllCachedResumableSessions(all);
  }
}

/** Deterministic instant fingerprint (never reads 10GB file bytes into memory) */
export function computeFileFingerprint(file: File, folderId: string | null): string {
  const raw = `${file.name}|${file.size}|${file.lastModified}|${file.type || ''}|${folderId || 'root'}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${file.size}`;
}

export function formatEta(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec <= 0) return '';
  if (etaSec < 60) return `残り 約${etaSec}秒`;
  if (etaSec < 3600) return `残り 約${Math.ceil(etaSec / 60)}分`;
  const h = Math.floor(etaSec / 3600);
  const m = Math.ceil((etaSec % 3600) / 60);
  return `残り 約${h}時間${m > 0 ? `${m}分` : ''}`;
}

export const workspaceApi = {
  // Portal collaborators (internal sharing, same pattern as Forms/Surveys)
  listPortalUsers(token: string | null) {
    return reqJson<{ users: WorkspaceCollaboratorUser[] }>(
      '/api/admin/workspace/portal-users',
      { method: 'GET' },
      token
    );
  },

  getCollaborators(token: string | null, resourceType: WorkspaceResourceType, resourceId: string) {
    return reqJson<{
      collaborators: WorkspaceCollaboratorView[];
      canManage: boolean;
      ownerUserId: string | null;
      availableUsers: WorkspaceCollaboratorUser[];
    }>(
      `/api/admin/workspace/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}/collaborators`,
      { method: 'GET' },
      token
    );
  },

  addCollaborator(
    token: string | null,
    resourceType: WorkspaceResourceType,
    resourceId: string,
    payload: { userId: string; role: 'editor' | 'viewer' }
  ) {
    return reqJson<{ collaborator: WorkspaceCollaboratorView }>(
      `/api/admin/workspace/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}/collaborators`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateCollaboratorRole(
    token: string | null,
    resourceType: WorkspaceResourceType,
    resourceId: string,
    userId: string,
    role: 'editor' | 'viewer'
  ) {
    return reqJson<{ ok: boolean; role: 'editor' | 'viewer' }>(
      `/api/admin/workspace/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}/collaborators/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
      token
    );
  },

  removeCollaborator(
    token: string | null,
    resourceType: WorkspaceResourceType,
    resourceId: string,
    userId: string
  ) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}/collaborators/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      token
    );
  },

  // Tasks
  listTasks(token: string | null) {
    return reqJson<{ tasks: WorkspaceTaskRecord[] }>(
      '/api/admin/workspace/tasks',
      { method: 'GET' },
      token
    );
  },

  createTask(
    token: string | null,
    payload: Partial<{
      title: string;
      description: string;
      status: TaskStatus;
      priority: TaskPriority;
      dueDate: string;
      assigneeUserId: string | null;
      tags: string[];
      subtasks: TaskSubtask[];
      isStarred: boolean;
    }>
  ) {
    return reqJson<{ task: WorkspaceTaskRecord }>(
      '/api/admin/workspace/tasks',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateTask(
    token: string | null,
    id: string,
    payload: Partial<{
      title: string;
      description: string;
      status: TaskStatus;
      priority: TaskPriority;
      dueDate: string;
      assigneeUserId: string | null;
      tags: string[];
      subtasks: TaskSubtask[];
      isStarred: boolean;
      sortOrder: number;
    }>
  ) {
    return reqJson<{ task: WorkspaceTaskRecord }>(
      `/api/admin/workspace/tasks/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  deleteTask(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/tasks/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  // Pages (Notion-style web pages & Internal Wiki)
  listPages(token: string | null) {
    return reqJson<{ pages: WorkspacePageRecord[] }>(
      '/api/admin/workspace/pages',
      { method: 'GET' },
      token
    );
  },

  listWikiArticles(token: string | null) {
    return reqJson<{ articles: WorkspacePageRecord[] }>(
      '/api/admin/workspace/wiki',
      { method: 'GET' },
      token
    );
  },

  getPage(token: string | null, id: string) {
    return reqJson<{ page: WorkspacePageRecord }>(
      `/api/admin/workspace/pages/${encodeURIComponent(id)}`,
      { method: 'GET' },
      token
    );
  },

  createPage(
    token: string | null,
    payload: Partial<{
      parentId: string | null;
      title: string;
      icon: string;
      coverColor: string;
      coverImage: string;
      coverPosition: number;
      settings: Partial<PageSettings>;
      blocks: PageBlock[];
      isStarred: boolean;
    }>
  ) {
    return reqJson<{ page: WorkspacePageRecord }>(
      '/api/admin/workspace/pages',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updatePage(
    token: string | null,
    id: string,
    payload: Partial<{
      parentId: string | null;
      title: string;
      icon: string;
      coverColor: string;
      coverImage: string;
      coverPosition: number;
      settings: Partial<PageSettings>;
      blocks: PageBlock[];
      isStarred: boolean;
      sortOrder: number;
      shareEnabled: boolean;
      regenerateShareToken: boolean;
      customShareToken: string;
    }>
  ) {
    return reqJson<{ page: WorkspacePageRecord }>(
      `/api/admin/workspace/pages/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deletePage(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/pages/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  // Invoices & Receipts
  getInvoiceDefaults(token: string | null) {
    return reqJson<{
      issuer: {
        name: string;
        address: string;
        phone: string;
        registrationNumber: string;
        sealImageDataUrl: string | null;
      };
    }>('/api/admin/workspace/invoices/defaults', { method: 'GET' }, token);
  },

  listInvoices(token: string | null, type?: WorkspaceInvoiceType) {
    const q = type ? `?type=${encodeURIComponent(type)}` : '';
    return reqJson<{ invoices: WorkspaceInvoiceRecord[] }>(
      `/api/admin/workspace/invoices${q}`,
      { method: 'GET' },
      token
    );
  },

  createInvoice(
    token: string | null,
    payload: Partial<{
      invoiceType: WorkspaceInvoiceType;
      docNumber: string;
      status: WorkspaceInvoiceStatus;
      issueDate: string;
      dueDate: string;
      recipientName: string;
      recipientAddress: string;
      recipientEmail: string;
      subject: string;
      items: WorkspaceInvoiceLineItem[];
      notes: string;
      bankInfo: string;
      issuerName: string;
      issuerAddress: string;
      issuerPhone: string;
      issuerRegNumber: string;
      sealDataUrl: string | null;
      paymentMethod: string;
      proviso: string;
      taxMode: WorkspaceTaxMode;
      taxRounding: WorkspaceTaxRounding;
    }>
  ) {
    return reqJson<{ invoice: WorkspaceInvoiceRecord }>(
      '/api/admin/workspace/invoices',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateInvoice(
    token: string | null,
    id: string,
    payload: Partial<{
      invoiceType: WorkspaceInvoiceType;
      docNumber: string;
      status: WorkspaceInvoiceStatus;
      issueDate: string;
      dueDate: string;
      recipientName: string;
      recipientAddress: string;
      recipientEmail: string;
      subject: string;
      items: WorkspaceInvoiceLineItem[];
      notes: string;
      bankInfo: string;
      issuerName: string;
      issuerAddress: string;
      issuerPhone: string;
      issuerRegNumber: string;
      sealDataUrl: string | null;
      paymentMethod: string;
      proviso: string;
      taxMode: WorkspaceTaxMode;
      taxRounding: WorkspaceTaxRounding;
      shareEnabled: boolean;
      regenerateShareToken: boolean;
    }>
  ) {
    return reqJson<{ invoice: WorkspaceInvoiceRecord }>(
      `/api/admin/workspace/invoices/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteInvoice(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/invoices/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  // Files & Folders (Google Drive-grade with Trash, colors, copy, bulk)
  listFiles(token: string | null) {
    return reqJson<{ folders: WorkspaceFolderRecord[]; files: WorkspaceFileRecord[] }>(
      '/api/admin/workspace/files',
      { method: 'GET' },
      token
    );
  },

  createFolder(token: string | null, name: string, parentId: string | null, color?: string) {
    return reqJson<{ folder: WorkspaceFolderRecord }>(
      '/api/admin/workspace/folders',
      { method: 'POST', body: JSON.stringify({ name, parentId, color }) },
      token
    );
  },

  updateFolder(
    token: string | null,
    id: string,
    payload: {
      name?: string;
      parentId?: string | null;
      color?: string;
      isStarred?: boolean;
    }
  ) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/folders/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  restoreFolder(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/folders/${encodeURIComponent(id)}/restore`,
      { method: 'POST' },
      token
    );
  },

  deleteFolder(token: string | null, id: string, permanent = false) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/folders/${encodeURIComponent(id)}${permanent ? '?permanent=1' : ''}`,
      { method: 'DELETE' },
      token
    );
  },

  uploadFile(
    token: string | null,
    payload: {
      filename: string;
      contentType: string;
      contentBase64: string;
      folderId: string | null;
    }
  ) {
    return reqJson<{ file: WorkspaceFileRecord }>(
      '/api/admin/workspace/files',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  async listResumableUploads(token: string | null): Promise<{
    sessions: ResumableUploadSessionInfo[];
  }> {
    return reqJson<{ sessions: ResumableUploadSessionInfo[] }>(
      '/api/admin/workspace/files/upload/resumable',
      { method: 'GET' },
      token
    );
  },

  async cancelResumableUpload(
    token: string | null,
    uploadId: string,
    fingerprint?: string
  ): Promise<void> {
    if (fingerprint) removeCachedResumableSession(fingerprint);
    await fetch(
      `/api/admin/workspace/files/upload/resumable/${encodeURIComponent(uploadId)}`,
      {
        method: 'DELETE',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }
    ).catch(() => undefined);
  },

  async uploadLargeFile(
    token: string | null,
    file: File,
    options: {
      folderId: string | null;
      contentType?: string;
      signal?: AbortSignal;
      isPauseSignal?: () => boolean;
      forceNew?: boolean;
      onProgress?: (info: ResumableUploadProgress) => void;
    }
  ): Promise<{ file: WorkspaceFileRecord }> {
    const GRANULARITY = 256 * 1024; // 256 KiB (Google Drive spec)
    const MIN_CHUNK = 256 * 1024; // 256 KiB
    const INITIAL_CHUNK = 512 * 1024; // 512 KiB (safe under strict reverse proxies)
    const MAX_CHUNK = 4 * 1024 * 1024; // 4 MiB (safe under 4.5-5MB proxy caps)
    const CHUNK_TIMEOUT_MS = 60_000;
    const MAX_CONSECUTIVE_FAILURES = 8;

    const contentType =
      options.contentType ||
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

    const fingerprint = computeFileFingerprint(file, options.folderId);
    const isPausedAbort = () => Boolean(options.isPauseSignal?.());

    const throwIfAborted = () => {
      if (options.signal?.aborted) {
        const err = new DOMException(
          isPausedAbort() ? 'アップロードを一時停止しました。' : 'アップロードをキャンセルしました。',
          'AbortError'
        );
        throw err;
      }
    };

    const parseRangeEnd = (rangeHeader: string | null): number | null => {
      if (!rangeHeader) return null;
      const m = /bytes\s*=\s*0-(\d+)/i.exec(rangeHeader);
      if (!m) return null;
      const end = Number(m[1]);
      return Number.isInteger(end) && end >= 0 ? end + 1 : null;
    };

    const probeServerOffset = async (
      sessionUri: string
    ): Promise<{
      kind: 'incomplete' | 'complete' | 'missing';
      receivedBytes: number;
      expiresAt?: string | null;
      file?: WorkspaceFileRecord;
    }> => {
      // Proxy-safe GET status check first (never triggers empty-PUT or 308 proxy quirks)
      const getRes = await fetch(sessionUri, {
        method: 'GET',
        credentials: 'include',
        signal: options.signal,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (getRes.status === 404 || getRes.status === 410) {
        return { kind: 'missing', receivedBytes: 0 };
      }
      if (!getRes.ok) {
        throw new Error(`アップロード状況の確認に失敗しました（HTTP ${getRes.status}）。`);
      }
      const data = (await getRes.json()) as {
        receivedBytes?: number;
        expiresAt?: string | null;
        file?: WorkspaceFileRecord;
      };
      if (data.file) {
        return {
          kind: 'complete',
          receivedBytes: file.size,
          file: data.file,
        };
      }
      const fromHeader = parseRangeEnd(getRes.headers.get('Range'));
      const fromJson =
        typeof data.receivedBytes === 'number' && Number.isFinite(data.receivedBytes)
          ? data.receivedBytes
          : null;
      const fromCustom = getRes.headers.get('X-Upload-Received-Bytes');
      const fromCustomNum = fromCustom !== null ? Number(fromCustom) : NaN;
      const receivedBytes =
        fromHeader !== null
          ? fromHeader
          : fromJson !== null
            ? fromJson
            : Number.isFinite(fromCustomNum) && fromCustomNum >= 0
              ? fromCustomNum
              : 0;
      return {
        kind: 'incomplete',
        receivedBytes: Math.max(0, Math.min(file.size, receivedBytes)),
        expiresAt: data.expiresAt ?? null,
      };
    };

    const waitForRetryOrOnline = async (delayMs: number) => {
      throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        let timer: number | null = null;
        const cleanup = () => {
          if (timer !== null) window.clearTimeout(timer);
          window.removeEventListener('online', onOnline);
          options.signal?.removeEventListener('abort', onAbort);
        };
        const onOnline = () => {
          cleanup();
          resolve();
        };
        const onAbort = () => {
          cleanup();
          reject(
            new DOMException(
              isPausedAbort() ? 'アップロードを一時停止しました。' : 'アップロードをキャンセルしました。',
              'AbortError'
            )
          );
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          window.addEventListener('online', onOnline, { once: true });
        } else {
          window.addEventListener('online', onOnline, { once: true });
          timer = window.setTimeout(() => {
            cleanup();
            resolve();
          }, delayMs);
        }
      });
    };

    const sendResumableRange = (
      sessionUri: string,
      blob: Blob,
      start: number,
      endInclusive: number,
      httpMethod: 'PUT' | 'POST',
      onChunkBytes: (sentInChunk: number) => void
    ): Promise<
      | { kind: 'incomplete'; receivedBytes: number; expiresAt?: string | null }
      | { kind: 'complete'; file: WorkspaceFileRecord }
      | { kind: 'fatal'; status: number; message: string }
      | { kind: 'retryable'; status: number; message: string; receivedBytes?: number }
    > =>
      new Promise((resolve, reject) => {
        const rangeQuery = `start=${start}&end=${endInclusive}&total=${file.size}`;
        const url = `${sessionUri}${sessionUri.includes('?') ? '&' : '?'}${rangeQuery}`;
        const rangeValue = `bytes ${start}-${endInclusive}/${file.size}`;

        const xhr = new XMLHttpRequest();
        xhr.open(httpMethod, url);
        xhr.withCredentials = true;
        xhr.timeout = CHUNK_TIMEOUT_MS;
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('Content-Range', rangeValue);
        xhr.setRequestHeader('X-Upload-Content-Range', rangeValue);
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        const onAbort = () => xhr.abort();
        if (options.signal) {
          if (options.signal.aborted) {
            reject(
              new DOMException(
                isPausedAbort()
                  ? 'アップロードを一時停止しました。'
                  : 'アップロードをキャンセルしました。',
                'AbortError'
              )
            );
            return;
          }
          options.signal.addEventListener('abort', onAbort, { once: true });
        }

        const cleanup = () => {
          options.signal?.removeEventListener('abort', onAbort);
        };

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) onChunkBytes(ev.loaded);
        };

        xhr.onload = () => {
          cleanup();
          let data: Record<string, unknown> | null = null;
          try {
            data = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : null;
          } catch {
            data = null;
          }

          if ((xhr.status === 200 || xhr.status === 201) && data?.file) {
            resolve({ kind: 'complete', file: data.file as WorkspaceFileRecord });
            return;
          }

          const headerOffset = parseRangeEnd(xhr.getResponseHeader('Range'));
          const customHeaderOffset = xhr.getResponseHeader('X-Upload-Received-Bytes');
          const customNum = customHeaderOffset !== null ? Number(customHeaderOffset) : NaN;
          const jsonOffset =
            data && typeof data.receivedBytes === 'number' && Number.isFinite(data.receivedBytes)
              ? data.receivedBytes
              : null;
          const parsedOffset =
            headerOffset !== null
              ? headerOffset
              : jsonOffset !== null
                ? jsonOffset
                : Number.isFinite(customNum) && customNum >= 0
                  ? customNum
                  : null;

          // Proxy-safe HTTP 200 (without file), 202, and Google Drive 308 all mean incomplete
          if (
            xhr.status === 200 ||
            xhr.status === 202 ||
            xhr.status === 308
          ) {
            if (xhr.status === 200 && data && data.status !== 'incomplete' && parsedOffset === null) {
              // Unexpected 200 HTML/non-JSON response from a proxy or auth redirect
              resolve({
                kind: 'retryable',
                status: 502,
                message: '中継サーバーから予期しない応答が返されました。',
              });
              return;
            }
            resolve({
              kind: 'incomplete',
              receivedBytes:
                parsedOffset !== null
                  ? Math.max(0, Math.min(file.size, parsedOffset))
                  : endInclusive + 1,
              expiresAt: typeof data?.expiresAt === 'string' ? data.expiresAt : undefined,
            });
            return;
          }

          const errMsg =
            data && typeof data.error === 'string'
              ? data.error
              : `送信エラーが発生しました（HTTP ${xhr.status}）。`;

          // Retryable HTTP statuses (including proxy method blocks, size limits, drops & backpressure)
          if (
            xhr.status === 0 ||
            xhr.status === 405 ||
            xhr.status === 408 ||
            xhr.status === 413 ||
            xhr.status === 429 ||
            xhr.status === 500 ||
            xhr.status === 501 ||
            xhr.status === 502 ||
            xhr.status === 503 ||
            xhr.status === 504
          ) {
            resolve({
              kind: 'retryable',
              status: xhr.status,
              message: errMsg,
              receivedBytes: parsedOffset !== null ? parsedOffset : undefined,
            });
            return;
          }

          resolve({ kind: 'fatal', status: xhr.status, message: errMsg });
        };

        xhr.onerror = () => {
          cleanup();
          resolve({ kind: 'retryable', status: 0, message: '通信が切断されました。' });
        };

        xhr.ontimeout = () => {
          cleanup();
          resolve({ kind: 'retryable', status: 408, message: '通信がタイムアウトしました。' });
        };

        xhr.onabort = () => {
          cleanup();
          reject(
            new DOMException(
              isPausedAbort()
                ? 'アップロードを一時停止しました。'
                : 'アップロードをキャンセルしました。',
              'AbortError'
            )
          );
        };

        xhr.send(blob);
      });

    // 1. Initialize or resume Google Drive-style resumable session
    let uploadId = '';
    let sessionUri = '';
    let sessionExpiresAt: string | null = null;
    let offset = 0;
    let chunkSize = INITIAL_CHUNK;
    let resumedFromBytes = 0;
    let preferredMethod: 'PUT' | 'POST' = 'PUT';

    if (!options.forceNew && file.size > 0) {
      const cached = readCachedResumableSession(fingerprint);
      if (cached) {
        try {
          const probe = await probeServerOffset(cached.sessionUri);
          if (probe.kind === 'complete' && probe.file) {
            removeCachedResumableSession(fingerprint);
            options.onProgress?.({
              loadedBytes: file.size,
              totalBytes: file.size,
              percent: 100,
              speedBps: 0,
              etaSec: 0,
              chunkBytes: chunkSize,
              status: 'complete',
              attempt: 0,
              resumedFromBytes: file.size,
              uploadId: cached.uploadId,
            });
            return { file: probe.file };
          }
          if (probe.kind === 'incomplete') {
            uploadId = cached.uploadId;
            sessionUri = cached.sessionUri;
            sessionExpiresAt = probe.expiresAt ?? cached.expiresAt ?? null;
            offset = probe.receivedBytes;
            resumedFromBytes = offset;
          } else {
            removeCachedResumableSession(fingerprint);
          }
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') throw err;
          removeCachedResumableSession(fingerprint);
        }
      }
    }

    const initNewSession = async (forceNewFlag: boolean): Promise<{ file: WorkspaceFileRecord } | null> => {
      const init = await reqJson<{
        uploadId: string;
        sessionUri: string;
        receivedBytes: number;
        totalBytes: number;
        chunkSize: number;
        status?: 'complete' | 'incomplete';
        resumed?: boolean;
        expiresAt?: string;
        file?: WorkspaceFileRecord;
      }>(
        '/api/admin/workspace/files/upload/resumable',
        {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            contentType,
            fileSize: file.size,
            folderId: options.folderId,
            clientFingerprint: fingerprint,
            forceNew: forceNewFlag,
          }),
          signal: options.signal,
        },
        token
      );
      if (init.status === 'complete' && init.file) {
        removeCachedResumableSession(fingerprint);
        options.onProgress?.({
          loadedBytes: file.size,
          totalBytes: file.size,
          percent: 100,
          speedBps: 0,
          etaSec: 0,
          chunkBytes: chunkSize,
          status: 'complete',
          attempt: 0,
          resumedFromBytes: init.resumed ? file.size : 0,
          uploadId: init.uploadId,
        });
        return { file: init.file };
      }
      uploadId = init.uploadId;
      sessionUri =
        init.sessionUri || `/api/admin/workspace/files/upload/resumable/${encodeURIComponent(uploadId)}`;
      sessionExpiresAt = init.expiresAt || null;
      offset = Math.max(0, Math.min(file.size, Number(init.receivedBytes || 0)));
      resumedFromBytes = init.resumed ? offset : 0;
      if (Number.isInteger(init.chunkSize) && init.chunkSize >= MIN_CHUNK) {
        chunkSize = Math.min(MAX_CHUNK, Math.floor(init.chunkSize / GRANULARITY) * GRANULARITY);
      }
      if (file.size > 0) {
        saveCachedResumableSession(fingerprint, {
          uploadId,
          sessionUri,
          filename: file.name,
          fileSize: file.size,
          folderId: options.folderId,
          receivedBytes: offset,
          expiresAt: sessionExpiresAt,
          updatedAt: new Date().toISOString(),
        });
      }
      return null;
    };

    if (!sessionUri) {
      const done = await initNewSession(Boolean(options.forceNew));
      if (done) return done;
    }

    const sessionStartMs = performance.now();
    const sessionStartOffset = offset;
    const emitProgress = (
      loaded: number,
      status: ResumableUploadProgress['status'],
      attempt = 0
    ) => {
      const clamped = Math.max(0, Math.min(file.size, loaded));
      const elapsedSec = Math.max(0.05, (performance.now() - sessionStartMs) / 1000);
      const bytesThisRun = Math.max(0, clamped - sessionStartOffset);
      const speedBps = bytesThisRun / elapsedSec;
      const remaining = Math.max(0, file.size - clamped);
      const etaSec = speedBps > 0 ? Math.ceil(remaining / speedBps) : null;
      const percent =
        file.size > 0
          ? status === 'complete'
            ? 100
            : Math.min(99, Math.round((clamped / file.size) * 100))
          : 100;
      options.onProgress?.({
        loadedBytes: clamped,
        totalBytes: file.size,
        percent,
        speedBps,
        etaSec,
        chunkBytes: chunkSize,
        status,
        attempt,
        resumedFromBytes,
        uploadId,
      });
    };

    try {
      // Zero-byte file completion
      if (file.size === 0) {
        const probe = await probeServerOffset(sessionUri);
        if (probe.kind === 'complete' && probe.file) {
          removeCachedResumableSession(fingerprint);
          emitProgress(0, 'complete', 0);
          return { file: probe.file };
        }
        throw new Error('空ファイルのアップロードに失敗しました。');
      }

      emitProgress(offset, 'uploading', 0);
      let consecutiveFailures = 0;
      let reinitializedOnce = false;

      // 2. Sequential resumable transfer loop (adaptive 256 KiB multiples, auto-retry + PUT->POST fallback + offset resync)
      while (offset < file.size) {
        throwIfAborted();

        const currentChunkLen = Math.min(chunkSize, file.size - offset);
        const endInclusive = offset + currentChunkLen - 1;
        const blob = file.slice(offset, endInclusive + 1);
        const chunkStartedAt = performance.now();

        const result = await sendResumableRange(
          sessionUri,
          blob,
          offset,
          endInclusive,
          preferredMethod,
          (sentInChunk) => {
            emitProgress(
              offset + sentInChunk,
              offset + sentInChunk >= file.size ? 'finalizing' : 'uploading',
              consecutiveFailures
            );
          }
        );

        if (result.kind === 'complete') {
          removeCachedResumableSession(fingerprint);
          emitProgress(file.size, 'complete', 0);
          return { file: result.file };
        }

        if (result.kind === 'incomplete') {
          const chunkDurationMs = Math.max(1, performance.now() - chunkStartedAt);
          const advanced = result.receivedBytes > offset;
          offset = result.receivedBytes;
          if (result.expiresAt) sessionExpiresAt = result.expiresAt;
          saveCachedResumableSession(fingerprint, {
            uploadId,
            sessionUri,
            filename: file.name,
            fileSize: file.size,
            folderId: options.folderId,
            receivedBytes: offset,
            expiresAt: sessionExpiresAt,
            updatedAt: new Date().toISOString(),
          });

          if (advanced) {
            consecutiveFailures = 0;
            // Adaptive chunk scaling (256 KiB multiples)
            if (chunkDurationMs < 1500 && chunkSize < MAX_CHUNK) {
              chunkSize = Math.min(MAX_CHUNK, chunkSize * 2);
            } else if (chunkDurationMs > 12_000 && chunkSize > MIN_CHUNK) {
              chunkSize = Math.max(MIN_CHUNK, Math.floor(chunkSize / 2 / GRANULARITY) * GRANULARITY);
            }
          } else {
            consecutiveFailures += 1;
            if (consecutiveFailures > MAX_CONSECUTIVE_FAILURES) {
              throw new Error('サーバーと同期できませんでした。しばらくしてから再開してください。');
            }
          }

          emitProgress(offset, offset >= file.size ? 'finalizing' : 'uploading', consecutiveFailures);
          continue;
        }

        if (result.kind === 'fatal') {
          // If session vanished before any bytes committed, recover automatically once
          if ((result.status === 404 || result.status === 410) && offset === 0 && !reinitializedOnce) {
            reinitializedOnce = true;
            removeCachedResumableSession(fingerprint);
            const done = await initNewSession(true);
            if (done) return done;
            continue;
          }
          throw new Error(result.message);
        }

        // Retryable error: fall back PUT -> POST automatically if a proxy rejects PUT or drops it
        if (
          preferredMethod === 'PUT' &&
          (result.status === 405 || result.status === 501 || (result.status === 0 && consecutiveFailures >= 1))
        ) {
          preferredMethod = 'POST';
        }

        consecutiveFailures += 1;
        if (result.status === 413 && chunkSize === MIN_CHUNK) {
          throw new Error('サーバーの送信サイズ上限を超えました。');
        }
        if (chunkSize > MIN_CHUNK) {
          chunkSize = Math.max(MIN_CHUNK, Math.floor(chunkSize / 2 / GRANULARITY) * GRANULARITY);
        }
        if (consecutiveFailures > MAX_CONSECUTIVE_FAILURES) {
          throw new Error(
            `${result.message} 送信済みデータ（${formatFileSize(offset)}）は保持されているため、同じファイルを選択すると続きから再開できます。`
          );
        }

        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        emitProgress(offset, isOffline ? 'waiting_online' : 'retrying', consecutiveFailures);

        const baseDelay = Math.min(16_000, 600 * Math.pow(2, consecutiveFailures - 1));
        const jitter = Math.floor(Math.random() * 400);
        await waitForRetryOrOnline(baseDelay + jitter);

        // Re-sync exact committed offset from server via GET before resending
        try {
          const probe = await probeServerOffset(sessionUri);
          if (probe.kind === 'complete' && probe.file) {
            removeCachedResumableSession(fingerprint);
            emitProgress(file.size, 'complete', 0);
            return { file: probe.file };
          }
          if (probe.kind === 'missing') {
            removeCachedResumableSession(fingerprint);
            if (offset === 0 && !reinitializedOnce) {
              reinitializedOnce = true;
              const done = await initNewSession(true);
              if (done) return done;
              continue;
            }
            throw new Error('アップロードセッションの有効期限が切れました。再度アップロードしてください。');
          }
          offset = probe.receivedBytes;
          if (probe.expiresAt) sessionExpiresAt = probe.expiresAt;
          saveCachedResumableSession(fingerprint, {
            uploadId,
            sessionUri,
            filename: file.name,
            fileSize: file.size,
            folderId: options.folderId,
            receivedBytes: offset,
            expiresAt: sessionExpiresAt,
            updatedAt: new Date().toISOString(),
          });
        } catch (probeErr) {
          if ((probeErr as { name?: string })?.name === 'AbortError') throw probeErr;
          if (probeErr instanceof Error && probeErr.message.includes('有効期限')) throw probeErr;
          // Keep current offset and continue backoff loop
        }
      }

      // Final safety check if loop exited at offset === file.size without 201
      const finalProbe = await probeServerOffset(sessionUri);
      if (finalProbe.kind === 'complete' && finalProbe.file) {
        removeCachedResumableSession(fingerprint);
        emitProgress(file.size, 'complete', 0);
        return { file: finalProbe.file };
      }
      throw new Error('アップロードの完了確認に失敗しました。同じファイルを選択すると続きから再開できます。');
    } catch (err) {
      // Only delete server session when user explicitly cancels (NOT on pause or transient errors!)
      if ((err as { name?: string })?.name === 'AbortError' && !isPausedAbort() && uploadId) {
        removeCachedResumableSession(fingerprint);
        void fetch(`/api/admin/workspace/files/upload/resumable/${encodeURIComponent(uploadId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }).catch(() => undefined);
      }
      throw err;
    }
  },

  copyFile(token: string | null, id: string) {
    return reqJson<{ file: WorkspaceFileRecord }>(
      `/api/admin/workspace/files/${encodeURIComponent(id)}/copy`,
      { method: 'POST' },
      token
    );
  },

  restoreFile(token: string | null, id: string) {
    return reqJson<{ file: WorkspaceFileRecord }>(
      `/api/admin/workspace/files/${encodeURIComponent(id)}/restore`,
      { method: 'POST' },
      token
    );
  },

  emptyTrash(token: string | null) {
    return reqJson<{ ok: boolean }>(
      '/api/admin/workspace/files/trash/empty',
      { method: 'DELETE' },
      token
    );
  },

  bulkFiles(
    token: string | null,
    payload: {
      action: 'move' | 'star' | 'trash' | 'restore' | 'delete';
      fileIds: string[];
      folderId?: string | null;
      starred?: boolean;
    }
  ) {
    return reqJson<{ ok: boolean }>(
      '/api/admin/workspace/files/bulk',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateFile(
    token: string | null,
    id: string,
    payload: {
      filename?: string;
      folderId?: string | null;
      isStarred?: boolean;
      memo?: string;
      shareEnabled?: boolean;
      regenerateShareToken?: boolean;
      sharePassword?: string;
      clearSharePassword?: boolean;
      shareExpiresAt?: string | null;
    }
  ) {
    return reqJson<{ file: WorkspaceFileRecord }>(
      `/api/admin/workspace/files/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  deleteFile(token: string | null, id: string, permanent = false) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/files/${encodeURIComponent(id)}${permanent ? '?permanent=1' : ''}`,
      { method: 'DELETE' },
      token
    );
  },

  async fetchFileBlob(token: string | null, id: string, inline = false): Promise<Blob> {
    const res = await fetch(
      `/api/admin/workspace/files/${encodeURIComponent(id)}/content${inline ? '?inline=1' : ''}`,
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }
    );
    if (!res.ok) throw new Error('ファイルの読み込みに失敗しました。');
    return res.blob();
  },

  // Public shared view
  getShared(shareToken: string, password?: string) {
    const headers: Record<string, string> = {};
    if (password) headers['x-share-password'] = password;
    return reqJson<PublicSharedPayload>(
      `/api/public/shared/${encodeURIComponent(shareToken)}`,
      { method: 'GET', headers },
      null
    );
  },

  async fetchSharedFileBlob(
    shareToken: string,
    inline = false,
    password?: string
  ): Promise<Blob> {
    const params = new URLSearchParams();
    if (inline) params.set('inline', '1');
    const q = params.toString();
    const res = await fetch(
      `/api/public/shared/${encodeURIComponent(shareToken)}/download${q ? `?${q}` : ''}`,
      {
        headers: password ? { 'x-share-password': password } : undefined,
      }
    );
    if (!res.ok) throw new Error('共有ファイルの取得に失敗しました。');
    return res.blob();
  },

  resolveMapUrl(token: string | null, url: string) {
    return reqJson<{ resolvedUrl: string }>(
      '/api/admin/workspace/pages/resolve-map',
      { method: 'POST', body: JSON.stringify({ url }) },
      token
    );
  },

  // HR Profiles
  listHrProfiles(token: string | null) {
    return reqJson<{
      profiles: HrProfileRecord[];
      portalUsers: WorkspaceCollaboratorUser[];
      isOwner: boolean;
    }>('/api/admin/workspace/hr-profiles', { method: 'GET' }, token);
  },

  createHrProfile(
    token: string | null,
    payload: Partial<{
      linkedUserId: string | null;
      employeeCode: string;
      fullName: string;
      fullNameKana: string;
      fullNameEn: string;
      avatarUrl: string | null;
      department: string;
      jobTitle: string;
      employmentType: HrEmploymentType;
      status: HrEmploymentStatus;
      hireDate: string;
      birthDate: string;
      workLocation: string;
      managerName: string;
      email: string;
      phone: string;
      chatHandle: string;
      emergencyContact: string;
      bio: string;
      skills: string[];
      certifications: string[];
      careerHistory: HrCareerEntry[];
      privateHrNote: string;
      isStarred: boolean;
    }>
  ) {
    return reqJson<{ profile: HrProfileRecord }>(
      '/api/admin/workspace/hr-profiles',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateHrProfile(
    token: string | null,
    id: string,
    payload: Partial<{
      linkedUserId: string | null;
      employeeCode: string;
      fullName: string;
      fullNameKana: string;
      fullNameEn: string;
      avatarUrl: string | null;
      department: string;
      jobTitle: string;
      employmentType: HrEmploymentType;
      status: HrEmploymentStatus;
      hireDate: string;
      birthDate: string;
      workLocation: string;
      managerName: string;
      email: string;
      phone: string;
      chatHandle: string;
      emergencyContact: string;
      bio: string;
      skills: string[];
      certifications: string[];
      careerHistory: HrCareerEntry[];
      privateHrNote: string;
      isStarred: boolean;
    }>
  ) {
    return reqJson<{ profile: HrProfileRecord }>(
      `/api/admin/workspace/hr-profiles/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteHrProfile(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/hr-profiles/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },
};

export function formatYen(amount: number): string {
  return `¥${Math.round(amount || 0).toLocaleString('ja-JP')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function buildShareUrl(shareToken: string): string {
  if (typeof window === 'undefined') return `/shared/${shareToken}`;
  return `${window.location.origin}/shared/${shareToken}`;
}

export function buildNativePdfShareUrl(shareToken: string): string {
  if (typeof window === 'undefined') return `/api/public/shared/${shareToken}/pdf`;
  return `${window.location.origin}/api/public/shared/${shareToken}/pdf`;
}
