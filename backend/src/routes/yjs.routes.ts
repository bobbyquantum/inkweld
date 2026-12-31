import { Hono } from 'hono';
import { upgradeWebSocket } from '@hono/bun';
import { yjsService, type WSSharedDoc, type YjsSocket } from '../services/yjs.service';
import { authService, type SessionData } from '../services/auth.service';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { userService } from '../services/user.service';
import { SESSION_RECHECK_MS, isSessionRevoked } from '../utils/session-validity';
import { writingSessionService } from '../services/writing-session.service';
import { isStretchOver, joinStretches, type WritingStretch } from '../utils/word-ledger';
import { clearCommentMarkText } from '../mcp/tools/comment-marks';
import { PRESENCE_KEEPALIVE_PING, PRESENCE_KEEPALIVE_PONG } from '@inkweld/presence';
import {
  Y_MESSAGE_PRESENCE,
  peekFrameTag,
  presenceService,
  type PresenceSocket,
} from '../services/presence.service';
import { type AppContext } from '../types/context';
import { logger } from '../services/logger.service';
import {
  parseTrackableElementId,
  isYjsFrameBlockedForViewer,
  PUBLIC_VIEWER_ID,
  PUBLIC_VIEW_TOKEN,
  Y_MESSAGE_AWARENESS,
} from '../utils/yjs-document-utils';
import { documentProjectKey, parseDocumentId } from '../utils/yjs-document-id';
import {
  WS_CLOSE_FORBIDDEN,
  WS_CLOSE_INVALID_DOCUMENT,
  WS_CLOSE_INVALID_TOKEN,
  WS_CLOSE_OTHER_PROJECT,
  WS_CLOSE_PROJECT_NOT_FOUND,
  WS_CLOSE_SERVER_ERROR,
  WS_CLOSE_AUTH_TIMEOUT,
  WS_CLOSE_PREAUTH_OVERFLOW,
  WS_CLOSE_VERSION_MISMATCH,
} from '../utils/ws-close-codes';
import {
  checkSyncClient,
  isCopyOfOther,
  OTHER_PROJECT_REASON,
  readCopyProjectId,
  VERSION_MISMATCH_REASON,
} from '../utils/sync-client-gate';
import { PREAUTH_TIMEOUT_MS, preAuthQueueAccepts } from '../utils/ws-preauth';
import { ingressSessionMatches } from '../utils/ingress';

const wsLog = logger.child('WebSocket');
const app = new Hono<AppContext>();

/** Longest part of a rejected document id written to the log. */
const LOGGED_ID_MAX_LENGTH = 200;

/** Cast a raw Bun ServerWebSocket to the PresenceSocket structural type. */
function toPresenceSocket(raw: unknown): PresenceSocket {
  return raw as PresenceSocket;
}

function isBlockedForViewer(buffer: Buffer, documentId: string): boolean {
  // Buffer is a Uint8Array subclass — pass the underlying view to the util.
  // Slicing the appropriate region keeps Node Buffer pooling out of the picture.
  const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const blocked = isYjsFrameBlockedForViewer(view);
  if (blocked) {
    wsLog.debug(`Blocked write frame from read-only viewer for ${documentId}`);
  }
  return blocked;
}

async function resolveWriteAccess(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  project: { id: string; userId: string; isPublic: boolean },
  sessionData: { userId: string; username: string } | null,
  projectOwner: string,
  slug: string
): Promise<boolean | null> {
  // A public viewer (no session) may read a public project, never write.
  if (!sessionData) return project.isPublic ? false : null;
  if (project.userId === sessionData.userId) return true;

  const access = await collaborationService.checkAccess(db, project.id, sessionData.userId);
  if (!access.canRead) {
    wsLog.warn(`User ${sessionData.username} attempted to access project ${projectOwner}/${slug}`);
    return null;
  }
  wsLog.info(
    `Collaborator ${sessionData.username} (${access.role}, canWrite: ${access.canWrite}) accessing project ${projectOwner}/${slug}`
  );
  return access.canWrite;
}

