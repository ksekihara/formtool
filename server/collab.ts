import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  deserializeSurveyPayload,
  serializeSurveyPayload,
  validateSurveyNotification,
  validateSurveyQuestions,
  validateSurveySections,
  validateSlugFormat,
} from '../src/lib/surveyUtils.js';
import type {
  CollaboratorPresence,
  PublishedSurveySnapshot,
  Question,
  Survey,
  SurveyNotificationConfig,
  SurveySection,
  SurveyStatus,
} from '../src/types/survey.js';
import { getDb, type DbAdapter } from './db.js';
import {
  canUserAccessSurvey,
  resolveAuthenticatedAdmin,
  resolveSessionSecret,
  type AuthenticatedAdmin,
} from './security.js';

export interface SurveyEditableSnapshot {
  title: string;
  description: string;
  slug: string;
  status: SurveyStatus;
  closesAt: string | null;
  sections: SurveySection[];
  questions: Question[];
  notification: SurveyNotificationConfig;
}

interface CollabClient {
  clientId: string;
  ws: WebSocket;
  user: AuthenticatedAdmin;
  canEdit: boolean;
  color: string;
  focusedField: string | null;
}

interface CollabRoom {
  surveyId: string;
  version: number;
  snapshot: SurveyEditableSnapshot;
  clients: Set<CollabClient>;
  persistTimer: ReturnType<typeof setTimeout> | null;
  savingChain: Promise<void>;
}

const PRESENCE_COLORS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DB2777',
  '#0284C7',
];

const rooms = new Map<string, CollabRoom>();

function toEditableSnapshot(survey: Survey): SurveyEditableSnapshot {
  return {
    title: survey.title,
    description: survey.description ?? '',
    slug: survey.slug,
    status: survey.status,
    closesAt: survey.closesAt ?? null,
    sections:
      survey.sections && survey.sections.length > 0
        ? survey.sections
        : [{ id: 'sec_1', title: 'セクション 1' }],
    questions: survey.questions ?? [],
    notification: survey.notification ?? {
      enabled: true,
      recipientEmails: [],
      sendRespondentCopy: false,
    },
  };
}

async function loadRoomSnapshotFromDb(
  db: DbAdapter,
  surveyId: string
): Promise<SurveyEditableSnapshot | null> {
  const row = await db.queryOne<{
    id: string;
    slug: string;
    title: string;
    description: string;
    questions_json: string;
    status: SurveyStatus;
    closes_at: string | null;
  }>(
    'SELECT id, slug, title, description, questions_json, status, closes_at FROM surveys WHERE id = ?',
    [surveyId]
  );
  if (!row) return null;
  const { sections, questions, notification, draftSlug } = deserializeSurveyPayload(row.questions_json);
  return {
    title: row.title,
    description: row.description ?? '',
    slug: draftSlug || row.slug,
    status: row.status,
    closesAt: row.closes_at ?? null,
    sections,
    questions,
    notification: notification ?? {
      enabled: true,
      recipientEmails: [],
      sendRespondentCopy: false,
    },
  };
}

async function getOrCreateRoom(db: DbAdapter, surveyId: string): Promise<CollabRoom | null> {
  const existing = rooms.get(surveyId);
  if (existing) return existing;
  const snapshot = await loadRoomSnapshotFromDb(db, surveyId);
  if (!snapshot) return null;
  const room: CollabRoom = {
    surveyId,
    version: 1,
    snapshot,
    clients: new Set(),
    persistTimer: null,
    savingChain: Promise.resolve(),
  };
  rooms.set(surveyId, room);
  return room;
}

function listPresence(room: CollabRoom): CollaboratorPresence[] {
  return Array.from(room.clients).map((c) => ({
    clientId: c.clientId,
    userId: c.user.id,
    email: c.user.email,
    displayName: c.user.displayName,
    avatarUrl: c.user.avatarUrl ?? null,
    color: c.color,
    focusedField: c.focusedField,
  }));
}

