import type {
  AdminPasskeyView,
  AdminUserRole,
  AdminUserView,
  AnswerValue,
  AuthStatus,
  CloudflareSettingsUpdatePayload,
  CloudflareSettingsView,
  TurnstileKeyTestResult,
  CollaboratorPresence,
  CollectedFileRecord,
  DocumentSealSettingsView,
  DocumentSealUpdatePayload,
  PublicSurveyAvailability,
  QrVerificationResult,
  Question,
  ResponsePaymentSummary,
  SignedPdfDocumentRecord,
  SlugCheckResult,
  SmtpSettingsUpdatePayload,
  SmtpSettingsView,
  StripeSettingsUpdatePayload,
  StripeSettingsView,
  Survey,
  SurveyAnalyticsPayload,
  SurveyCollaboratorPermissions,
  SurveyCollaboratorView,
  SurveyFormMode,
  SurveyNotificationConfig,
  SurveyPaymentConfig,
  SurveyPaymentStatus,
  SurveyReferenceFile,
  SurveyResponseRecord,
  SurveySection,
  SurveySecurityConfig,
  SurveyStatus,
  UploadedFileItem,
} from '../types/survey';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const blockSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += blockSize) {
    const slice = bytes.subarray(i, Math.min(i + blockSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export class ApiError extends Error {
  status: number;
  fieldErrors?: Record<string, string>;

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

const inflightGets = new Map<string, Promise<unknown>>();
const shortGetCache = new Map<string, { expiresAt: number; data: unknown }>();
const SHORT_CACHE_TTL_MS = 2500;

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    shortGetCache.clear();
    return;
  }
  for (const key of shortGetCache.keys()) {
    if (key.includes(prefix)) shortGetCache.delete(key);
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
  cacheable = false
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    shortGetCache.clear();
  }

  const cacheKey = `${method}:${token ? token.slice(-12) : 'anon'}:${url}`;
  if (method === 'GET' && cacheable) {
    const cached = shortGetCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
    const pending = inflightGets.get(cacheKey);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const exec = (async () => {
    const headers = new Headers(options.headers);
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const useTimeout = !options.signal;
    const controller = useTimeout ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), 20000)
      : null;
    let res: Response;
    try {
      res = await fetch(url, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...options,
        signal: options.signal ?? controller?.signal,
        headers,
      });
    } catch (err) {
      if (useTimeout && err instanceof DOMException && err.name === 'AbortError') {
        throw new ApiError('サーバーの応答がタイムアウトしました。再度お試しください。', 504);
      }
      throw err;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = {};
      }
    }

    if (!res.ok) {
      const message =
        res.status === 413
          ? '送信データのサイズが大きすぎます。ファイルサイズ（1ファイル最大25MB）をご確認ください。'
          : typeof data.error === 'string'
            ? data.error
            : `リクエストに失敗しました (${res.status})`;
      const fieldErrors =
        data.fieldErrors && typeof data.fieldErrors === 'object'
          ? (data.fieldErrors as Record<string, string>)
          : undefined;
      throw new ApiError(message, res.status, fieldErrors);
    }

    if (method === 'GET' && cacheable) {
      shortGetCache.set(cacheKey, { expiresAt: Date.now() + SHORT_CACHE_TTL_MS, data });
    }
    return data as T;
  })();

  if (method === 'GET' && cacheable) {
    inflightGets.set(cacheKey, exec);
    try {
      return await exec;
    } finally {
      inflightGets.delete(cacheKey);
    }
  }

  return exec;
}