/** Why a connection may not sync with a project. Undefined when it may. */
function findRefusal(
  canWrite: boolean | null,
  copyProjectId: string | undefined,
  projectId: string
): { reason: string; code: number; text: string } | undefined {
  if (canWrite === null) {
    return { reason: 'forbidden', code: WS_CLOSE_FORBIDDEN, text: 'Access denied' };
  }
  if (isCopyOfOther(copyProjectId, projectId)) {
    return {
      reason: OTHER_PROJECT_REASON,
      code: WS_CLOSE_OTHER_PROJECT,
      text: 'Copy of another project',
    };
  }
  return undefined;
}

/** Minimal WebSocket shape used by this module. raw is optional per Hono's WSContext. */
interface WsHandle {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  raw?: YjsSocket & { ping(): void };
}

/** Send an optional text frame, then close. Never throws: the socket may already be gone. */
function closeQuietly(ws: WsHandle, code: number, reason: string, text?: string): void {
  if (text !== undefined) {
    try {
      ws.send(text);
    } catch {
      // Already closed; the close below is then a no-op too.
    }
  }
  try {
    ws.close(code, reason);
  } catch {
    // Already closed.
  }
}

/**
 * Run one step of a socket's close cleanup. A step that fails is logged and
 * the remaining steps still run.
 */
function runCloseStep(documentId: string, step: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    wsLog.error(`Error during ${step} for ${documentId}`, error);
  }
}

function startPingInterval(ws: WsHandle, documentId: string, onClear: () => void): Timer {
  const PING_INTERVAL = 30000;
  const interval = setInterval(() => {
    try {
      ws.raw?.ping();
    } catch (error) {
      wsLog.error(`Error sending ping for ${documentId}, closing connection`, error);
      clearInterval(interval);
      onClear();
      try {
        ws.close();
      } catch {
        // Already closed.
      }
    }
  }, PING_INTERVAL);
  return interval;
}

/**
 * WebSocket Authentication Protocol
 * =================================
 *
 * Since browsers cannot send custom headers (like Authorization) with WebSocket
 * connections, we authenticate OVER the WebSocket connection itself:
 *
 * 1. Client connects to WebSocket (no auth required for upgrade)
 * 2. Client sends auth token as first TEXT message
 * 3. Server validates token and project access
 * 4. Server responds with "authenticated" or "access-denied" text message
 * 5. If authenticated, server sets up Yjs sync; if denied, server closes connection
 * 6. All subsequent messages are binary Yjs sync protocol
 *
 * The `documentId` query parameter is checked before any of this, with the
 * parser every runtime shares (`utils/yjs-document-id.ts`): a socket opened
 * with a malformed id is sent `access-denied:invalid-document` and closed as
 * soon as it opens. So is a client whose sync protocol or app version this
 * server does not sync with (`access-denied:version-mismatch`, see
 * `utils/sync-client-gate.ts`).
 *
 * A client that names the project it has a copy of (`projectId`) is refused
 * after step 3 when another one is at the address by now
 * (`access-denied:other-project`).
 *
 * Denial closes use the y-websocket 3.1 close-code convention (see
 * utils/ws-close-codes.ts): 44xx = permanent (the client stops reconnecting),
 * 45xx = transient (keep retrying). The text frame is the primary signal; the
 * close code is the backstop the frontend reads from the `closed` event.
 *
 * Every handler below catches its own errors, so a problem with one socket's
 * input only affects that socket. A binary frame the sync handlers cannot
 * read is dropped.
 *
 * This approach:
 * - Avoids tokens in URLs (security risk - logged, in browser history)
 * - Avoids cookies (don't work well cross-domain)
 * - Provides graceful error handling (client receives denial reason)
 * - Works naturally with reconnection (re-auth on each connect)
 */

