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

  async uploadLargeFile(
    token: string | null,
    file: File,
    options: {
      folderId: string | null;
      contentType?: string;
      signal?: AbortSignal;
      onProgress?: (info: {
        loadedBytes: number;
        totalBytes: number;
        percent: number;
        speedBps: number;
        chunkIndex: number;
        totalChunks: number;
      }) => void;
    }
  ): Promise<{ file: WorkspaceFileRecord }> {
    const contentType =
      options.contentType ||
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

    const init = await reqJson<{
      uploadId: string;
      chunkSize: number;
      totalChunks: number;
      maxBytes: number;
    }>(
      '/api/admin/workspace/files/upload/init',
      {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          contentType,
          fileSize: file.size,
          folderId: options.folderId,
        }),
        signal: options.signal,
      },
      token
    );

    const { uploadId, chunkSize, totalChunks } = init;
    const startedAt = performance.now();
    let uploadedBytes = 0;

    const cancelOnServer = () => {
      void fetch(`/api/admin/workspace/files/upload/${encodeURIComponent(uploadId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }).catch(() => undefined);
    };

    const uploadChunkWithProgress = (
      index: number,
      blob: Blob,
      baseLoaded: number
    ): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(
          'PUT',
          `/api/admin/workspace/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}`
        );
        xhr.withCredentials = true;
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        const onAbort = () => {
          xhr.abort();
        };
        if (options.signal) {
          if (options.signal.aborted) {
            reject(new DOMException('アップロードをキャンセルしました。', 'AbortError'));
            return;
          }
          options.signal.addEventListener('abort', onAbort, { once: true });
        }

        const cleanup = () => {
          if (options.signal) options.signal.removeEventListener('abort', onAbort);
        };

        xhr.upload.onprogress = (ev) => {
          const loaded = baseLoaded + (ev.lengthComputable ? ev.loaded : 0);
          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          const speedBps = loaded / elapsedSec;
          const percent =
            file.size > 0 ? Math.min(99, Math.round((loaded / file.size) * 100)) : 100;
          options.onProgress?.({
            loadedBytes: Math.min(file.size, loaded),
            totalBytes: file.size,
            percent,
            speedBps,
            chunkIndex: index + 1,
            totalChunks,
          });
        };

        xhr.onload = () => {
          cleanup();
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
            return;
          }
          let msg = `チャンク送信に失敗しました (HTTP ${xhr.status})`;
          try {
            const parsed = JSON.parse(xhr.responseText || '{}') as { error?: string };
            if (parsed.error) msg = parsed.error;
          } catch {
            // keep default msg
          }
          reject(new Error(msg));
        };

        xhr.onerror = () => {
          cleanup();
          reject(new Error('通信エラーが発生しました。'));
        };

        xhr.onabort = () => {
          cleanup();
          reject(new DOMException('アップロードをキャンセルしました。', 'AbortError'));
        };

        xhr.send(blob);
      });

    try {
      for (let i = 0; i < totalChunks; i++) {
        if (options.signal?.aborted) {
          throw new DOMException('アップロードをキャンセルしました。', 'AbortError');
        }
        const start = i * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const chunkBlob = file.slice(start, end);

        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await uploadChunkWithProgress(i, chunkBlob, uploadedBytes);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            if ((err as { name?: string })?.name === 'AbortError') throw err;
            if (attempt < 2) {
              await new Promise((r) => window.setTimeout(r, 500 * (attempt + 1)));
            }
          }
        }
        if (lastErr) throw lastErr;

        uploadedBytes += chunkBlob.size;
        const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
        options.onProgress?.({
          loadedBytes: uploadedBytes,
          totalBytes: file.size,
          percent: file.size > 0 ? Math.min(99, Math.round((uploadedBytes / file.size) * 100)) : 100,
          speedBps: uploadedBytes / elapsedSec,
          chunkIndex: i + 1,
          totalChunks,
        });
      }

      const completed = await reqJson<{ file: WorkspaceFileRecord }>(
        `/api/admin/workspace/files/upload/${encodeURIComponent(uploadId)}/complete`,
        { method: 'POST', signal: options.signal },
        token
      );
      options.onProgress?.({
        loadedBytes: file.size,
        totalBytes: file.size,
        percent: 100,
        speedBps: file.size / Math.max(0.05, (performance.now() - startedAt) / 1000),
        chunkIndex: totalChunks,
        totalChunks,
      });
      return completed;
    } catch (err) {
      cancelOnServer();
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