export const api = {
  getAuthStatus(token: string | null) {
    return requestJson<AuthStatus>('/api/auth/status', { method: 'GET' }, token);
  },

  setupAdminAccount(payload: { email: string; displayName?: string; password: string }) {
    return requestJson<{
      token: string;
      authMode: string;
      userEmail: string;
      userRole: AdminUserRole;
    }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  loginAdmin(email: string, password: string) {
    return requestJson<{
      token: string;
      authMode: string;
      userEmail: string;
      userRole: AdminUserRole;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  logoutAdmin() {
    return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  updateMyProfile(
    token: string | null,
    payload: { displayName?: string; avatarUrl?: string | null }
  ) {
    return requestJson<{ user: AdminUserView }>(
      '/api/auth/profile',
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  requestPasswordResetCode(email: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  confirmPasswordReset(payload: { email: string; code: string; newPassword: string }) {
    return requestJson<{ ok: boolean; message: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listMyPasskeys(token: string | null) {
    return requestJson<{ passkeys: AdminPasskeyView[] }>(
      '/api/auth/passkeys',
      { method: 'GET' },
      token
    );
  },

  getPasskeyRegisterOptions(token: string | null, mode: 'platform' | 'any' = 'any') {
    return requestJson<{ challengeId: string; options: Record<string, unknown> }>(
      '/api/auth/passkeys/register/options',
      { method: 'POST', body: JSON.stringify({ mode }) },
      token
    );
  },

  verifyPasskeyRegistration(
    token: string | null,
    payload: { challengeId: string; response: unknown; deviceName?: string }
  ) {
    return requestJson<{ passkey: AdminPasskeyView }>(
      '/api/auth/passkeys/register/verify',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  deleteMyPasskey(token: string | null, id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/auth/passkeys/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  getPasskeyLoginOptions(email?: string, mode: 'biometric' | 'any' = 'any') {
    return requestJson<{ challengeId: string; options: Record<string, unknown> }>(
      '/api/auth/passkeys/login/options',
      {
        method: 'POST',
        body: JSON.stringify({
          ...(email && email.trim() ? { email: email.trim() } : {}),
          mode,
        }),
      }
    );
  },

  verifyPasskeyLogin(payload: { challengeId: string; response: unknown }) {
    return requestJson<{
      token: string;
      authMode: string;
      userEmail: string;
      userRole: AdminUserRole;
    }>('/api/auth/passkeys/login/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listAdminUsers(token: string | null) {
    return requestJson<{
      users: AdminUserView[];
      currentUserId: string | null;
      currentUserEmail: string | null;
    }>('/api/admin/users', { method: 'GET' }, token);
  },

  createAdminUser(
    token: string | null,
    payload: {
      email: string;
      displayName?: string;
      role: AdminUserRole;
      password: string;
    }
  ) {
    return requestJson<{ user: AdminUserView }>(
      '/api/admin/users',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateAdminUser(
    token: string | null,
    id: string,
    payload: {
      displayName?: string;
      role?: AdminUserRole;
      isActive?: boolean;
      password?: string;
    }
  ) {
    return requestJson<{ user: AdminUserView }>(
      `/api/admin/users/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  deleteAdminUser(token: string | null, id: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/admin/users/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  getPublicSurvey(slug: string) {
    return requestJson<PublicSurveyAvailability>(
      `/api/s/${encodeURIComponent(slug)}`,
      { method: 'GET' },
      null,
      true
    );
  },

  async uploadSurveyFile(
    slug: string,
    questionId: string,
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<UploadedFileItem> {
    const initRes = await requestJson<{
      fileId: string;
      chunkSize: number;
      totalChunks: number;
      uploadToken: string;
    }>(`/api/s/${encodeURIComponent(slug)}/uploads/init`, {
      method: 'POST',
      body: JSON.stringify({
        questionId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
      }),
    });

    const { fileId, chunkSize, totalChunks, uploadToken } = initRes;
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const buf = file.size === 0 ? new ArrayBuffer(0) : await file.slice(start, end).arrayBuffer();
      const dataBase64 = file.size === 0 ? '' : arrayBufferToBase64(buf);

      let uploaded = false;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2 && !uploaded; attempt++) {
        try {
          await requestJson<{ ok: boolean }>(
            `/api/s/${encodeURIComponent(slug)}/uploads/${encodeURIComponent(fileId)}/chunk`,
            {
              method: 'POST',
              body: JSON.stringify({
                uploadToken,
                chunkIndex,
                dataBase64,
              }),
            }
          );
          uploaded = true;
        } catch (err) {
          lastErr = err;
          if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 350));
        }
      }
      if (!uploaded) {
        throw lastErr instanceof Error ? lastErr : new Error('チャンクアップロードに失敗しました。');
      }
      if (onProgress) {
        onProgress(Math.round(((chunkIndex + 1) / totalChunks) * 100));
      }
    }

    return {
      id: fileId,
      uploadToken,
      name: file.name,
      type: file.type || 'application/octet-stream',
      size: file.size,
    };
  },

  submitSurveyResponse(
    slug: string,
    answers: Record<string, AnswerValue>,
    copyEmail?: string,
    turnstileToken?: string | null,
    payer?: { name?: string; email?: string } | null,
    signedDocuments?: SignedPdfDocumentRecord[]
  ) {
    return requestJson<{
      id: string;
      surveyId: string;
      submittedAt: string;
      copyRequested?: boolean;
      paymentRequired?: boolean;
      clientSecret?: string;
      publishableKey?: string;
      paymentIntentId?: string;
      checkoutUrl?: string;
      receiptToken?: string;
      payment?: ResponsePaymentSummary | null;
    }>(`/api/s/${encodeURIComponent(slug)}/responses`, {
      method: 'POST',
      body: JSON.stringify({
        answers,
        ...(copyEmail && copyEmail.trim() ? { copyEmail: copyEmail.trim() } : {}),
        ...(turnstileToken && turnstileToken.trim()
          ? { turnstileToken: turnstileToken.trim() }
          : {}),
        ...(payer && (payer.name?.trim() || payer.email?.trim())
          ? {
              payer: {
                ...(payer.name?.trim() ? { name: payer.name.trim() } : {}),
                ...(payer.email?.trim() ? { email: payer.email.trim() } : {}),
              },
            }
          : {}),
        ...(signedDocuments && signedDocuments.length > 0 ? { signedDocuments } : {}),
      }),
    });
  },

  confirmPublicPayment(
    slug: string,
    payload: {
      responseId: string;
      paymentIntentId: string;
      receiptToken: string;
      customerName?: string;
      customerEmail?: string;
    }
  ) {
    return requestJson<{
      status: SurveyPaymentStatus;
      payment: ResponsePaymentSummary | null;
      response: SurveyResponseRecord;
      receiptEmailSent: boolean;
    }>(`/api/s/${encodeURIComponent(slug)}/payment-confirm`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getPublicPaymentStatus(
    slug: string,
    params: { responseId: string; sessionId?: string | null; receiptToken: string }
  ) {
    const query = new URLSearchParams({
      response_id: params.responseId,
      receipt_token: params.receiptToken,
    });
    if (params.sessionId) {
      query.set('session_id', params.sessionId);
    }
    return requestJson<{
      status: SurveyPaymentStatus;
      payment: ResponsePaymentSummary | null;
      response: SurveyResponseRecord;
    }>(`/api/s/${encodeURIComponent(slug)}/payment-status?${query.toString()}`, {
      method: 'GET',
    });
  },

  listAdminSurveys(token: string | null) {
    return requestJson<{ surveys: Survey[] }>('/api/admin/surveys', { method: 'GET' }, token, true);
  },

  getAdminSurvey(token: string | null, id: string) {
    return requestJson<{ survey: Survey }>(
      `/api/admin/surveys/${encodeURIComponent(id)}`,
      { method: 'GET' },
      token
    );
  },

  checkSlugAvailability(token: string | null, slug: string, excludeId?: string) {
    const params = new URLSearchParams({ slug });
    if (excludeId) params.set('excludeId', excludeId);
    return requestJson<SlugCheckResult>(
      `/api/admin/surveys/check-slug?${params.toString()}`,
      { method: 'GET' },
      token
    );
  },

  createSurvey(
    token: string | null,
    payload: {
      title: string;
      description: string;
      formMode?: SurveyFormMode;
      themeColor?: string | null;
      slug?: string;
      status: SurveyStatus;
      closesAt: string | null;
      sections?: SurveySection[];
      questions: Question[];
      notification?: SurveyNotificationConfig;
      payment?: SurveyPaymentConfig;
      security?: SurveySecurityConfig;
      referenceFiles?: SurveyReferenceFile[];
      publish?: boolean;
    },
    requestOptions?: { keepalive?: boolean }
  ) {
    return requestJson<{ survey: Survey }>(
      '/api/admin/surveys',
      { method: 'POST', body: JSON.stringify(payload), keepalive: requestOptions?.keepalive },
      token
    );
  },

  updateSurvey(
    token: string | null,
    id: string,
    payload: {
      title: string;
      description: string;
      formMode?: SurveyFormMode;
      themeColor?: string | null;
      slug: string;
      status: SurveyStatus;
      closesAt: string | null;
      sections?: SurveySection[];
      questions: Question[];
      notification?: SurveyNotificationConfig;
      payment?: SurveyPaymentConfig;
      security?: SurveySecurityConfig;
      referenceFiles?: SurveyReferenceFile[];
      collabClientId?: string;
      publish?: boolean;
    },
    requestOptions?: { keepalive?: boolean }
  ) {
    return requestJson<{ survey: Survey }>(
      `/api/admin/surveys/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload), keepalive: requestOptions?.keepalive },
      token
    );
  },

  publishSurvey(
    token: string | null,
    id: string,
    payload?: { status?: SurveyStatus; collabClientId?: string }
  ) {
    return requestJson<{ survey: Survey }>(
      `/api/admin/surveys/${encodeURIComponent(id)}/publish`,
      { method: 'POST', body: JSON.stringify(payload ?? {}) },
      token
    );
  },

  discardSurveyDraft(
    token: string | null,
    id: string,
    payload?: { collabClientId?: string }
  ) {
    return requestJson<{ survey: Survey }>(
      `/api/admin/surveys/${encodeURIComponent(id)}/discard-draft`,
      { method: 'POST', body: JSON.stringify(payload ?? {}) },
      token
    );
  },

  updateSurveyStatus(token: string | null, id: string, status: SurveyStatus) {
    return requestJson<{ id: string; status: SurveyStatus; updatedAt: string }>(
      `/api/admin/surveys/${encodeURIComponent(id)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
      token
    );
  },

  deleteSurvey(token: string | null, id: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/admin/surveys/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  getSurveyResponses(token: string | null, id: string) {
    return requestJson<SurveyAnalyticsPayload>(
      `/api/admin/surveys/${encodeURIComponent(id)}/responses`,
      { method: 'GET' },
      token,
      true
    );
  },

  resendPaymentReceipt(
    token: string | null,
    surveyId: string,
    paymentId: string,
    email?: string
  ) {
    return requestJson<{
      sent: boolean;
      recipientEmail?: string;
      payment: ResponsePaymentSummary | null;
    }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/payments/${encodeURIComponent(paymentId)}/send-receipt`,
      {
        method: 'POST',
        body: JSON.stringify(email && email.trim() ? { email: email.trim() } : {}),
      },
      token
    );
  },

  deleteSurveyResponse(token: string | null, surveyId: string, responseId: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/responses/${encodeURIComponent(responseId)}`,
      { method: 'DELETE' },
      token
    );
  },

  deleteSurveyResponsesBulk(token: string | null, surveyId: string, responseIds: string[]) {
    return requestJson<{ deletedCount: number }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/responses/delete`,
      { method: 'POST', body: JSON.stringify({ responseIds }) },
      token
    );
  },

  listCollectedFiles(token: string | null, surveyId?: string) {
    const query = surveyId ? `?surveyId=${encodeURIComponent(surveyId)}` : '';
    return requestJson<{ files: CollectedFileRecord[]; totalBytes: number }>(
      `/api/admin/files${query}`,
      { method: 'GET' },
      token
    );
  },

  deleteCollectedFile(token: string | null, surveyId: string, fileId: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/files/${encodeURIComponent(fileId)}`,
      { method: 'DELETE' },
      token
    );
  },

  getSurveyCollaborators(token: string | null, surveyId: string) {
    return requestJson<{
      collaborators: SurveyCollaboratorView[];
      canManage: boolean;
      availableUsers: {
        id: string;
        email: string;
        displayName: string;
        avatarUrl?: string | null;
        role: AdminUserRole;
      }[];
    }>(`/api/admin/surveys/${encodeURIComponent(surveyId)}/collaborators`, { method: 'GET' }, token);
  },

  heartbeatPresence(
    token: string | null,
    surveyId: string,
    payload: { clientId: string; focusedField: string | null }
  ) {
    return requestJson<{ presence: CollaboratorPresence[] }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/presence`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  leavePresence(token: string | null, surveyId: string, clientId: string) {
    const params = new URLSearchParams({ clientId });
    return requestJson<{ ok: boolean }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/presence?${params.toString()}`,
      { method: 'DELETE', keepalive: true },
      token
    );
  },

  addSurveyCollaborator(
    token: string | null,
    surveyId: string,
    payload: { email?: string; userId?: string; permissions?: SurveyCollaboratorPermissions }
  ) {
    return requestJson<{
      collaborator: SurveyCollaboratorView;
      emailSent: boolean;
      emailNote?: string;
    }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/collaborators`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  syncSurveyCollaborators(
    token: string | null,
    surveyId: string,
    payload: {
      additions?: { userId?: string; email?: string; permissions: SurveyCollaboratorPermissions }[];
      updates?: { userId: string; permissions: SurveyCollaboratorPermissions }[];
      removals?: string[];
    }
  ) {
    return requestJson<{
      collaborators: SurveyCollaboratorView[];
      canManage: boolean;
      availableUsers: {
        id: string;
        email: string;
        displayName: string;
        avatarUrl?: string | null;
        role: AdminUserRole;
      }[];
      emailsSent: number;
      emailNotes: string[];
    }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/collaborators/sync`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  removeSurveyCollaborator(token: string | null, surveyId: string, userId: string) {
    return requestJson<{ deleted: boolean }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/collaborators/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      token
    );
  },

  getSmtpSettings(token: string | null) {
    return requestJson<{ settings: SmtpSettingsView }>('/api/admin/smtp', { method: 'GET' }, token);
  },

  saveSmtpSettings(token: string | null, payload: SmtpSettingsUpdatePayload) {
    return requestJson<{ settings: SmtpSettingsView }>(
      '/api/admin/smtp',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  testSmtpSettings(
    token: string | null,
    payload: SmtpSettingsUpdatePayload & { testRecipient: string }
  ) {
    return requestJson<{ sent: boolean; recipient: string; messageId?: string }>(
      '/api/admin/smtp/test',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  getCloudflareSettings(token: string | null) {
    return requestJson<{ settings: CloudflareSettingsView }>(
      '/api/admin/cloudflare',
      { method: 'GET' },
      token
    );
  },

  saveCloudflareSettings(token: string | null, payload: CloudflareSettingsUpdatePayload) {
    return requestJson<{ settings: CloudflareSettingsView }>(
      '/api/admin/cloudflare',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  testTurnstileSecretKey(
    token: string | null,
    payload: { turnstileSiteKey?: string; turnstileSecretKey?: string }
  ) {
    return requestJson<TurnstileKeyTestResult>(
      '/api/admin/cloudflare/test-turnstile',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  getStripeSettings(token: string | null) {
    return requestJson<{ settings: StripeSettingsView }>(
      '/api/admin/stripe',
      { method: 'GET' },
      token
    );
  },

  saveStripeSettings(token: string | null, payload: StripeSettingsUpdatePayload) {
    return requestJson<{ settings: StripeSettingsView }>(
      '/api/admin/stripe',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  testStripeSettings(token: string | null, payload: StripeSettingsUpdatePayload) {
    return requestJson<{
      ok: boolean;
      accountId?: string;
      displayName?: string;
      livemode?: boolean;
      error?: string;
    }>('/api/admin/stripe/test', { method: 'POST', body: JSON.stringify(payload) }, token);
  },

  getSealSettings(token: string | null) {
    return requestJson<{ settings: DocumentSealSettingsView }>(
      '/api/admin/seal',
      { method: 'GET' },
      token
    );
  },

  saveSealSettings(token: string | null, payload: DocumentSealUpdatePayload) {
    return requestJson<{ settings: DocumentSealSettingsView }>(
      '/api/admin/seal',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  getPublicAppearance() {
    return requestJson<{ settings: import('../types/survey').AppearanceSettingsView }>(
      '/api/appearance',
      { method: 'GET' }
    );
  },

  getAppearanceSettings(token: string | null) {
    return requestJson<{ settings: import('../types/survey').AppearanceSettingsView }>(
      '/api/admin/appearance',
      { method: 'GET' },
      token
    );
  },

  saveAppearanceSettings(
    token: string | null,
    payload: import('../types/survey').AppearanceSettingsUpdatePayload
  ) {
    return requestJson<{ settings: import('../types/survey').AppearanceSettingsView }>(
      '/api/admin/appearance',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  async uploadSurveyReferenceFile(
    token: string | null,
    surveyId: string,
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<SurveyReferenceFile> {
    const initRes = await requestJson<{
      fileId: string;
      chunkSize: number;
      totalChunks: number;
    }>(
      `/api/admin/surveys/${encodeURIComponent(surveyId)}/reference-files/init`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
        }),
      },
      token
    );

    const { fileId, chunkSize, totalChunks } = initRes;
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const buf = file.size === 0 ? new ArrayBuffer(0) : await file.slice(start, end).arrayBuffer();
      const dataBase64 = file.size === 0 ? '' : arrayBufferToBase64(buf);

      let uploaded = false;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2 && !uploaded; attempt++) {
        try {
          await requestJson<{ ok: boolean }>(
            `/api/admin/surveys/${encodeURIComponent(surveyId)}/reference-files/${encodeURIComponent(fileId)}/chunk`,
            {
              method: 'POST',
              body: JSON.stringify({
                chunkIndex,
                dataBase64,
              }),
            },
            token
          );
          uploaded = true;
        } catch (err) {
          lastErr = err;
          if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 350));
        }
      }
      if (!uploaded) {
        throw lastErr instanceof Error ? lastErr : new Error('参照資料のアップロードに失敗しました。');
      }
      if (onProgress) {
        onProgress(Math.round(((chunkIndex + 1) / totalChunks) * 100));
      }
    }

    const isPdf =
      (file.type || '').toLowerCase() === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf');

    return {
      id: fileId,
      fileName: file.name,
      mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
      fileSize: file.size,
      stampSeal: isPdf,
      sealPosition: 'last-page-bottom-right',
      attachToEmail: true,
      uploadedAt: new Date().toISOString(),
    };
  },

  getPublicReferenceFileUrl(slug: string, fileId: string): string {
    return `/api/s/${encodeURIComponent(slug)}/reference-files/${encodeURIComponent(fileId)}`;
  },

  getPublicSignedPdfUrl(
    slug: string,
    responseId: string,
    fileId: string,
    receiptToken: string
  ): string {
    const query = new URLSearchParams({ token: receiptToken, inline: '1' });
    return `/api/s/${encodeURIComponent(slug)}/responses/${encodeURIComponent(responseId)}/signed-files/${encodeURIComponent(fileId)}?${query.toString()}`;
  },

  getAdminReferenceFileUrl(surveyId: string, fileId: string, raw = false): string {
    const suffix = raw ? '?raw=1' : '';
    return `/api/admin/surveys/${encodeURIComponent(surveyId)}/reference-files/${encodeURIComponent(fileId)}${suffix}`;
  },

  getAdminSignedPdfUrl(surveyId: string, responseId: string, fileId: string): string {
    return `/api/admin/surveys/${encodeURIComponent(surveyId)}/responses/${encodeURIComponent(responseId)}/signed-files/${encodeURIComponent(fileId)}?inline=1`;
  },

  verifyQrCode(token: string | null, code: string) {
    return requestJson<QrVerificationResult>(
      `/api/admin/verify-qr?code=${encodeURIComponent(code.trim())}`,
      {},
      token,
      false
    );
  },

  async downloadResponsesCsv(token: string | null, id: string, slug: string) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(`/api/admin/surveys/${encodeURIComponent(id)}/export.csv`, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('CSVエクスポートに失敗しました。', res.status);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = `${slug}-responses.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },

  async downloadUploadedFile(token: string | null, fileUrl: string, fileName: string) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(fileUrl, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('ファイルのダウンロードに失敗しました。', res.status);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },

  async fetchUploadedFileBlobUrl(token: string | null, fileUrl: string): Promise<string> {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(fileUrl, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('ファイルの取得に失敗しました。', res.status);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async fetchPdfBytes(token: string | null, fileUrl: string): Promise<Uint8Array> {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(fileUrl, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('PDFファイルの読み込みに失敗しました。', res.status);
    }
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  },

  async downloadResponsesXlsx(token: string | null, id: string, slug: string) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(`/api/admin/surveys/${encodeURIComponent(id)}/export.xlsx`, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('Excelエクスポートに失敗しました。', res.status);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = `${slug}-report.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },

  // Personal Mail APIs
  getMailAccount(token: string | null) {
    return requestJson<{ account: import('../types/survey').PersonalMailAccountView }>(
      '/api/admin/mail/account',
      { method: 'GET' },
      token
    );
  },

  saveMailAccount(
    token: string | null,
    payload: import('../types/survey').PersonalMailAccountUpdatePayload
  ) {
    return requestJson<{ account: import('../types/survey').PersonalMailAccountView; note?: string }>(
      '/api/admin/mail/account',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  testMailImap(
    token: string | null,
    payload: {
      imapHost?: string;
      imapPort?: number;
      imapSecure?: boolean;
      imapSecurity?: import('../types/survey').MailSecurityMode;
      imapMailbox?: string;
      imapUser?: string;
      imapPassword?: string;
    }
  ) {
    return requestJson<{
      ok: boolean;
      isGmail?: boolean;
      messageCount: number;
      mailboxes: string[];
      resolvedHost: string;
      resolvedPort: number;
      resolvedSecurity: import('../types/survey').MailSecurityMode;
      note?: string;
      steps?: Array<{ label: string; ok: boolean; detail?: string }>;
    }>(
      '/api/admin/mail/account/test-imap',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  testMailSmtp(
    token: string | null,
    payload: {
      smtpUseSystem?: boolean;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpSecurity?: import('../types/survey').MailSecurityMode;
      smtpUser?: string;
      smtpPassword?: string;
      imapUser?: string;
      imapPassword?: string;
      useImapCredentialsForSmtp?: boolean;
    }
  ) {
    return requestJson<{
      ok: boolean;
      mode: 'system' | 'personal';
      isGmail?: boolean;
      host: string;
      port: number;
      security?: import('../types/survey').MailSecurityMode;
      note?: string;
      steps?: Array<{ label: string; ok: boolean; detail?: string }>;
    }>(
      '/api/admin/mail/account/test-smtp',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  syncMailInbox(
    token: string | null,
    mailboxOrOpts?:
      | string
      | {
          mailbox?: string;
          mode?: 'recent' | 'older' | 'all';
          batchSize?: number;
          beforeUid?: number | null;
        }
  ) {
    const payload =
      typeof mailboxOrOpts === 'string'
        ? mailboxOrOpts
          ? { mailbox: mailboxOrOpts }
          : {}
        : mailboxOrOpts
          ? {
              ...(mailboxOrOpts.mailbox ? { mailbox: mailboxOrOpts.mailbox } : {}),
              ...(mailboxOrOpts.mode ? { mode: mailboxOrOpts.mode } : {}),
              ...(mailboxOrOpts.batchSize ? { batchSize: mailboxOrOpts.batchSize } : {}),
              ...(mailboxOrOpts.beforeUid ? { beforeUid: mailboxOrOpts.beforeUid } : {}),
            }
          : {};
    return requestJson<{
      ok: boolean;
      imported: number;
      updated?: number;
      skippedErrors?: number;
      syncedAt: string;
      mailbox?: string;
      totalInMailbox?: number;
      oldestSyncedUid?: number | null;
      hasMoreOlder?: boolean;
      syncedCount?: number;
    }>(
      '/api/admin/mail/sync',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  getMailMessages(
    token: string | null,
    folder: import('../types/survey').PersonalMailFolder,
    opts?:
      | {
          q?: string;
          label?: string;
          hasAttachment?: boolean;
          unreadOnly?: boolean;
          inboxTab?: import('../types/survey').PersonalMailInboxTab;
          limit?: number | 'all';
          offset?: number;
        }
      | string
  ) {
    const params = new URLSearchParams({ folder });
    if (typeof opts === 'string') {
      if (opts.trim()) params.set('q', opts.trim());
    } else if (opts) {
      if (opts.q?.trim()) params.set('q', opts.q.trim());
      if (opts.label?.trim()) params.set('label', opts.label.trim());
      if (opts.hasAttachment) params.set('hasAttachment', '1');
      if (opts.unreadOnly) params.set('unreadOnly', '1');
      if (opts.inboxTab && folder === 'inbox') params.set('inboxTab', opts.inboxTab);
      if (opts.limit !== undefined) params.set('limit', String(opts.limit));
      if (opts.offset && opts.offset > 0) params.set('offset', String(opts.offset));
    }
    return requestJson<{
      messages: import('../types/survey').PersonalMailMessage[];
      counts: import('../types/survey').PersonalMailCounts;
      labelCounts: Record<string, number>;
      totalMatched?: number;
      hasMore?: boolean;
      oldestSyncedUid?: number | null;
    }>(`/api/admin/mail/messages?${params.toString()}`, { method: 'GET' }, token);
  },

  reclassifyMailInbox(token: string | null) {
    return requestJson<{ ok: boolean; changed: number; primary: number; updates: number }>(
      '/api/admin/mail/reclassify',
      { method: 'POST' },
      token
    );
  },

  bulkMailAction(
    token: string | null,
    payload: {
      ids: string[];
      action:
        | 'mark_read'
        | 'mark_unread'
        | 'star'
        | 'unstar'
        | 'move'
        | 'set_category'
        | 'add_label'
        | 'delete_permanent';
      folder?: import('../types/survey').PersonalMailStorageFolder;
      inboxCategory?: import('../types/survey').PersonalMailInboxCategory;
      label?: string;
    }
  ) {
    return requestJson<{ ok: boolean; affected: number }>(
      '/api/admin/mail/messages/bulk',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  sendMailMessage(
    token: string | null,
    payload: {
      to: string;
      cc?: string;
      bcc?: string;
      subject: string;
      bodyText: string;
      bodyHtml?: string;
      inReplyTo?: string;
      draftId?: string;
      attachments?: import('../types/survey').PersonalMailOutgoingAttachment[];
    }
  ) {
    return requestJson<{ ok: boolean; message: import('../types/survey').PersonalMailMessage | null }>(
      '/api/admin/mail/messages/send',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  saveMailDraft(
    token: string | null,
    payload: {
      draftId?: string;
      to: string;
      cc?: string;
      bcc?: string;
      subject: string;
      bodyText: string;
      bodyHtml?: string;
      inReplyTo?: string;
    }
  ) {
    return requestJson<{ message: import('../types/survey').PersonalMailMessage | null }>(
      '/api/admin/mail/messages/draft',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateMailMessage(
    token: string | null,
    id: string,
    payload: {
      isRead?: boolean;
      isStarred?: boolean;
      folder?: import('../types/survey').PersonalMailStorageFolder;
      labels?: string[];
      inboxCategory?: import('../types/survey').PersonalMailInboxCategory;
    }
  ) {
    return requestJson<{ message: import('../types/survey').PersonalMailMessage | null }>(
      `/api/admin/mail/messages/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    );
  },

  deleteMailMessage(token: string | null, id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/mail/messages/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  async fetchMailAttachmentBlob(
    token: string | null,
    messageId: string,
    index: number,
    opts?: { download?: boolean }
  ): Promise<{ blob: Blob; contentType: string; filename: string }> {
    const query = opts?.download ? '?download=1' : '?inline=1';
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(
      `/api/admin/mail/messages/${encodeURIComponent(messageId)}/attachments/${index}${query}`,
      { method: 'GET', headers, credentials: 'include' }
    );
    if (!res.ok) {
      let message = '添付ファイルの取得に失敗しました。';
      try {
        const data = (await res.json()) as { error?: string };
        if (data?.error) message = data.error;
      } catch {
        // ignore json parse error
      }
      throw new Error(message);
    }
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const disp = res.headers.get('content-disposition') || '';
    let filename = 'attachment';
    const starMatch = disp.match(/filename\*=UTF-8''([^;]+)/i);
    if (starMatch) {
      try {
        filename = decodeURIComponent(starMatch[1]);
      } catch {
        filename = starMatch[1];
      }
    } else {
      const simpleMatch = disp.match(/filename="([^"]+)"/i);
      if (simpleMatch) filename = simpleMatch[1];
    }
    const blob = await res.blob();
    return { blob, contentType, filename };
  },

  getMailContacts(token: string | null) {
    return requestJson<{ contacts: import('../types/survey').PersonalContact[] }>(
      '/api/admin/mail/contacts',
      { method: 'GET' },
      token
    );
  },

  saveMailContact(
    token: string | null,
    payload: { name?: string; email: string; company?: string; note?: string }
  ) {
    return requestJson<{ contact: import('../types/survey').PersonalContact | null }>(
      '/api/admin/mail/contacts',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  deleteMailContact(token: string | null, id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/mail/contacts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  getMailTemplates(token: string | null) {
    return requestJson<{ templates: import('../types/survey').PersonalMailTemplate[] }>(
      '/api/admin/mail/templates',
      { method: 'GET' },
      token
    );
  },

  saveMailTemplate(
    token: string | null,
    payload: { title: string; subject?: string; bodyText: string }
  ) {
    return requestJson<{ template: import('../types/survey').PersonalMailTemplate | null }>(
      '/api/admin/mail/templates',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  deleteMailTemplate(token: string | null, id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/mail/templates/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  // Personal Calendar APIs
  getCalendarEvents(token: string | null) {
    return requestJson<{
      events: import('../types/survey').CalendarEventItem[];
      formDeadlines: import('../types/survey').CalendarFormDeadline[];
    }>('/api/admin/calendar/events', { method: 'GET' }, token);
  },

  createCalendarEvent(
    token: string | null,
    payload: import('../types/survey').CalendarEventPayload
  ) {
    return requestJson<{ event: import('../types/survey').CalendarEventItem }>(
      '/api/admin/calendar/events',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateCalendarEvent(
    token: string | null,
    id: string,
    payload: Partial<import('../types/survey').CalendarEventPayload>
  ) {
    return requestJson<{ event: import('../types/survey').CalendarEventItem }>(
      `/api/admin/calendar/events/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteCalendarEvent(token: string | null, id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/admin/calendar/events/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  importCalendarIcs(token: string | null, icsContent: string) {
    return requestJson<{ ok: boolean; imported: number; skipped: number }>(
      '/api/admin/calendar/import-ics',
      { method: 'POST', body: JSON.stringify({ icsContent }) },
      token
    );
  },

  async downloadCalendarIcs(token: string | null) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch('/api/admin/calendar/export.ics', {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw new ApiError('iCalendarエクスポートに失敗しました。', res.status);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = 'personal-calendar.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
};