// WebSocket upgrade handler for Yjs collaboration
app.get(
  '/yjs',
  upgradeWebSocket((c) => {
    const rawDocumentId = c.req.query('documentId');
    const parsedId = parseDocumentId(rawDocumentId);
    if (!parsedId) {
      wsLog.warn('Closing a socket opened with a malformed document id', {
        documentId: rawDocumentId?.slice(0, LOGGED_ID_MAX_LENGTH) ?? null,
      });
      return {
        onOpen(_event, ws) {
          closeQuietly(
            ws,
            WS_CLOSE_INVALID_DOCUMENT,
            'Invalid document ID',
            'access-denied:invalid-document'
          );
        },
      };
    }
    // A client whose Yjs data format differs from ours would corrupt the
    // document for everyone (utils/sync-client-gate.ts): refuse it before
    // any token or document work.
    const verdict = checkSyncClient((name) => c.req.query(name));
    if (!verdict.ok) {
      wsLog.info(`Refusing a sync client: ${verdict.detail}`);
      return {
        onOpen(_event, ws) {
          closeQuietly(
            ws,
            WS_CLOSE_VERSION_MISMATCH,
            'Incompatible client version',
            `access-denied:${VERSION_MISMATCH_REASON}`
          );
        },
      };
    }
    const documentId = parsedId.documentId;
    const copyProjectId = readCopyProjectId((name) => c.req.query(name));
    // Presence is scoped to the project (`username:slug`) so ALL sockets of
    // a project (elements doc + each open document doc) share one presence
    // "room" and see each other's avatars/cursors.
    const projectKey = documentProjectKey(parsedId);

    // Store context for use in handlers (db access needed for auth)
    const db = c.get('db');

    // Connection state
    let authenticated = false;
    // The authenticated identity, handed to the presence service so a client
    // cannot present as another user.
    let authUser: { id: string; username: string } | null = null;
    let authInProgress = false;
    // Signing in goes on for a moment when the socket closes in the meantime.
    let closed = false;
    let canWrite: boolean | null = false; // Viewers can receive but not send updates
    let doc: WSSharedDoc | null = null;
    let pingInterval: Timer | null = null;
    // Re-checks the session while the socket is open; see startSessionRecheck.
    let sessionRecheck: Timer | null = null;
    // Queue binary messages received before auth is complete — bounded, see
    // utils/ws-preauth.ts. A socket that never authenticates is closed by
    // `authDeadline`.
    let pendingMessages: ArrayBuffer[] = [];
    let pendingBytes = 0;
    let authDeadline: Timer | null = null;
    const clearAuthDeadline = (): void => {
      if (authDeadline) {
        clearTimeout(authDeadline);
        authDeadline = null;
      }
    };
    const clearSessionRecheck = (): void => {
      if (sessionRecheck) {
        clearInterval(sessionRecheck);
        sessionRecheck = null;
      }
    };

    // Whose words come over this connection, and where they belong. Null for a
    // public viewer, and for a document that isn't prose.
    let writer: { projectId: string; elementId: string; userId: string } | null = null;
    // What has been written over it and isn't in the statistics yet.
    let stretch: WritingStretch | undefined;

    /** Count the words that this connection brings for its user (`utils/word-ledger.ts`). */
    const followWriter = (raw: YjsSocket, sharedDoc: WSSharedDoc, projectId: string): void => {
      const elementId = parseTrackableElementId(documentId);
      if (!authUser || !elementId) return;
      writer = { projectId, elementId, userId: authUser.id };
      sharedDoc.words?.follow(raw, (written) => {
        stretch = joinStretches(stretch, written);
      });
    };

    /** Put what has been written so far into the statistics. Never rejects: the sync goes on. */
    const recordWords = async (): Promise<void> => {
      if (!writer || !stretch || !doc) return;
      const sharedDoc = doc;
      const written = { ...writer, stretch };
      stretch = undefined;
      try {
        await writingSessionService.record(db, written, () => yjsService.elementNameFor(sharedDoc));
      } catch (error) {
        wsLog.error(`Could not record what was written in ${documentId}`, error);
      }
    };

    /**
     * Route one binary frame from the authenticated socket: presence frames
     * to the presence registry, everything else through the read-only viewer
     * gate to the Yjs document. Live frames and frames queued before auth
     * take this same path. A frame whose message type cannot be read is
     * dropped.
     */
    const dispatchFrame = (data: ArrayBuffer, raw: NonNullable<WsHandle['raw']>): void => {
      const bytes = new Uint8Array(data);
      const peeked = peekFrameTag(bytes);
      if (!peeked) {
        wsLog.debug(`Dropped a frame with no readable message type for ${documentId}`);
        return;
      }
      // Public viewers are anonymous: they never publish presence or
      // awareness, so the owner never sees a cursor or name they chose.
      if (!authUser && (peeked.tag === Y_MESSAGE_PRESENCE || peeked.tag === Y_MESSAGE_AWARENESS)) {
        wsLog.debug(`Ignoring presence/awareness frame from public viewer for ${documentId}`);
        return;
      }
      if (peeked.tag === Y_MESSAGE_PRESENCE) {
        // Presence is project-scoped and only travels on the elements WS.
        // Per-document tabs open their own Yjs WS for sync but must not
        // piggyback presence onto it, or a user would show up once per open
        // tab. The frontend only installs the presence handler on the
        // elements provider; dropping presence frames from other sockets
        // keeps a misbehaving client from inflating the registry.
        if (!parsedId.isElements) {
          wsLog.debug(`Ignoring presence frame on non-elements doc ${documentId}`);
          return;
        }
        presenceService.handleMessage(
          projectKey,
          toPresenceSocket(raw),
          peeked.decoder,
          bytes,
          authUser ?? undefined
        );
        return;
      }

      const buffer = Buffer.from(data);
      if (!doc || (!canWrite && isBlockedForViewer(buffer, documentId))) return;
      yjsService.handleMessage(raw, doc, buffer);
    };

    // Replay frames queued before auth completed, in arrival order. The queue
    // is cleared first so a frame that throws cannot be replayed.
    const drainPendingMessages = (raw: NonNullable<WsHandle['raw']>): void => {
      const queued = pendingMessages;
      pendingMessages = [];
      pendingBytes = 0;
      for (const data of queued) {
        dispatchFrame(data, raw);
      }
    };

    /**
     * The session a socket's auth message names: `null` for `public-view`,
     * which asks for read-only access to a project its owner has made public
     * and carries no account (so no writing session or presence). Closes the
     * socket and returns `undefined` when the token or its account may not
     * sync.
     */
    const resolveSocketSession = async (
      token: string,
      ws: WsHandle
    ): Promise<SessionData | null | undefined> => {
      if (token === PUBLIC_VIEW_TOKEN) return null;
      const sessionData = await authService.verifyToken(token, c);
      if (!sessionData || sessionData.scope === 'enrol') {
        wsLog.warn(`Invalid auth token for ${documentId}`);
        ws.send('access-denied:invalid-token');
        ws.close(WS_CLOSE_INVALID_TOKEN, 'Invalid token');
        return undefined;
      }

      // Mirror requireAuth: the account must still be enabled and approved,
      // the token must not predate the user's revocation watermark, and
      // behind HA ingress it must belong to the HA user who connected.
      const account = await userService.findById(db, sessionData.userId);
      if (
        !account ||
        !userService.canLogin(account) ||
        isSessionRevoked(account, sessionData) ||
        !ingressSessionMatches(c, account)
      ) {
        wsLog.warn(`Account not permitted to sync ${documentId}: ${sessionData.username}`);
        ws.send('access-denied:forbidden');
        ws.close(WS_CLOSE_FORBIDDEN, 'Access denied');
        return undefined;
      }
      return sessionData;
    };

    /**
     * The session is checked when the socket authenticates. Re-check it
     * while the socket stays open, so an expired token, or one revoked in a
     * way that couldn't close this socket directly, can't keep syncing for
     * the life of the connection. `resolveSocketSession` closes the socket
     * when the session is no longer valid. Errors never escape the timer.
     *
     * What has been written over the socket goes into the statistics at the same
     * time, once it is a whole stretch (`isStretchOver`).
     */
    const startSessionRecheck = (token: string, ws: WsHandle): void => {
      clearSessionRecheck();
      sessionRecheck = setInterval(() => {
        doc?.words?.settle();
        if (stretch && isStretchOver(stretch, Date.now())) void recordWords();
        resolveSocketSession(token, ws)
          .then((session) => {
            if (session === undefined) clearSessionRecheck();
          })
          .catch((error: unknown) => {
            wsLog.error(`Session re-check failed for ${documentId}`, error);
          });
      }, SESSION_RECHECK_MS);
    };

    /**
     * Attach a socket that may sync to its document. Closes it when that fails.
     * Returns nothing then, and nothing for a socket that has closed in the
     * meantime: its end has been handled, so it is detached again.
     */
    const attachToDocument = async (
      raw: YjsSocket,
      ws: WsHandle
    ): Promise<WSSharedDoc | undefined> => {
      try {
        const sharedDoc = await yjsService.handleConnection(raw, documentId);
        if (!closed) return sharedDoc;
        yjsService.handleDisconnect(raw, sharedDoc);
      } catch (err) {
        wsLog.error(`Failed to initialize Yjs connection for ${documentId}`, err);
        ws.send('access-denied:error');
        ws.close(WS_CLOSE_SERVER_ERROR, 'Authentication error');
      }
      return undefined;
    };

    /**
     * Whether a public viewer who has just been let in may stay. Sharing may
     * have been turned off while they were connecting, after the revoke pass
     * that closes registered public sockets ran.
     */
    const mayStillView = async (
      projectId: string,
      ws: WsHandle,
      sharedDoc: WSSharedDoc
    ): Promise<boolean> => {
      const project = await projectService.findById(db, projectId);
      if (closed) return false;
      if (!project?.isPublic) {
        ws.send('access-denied:forbidden');
        ws.close(WS_CLOSE_FORBIDDEN, 'Public sharing disabled');
        return false;
      }
      // The viewer's sync request is still queued, so nothing removed
      // here has been sent to them.
      if (!project.publicComments) clearCommentMarkText(sharedDoc.doc);
      return true;
    };

    // Validates token, project access, sets up Yjs connection.
    // Closes over connection state variables for mutation.
    const authenticateWs = async (token: string, ws: WsHandle): Promise<void> => {
      if (authenticated || authInProgress) return;
      authInProgress = true;
      try {
        const sessionData = await resolveSocketSession(token, ws);
        if (sessionData === undefined) return;
        const isPublicViewer = sessionData === null;

        const { projectOwner, slug } = parsedId;
        const project = await projectService.findByUsernameAndSlug(db, projectOwner, slug);
        if (!project) {
          wsLog.warn(`Project not found: ${projectOwner}/${slug}`);
          ws.send('access-denied:project-not-found');
          ws.close(WS_CLOSE_PROJECT_NOT_FOUND, 'Project not found');
          return;
        }

        canWrite = await resolveWriteAccess(db, project, sessionData, projectOwner, slug);
        const refusal = findRefusal(canWrite, copyProjectId, project.id);
        if (refusal) {
          wsLog.info(`Refused ${documentId}: ${refusal.reason}`);
          ws.send(`access-denied:${refusal.reason}`);
          ws.close(refusal.code, refusal.text);
          return;
        }

        if (!ws.raw) {
          wsLog.error(`WebSocket adapter missing raw connection for ${documentId}`);
          ws.send('access-denied:error');
          ws.close(WS_CLOSE_SERVER_ERROR, 'Authentication error');
          return;
        }
        const sharedDoc = await attachToDocument(ws.raw, ws);
        if (!sharedDoc) return;

        doc = sharedDoc;
        authenticated = true;
        clearAuthDeadline();
        authUser = sessionData ? { id: sessionData.userId, username: sessionData.username } : null;
        wsLog.info(
          `Authenticated for ${documentId} (user: ${sessionData?.username ?? 'public viewer'})`
        );
        ws.send('authenticated');

        followWriter(ws.raw, sharedDoc, project.id);

        // Register this user against the raw WebSocket so the elements doc
        // update listener can attribute mutations to them. For elements docs,
        // also attach the snapshot-diff observer (idempotent).
        yjsService.registerUserConnection(
          ws.raw,
          documentId,
          sessionData?.userId ?? PUBLIC_VIEWER_ID
        );
        if (isPublicViewer && !(await mayStillView(project.id, ws, sharedDoc))) return;
        if (parsedId.isElements) {
          yjsService.watchElementsDoc(documentId, project.id, db);
        }

        drainPendingMessages(ws.raw);

        pingInterval = startPingInterval(ws, documentId, () => {
          pingInterval = null;
        });
        if (sessionData) startSessionRecheck(token, ws);
      } finally {
        authInProgress = false;
      }
    };

    const handleBinaryMessage = (data: ArrayBuffer, ws: WsHandle): void => {
      if (!authenticated || !doc) {
        if (!preAuthQueueAccepts(pendingMessages.length, pendingBytes, data.byteLength)) {
          wsLog.warn(`Pre-auth queue overflow for ${documentId}; closing`);
          pendingMessages = [];
          pendingBytes = 0;
          ws.send('access-denied:queue-overflow');
          ws.close(WS_CLOSE_PREAUTH_OVERFLOW, 'Authenticate before syncing');
          return;
        }
        pendingMessages.push(data);
        pendingBytes += data.byteLength;
        return;
      }
      if (!ws.raw) return;
      dispatchFrame(data, ws.raw);
    };

    const handleTextMessage = async (text: string, ws: WsHandle): Promise<void> => {
      if (text === PRESENCE_KEEPALIVE_PING) {
        if (authenticated) ws.send(PRESENCE_KEEPALIVE_PONG);
        return;
      }
      // Text messages carry the authentication token
      try {
        await authenticateWs(text, ws);
      } catch (error) {
        wsLog.error(`Auth error for ${documentId}`, error);
        closeQuietly(ws, WS_CLOSE_SERVER_ERROR, 'Authentication error', 'access-denied:error');
      }
    };

    return {
      onOpen(_event, ws) {
        // Don't set up Yjs yet - wait for authentication
        wsLog.debug(`Connected for ${documentId}, awaiting authentication...`);
        authDeadline = setTimeout(() => {
          authDeadline = null;
          if (authenticated) return;
          wsLog.warn(`No auth token within ${PREAUTH_TIMEOUT_MS}ms for ${documentId}; closing`);
          closeQuietly(
            ws,
            WS_CLOSE_AUTH_TIMEOUT,
            'Authentication timeout',
            'access-denied:auth-timeout'
          );
        }, PREAUTH_TIMEOUT_MS);
      },

      async onMessage(event, ws) {
        try {
          if (typeof event.data === 'string') {
            await handleTextMessage(event.data, ws);
            return;
          }
          // Binary messages are Yjs sync protocol — UNLESS the outer
          // multiplex byte marks this as a presence frame.
          if (event.data instanceof ArrayBuffer) {
            handleBinaryMessage(event.data, ws);
          }
        } catch (error) {
          wsLog.error(`Error handling a message for ${documentId}; closing`, error);
          closeQuietly(ws, WS_CLOSE_SERVER_ERROR, 'Message handling error');
        }
      },

      onClose(_event, ws) {
        wsLog.debug(`Closed for ${documentId}`);
        closed = true;
        // Each step runs on its own: one that fails never skips the rest.
        runCloseStep(documentId, 'timer cleanup', () => {
          clearAuthDeadline();
          clearSessionRecheck();
          if (pingInterval) {
            clearInterval(pingInterval);
            pingInterval = null;
          }
        });
        const raw = ws.raw;
        if (raw) {
          runCloseStep(documentId, 'connection cleanup', () => {
            yjsService.unregisterUserConnection(raw, documentId);
          });
          runCloseStep(documentId, 'presence cleanup', () => {
            presenceService.removeSocket(toPresenceSocket(raw));
          });
        }
        const closedDoc = doc;
        if (closedDoc) {
          runCloseStep(documentId, 'document disconnect', () => {
            yjsService.handleDisconnect(raw, closedDoc);
          });
        }
        // Last, because the disconnect counts the words that came at the end.
        void recordWords();
      },

      onError(evt, ws) {
        wsLog.error(`Error for ${documentId}`, evt);
        clearAuthDeadline();
        clearSessionRecheck();
        if (pingInterval) {
          clearInterval(pingInterval);
          pingInterval = null;
        }
        if (ws.raw) {
          presenceService.removeSocket(toPresenceSocket(ws.raw));
        }
      },
    };
  })
);

export default app;
