import type {
  AdminUserRole,
  AdminUserView,
  AnswerValue,
  AuthStatus,
  PublicSurveyAvailability,
  Question,
  SlugCheckResult,
  SmtpSettingsUpdatePayload,
  SmtpSettingsView,
  Survey,
  SurveyAnalyticsPayload,
  SurveyCollaboratorView,
  SurveyNotificationConfig,
  SurveySection,
  SurveyStatus,
} from '../types/survey';

export class ApiError extends Error {
  status: number;
  fieldErrors?: Record<string, string>;

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { cache: 'no-store', ...options, headers });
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

  return data as T;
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
    return requestJson<PublicSurveyAvailability>(`/api/s/${encodeURIComponent(slug)}`);
  },

  submitSurveyResponse(slug: string, answers: Record<string, AnswerValue>, copyEmail?: string) {
    return requestJson<{
      id: string;
      surveyId: string;
      submittedAt: string;
      copyRequested?: boolean;
    }>(`/api/s/${encodeURIComponent(slug)}/responses`, {
      method: 'POST',
      body: JSON.stringify({
        answers,
        ...(copyEmail && copyEmail.trim() ? { copyEmail: copyEmail.trim() } : {}),
      }),
    });
  },

  listAdminSurveys(token: string | null) {
    return requestJson<{ surveys: Survey[] }>('/api/admin/surveys', { method: 'GET' }, token);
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
      slug?: string;
      status: SurveyStatus;
      closesAt: string | null;
      sections?: SurveySection[];
      questions: Question[];
      notification?: SurveyNotificationConfig;
    }
  ) {
    return requestJson<{ survey: Survey }>(
      '/api/admin/surveys',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateSurvey(
    token: string | null,
    id: string,
    payload: {
      title: string;
      description: string;
      slug: string;
      status: SurveyStatus;
      closesAt: string | null;
      sections?: SurveySection[];
      questions: Question[];
      notification?: SurveyNotificationConfig;
      collabClientId?: string;
    }
  ) {
    return requestJson<{ survey: Survey }>(
      `/api/admin/surveys/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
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
        role: AdminUserRole;
      }[];
    }>(`/api/admin/surveys/${encodeURIComponent(surveyId)}/collaborators`, { method: 'GET' }, token);
  },

  addSurveyCollaborator(
    token: string | null,
    surveyId: string,
    payload: { email?: string; userId?: string }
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

  async downloadResponsesCsv(token: string | null, id: string, slug: string) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(`/api/admin/surveys/${encodeURIComponent(id)}/export.csv`, {
      method: 'GET',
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

  async downloadResponsesXlsx(token: string | null, id: string, slug: string) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(`/api/admin/surveys/${encodeURIComponent(id)}/export.xlsx`, {
      method: 'GET',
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
};
