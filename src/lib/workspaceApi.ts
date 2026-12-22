import type {
  PublicSharedPayload,
  WorkspaceCollaboratorUser,
  WorkspaceCollaboratorView,
  WorkspaceDocType,
  WorkspaceDocumentRecord,
  WorkspaceDocumentSummary,
  WorkspaceFileRecord,
  WorkspaceFolderRecord,
  WorkspaceInvoiceLineItem,
  WorkspaceInvoiceRecord,
  WorkspaceInvoiceStatus,
  WorkspaceInvoiceType,
  WorkspaceResourceType,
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

  // Docs / Sheets / Slides
  listDocuments(token: string | null, type?: WorkspaceDocType) {
    const q = type ? `?type=${encodeURIComponent(type)}` : '';
    return reqJson<{ documents: WorkspaceDocumentSummary[] }>(
      `/api/admin/workspace/documents${q}`,
      { method: 'GET' },
      token
    );
  },

  getDocument(token: string | null, id: string) {
    return reqJson<{ document: WorkspaceDocumentRecord }>(
      `/api/admin/workspace/documents/${encodeURIComponent(id)}`,
      { method: 'GET' },
      token
    );
  },

  createDocument(
    token: string | null,
    payload: { docType: WorkspaceDocType; title: string; contentJson: string }
  ) {
    return reqJson<{ document: WorkspaceDocumentRecord }>(
      '/api/admin/workspace/documents',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateDocument(
    token: string | null,
    id: string,
    payload: {
      title?: string;
      contentJson?: string;
      isStarred?: boolean;
      shareEnabled?: boolean;
      regenerateShareToken?: boolean;
    }
  ) {
    return reqJson<{ document: WorkspaceDocumentRecord }>(
      `/api/admin/workspace/documents/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteDocument(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/documents/${encodeURIComponent(id)}`,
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

  // Files & Folders
  listFiles(token: string | null) {
    return reqJson<{ folders: WorkspaceFolderRecord[]; files: WorkspaceFileRecord[] }>(
      '/api/admin/workspace/files',
      { method: 'GET' },
      token
    );
  },

  createFolder(token: string | null, name: string, parentId: string | null) {
    return reqJson<{ folder: WorkspaceFolderRecord }>(
      '/api/admin/workspace/folders',
      { method: 'POST', body: JSON.stringify({ name, parentId }) },
      token
    );
  },

  renameFolder(token: string | null, id: string, name: string, isStarred?: boolean) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/folders/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ name, isStarred }) },
      token
    );
  },

  deleteFolder(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/folders/${encodeURIComponent(id)}`,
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

  bulkFiles(
    token: string | null,
    payload: {
      action: 'move' | 'star' | 'delete';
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

  deleteFile(token: string | null, id: string) {
    return reqJson<{ ok: boolean }>(
      `/api/admin/workspace/files/${encodeURIComponent(id)}`,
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
};

export function formatYen(amount: number): string {
  return `¥${Math.round(amount || 0).toLocaleString('ja-JP')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildShareUrl(shareToken: string): string {
  if (typeof window === 'undefined') return `/shared/${shareToken}`;
  return `${window.location.origin}/shared/${shareToken}`;
}