function sendJson(ws: WebSocket, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcastPresence(room: CollabRoom) {
  const payload = {
    type: 'presence:update',
    presence: listPresence(room),
  };
  for (const client of room.clients) {
    sendJson(client.ws, payload);
  }
}

function scheduleRoomDbPersist(room: CollabRoom) {
  if (room.persistTimer) {
    clearTimeout(room.persistTimer);
  }
  room.persistTimer = setTimeout(() => {
    room.persistTimer = null;
    room.savingChain = room.savingChain
      .then(async () => {
        const db = await getDb();
        const snap = room.snapshot;
        const trimmedTitle = snap.title.trim();
        if (!trimmedTitle) return;
        const slugFmt = validateSlugFormat(snap.slug);
        if (!slugFmt.valid) return;
        const sections = validateSurveySections(snap.sections);
        const qCheck = validateSurveyQuestions(snap.questions, sections);
        if (!qCheck.valid) return;
        const notifCheck = validateSurveyNotification(snap.notification);
        if (!notifCheck.valid) return;

        const existingRow = await db.queryOne<{
          slug: string;
          title: string;
          description: string;
          questions_json: string;
          status: SurveyStatus;
          closes_at: string | null;
          updated_at: string;
        }>(
          'SELECT slug, title, description, questions_json, status, closes_at, updated_at FROM surveys WHERE id = ?',
          [room.surveyId]
        );
        if (!existingRow) return;

        const existingPayload = deserializeSurveyPayload(existingRow.questions_json);
        let preservedPublishedSnapshot: PublishedSurveySnapshot | null | undefined =
          existingPayload.publishedSnapshot;
        if (preservedPublishedSnapshot === undefined) {
          preservedPublishedSnapshot = {
            slug: existingRow.slug,
            title: existingRow.title,
            description: existingRow.description ?? '',
            sections: existingPayload.sections,
            questions: existingPayload.questions,
            notification: existingPayload.notification,
            status: existingRow.status,
            closesAt: existingRow.closes_at ?? null,
            publishedAt: existingRow.updated_at,
          };
        }

        let targetLiveSlug = existingRow.slug;
        let nextDraftSlug: string | undefined;
        if (preservedPublishedSnapshot === null) {
          if (slugFmt.normalized !== existingRow.slug) {
            const dup = await db.queryOne<{ id: string }>(
              'SELECT id FROM surveys WHERE slug = ? AND id != ?',
              [slugFmt.normalized, room.surveyId]
            );
            if (!dup) targetLiveSlug = slugFmt.normalized;
          }
        } else {
          nextDraftSlug = slugFmt.normalized !== existingRow.slug ? slugFmt.normalized : undefined;
        }

        const now = new Date().toISOString();
        await db.execute(
          `UPDATE surveys
           SET slug = ?, title = ?, description = ?, questions_json = ?, status = ?, closes_at = ?, updated_at = ?
           WHERE id = ?`,
          [
            targetLiveSlug,
            trimmedTitle,
            snap.description.trim(),
            serializeSurveyPayload(
              qCheck.sanitized,
              sections,
              notifCheck.notification,
              preservedPublishedSnapshot,
              nextDraftSlug
            ),
            snap.status,
            snap.closesAt,
            now,
            room.surveyId,
          ]
        );
      })
      .catch((err) => {
        console.warn('Collab room persist skipped/failed:', err);
      });
  }, 600);
}

export function broadcastRoomUpdate(
  surveyId: string,
  survey: Survey,
  actor?: { clientId?: string; email?: string; displayName?: string }
) {
  const room = rooms.get(surveyId);
  if (!room) return;
  const nextSnapshot = toEditableSnapshot(survey);
  room.snapshot = nextSnapshot;
  room.version += 1;

  const payload = {
    type: 'survey:patched',
    version: room.version,
    patch: nextSnapshot,
    actor: actor ?? null,
    updatedAt: survey.updatedAt || new Date().toISOString(),
  };

  for (const client of room.clients) {
    if (actor?.clientId && client.clientId === actor.clientId) continue;
    sendJson(client.ws, payload);
  }
}

export function broadcastCollaboratorsUpdated(surveyId: string) {
  const room = rooms.get(surveyId);
  if (!room) return;
  for (const client of room.clients) {
    sendJson(client.ws, { type: 'collaborators:updated', surveyId });
  }
}

export function attachCollabWebSocketServer(httpServer: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/ws/surveys') {
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage, url: URL) => {
    const surveyId = (url.searchParams.get('surveyId') || '').trim();
    if (!surveyId) {
      ws.close(4400, 'Missing surveyId');
      return;
    }

    let joinedRoom: CollabRoom | null = null;
    let joinedClient: CollabClient | null = null;
    let authenticated = false;

    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        ws.close(4401, 'Authentication timeout');
      }
    }, 5000);

    const completeAuth = async (bearerToken?: string) => {
      if (authenticated) return;
      try {
        const db = await getDb();
        const sessionSecret = await resolveSessionSecret(db);
        const cfHeader = req.headers['cf-access-authenticated-user-email'];
        const cfEmailRaw = Array.isArray(cfHeader) ? cfHeader[0] : cfHeader;

        const adminUser = await resolveAuthenticatedAdmin(db, sessionSecret, {
          cfEmailRaw,
          bearerToken,
        });
        if (!adminUser) {
          ws.close(4401, 'Unauthorized');
          return;
        }

        const access = await canUserAccessSurvey(db, adminUser, surveyId);
        if (!access.allowed) {
          ws.close(4403, 'Forbidden');
          return;
        }

        const room = await getOrCreateRoom(db, surveyId);
        if (!room) {
          ws.close(4404, 'Survey not found');
          return;
        }

        authenticated = true;
        clearTimeout(authTimeout);

        const clientId = crypto.randomUUID();
        const color = PRESENCE_COLORS[room.clients.size % PRESENCE_COLORS.length];
        const client: CollabClient = {
          clientId,
          ws,
          user: adminUser,
          canEdit: access.permissions.canEdit,
          color,
          focusedField: null,
        };

        room.clients.add(client);
        joinedRoom = room;
        joinedClient = client;

        sendJson(ws, {
          type: 'init',
          clientId,
          version: room.version,
          state: room.snapshot,
          presence: listPresence(room),
        });

        broadcastPresence(room);
      } catch (err) {
        console.error('WS auth error:', err);
        ws.close(1011, 'Server error');
      }
    };

    // If Cf-Access header is present on upgrade, authenticate immediately
    const cfHeader = req.headers['cf-access-authenticated-user-email'];
    if (cfHeader) {
      void completeAuth(undefined);
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!authenticated) {
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          void completeAuth(msg.token);
        }
        return;
      }

      if (!joinedRoom || !joinedClient) return;

      if (msg.type === 'presence:focus') {
        const nextField =
          typeof msg.focusedField === 'string' && msg.focusedField.length <= 120
            ? msg.focusedField
            : null;
        if (joinedClient.focusedField !== nextField) {
          joinedClient.focusedField = nextField;
          broadcastPresence(joinedRoom);
        }
        return;
      }

      if (msg.type === 'survey:patch' && msg.patch && typeof msg.patch === 'object') {
        if (!joinedClient.canEdit) {
          sendJson(ws, { type: 'error', error: '編集権限がありません。' });
          return;
        }
        const rawPatch = msg.patch as Record<string, unknown>;
        const appliedPatch: Partial<SurveyEditableSnapshot> = {};

        if (typeof rawPatch.title === 'string') {
          joinedRoom.snapshot.title = rawPatch.title;
          appliedPatch.title = rawPatch.title;
        }
        if (typeof rawPatch.description === 'string') {
          joinedRoom.snapshot.description = rawPatch.description;
          appliedPatch.description = rawPatch.description;
        }
        if (typeof rawPatch.slug === 'string') {
          joinedRoom.snapshot.slug = rawPatch.slug;
          appliedPatch.slug = rawPatch.slug;
        }
        if (
          rawPatch.status === 'draft' ||
          rawPatch.status === 'published' ||
          rawPatch.status === 'closed'
        ) {
          joinedRoom.snapshot.status = rawPatch.status;
          appliedPatch.status = rawPatch.status;
        }
        if (rawPatch.closesAt === null || typeof rawPatch.closesAt === 'string') {
          joinedRoom.snapshot.closesAt = rawPatch.closesAt;
          appliedPatch.closesAt = rawPatch.closesAt;
        }
        if (Array.isArray(rawPatch.sections)) {
          joinedRoom.snapshot.sections = rawPatch.sections as SurveySection[];
          appliedPatch.sections = rawPatch.sections as SurveySection[];
        }
        if (Array.isArray(rawPatch.questions)) {
          joinedRoom.snapshot.questions = rawPatch.questions as Question[];
          appliedPatch.questions = rawPatch.questions as Question[];
        }
        if (rawPatch.notification && typeof rawPatch.notification === 'object') {
          joinedRoom.snapshot.notification = rawPatch.notification as SurveyNotificationConfig;
          appliedPatch.notification = rawPatch.notification as SurveyNotificationConfig;
        }

        if (Object.keys(appliedPatch).length === 0) return;

        joinedRoom.version += 1;
        const updatedAt = new Date().toISOString();

        sendJson(ws, {
          type: 'survey:ack',
          version: joinedRoom.version,
          updatedAt,
        });

        const broadcastPayload = {
          type: 'survey:patched',
          version: joinedRoom.version,
          patch: appliedPatch,
          actor: {
            clientId: joinedClient.clientId,
            userId: joinedClient.user.id,
            email: joinedClient.user.email,
            displayName: joinedClient.user.displayName,
          },
          updatedAt,
        };

        for (const other of joinedRoom.clients) {
          if (other.clientId !== joinedClient.clientId) {
            sendJson(other.ws, broadcastPayload);
          }
        }

        scheduleRoomDbPersist(joinedRoom);
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (joinedRoom && joinedClient) {
        joinedRoom.clients.delete(joinedClient);
        if (joinedRoom.clients.size === 0) {
          rooms.delete(joinedRoom.surveyId);
        } else {
          broadcastPresence(joinedRoom);
        }
      }
    });
  });

  return wss;
}
