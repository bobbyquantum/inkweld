/**
 * Cloudflare Durable Object for Yjs project collaboration
 * Uses y-durableobjects WSSharedDoc primitives with a custom multi-document DO
 *
 * Each PROJECT gets one instance that manages ALL documents + elements
 * This dramatically reduces costs vs one DO per document
 *
 * Architecture:
 * - One DO per username:projectSlug
 * - Manages multiple Y.Docs (elements + all open documents)
 * - Routes WebSocket messages based on documentId query param
 * - Uses WSSharedDoc for Yjs wire-protocol handling
 *
 * WebSocket Authentication Protocol:
 * - Client connects and sends JWT token as first text message
 * - DO verifies token and project access
 * - DO responds with "authenticated" or "access-denied:reason"
 * - Only after auth does Yjs sync begin
 *
 * Cost savings: 20 open docs = 1 DO instead of 20 = ~20x reduction!
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { createEncoder, toUint8Array, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { createDecoder, readVarUint, readVarUint8Array } from 'lib0/decoding';
import { DurableObject } from 'cloudflare:workers';
import {
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import { writeSyncStep1 } from 'y-protocols/sync';
import { WSSharedDoc } from 'y-durableobjects';
import * as Y from 'yjs';
import { PROTOCOL_VERSION } from '../config/protocol';
import { signingSecret } from '../config/signing-secret';
import { logger } from '../services/logger.service';
import { setYMapPath, yMapPathConflict } from '../utils/yjs-map-path';
import { yjsFragmentToXml } from '../utils/xml-utils';
import { readProseTabs } from '../utils/prose-tabs';
import {
  reconcileRelationshipFieldsInDoc,
  relationshipFieldReconcileError,
  type RelationshipFieldReconcile,
} from '../utils/relationship-field-reconcile';
import { mirrorCanvasToElement } from '@inkweld/canvas';
import {
  PLAN_TEXTS_MAP_KEY,
  type OrderedRow,
  proseTabFragmentName,
  readElementRows,
  writeElementRows,
  writeRows,
} from '@inkweld/project-library';
import { parseXmlToYjsNodes } from '@inkweld/prosemirror/xml';
import { makeD1Database, type D1DatabaseInstance } from '../db/d1';
import { writingSessionService } from '../services/writing-session.service';
import { activityService } from '../services/activity.service';
import { acceptInDocument } from '../services/auto-review.service';
import {
  elementActivityBetween,
  readElementsSnapshot,
  type ElementsSnapshot,
} from '../utils/element-activity';
import { projectService } from '../services/project.service';
import { countDocumentWords } from '../mcp/tools/mutation.tools';
import { clearCommentMarkText } from '../mcp/tools/comment-marks';
import {
  parseTrackableElementId as parseTrackableElementIdUtil,
  isYjsFrameBlockedForViewer,
  isElementsDoc,
  frameMessageType,
  PUBLIC_VIEWER_ID,
  PUBLIC_VIEW_TOKEN,
} from '../utils/yjs-document-utils';
import { documentProjectKey, parseDocumentId } from '../utils/yjs-document-id';
import { MAX_YJS_JSON_DEPTH, isYjsMessageWithinLimits } from '../utils/yjs-message-limits';
import { YjsDocStorage, COMPACT_THRESHOLD, snapshotKey } from './yjs-do-storage';
import { DocWriteBatch } from './yjs-do-write-batch';
import { applyPersistedFrame } from '../utils/yjs-persisted-frame';
import { safeSend, safeClose } from '../utils/ws-guards';
import {
  isActiveSiteAdmin,
  resolveProjectAccess,
  resolveProjectRenameAccess,
  type ProjectRenamePhase,
} from '../utils/project-access';
import { RENAME_NEXT_CURSOR_HEADER, RENAME_ROUTES } from '../utils/project-durable-object';
import {
  RENAME_LOCK_KEY,
  RENAME_LOCK_TTL_MS,
  decodeTransferRows,
  encodeTransferPage,
  isRenameLockActive,
  readTransferPage,
  writeTransferPage,
} from './yjs-do-transfer';
import {
  WS_CLOSE_FORBIDDEN,
  WS_CLOSE_INVALID_DOCUMENT,
  WS_CLOSE_INVALID_TOKEN,
  WS_CLOSE_PROJECT_NOT_FOUND,
  WS_CLOSE_RATE_LIMITED,
  WS_CLOSE_SERVER_ERROR,
  WS_CLOSE_AUTH_TIMEOUT,
  WS_CLOSE_PREAUTH_OVERFLOW,
  WS_CLOSE_ACCESS_CHANGED,
  WS_CLOSE_SERVER_UPDATED,
  WS_CLOSE_VERSION_MISMATCH,
} from '../utils/ws-close-codes';
import {
  checkSyncClient,
  LEGACY_SYNC_PROTOCOL,
  VERSION_MISMATCH_REASON,
} from '../utils/sync-client-gate';
import {
  PREAUTH_TIMEOUT_MS,
  preAuthDeadlinePassed,
  preAuthQueueAccepts,
} from '../utils/ws-preauth';
import {
  decodeSnapshotMetrics,
  hasDocContent,
  isBlankStateVector,
} from '../utils/yjs-snapshot-inspect';
import {
  ELEMENT_BUNDLE_ARRAYS,
  planIdenticalDedupe,
  type DedupeRow,
} from '../utils/yjs-element-dedupe';

/**
 * Debounce window for the elements-document duplicate-id auto-heal after a sync
 * update. Long enough to coalesce a burst of CRDT frames from one client merge,
 * short enough that a re-poisoned doc heals (and pushes the deletes back to the
 * offending client) almost immediately. See {@link YjsProject.dedupeTimers}.
 */
const DEDUPE_DEBOUNCE_MS = 300;

/**
 * HTTP routes that read the stored rows, and so must see the updates the
 * write batches still hold: revision tokens are the newest row key, and the
 * storage diagnostics list or measure the rows.
 */
const FLUSH_BEFORE_ROUTES: ReadonlySet<string> = new Set([
  '/api/revisions',
  '/api/storage-keys',
  '/api/storage-size',
]);
import {
  ACCOUNT_WS_LIMIT,
  checkWsRateLimit,
  PUBLIC_WS_LIMIT,
  type WsRateBudget,
} from './ws-rate-limiter';
import { SESSION_RECHECK_MS } from '../utils/session-validity';
import { recheckSocketSessions } from '../utils/socket-session-recheck';
import {
  PRESENCE_KEEPALIVE_PING,
  PRESENCE_KEEPALIVE_PONG,
  Y_MESSAGE_PRESENCE,
} from '@inkweld/presence';
import { ProjectPresenceService, type PresenceSocket } from '../services/presence.service';
import type { DocumentRevisionEntry } from '../types/document-revision.types';
import { forEachPage, forEachSequential } from '@inkweld/async';
import { MAX_BATCH_DOCUMENTS } from '../services/yjs-worker.service';

const projDOLog = logger.child('YjsProjectDO');

/**
 * Top-level Y.Maps returned by `GET /api/document`: worldbuilding element data
 * (`root`, `identity`, `worldbuilding`, the per-element `schema` copy) and the
 * elements doc's `projectMeta` and the texts of its publish plans.
 */
const HTTP_DOCUMENT_MAPS = [
  'root',
  'identity',
  'worldbuilding',
  'schema',
  'projectMeta',
  PLAN_TEXTS_MAP_KEY,
] as const;

/**
 * Top-level Y.Arrays of records returned by `GET /api/document`, all from the
 * project elements doc: the tree, relationships, the schema library, custom
 * relationship types and publish plans.
 */
const HTTP_DOCUMENT_ARRAYS = [
  'elements',
  'relationships',
  'schemas',
  'customRelationshipTypes',
  'publishPlans',
] as const;

declare const WebSocketPair: any;

interface ConnectionInfo {
  documentId: string; // Which document this connection is for
  userId?: string;
  username?: string;
  authenticated: boolean; // Whether this connection has been authenticated
  canWrite: boolean; // Resolved from collaboration access; viewers cannot send updates
  sharedDoc?: WSSharedDoc; // Document (only set after auth)
  /**
   * True from the moment auth succeeds until the document is loaded and this
   * socket registered on it. `authenticated` is already sent to the client in
   * that window, so frames keep being queued in `pendingMessages` rather than
   * reaching a connection that has no `sharedDoc` yet.
   */
  loadingDocument?: boolean;
  pendingMessages: ArrayBuffer[]; // Binary messages queued before the document is ready
  /** Bytes currently held in pendingMessages (bounded, see utils/ws-preauth.ts). */
  pendingBytes?: number;
  unsubscribe?: () => void; // Cleanup function for document subscription
  /**
   * Awareness client IDs this connection "controls" — tracked via the
   * document's awareness `update` listener so we can evict them on
   * disconnect. Without this, refreshing a tab stacks up ghost presence
   * avatars on every other peer's screen.
   */
  awarenessClientIds: Set<number>;
  awarenessListener?: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => void;
  // Writing-session tracking — populated after successful auth, used by the
  // close handler to finalize the session row and emit a `document_edit`
  // activity event when the session has a non-zero word delta. Mirrors the
  // Bun runtime in routes/yjs.routes.ts.
  writingSessionId?: string | null;
  trackedProjectId?: string | null;
  trackedUserId?: string | null;
  trackedElementId?: string | null;
  trackedProjectOwner?: string | null;
  trackedProjectSlug?: string | null;
  /** Element name captured at session start (when the elements doc is usually
   *  already loaded). Used by tryFinalizeSession so the activity event can
   *  show "edited <name>" even on the skipDocLoad close path where sharedDoc
   *  is null and the elements doc can't be loaded without a storage read.
   *  Persisted in WSAttachment so it survives hibernation. */
  trackedElementName?: string | null;
}

/**
 * Per-WebSocket state persisted via `ws.serializeAttachment()` so it
 * survives Durable Object hibernation. Must stay under 2 KB and be
 * structured-clone safe (no functions, no class instances).
 *
 * Everything else in `ConnectionInfo` (sharedDoc reference, listener
 * closures, awareness client IDs) is rebuilt lazily in
 * `rehydrateConnection()` after a wake.
 */
interface WSAttachment {
  documentId: string;
  authenticated: boolean;
  /**
   * Sync protocol the socket was opened with. Missing on sockets from before it
   * was stored, which speak {@link LEGACY_SYNC_PROTOCOL}.
   */
  protocol: number | undefined;
  /**
   * Epoch ms the socket was accepted. Present only while unauthenticated so
   * the auth-deadline alarm can find sockets that never sent a token (a
   * setTimeout would pin the DO in memory; the alarm survives hibernation).
   */
  connectedAt?: number;
  userId?: string;
  username?: string;
  /** Whether the user has write access (false = viewer/commenter). Persisted
   *  so the DO can enforce read-only after a hibernation wake without a new
   *  DB lookup. */
  canWrite: boolean;
  /** Issued-at and expiry (unix seconds) of the session token the socket
   *  authenticated with, for the periodic session re-check (see alarm()).
   *  Absent for public viewers. */
  iat?: number;
  exp?: number;
  /** Epoch ms the socket's session was last checked (auth or re-check). */
  checkedAt?: number;
  /** Writing-session metadata persisted so tryFinalizeSession can emit a
   *  document_edit activity event with the correct element name after a
   *  hibernation wake. All fields are optional — absent when no writing
   *  session was started (viewer, non-trackable doc, or session not yet
   *  opened). Well under the 2 KB attachment limit. */
  writingSessionId?: string | null;
  trackedProjectId?: string | null;
  trackedUserId?: string | null;
  trackedElementId?: string | null;
  trackedProjectOwner?: string | null;
  trackedProjectSlug?: string | null;
  trackedElementName?: string | null;
}

/** A member socket whose session re-check is due (see alarm()). */
interface DueSessionCheck {
  ws: WebSocket;
  attachment: WSAttachment & { userId: string };
}

interface SessionData {
  /** Present on first-party session JWTs and on Worker-minted DO JWTs. */
  userId?: string;
  /**
   * Standard JWT subject. MCP OAuth access tokens carry ONLY `sub` (never
   * `userId`); Worker-minted DO JWTs carry both. It is never used to identify
   * the user here — see `isMcpOAuthAccessToken`.
   */
  sub?: string;
  username: string;
  email?: string;
  exp?: number;
  /** Issued-at (unix seconds); resolveProjectAccess compares it to users.sessionsValidFrom. */
  iat?: number;
  /** 'full' for sessions, 'enrol' for the passkey-enrolment-only token. */
  scope?: string;
  /** MCP OAuth access-token markers (McpAccessTokenPayload). */
  client_id?: string;
  session_id?: string;
}

/**
 * MCP OAuth access tokens are signed with the same secret as session JWTs but
 * are scoped to per-project consent grants that live in the database and are
 * enforced by the MCP tool layer. This DO resolves access purely from a user
 * id, so treating such a token as a user session would hand the OAuth client
 * the user's full access to every project. They carry `client_id` and
 * `session_id` and never `userId`; any of those shapes means "not a session".
 */
/**
 * Who an authenticated socket belongs to: the session's user, or the shared
 * {@link PUBLIC_VIEWER_ID} for an anonymous public viewer (so revoking public
 * access can find every such socket).
 */
function socketIdentity(sessionData: SessionData | null): {
  userId: string;
  username: string | undefined;
  label: string;
} {
  if (!sessionData)
    return { userId: PUBLIC_VIEWER_ID, username: undefined, label: 'public viewer' };
  return {
    userId: sessionData.userId,
    username: sessionData.username,
    label: sessionData.username,
  };
}

function isMcpOAuthAccessToken(payload: SessionData): boolean {
  return payload.client_id !== undefined || payload.session_id !== undefined || !payload.userId;
}

type YjsEnv = {
  Bindings: {
    DATABASE_KEY?: string;
    SESSION_SECRET?: string;
    // D1 binding from wrangler.toml — bound at the Worker level, automatically
    // propagated into Durable Objects so we can run drizzle-d1 inside the DO.
    DB?: unknown;
  };
};

const Y_MESSAGE_SYNC = 0;
const Y_MESSAGE_AWARENESS = 1;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type RenameAction = keyof typeof RENAME_ROUTES;

/**
 * Which object each rename step runs on (the project's old slug or its new
 * one) and on which side of the database update. See RENAME_ROUTES.
 */
const RENAME_STEPS: Readonly<
  Record<RenameAction, { method: 'GET' | 'POST'; side: 'from' | 'to'; phase: ProjectRenamePhase }>
> = {
  lock: { method: 'POST', side: 'from', phase: 'pending' },
  export: { method: 'GET', side: 'from', phase: 'pending' },
  unlock: { method: 'POST', side: 'from', phase: 'pending' },
  complete: { method: 'POST', side: 'from', phase: 'committed' },
  discard: { method: 'POST', side: 'to', phase: 'pending' },
  import: { method: 'POST', side: 'to', phase: 'pending' },
};

/** HTTP status for each reason a rename step is refused. */
const RENAME_DENIAL_STATUS: Readonly<Record<string, number>> = {
  'project-not-found': 404,
  forbidden: 403,
  conflict: 409,
};

/**
 * Multi-document Yjs Durable Object
 */
export class YjsProject extends DurableObject<YjsEnv['Bindings']> {
  private readonly state: DurableObjectState;
  /**
   * In-flight or resolved `WSSharedDoc` for each documentId.
   *
   * Stored as a Promise (set BEFORE the async storage load) so that two
   * sockets authenticating the same document concurrently share a single
   * load + a single `WSSharedDoc` instance. Previously the map held the doc
   * directly and was only populated AFTER `loadDocumentFromStorage` awaited,
   * so a second socket arriving mid-load missed the cache, created a second
   * doc, and overwrote the first — leaving socket A orphaned on a divergent
   * doc and burning duplicate sync traffic forever.
   */
  private readonly documents = new Map<string, Promise<WSSharedDoc>>();
  private readonly connections: Map<WebSocket, ConnectionInfo> = new Map();
  /**
   * Debounce handles for the elements-document duplicate-id auto-heal, keyed by
   * documentId. A heal is scheduled after each sync update to the elements doc
   * so a dirty client that re-merges duplicate rows gets them re-deleted (and
   * the deletes pushed back to it) until its IndexedDB is clean. Each timer is
   * short-lived (DEDUPE_DEBOUNCE_MS) and self-clears, so the worst-case
   * hibernation delay it adds is bounded to that window after the last update.
   */
  private readonly dedupeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** The update-row batch of each loaded document (see yjs-do-write-batch.ts). */
  private readonly writeBatches = new Map<string, DocWriteBatch>();
  /**
   * Persistence/replay helper. Decoupled from the DurableObject base class so
   * the storage logic is unit-testable with a mock `DoStorage` — the DO base
   * class and `cloudflare:workers` can't be imported in the Bun test runtime.
   */
  private readonly docStorage: YjsDocStorage;
  private projectId: string = '';
  /**
   * How often each account may still open each document. Rate-limits
   * reconnections so a single buggy/old/malicious client can't DoS the DO with
   * rapid reconnect cycles — each cycle re-loads the document from storage
   * (thousands of row reads) and re-runs auth DB queries.
   */
  private readonly wsRateBudgets = new Map<string, WsRateBudget>();
  /** Per-doc element snapshots used for CRUD activity event diffing. */
  private readonly elementSnapshots: Map<string, ElementsSnapshot> = new Map();

  /**
   * Per-DO presence registry. Each Durable Object instance is a project,
   * so we hold exactly one `ProjectPresenceService` here. The service is
   * runtime-agnostic; the only contract is that we feed it `PresenceSocket`s
   * (CF `WebSocket` satisfies `.send(Uint8Array)` because `Uint8Array` is an
   * `ArrayBufferView`) and remember to call `removeSocket` on close/error.
   */
  private readonly presence: ProjectPresenceService = new ProjectPresenceService();

  /**
   * Expiry (epoch ms) of the rename lock, mirrored from storage
   * (RENAME_LOCK_KEY); `undefined` until first read. While it holds, this
   * project's rows are being copied to the Durable Object of its new slug, so
   * no socket, HTTP write or compaction may change them.
   */
  private renameLockUntil: number | undefined;
  /** Compactions in flight, which a rename waits for before copying rows. */
  private readonly pendingCompactions = new Set<Promise<void>>();

  constructor(state: DurableObjectState, env: YjsEnv['Bindings']) {
    super(state, env);
    this.state = state;
    this.docStorage = new YjsDocStorage(state.storage, projDOLog);
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(PRESENCE_KEEPALIVE_PING, PRESENCE_KEEPALIVE_PONG)
    );
    this.closeOutdatedSockets();
  }

  /**
   * Close the sockets that were opened with another sync protocol. Cloudflare
   * keeps hibernated sockets connected when an object wakes with newly deployed
   * code, and `checkSyncClient` only sees a socket when it opens, so a client of
   * the old protocol would stay and delete what it can't read. It reconnects,
   * and is refused there.
   */
  private closeOutdatedSockets(): void {
    for (const ws of this.state.getWebSockets()) {
      const protocol = this.readAttachment(ws)?.protocol ?? LEGACY_SYNC_PROTOCOL;
      if (protocol !== PROTOCOL_VERSION) {
        safeClose(ws, WS_CLOSE_SERVER_UPDATED, 'Server updated');
      }
    }
  }

  /**
   * Get the JWT secret from environment. Resolved by signingSecret(), the same
   * rule the Worker signs with, so its tokens verify here.
   */
  private getSecret(): string {
    projDOLog.debug('getSecret check', {
      hasDatabaseKey: !!this.env.DATABASE_KEY,
      hasSessionSecret: !!this.env.SESSION_SECRET,
    });
    return signingSecret(this.env);
  }

  /**
   * Verify a JWT token
   * Note: We use a simple base64 decode + HMAC verify approach
   * since hono/jwt is not available in the DO context
   *
   * Throws SigningSecretError when the object has no usable signing key: that
   * is a server error, not an invalid token, so callers must not answer it
   * like one (the client would stop retrying and drop its token).
   */
  private async verifyToken(token: string): Promise<SessionData | null> {
    if (!token) return null;

    // Outside the try below, which turns every failure into "invalid token".
    const secret = this.getSecret();

    try {
      // JWT format: header.payload.signature
      const parts = token.split('.');
      if (parts.length !== 3) return null;

      // Decode payload (base64url)
      const payloadB64 = parts[1].replaceAll('-', '+').replaceAll('_', '/');
      const payloadJson = atob(payloadB64);
      const payload = JSON.parse(payloadJson) as SessionData;

      // Verify signature using Web Crypto API
      const encoder = new TextEncoder();
      const data = encoder.encode(`${parts[0]}.${parts[1]}`);
      const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify']
      );

      // Decode signature (base64url)
      const sigB64 = parts[2].replaceAll('-', '+').replaceAll('_', '/');
      // Pad if needed
      const padded = sigB64 + '='.repeat((4 - (sigB64.length % 4)) % 4);
      const sigBytes = Uint8Array.from(atob(padded), (c) => c.codePointAt(0) ?? 0);

      const valid = await crypto.subtle.verify('HMAC', key, sigBytes, data);
      if (!valid) {
        projDOLog.error('JWT signature verification failed');
        return null;
      }

      // Only first-party session JWTs (and the DO JWTs the Worker mints for
      // MCP tool calls, which carry the same fields) are accepted. MCP OAuth
      // access tokens are rejected outright — see isMcpOAuthAccessToken.
      if (isMcpOAuthAccessToken(payload)) {
        projDOLog.error('JWT is not a user session token', {
          hasUserId: !!payload.userId,
          hasSub: !!payload.sub,
          hasClientId: !!payload.client_id,
          hasSessionId: !!payload.session_id,
        });
        return null;
      }
      if (!payload.username) {
        projDOLog.error('JWT missing required fields', { hasUsername: false });
        return null;
      }

      if (payload.scope === 'enrol') {
        // Enrolment-only token: may attach a passkey, nothing else.
        projDOLog.error('Enrolment-scoped JWT rejected for collaboration');
        return null;
      }

      // Check expiration
      if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
        projDOLog.error('JWT token expired');
        return null;
      }

      return payload;
    } catch (err) {
      projDOLog.error('Failed to verify token', err);
      return null;
    }
  }

  /**
   * Handle incoming requests - routes to WebSocket or HTTP API
   */
  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const upgradeHeader = request.headers.get('Upgrade');

      // Both handlers are awaited here, not returned, so a rejection from
      // either one lands in the catch below.
      // Route to WebSocket handler if upgrade requested
      if (upgradeHeader === 'websocket') {
        return await this.handleWebSocketUpgrade(request, url);
      }

      // Route to HTTP API handlers
      return await this.handleHttpApi(request, url);
    } catch (error) {
      // A rejection from either handler (WS upgrade or HTTP API) would
      // otherwise reject the DO's `fetch`, which workerd surfaces as an empty
      // isolate crash (no JS stack) that takes the whole DO down — the
      // recurring intermittent Wrangler e2e failure. Never let a single bad
      // request kill the DO; log and return a 500.
      projDOLog.error(`Unhandled error in DO fetch for ${this.projectId}`, error);
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  /**
   * verifyToken() for the HTTP API. A missing signing key is answered with a
   * 500 here: letting it reject would reject the object's `fetch`.
   */
  private async verifyHttpToken(token: string): Promise<SessionData | null | Response> {
    try {
      return await this.verifyToken(token);
    } catch (error) {
      projDOLog.error('Token check failed', error);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  }

  /**
   * HTTP API for MCP and other non-WebSocket access to Yjs documents
   * Endpoints:
   * - GET /api/elements?documentId=... - Get elements array
   * - GET /api/document?documentId=... - Get document Y.Map as JSON
   * - GET /api/documents?documentId=...&elementId=... - Several element docs as JSON
   * - POST /api/document?documentId=... - Apply updates to document
   * - POST /api/accept-suggestion?documentId=... - Accept an Auto-Review suggestion
   */
  private async handleHttpApi(request: Request, url: URL): Promise<Response> {
    const path = url.pathname;
    const method = request.method;
    console.log(`[DO-HTTP] ${method} ${path}`);

    // Verify auth token from header (same as WebSocket auth but via header)
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      console.log('[DO-HTTP] Missing Authorization header');
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const token = authHeader.substring(7);
    console.log('[DO-HTTP] Verifying token...');
    const session = await this.verifyHttpToken(token);
    if (session instanceof Response) return session;
    if (!session) {
      console.log('[DO-HTTP] Invalid token');
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    console.log('[DO-HTTP] Token verified, user:', session.username);

    // Get documentId from query params
    const rawDocumentId = url.searchParams.get('documentId');
    if (!rawDocumentId) {
      console.log('[DO-HTTP] Missing documentId parameter');
      return new Response(JSON.stringify({ error: 'Missing documentId parameter' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Reject a malformed id before any storage or database work, with the
    // parser the Worker used to pick this object. Documents are keyed by the
    // id without its trailing slash.
    const parsedId = parseDocumentId(rawDocumentId);
    if (!parsedId) {
      console.log('[DO-HTTP] Invalid documentId format');
      return new Response(JSON.stringify({ error: 'Invalid documentId format' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const documentId = parsedId.bareId;
    console.log('[DO-HTTP] documentId:', documentId);
    this.projectId = documentProjectKey(parsedId);
    console.log('[DO-HTTP] projectId:', this.projectId);

    // Enforce project-level access (owner or collaborator with read access).
    // The WebSocket path has always checked this (checkAccessWithDb); the
    // HTTP API previously only verified the JWT,
    // letting any authenticated user read or mutate ANY project's documents
    // with a predictable username:slug:docId (cross-tenant IDOR). Route both
    // transports through the same resolveProjectAccess helper so they can't
    // drift apart again. POST (mutation) endpoints additionally require
    // write access, mirroring the WS canWrite enforcement.
    const parsed = { projectOwner: parsedId.projectOwner, slug: parsedId.slug };
    if (path.startsWith('/api/rename/')) {
      try {
        return await this.handleRenameApi(request, url, session, parsed);
      } catch (error) {
        projDOLog.error(`Rename step ${path} failed for ${this.projectId}`, error);
        return jsonResponse({ error: 'Internal server error' }, 500);
      }
    }
    // Reads load documents, and a load may compact, so everything waits.
    // Deleting the project is always allowed.
    if (path !== '/api/destroy' && (await this.isRenameLocked())) {
      return jsonResponse({ error: 'Project is being renamed' }, 423);
    }
    const access = await this.authorizeHttpAccess(method, path, session, parsed);
    if (access instanceof Response) return access;
    const { role } = access;

    try {
      // Reads of the stored rows must see every update made so far.
      if (FLUSH_BEFORE_ROUTES.has(path)) await this.flushWrites();
      const response = await this.dispatchHttpRoute(path, method, request, documentId, role);
      // No client holds an HTTP (MCP) edit, so it is written before the
      // answer instead of waiting for the batch window.
      if (method === 'POST') await this.flushWrites();
      return response;
    } catch (error) {
      projDOLog.error('HTTP API error:', error);
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  /**
   * Resolve a DO HTTP request's project access. Returns the collaborator role
   * when the request may proceed, or the response that ends it (denied,
   * database unavailable, or a site admin's destroy).
   */
  private async authorizeHttpAccess(
    method: string,
    path: string,
    session: SessionData,
    parsed: { projectOwner: string; slug: string }
  ): Promise<Response | { role: string | null }> {
    const db = this.getDb();
    if (!db) {
      return jsonResponse({ error: 'Database unavailable' }, 503);
    }
    // A site admin deleting another user's account wipes that user's
    // projects; the project-level check below only admits the owner.
    if (method === 'POST' && path === '/api/destroy' && (await isActiveSiteAdmin(db, session))) {
      return this.handleDestroyProject();
    }
    const accessResult = await resolveProjectAccess(db, parsed.projectOwner, parsed.slug, session);
    if (!accessResult.ok) {
      projDOLog.warn(
        `User ${session.username} denied HTTP access to ${parsed.projectOwner}/${parsed.slug}: ${accessResult.reason}`
      );
      return accessResult.reason === 'project-not-found'
        ? jsonResponse({ error: 'Project not found' }, 404)
        : jsonResponse({ error: 'Access denied' }, 403);
    }
    const { canWrite, role } = accessResult.access;
    if (method === 'POST' && !canWrite) {
      projDOLog.warn(
        `User ${session.username} denied write access to ${parsed.projectOwner}/${parsed.slug}`
      );
      return jsonResponse({ error: 'Access denied' }, 403);
    }
    return { role };
  }

  private dispatchHttpRoute(
    path: string,
    method: string,
    request: Request,
    documentId: string,
    role: string | null
  ): Promise<Response> {
    switch (`${method} ${path}`) {
      case 'POST /api/revoke':
        // Only the owner (role null) or an admin collaborator may revoke.
        if (role !== null && role !== 'admin') {
          return jsonResponse({ error: 'Admin access required' }, 403);
        }
        return this.handleRevokeUser(request);
      case 'POST /api/destroy':
        // resolveProjectAccess reports role null for the owner; collaborators
        // (even editors) must not be able to wipe the project.
        if (role !== null) {
          return jsonResponse({ error: 'Owner access required' }, 403);
        }
        return this.handleDestroyProject();
      case 'GET /api/elements':
        return this.handleGetElements(documentId);
      case 'POST /api/elements':
        return this.handleMutateElements(request, documentId);
      case 'GET /api/document':
        return this.handleGetDocument(documentId);
      case 'GET /api/documents':
        return this.handleGetDocuments(request, documentId);
      case 'GET /api/document-state':
        return this.handleGetDocumentState(documentId);
      case 'POST /api/document':
        return this.handleUpdateDocument(request, documentId);
      case 'POST /api/accept-suggestion':
        return this.handleAcceptSuggestion(request, documentId);
      case 'GET /api/stats':
        return this.handleGetStats(documentId);
      case 'GET /api/revisions':
        return this.handleGetRevisions(documentId);
      case 'GET /api/storage-keys':
        return this.handleGetStorageKeys(request);
      case 'GET /api/storage-size':
        return this.handleGetStorageSize();
      default:
        return jsonResponse({ error: 'Not found' }, 404);
    }
  }

  /**
   * POST /api/revoke {userId, reason} - Close every socket the user holds on
   * this project. Access is cached per connection (and persisted in the
   * hibernation attachment), so a collaborator removal or role change had no
   * effect on open sessions; forcing a reconnect re-runs the access check.
   */
  private async handleRevokeUser(request: Request): Promise<Response> {
    let body: { userId?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as { userId?: unknown; reason?: unknown };
    } catch {
      body = {};
    }
    const userId = typeof body.userId === 'string' ? body.userId : null;
    const reason = body.reason === 'changed' ? 'changed' : 'removed';
    if (!userId) {
      return new Response(JSON.stringify({ error: 'userId is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let closed = 0;
    for (const ws of this.state.getWebSockets()) {
      const wsUserId = this.connections.get(ws)?.userId ?? this.readAttachment(ws)?.userId;
      if (wsUserId !== userId) continue;
      this.cleanupConnection(ws);
      if (reason === 'removed') {
        safeSend(ws, 'access-denied:forbidden');
        safeClose(ws, WS_CLOSE_FORBIDDEN, 'Access revoked');
      } else {
        safeClose(ws, WS_CLOSE_ACCESS_CHANGED, 'Access changed');
      }
      closed++;
    }
    projDOLog.info(
      `Revoked ${closed} socket(s) for user ${userId} on ${this.projectId} (${reason})`
    );
    return new Response(JSON.stringify({ closed }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /**
   * POST /api/destroy - The project is being deleted. Close every socket,
   * drop the in-memory documents and wipe this DO's storage so a project
   * re-created under the same username:slug (which maps to this same DO)
   * starts empty instead of resurrecting the deleted content.
   */
  private async handleDestroyProject(): Promise<Response> {
    this.closeAllSockets('project-not-found', WS_CLOSE_PROJECT_NOT_FOUND, 'Project deleted');
    this.dropDocuments();

    await this.state.storage.deleteAll();
    // The wipe took the stored lock with it.
    this.renameLockUntil = 0;
    projDOLog.info(`Project ${this.projectId} destroyed: storage wiped`);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /** Send `access-denied:<reason>` to every socket and close it. */
  private closeAllSockets(reason: string, code: number, closeReason: string): void {
    for (const ws of this.state.getWebSockets()) {
      this.cleanupConnection(ws);
      safeSend(ws, `access-denied:${reason}`);
      safeClose(ws, code, closeReason);
    }
    this.connections.clear();
  }

  /** Write every document's collected updates now. */
  private async flushWrites(): Promise<void> {
    await Promise.all(Array.from(this.writeBatches.values(), (batch) => batch.flush()));
  }

  /**
   * Forget every in-memory document (the next access reloads from storage).
   * Updates collected for a batch and not yet written are dropped: call
   * {@link flushWrites} first unless the storage is about to be wiped.
   */
  private dropDocuments(): void {
    for (const batch of this.writeBatches.values()) batch.dispose();
    this.writeBatches.clear();
    this.docStorage.forgetFailedWrites();
    this.documents.clear();
    this.elementSnapshots.clear();
    for (const timer of this.dedupeTimers.values()) clearTimeout(timer);
    this.dedupeTimers.clear();
  }

  /**
   * `/api/rename/*`: one step of moving this project to a new slug, driven by
   * the Worker's rename route (prepareProjectDurableObjectMove). This object
   * is either the old one (`from`) or the new one (`to`); each step says which
   * side it runs on and whether the database must still carry the old slug
   * (`pending`) or already the new one (`committed`).
   */
  private async handleRenameApi(
    request: Request,
    url: URL,
    session: SessionData,
    parsed: { projectOwner: string; slug: string }
  ): Promise<Response> {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to || from === to) {
      return jsonResponse({ error: 'from and to slugs are required' }, 400);
    }
    const action = (Object.keys(RENAME_ROUTES) as RenameAction[]).find(
      (name) => RENAME_ROUTES[name] === url.pathname && RENAME_STEPS[name].method === request.method
    );
    if (!action) {
      return jsonResponse({ error: 'Not found' }, 404);
    }
    const step = RENAME_STEPS[action];
    if (parsed.slug !== (step.side === 'from' ? from : to)) {
      return jsonResponse({ error: `This step runs on the ${step.side} project` }, 400);
    }
    const db = this.getDb();
    if (!db) {
      return jsonResponse({ error: 'Database unavailable' }, 503);
    }
    const access = await resolveProjectRenameAccess(db, parsed.projectOwner, from, to, session);
    if (!access.ok) {
      projDOLog.warn(
        `User ${session.username} denied rename ${action} for ${parsed.projectOwner}/${from} -> ${to}: ${access.reason}`
      );
      return jsonResponse({ error: access.reason }, RENAME_DENIAL_STATUS[access.reason] ?? 403);
    }
    if (access.phase !== step.phase) {
      return jsonResponse({ error: `Rename is ${access.phase}` }, 409);
    }

    switch (action) {
      case 'lock':
        return this.handleRenameLock();
      case 'export':
        return this.handleRenameExport(url);
      case 'unlock':
        return this.handleRenameUnlock();
      case 'import':
        return this.handleRenameImport(
          request,
          `${parsed.projectOwner}:${from}`,
          `${parsed.projectOwner}:${to}`
        );
      case 'complete':
      case 'discard':
        return this.handleDestroyProject();
    }
  }

  /** Whether a rename currently holds this project's rows (see renameLockUntil). */
  private async isRenameLocked(): Promise<boolean> {
    if (this.renameLockUntil === undefined) {
      try {
        const stored = await this.state.storage.get(RENAME_LOCK_KEY);
        this.renameLockUntil = typeof stored === 'number' ? stored : 0;
      } catch (error) {
        projDOLog.warn('Could not read the rename lock', { error: String(error) });
        return false;
      }
    }
    return isRenameLockActive(this.renameLockUntil, Date.now());
  }

  /** Take or extend the rename lock, in memory and in storage. */
  private async holdRenameLock(): Promise<number> {
    const until = Date.now() + RENAME_LOCK_TTL_MS;
    this.renameLockUntil = until;
    await this.state.storage.put(RENAME_LOCK_KEY, until);
    return until;
  }

  /**
   * POST /api/rename/lock - Freeze this project's rows for copying: take the
   * lock, close every socket (clients retry, and find the project under its
   * new slug once the rename is done), then let document loads and
   * compactions in progress finish so no row changes under the copy.
   */
  private async handleRenameLock(): Promise<Response> {
    const lockedUntil = await this.holdRenameLock();
    this.closeAllSockets('error', WS_CLOSE_SERVER_ERROR, 'Project is being renamed');
    // A load compacts the rows it replayed, so wait for loads first.
    await Promise.allSettled(this.documents.values());
    // The rows are about to be copied: write what the batches collected.
    await this.flushWrites();
    this.dropDocuments();
    await Promise.allSettled(this.pendingCompactions);
    projDOLog.info(`Project ${this.projectId} locked for rename`);
    return jsonResponse({ ok: true, lockedUntil }, 200);
  }

  /** POST /api/rename/unlock - The rename was abandoned; carry on as before. */
  private async handleRenameUnlock(): Promise<Response> {
    this.renameLockUntil = 0;
    await this.state.storage.delete(RENAME_LOCK_KEY);
    projDOLog.info(`Project ${this.projectId} unlocked: rename abandoned`);
    return jsonResponse({ ok: true }, 200);
  }

  /**
   * GET /api/rename/export?startAfter=<key> - One page of document rows,
   * encoded by encodeTransferPage. The key to resume after comes back in
   * RENAME_NEXT_CURSOR_HEADER; no header means this was the last page.
   */
  private async handleRenameExport(url: URL): Promise<Response> {
    if (!(await this.isRenameLocked())) {
      return jsonResponse({ error: 'Project is not locked for renaming' }, 409);
    }
    // Each page extends the lock, so a long copy cannot outlive it.
    await this.holdRenameLock();
    const page = await readTransferPage(this.state.storage, url.searchParams.get('startAfter'));
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
    if (page.next) headers[RENAME_NEXT_CURSOR_HEADER] = encodeURIComponent(page.next);
    return new Response(encodeTransferPage(page), { status: 200, headers });
  }

  /**
   * POST /api/rename/import - Write a page exported from the old object,
   * moving each row from `fromId`'s keys to `toId`'s.
   */
  private async handleRenameImport(
    request: Request,
    fromId: string,
    toId: string
  ): Promise<Response> {
    const rows = decodeTransferRows(new Uint8Array(await request.arrayBuffer()));
    const result = await writeTransferPage(this.state.storage, rows, fromId, toId);
    if (result.skipped > 0) {
      projDOLog.warn(
        `Rename import into ${toId} skipped ${result.skipped} row(s) not under ${fromId}`
      );
    }
    return jsonResponse(result, 200);
  }

  /**
   * GET /api/elements - Return elements array as JSON
   */
  private async handleGetElements(documentId: string): Promise<Response> {
    console.log('[DO-HTTP] handleGetElements - getting document...');
    const sharedDoc = await this.getOrCreateDocument(documentId);
    console.log('[DO-HTTP] handleGetElements - got document, getting elements array...');
    // WSSharedDoc extends Y.Doc, so sharedDoc IS the doc
    const elementsArray = sharedDoc.getArray('elements');
    console.log('[DO-HTTP] handleGetElements - got elements array, length:', elementsArray.length);

    const elements: Record<string, unknown>[] = [];
    elementsArray.forEach((value) => {
      if (value && typeof value === 'object') {
        const jsonValue = this.yValueToJson(value);
        if (jsonValue && typeof jsonValue === 'object' && !Array.isArray(jsonValue)) {
          elements.push(jsonValue as Record<string, unknown>);
        }
      }
    });

    // As the app reads them, one row per id. Duplicates that differ are still
    // reported via `duplicateIds`, so the caller knows the stored bundle is dirty.
    const plan = planIdenticalDedupe(elements);
    const body: { elements: OrderedRow[]; duplicateIds?: string[] } = {
      elements: readElementRows({ toArray: () => elements as unknown as OrderedRow[] }),
    };
    if (plan.conflictingIds.length > 0) body.duplicateIds = plan.conflictingIds;

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private guardReplaceAll(
    elementsArray: { length: number },
    body: { elements?: Record<string, unknown>[]; allowEmpty?: boolean }
  ): Response | null {
    if (!body.elements || !Array.isArray(body.elements)) {
      return new Response(JSON.stringify({ error: 'elements array required for replace_all' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!body.allowEmpty && elementsArray.length > 0 && body.elements.length === 0) {
      console.error(
        `[DO-HTTP] Blocked replace_all that would wipe ${elementsArray.length} elements to 0`
      );
      return new Response(
        JSON.stringify({
          error: `Refusing to replace ${elementsArray.length} existing elements with an empty array`,
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return null;
  }

  /**
   * POST /api/elements - Mutate elements array
   * Body: { action: 'replace_all' | 'insert' | 'update' | 'delete', elements?: Element[], element?: Element, elementId?: string, parentId?: string | null }
   */
  private async handleMutateElements(request: Request, documentId: string): Promise<Response> {
    console.log('[DO-HTTP] handleMutateElements - getting document...');
    const sharedDoc = await this.getOrCreateDocument(documentId);
    const elementsArray = sharedDoc.getArray('elements');

    const body = (await request.json()) as {
      action: 'replace_all' | 'insert' | 'update' | 'delete';
      elements?: Record<string, unknown>[];
      element?: Record<string, unknown>;
      elementId?: string;
      position?: number;
      allowEmpty?: boolean;
    };

    console.log('[DO-HTTP] handleMutateElements - action:', body.action);

    try {
      switch (body.action) {
        case 'replace_all': {
          const guardResponse = this.guardReplaceAll(elementsArray, body);
          if (guardResponse) return guardResponse;
          const nextElements = body.elements as unknown as OrderedRow[];
          sharedDoc.transact(() => {
            writeElementRows(sharedDoc.getArray<OrderedRow>('elements'), nextElements);
          });
          break;
        }
        case 'insert': {
          // Insert a single element
          if (!body.element) {
            return new Response(JSON.stringify({ error: 'element required for insert' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const position = body.position ?? elementsArray.length;
          const elementToInsert = body.element;
          sharedDoc.transact(() => {
            elementsArray.insert(position, [elementToInsert]);
          });
          break;
        }
        case 'update': {
          // Update a single element by ID
          if (!body.elementId || !body.element) {
            return new Response(
              JSON.stringify({ error: 'elementId and element required for update' }),
              {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
              }
            );
          }
          const currentElements: Record<string, unknown>[] = [];
          elementsArray.forEach((value) => {
            if (value && typeof value === 'object') {
              currentElements.push(this.yValueToJson(value) as Record<string, unknown>);
            }
          });
          const index = currentElements.findIndex((e) => e.id === body.elementId);
          if (index === -1) {
            return new Response(JSON.stringify({ error: 'Element not found' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const elementToUpdate = body.element;
          sharedDoc.transact(() => {
            elementsArray.delete(index, 1);
            elementsArray.insert(index, [elementToUpdate]);
          });
          break;
        }
        case 'delete': {
          // Delete a single element by ID
          if (!body.elementId) {
            return new Response(JSON.stringify({ error: 'elementId required for delete' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const currentElements: Record<string, unknown>[] = [];
          elementsArray.forEach((value) => {
            if (value && typeof value === 'object') {
              currentElements.push(this.yValueToJson(value) as Record<string, unknown>);
            }
          });
          const index = currentElements.findIndex((e) => e.id === body.elementId);
          if (index === -1) {
            return new Response(JSON.stringify({ error: 'Element not found' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          sharedDoc.transact(() => {
            elementsArray.delete(index, 1);
          });
          break;
        }
        default:
          return new Response(JSON.stringify({ error: `Unknown action: ${body.action}` }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
      }

      console.log('[DO-HTTP] handleMutateElements - success');
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      console.error('[DO-HTTP] handleMutateElements - error:', error);
      return new Response(JSON.stringify({ error: 'Failed to mutate elements' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  /**
   * GET /api/document-state - The document's full Yjs state
   * (`Y.encodeStateAsUpdate`) as binary. A Worker route that has to edit a
   * document the way the Bun runtime edits its live copy (formatting marks,
   * text replacement) loads this into a local Y.Doc, edits it, and sends back
   * only its changes through `POST /api/document` with `yUpdate`.
   */
  private async handleGetDocumentState(documentId: string): Promise<Response> {
    const sharedDoc = await this.getOrCreateDocument(documentId);
    return new Response(Y.encodeStateAsUpdate(sharedDoc), {
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  }

  /**
   * GET /api/document - Return document content as JSON
   */
  private async handleGetDocument(documentId: string): Promise<Response> {
    const sharedDoc = await this.getOrCreateDocument(documentId);
    return jsonResponse(this.documentToJson(sharedDoc), 200);
  }

  /**
   * GET /api/documents?documentId=<user>:<slug>:elements&elementId=a&elementId=b
   * - The {@link handleGetDocument} JSON view of several element documents in
   * one request, keyed by element id. MCP tools that read every element of a
   * kind (worldbuilding search) made one Durable Object request per element.
   *
   * Element ids, not document ids, are taken so a caller can only name
   * documents of the project this object holds. A GET, so a viewer may use
   * it like `GET /api/document`. Documents that fail to load are listed in
   * `failed` rather than failing the batch.
   */
  private async handleGetDocuments(request: Request, documentId: string): Promise<Response> {
    const [username, slug] = documentId.split(':');
    if (!username || !slug) {
      return jsonResponse({ error: 'Invalid documentId' }, 400);
    }
    const elementIds = [...new Set(new URL(request.url).searchParams.getAll('elementId'))];
    if (elementIds.length === 0 || elementIds.length > MAX_BATCH_DOCUMENTS) {
      return jsonResponse(
        { error: `Pass between 1 and ${MAX_BATCH_DOCUMENTS} elementId parameters` },
        400
      );
    }
    if (elementIds.some((id) => id.length === 0 || id.includes(':') || id.includes('/'))) {
      return jsonResponse({ error: 'Invalid elementId' }, 400);
    }

    // A Map, not an object literal: an element id such as `__proto__` would
    // hit the prototype setter and silently drop out of the response.
    const documents = new Map<string, Record<string, unknown>>();
    const failed: string[] = [];
    await Promise.all(
      elementIds.map(async (elementId) => {
        try {
          const sharedDoc = await this.getOrCreateDocument(`${username}:${slug}:${elementId}`);
          documents.set(elementId, this.documentToJson(sharedDoc));
        } catch (error) {
          projDOLog.warn(`Failed to load ${elementId} for a batch read`, { error: String(error) });
          failed.push(elementId);
        }
      })
    );
    // Object.fromEntries defines own properties, so every id survives.
    return jsonResponse({ documents: Object.fromEntries(documents), failed }, 200);
  }

  /**
   * JSON view of the shared types the MCP runtime reads. Every name that
   * `YjsWorkerService.getDocument` callers read must be listed here, or it
   * silently comes back empty on Workers.
   */
  private documentToJson(sharedDoc: Y.Doc): Record<string, unknown> {
    const data: Record<string, unknown> = {};

    for (const name of HTTP_DOCUMENT_MAPS) {
      const map = this.tryGetShared(() => sharedDoc.getMap(name));
      if (map && map.size > 0) {
        data[name] = this.yMapToJson(map);
      }
    }

    for (const name of HTTP_DOCUMENT_ARRAYS) {
      const array = this.tryGetShared(() => sharedDoc.getArray(name));
      if (array && array.length > 0) {
        data[name] = this.yArrayToJsonObjects(array);
      }
    }

    // Prosemirror XmlFragment (document content), serialized as XML
    const xmlFragment = this.tryGetShared(() => sharedDoc.getXmlFragment('prosemirror'));
    if (xmlFragment && xmlFragment.length > 0) {
      data.prosemirror = yjsFragmentToXml(xmlFragment);
    }

    // A worldbuilding element's prose tabs, each under its fragment's name
    const proseTabs = this.tryGetShared(() => readProseTabs(sharedDoc)) ?? {};
    for (const [tabKey, xml] of Object.entries(proseTabs)) {
      data[proseTabFragmentName(tabKey)] = xml;
    }

    return data;
  }

  /**
   * GET /api/revisions - Per-document revision tokens for this project.
   *
   * Enumerates the project's `ITEM` elements (the caller passes the `elements`
   * documentId so this DO can read the shared tree) and reports one revision
   * token per document via {@link YjsDocStorage.readRevision} — a single bounded
   * reverse `list` per document, no document loaded and no history replayed.
   *
   * Used by the bulk-sync manifest so a client can skip opening a WebSocket for
   * documents whose server revision it has already synced. A document never
   * persisted reports `revision: null`; a read failure reports `unknown: true`
   * so the client syncs rather than skips.
   */
  private async handleGetRevisions(documentId: string): Promise<Response> {
    // The elements doc id is `username:slug:elements`; the project key is its
    // first two segments. Item ids are built without a trailing slash, matching
    // the stripped ids documents are persisted under.
    const [username, slug] = documentId.split(':');
    if (!username || !slug) {
      return jsonResponse({ error: 'Invalid documentId' }, 400);
    }

    const elementsDoc = await this.getOrCreateDocument(`${username}:${slug}:elements`);
    const elementsArray = elementsDoc.getArray('elements');

    const documentIds: string[] = [];
    elementsArray.forEach((value) => {
      if (value && typeof value === 'object') {
        const json = this.yValueToJson(value);
        if (
          json &&
          typeof json === 'object' &&
          !Array.isArray(json) &&
          (json as { type?: unknown }).type === 'ITEM' &&
          typeof (json as { id?: unknown }).id === 'string'
        ) {
          documentIds.push(`${username}:${slug}:${(json as { id: string }).id}`);
        }
      }
    });

    const documents: DocumentRevisionEntry[] = [];
    // Sequential: keeps storage reads bounded for projects with many documents.
    await forEachSequential(documentIds, async (docId) => {
      try {
        documents.push({ documentId: docId, ...(await this.docStorage.readRevision(docId)) });
      } catch (error) {
        projDOLog.warn(`Failed to read revision for ${docId}`, { error: String(error) });
        documents.push({ documentId: docId, revision: null, unknown: true });
      }
    });

    return jsonResponse({ documents, unsaved: this.docStorage.getUnsavedDocuments() }, 200);
  }

  /**
   * GET /api/stats - Report storage row usage for a document.
   * Diagnostic endpoint: reads the snapshot key + pages the incremental update
   * rows to count them (bounded memory, so it stays safe on a document with a
   * huge history). Not intended for hot-path use — every row counted is still
   * a billed row read.
   */
  private async handleGetStats(documentId: string): Promise<Response> {
    const storagePrefix = `doc:${documentId}:`;
    const snapKey = snapshotKey(storagePrefix);
    const updatePrefix = `${storagePrefix}update:`;

    const hasSnapshot = (await this.state.storage.get(snapKey)) !== undefined;

    let incrementalRows = 0;
    // Each page starts after the previous one's last key: one page at a time.
    await forEachPage<number, string>(
      async (startAfter) => {
        const page = await this.state.storage.list({
          prefix: updatePrefix,
          limit: 1000,
          ...(startAfter ? { startAfter } : {}),
        });
        let next: string | undefined;
        if (page.size >= 1000) {
          let lastKey = '';
          for (const key of page.keys()) lastKey = key;
          next = lastKey;
        }
        return { page: page.size, next };
      },
      (size) => {
        incrementalRows += size;
      }
    );

    return new Response(
      JSON.stringify({
        documentId,
        hasSnapshot,
        incrementalRows,
        totalRows: (hasSnapshot ? 1 : 0) + incrementalRows,
        loadedInMemory: this.documents.has(documentId),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  /**
   * GET /api/storage-keys - Read-only diagnostic of a document's DO storage.
   *
   * Lists the actual stored keys under BOTH the canonical prefix and the
   * trailing-slash ghost prefix (the raw, un-stripped id is read straight from
   * the query so a ghost copy can't hide behind normalisation), reports each
   * row's byte length, and decodes any snapshot in a throwaway doc to show
   * whether the stored state is full or empty. Writes nothing and never touches
   * the live in-memory document, so it is safe to run against a document you
   * suspect is corrupted. Proxied externally at
   * `/api/v1/ws/yjs/do/storage-keys?documentId=...` (auth via Bearer header,
   * enforced by handleHttpApi).
   */
  private async handleGetStorageKeys(request: Request): Promise<Response> {
    const rawDocumentId = new URL(request.url).searchParams.get('documentId') ?? '';
    try {
      const description = await this.docStorage.describeStorage(
        rawDocumentId,
        decodeSnapshotMetrics
      );
      return new Response(JSON.stringify(description), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      projDOLog.error('storage-keys diagnostic failed', error);
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  /**
   * GET /api/storage-size - Approximate total bytes of this project's Yjs
   * document data held in Durable Object storage. This Durable Object is
   * scoped to exactly one project, so the total is project-scoped. Pages every
   * key with bounded memory. Proxied externally at
   * `/api/v1/ws/yjs/do/storage-size?documentId=...` (auth via Bearer header).
   */
  private async handleGetStorageSize(): Promise<Response> {
    try {
      const bytes = await this.docStorage.getTotalStorageBytes();
      return new Response(
        JSON.stringify({
          projectId: this.projectId,
          bytes,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    } catch (error) {
      projDOLog.error('storage-size diagnostic failed', error);
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  /**
   * POST /api/document - Apply updates to document
   * Body: { updates: { path: string, value: any }[] } or { yUpdate: base64 } or { prosemirrorXml: string }
   *        or { relationships: { action: 'replace' | 'add', items: any[] } }
   *        or { relationships: { action: 'reconcile', fields: RelationshipFieldReconcile[] } }
   *
   * `reconcile` plans relationship field links on this shared document and
   * applies them in the same transaction, so concurrent MCP writes from
   * Workers (each holding its own copy) are serialised here; the response
   * carries `results`. See utils/relationship-field-reconcile.ts.
   */
  private async handleUpdateDocument(request: Request, documentId: string): Promise<Response> {
    const sharedDoc = await this.getOrCreateDocument(documentId);
    const body = (await request.json()) as {
      updates?: Array<{ path: string; value: unknown }>;
      yUpdate?: string;
      mirrorCanvas?: string;
      prosemirrorXml?: string;
      relationships?: {
        action: 'replace' | 'add' | 'reconcile';
        items?: unknown[];
        fields?: unknown;
      };
    };

    if (body.prosemirrorXml !== undefined) {
      // Replace ProseMirror XmlFragment content with parsed XML
      const xmlFragment = sharedDoc.getXmlFragment('prosemirror');
      const Y = await import('yjs');

      // Parse the XML string into Yjs nodes using the canonical shared parser
      const nodes = parseXmlToYjsNodes(Y, body.prosemirrorXml);

      sharedDoc.transact(() => {
        // Clear existing content
        if (xmlFragment.length > 0) {
          xmlFragment.delete(0, xmlFragment.length);
        }
        // Insert new content
        if (nodes.length > 0) {
          xmlFragment.insert(0, nodes);
        }
      });
    } else if (body.yUpdate) {
      // Apply raw Yjs update (base64 encoded). Raw updates have no wire
      // header, so they must go through Y.applyUpdate — WSSharedDoc.update()
      // expects wire-protocol frames and would misparse this. The doc's
      // 'update' event still fires, so the change persists and broadcasts.
      const update = Uint8Array.from(atob(body.yUpdate), (c) => c.codePointAt(0) ?? 0);
      Y.applyUpdate(sharedDoc, update);
      // Here rather than on the caller's copy, which can predate other edits:
      // see CommitOptions in services/yjs-document-access.ts.
      const canvasId = body.mirrorCanvas;
      if (canvasId) sharedDoc.transact(() => mirrorCanvasToElement(sharedDoc, canvasId));
    } else if (body.relationships) {
      return this.mutateRelationships(sharedDoc, body.relationships);
    } else if (body.updates && body.updates.length > 0) {
      // Apply structured updates
      const updates = body.updates;
      // Refuse the whole batch up front if a nested path runs into a non-map
      // value, so the agent gets the reason and nothing is half applied.
      const conflict = updates
        .map(({ path }) => {
          const parts = path.split('.');
          return parts.length > 2
            ? yMapPathConflict(sharedDoc.getMap(parts[0]), parts.slice(1))
            : null;
        })
        .find((reason) => reason !== null);
      if (conflict) {
        return new Response(JSON.stringify({ error: conflict }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // WSSharedDoc extends Y.Doc, so sharedDoc IS the doc
      sharedDoc.transact(() => {
        for (const update of updates) {
          this.applyUpdate(sharedDoc, update.path, update.value);
        }
      });
    } else {
      return new Response(JSON.stringify({ error: 'Missing updates or yUpdate in body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /**
   * POST /api/accept-suggestion {suggestionId, replacement} - Accept a
   * suggestion of Auto-Review, unless its words have changed since. Here, on
   * the shared document, because a Worker's copy may predate such a change.
   */
  private async handleAcceptSuggestion(request: Request, documentId: string): Promise<Response> {
    const sharedDoc = await this.getOrCreateDocument(documentId);
    const { suggestionId, replacement } = (await request.json()) as {
      suggestionId: string;
      replacement: string;
    };
    const outcome = acceptInDocument(Y, sharedDoc, suggestionId, replacement);
    return jsonResponse({ outcome }, 200);
  }

  /**
   * The `relationships` body of POST /api/document: `replace` or `add` raw
   * items, or `reconcile` relationship fields against this shared document
   * (see handleUpdateDocument).
   */
  private mutateRelationships(
    sharedDoc: Y.Doc,
    relationships: { action: string; items?: unknown[]; fields?: unknown }
  ): Response {
    const jsonResponse = (payload: unknown, status: number) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    const { action, fields } = relationships;
    const items = relationships.items ?? [];
    const relationshipsArray = sharedDoc.getArray('relationships');

    if (action === 'reconcile') {
      const invalid = relationshipFieldReconcileError(fields);
      if (invalid) return jsonResponse({ error: invalid }, 400);
      const results = reconcileRelationshipFieldsInDoc(
        sharedDoc,
        fields as RelationshipFieldReconcile[]
      );
      return jsonResponse({ success: true, results }, 200);
    }
    if (action === 'replace') {
      sharedDoc.transact(() => {
        writeRows(relationshipsArray, items);
      });
    } else if (action === 'add') {
      sharedDoc.transact(() => {
        relationshipsArray.push(items);
      });
    } else {
      return jsonResponse({ error: `Invalid relationships action: ${String(action)}` }, 400);
    }
    return jsonResponse({ success: true }, 200);
  }

  /**
   * Apply a structured update to a path in the document
   */

  private applyUpdate(doc: any, path: string, value: unknown): void {
    const parts = path.split('.');
    if (parts.length === 0) return;

    // Get or create the root container
    const rootKey = parts[0];
    const container = doc.getMap(rootKey);

    if (parts.length > 1) {
      // Creates missing intermediate Y.Maps (e.g. `description` for
      // `worldbuilding.description.terrain` on an element made over MCP).
      setYMapPath(container, parts.slice(1), value);
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // Root level - value should be a plain object to merge
      for (const [k, v] of Object.entries(value)) {
        container.set(k, v);
      }
    }
  }

  /**
   * Resolve a top-level shared type, or null when the name is already defined
   * with a different type in this document (Yjs throws in that case).
   */
  private tryGetShared<T>(get: () => T): T | null {
    try {
      return get();
    } catch {
      return null;
    }
  }

  /**
   * Convert a Y.Array of records to plain JSON, dropping non-object entries.
   */
  private yArrayToJsonObjects(yArray: Y.Array<unknown>): Record<string, unknown>[] {
    const result: Record<string, unknown>[] = [];
    yArray.forEach((value) => {
      if (value && typeof value === 'object') {
        const jsonValue = this.yValueToJson(value);
        if (jsonValue && typeof jsonValue === 'object' && !Array.isArray(jsonValue)) {
          result.push(jsonValue as Record<string, unknown>);
        }
      }
    });
    return result;
  }

  /**
   * Convert Y.Map to plain JSON
   */

  private yMapToJson(yMap: any): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    yMap.forEach((value: unknown, key: string) => {
      result[key] = this.yValueToJson(value);
    });
    return result;
  }

  /**
   * Convert any Y value to plain JSON
   */
  private yValueToJson(value: unknown): unknown {
    if (value === null || value === undefined) {
      return value;
    }

    // Check for Y.Map
    if (typeof value === 'object' && value !== null && 'forEach' in value && '_map' in value) {
      return this.yMapToJson(value);
    }

    // Check for Y.Array
    if (typeof value === 'object' && value !== null && 'forEach' in value && '_start' in value) {
      const arr: unknown[] = [];
      (value as { forEach: (fn: (v: unknown) => void) => void }).forEach((v) => {
        arr.push(this.yValueToJson(v));
      });
      return arr;
    }

    // Plain object
    if (typeof value === 'object' && !Array.isArray(value)) {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        result[k] = this.yValueToJson(v);
      }
      return result;
    }

    // Array
    if (Array.isArray(value)) {
      return value.map((v) => this.yValueToJson(v));
    }

    // Primitive
    return value;
  }

  /**
   * Handle WebSocket upgrade requests
   * Query params: ?documentId=username:slug:docId (or :elements)
   *
   * NOTE: No authentication here - auth happens over the WebSocket connection
   * Client must send JWT token as first text message after connecting
   */
  /**
   * Arm the DO alarm for `deadlineMs` (the pre-auth deadline of a newly
   * accepted socket, or the next session re-check), unless an earlier alarm
   * is already pending. Uses the alarm API rather than setTimeout because a
   * live timer prevents the DO from hibernating.
   */
  private async scheduleAlarmBy(deadlineMs: number): Promise<void> {
    const storage = this.state.storage as {
      getAlarm?: () => Promise<number | null>;
      setAlarm?: (at: number) => Promise<void>;
    };
    if (typeof storage.getAlarm !== 'function' || typeof storage.setAlarm !== 'function') return;
    try {
      const current = await storage.getAlarm();
      if (current === null || current === undefined || current > deadlineMs) {
        await storage.setAlarm(deadlineMs);
      }
    } catch (error) {
      projDOLog.error('Failed to schedule auth-deadline alarm', error);
    }
  }

  /** Deserialise a socket's attachment, treating a corrupt one as absent. */
  private readAttachment(ws: WebSocket): WSAttachment | null {
    try {
      return ws.deserializeAttachment() as WSAttachment | null;
    } catch {
      return null;
    }
  }

  /**
   * Alarm handler. Closes every socket that was accepted but never
   * authenticated within PREAUTH_TIMEOUT_MS, and re-checks the session of
   * every authenticated member socket last checked SESSION_RECHECK_MS ago
   * (token expiry, account still enabled/approved, revocation watermark,
   * access to the project). Then re-arms for the earliest next deadline.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    const deadlines: number[] = [];
    const due: DueSessionCheck[] = [];
    for (const ws of this.state.getWebSockets()) {
      const deadline = this.sweepSocket(ws, now, due);
      if (deadline !== null) deadlines.push(deadline);
    }
    if (due.length > 0 && (await this.recheckSessions(due, now))) {
      deadlines.push(now + SESSION_RECHECK_MS);
    }
    if (deadlines.length > 0) {
      await this.scheduleAlarmBy(Math.min(...deadlines));
    }
  }

  /**
   * One socket's part of alarm(): closes it if its pre-auth deadline passed,
   * adds it to `due` if its session re-check is due, and returns when it next
   * needs the alarm (null when it never does or was just handled).
   */
  private sweepSocket(ws: WebSocket, now: number, due: DueSessionCheck[]): number | null {
    const attachment = this.readAttachment(ws);
    if (!attachment) return null;
    if (!attachment.authenticated) {
      if (attachment.connectedAt === undefined) return null;
      if (!preAuthDeadlinePassed(attachment.connectedAt, now)) {
        return attachment.connectedAt + PREAUTH_TIMEOUT_MS;
      }
      projDOLog.warn(`No auth token within deadline for ${attachment.documentId}; closing`);
      safeSend(ws, 'access-denied:auth-timeout');
      safeClose(ws, WS_CLOSE_AUTH_TIMEOUT, 'Authentication timeout');
      this.connections.delete(ws);
      return null;
    }
    const userId = attachment.userId;
    if (!userId || userId === PUBLIC_VIEWER_ID) return null;
    const checkedAt = attachment.checkedAt ?? 0;
    if (now - checkedAt < SESSION_RECHECK_MS) return checkedAt + SESSION_RECHECK_MS;
    due.push({ ws, attachment: { ...attachment, userId } });
    return null;
  }

  /**
   * Re-check the sessions of `due` sockets (see alarm()). Closes those whose
   * token expired or whose account or access is gone, makes those whose
   * write permission changed reconnect, and stamps the rest as checked.
   * Returns whether any socket is still open and needs another re-check.
   */
  private async recheckSessions(due: DueSessionCheck[], now: number): Promise<boolean> {
    const db = this.getDb();
    const parsed = this.parseDocumentOwner(due[0].attachment.documentId);
    // Without a database only expiry can be checked; a failed check keeps
    // the socket for the next round.
    const checkAccess: Parameters<typeof recheckSocketSessions>[2] =
      db && parsed
        ? (claims) => resolveProjectAccess(db, parsed.projectOwner, parsed.slug, claims)
        : () => Promise.reject(new Error('No database for the session re-check'));
    const outcomes = await recheckSocketSessions(
      due.map(({ ws, attachment }) => ({ key: ws, session: attachment })),
      Math.floor(now / 1000),
      checkAccess
    );
    let stillOpen = false;
    for (const { ws, attachment } of due) {
      const outcome = outcomes.get(ws) ?? 'keep';
      if (outcome === 'keep') {
        try {
          ws.serializeAttachment({ ...attachment, checkedAt: now });
        } catch {
          // Socket closed meanwhile.
        }
        stillOpen = true;
        continue;
      }
      projDOLog.info(`Session re-check closed a socket of ${attachment.userId} (${outcome})`);
      this.cleanupConnection(ws);
      if (outcome === 'expired') {
        safeSend(ws, 'access-denied:invalid-token');
        safeClose(ws, WS_CLOSE_INVALID_TOKEN, 'Session expired');
      } else if (outcome === 'forbidden') {
        safeSend(ws, 'access-denied:forbidden');
        safeClose(ws, WS_CLOSE_FORBIDDEN, 'Access revoked');
      } else {
        safeClose(ws, WS_CLOSE_ACCESS_CHANGED, 'Access changed');
      }
    }
    return stillOpen;
  }

  private async handleWebSocketUpgrade(request: Request, url: URL): Promise<Response> {
    const rawDocumentId = url.searchParams.get('documentId');

    if (!rawDocumentId) {
      return new Response('Missing documentId parameter', { status: 400 });
    }

    // Refuse a malformed id before accepting the socket. Connections are
    // tracked by the id without its trailing slash.
    const parsedId = parseDocumentId(rawDocumentId);
    if (!parsedId) {
      return new Response('Invalid documentId format', { status: 400 });
    }
    const documentId = parsedId.bareId;
    this.projectId = documentProjectKey(parsedId);

    // A client whose Yjs data format differs from ours would corrupt the
    // document for everyone (utils/sync-client-gate.ts). Refuse it before
    // any token or document work, on a socket so it gets the denial and the
    // permanent close code (an HTTP error would read as a network failure
    // and be retried forever).
    const verdict = checkSyncClient((name) => url.searchParams.get(name));
    if (!verdict.ok) {
      projDOLog.info(`Refusing a sync client for ${documentId}: ${verdict.detail}`);
      return this.refuseSocket(
        `access-denied:${VERSION_MISMATCH_REASON}`,
        WS_CLOSE_VERSION_MISMATCH,
        'Incompatible client version'
      );
    }

    // Note: WS reconnect rate limiting is applied AFTER authentication
    // (in handleAuthMessage), not here — an unauthenticated upgrade doesn't
    // consume the cooldown, so an attacker can't exhaust it for legitimate
    // clients by opening unauthenticated connections.

    const pair = new WebSocketPair();
    const [client, server] = pair;

    // Track connection - NOT authenticated yet, no Yjs setup
    this.connections.set(server, {
      documentId,
      authenticated: false,
      canWrite: false,
      pendingMessages: [],
      awarenessClientIds: new Set(),
    });

    // Persist minimal per-connection state so the DO can hibernate
    // and rehydrate this connection on wake. See WSAttachment + rehydrateConnection().
    const connectedAt = Date.now();
    const attachment: WSAttachment = {
      documentId,
      authenticated: false,
      protocol: PROTOCOL_VERSION,
      canWrite: false,
      connectedAt,
    };
    server.serializeAttachment(attachment);

    // Accept WebSocket with hibernation and tag with documentId
    this.state.acceptWebSocket(server, [documentId]);

    // Close it again if no token arrives in time. See alarm().
    await this.scheduleAlarmBy(connectedAt + PREAUTH_TIMEOUT_MS);

    // Note: We do NOT set up Yjs here - we wait for authentication
    // The client must send a JWT token as the first text message

    projDOLog.debug(
      `WS connected: ${documentId}, awaiting authentication... (${this.connections.size} total connections, DO: ${this.projectId})`
    );

    return new Response(null, {
      status: 101,
      webSocket: client,
    } as any);
  }

  /**
   * Answer an upgrade with a socket that is sent `text` and closed at once.
   * It is accepted outside hibernation (`accept()`, not `acceptWebSocket`),
   * so it never reaches the handlers or the connection map.
   */
  private refuseSocket(text: string, code: number, reason: string): Response {
    const [client, server] = new WebSocketPair();
    server.accept();
    safeSend(server, text);
    safeClose(server, code, reason);
    return new Response(null, {
      status: 101,
      webSocket: client,
    } as any);
  }

  /** Read the elements and the Trash; empty when the document can't be read. */
  private buildElementSnapshot(sharedDoc: WSSharedDoc): ElementsSnapshot {
    try {
      return readElementsSnapshot(sharedDoc);
    } catch (err) {
      projDOLog.debug(`buildElementSnapshot failed: ${String(err)}`);
      return { elements: new Map(), trashRoots: new Map() };
    }
  }

  /**
   * Attach a Yjs update observer to the elements doc for the first caller;
   * subsequent calls are no-ops (idempotent). On each update, diffs the
   * element array vs the stored snapshot and emits element_created /
   * element_renamed / element_deleted activity events attributed to the
   * WebSocket origin user.
   *
   * @param sharedDoc - the WSSharedDoc (extends Y.Doc) for the elements doc
   * @param documentId - used as the snapshot map key
   * @param projectDbId - DB project id for activity records
   * @param db - D1 database instance
   */
  private watchElementsDocDO(
    sharedDoc: WSSharedDoc,
    documentId: string,
    projectDbId: string,
    db: ReturnType<typeof this.getDb>
  ): void {
    if (!db) return;
    // Idempotent: only attach once per doc lifetime in this DO instance.
    if (this.elementSnapshots.has(documentId)) return;

    this.elementSnapshots.set(documentId, this.buildElementSnapshot(sharedDoc));

    const dbInstance = db;
    sharedDoc.on('update', (_update: Uint8Array, origin: unknown) => {
      // Skip server-originated updates (persistence replay, HTTP mutations).
      // origin is the raw WebSocket for client-sent frames.
      const ws = origin as WebSocket | null;
      if (!ws) return;
      const connInfo = this.connections.get(ws);
      const userId = connInfo?.userId;
      if (!userId) return;

      const next = this.buildElementSnapshot(sharedDoc);
      const prev = this.elementSnapshots.get(documentId) ?? next;
      this.elementSnapshots.set(documentId, next);

      // Fire-and-forget activity event emission. `emitElementDiffEventsDO`
      // guards the DB write path internally, but a rejection outside that try
      // (or a non-thrown rejection from the awaited activityService calls)
      // must not surface as an unhandled rejection — in workerd that crashes
      // the whole DO isolate (empty `[WebServer] ERROR`, no JS stack), the
      // recurring intermittent Wrangler e2e failure. Log and swallow.
      void this.emitElementDiffEventsDO(prev, next, projectDbId, userId, dbInstance).catch(
        (err) => {
          projDOLog.error(`emitElementDiffEventsDO failed for ${documentId}`, err);
        }
      );
    });
  }

  /**
   * Diff two element snapshots and fire activity events for any changes.
   * Best-effort — failures are logged and swallowed.
   */
  private async emitElementDiffEventsDO(
    prev: ElementsSnapshot,
    next: ElementsSnapshot,
    projectId: string,
    userId: string,
    db: ReturnType<typeof this.getDb>
  ): Promise<void> {
    if (!db) return;
    try {
      // Sequential: activity rows are written in a stable order, and the first
      // failure stops the remaining writes (best-effort, logged below).
      await forEachSequential(elementActivityBetween(prev, next), async (event) => {
        await activityService.record(db, { projectId, userId, ...event });
      });
    } catch (err) {
      projDOLog.error('emitElementDiffEventsDO failed', err, { projectId, userId });
    }
  }

  /**
   * Get or create a document with its own storage namespace.
   *
   * Returns a Promise so concurrent callers (e.g. two sockets authenticating
   * the same document within the same wake) share one load and one
   * `WSSharedDoc`. The Promise is stored in the cache BEFORE the async storage
   * load begins, so the second caller hits the in-flight Promise instead of
   * missing the cache and spinning up a divergent second doc.
   */
  private async getOrCreateDocument(documentId: string): Promise<WSSharedDoc> {
    const cached = this.documents.get(documentId);
    if (cached) return cached;

    const loadPromise = this.loadDocument(documentId);
    this.documents.set(documentId, loadPromise);

    try {
      return await loadPromise;
    } catch (error) {
      // Load failed — drop the cached Promise so a later call can retry
      // instead of permanently returning a rejected Promise.
      this.documents.delete(documentId);
      throw error;
    }
  }

  /**
   * Create a `WSSharedDoc` for `documentId`, replay its persisted sync
   * updates from storage, and wire up persistence for future updates.
   *
   * Uses snapshot + incremental storage: loads a compacted snapshot (O(1)
   * row read) plus any incremental updates written since the last compaction.
   * Compacts after load and periodically during warm sessions so subsequent
   * hibernation wakes stay O(1).
   */
  private async loadDocument(documentId: string): Promise<WSSharedDoc> {
    const sharedDoc = new WSSharedDoc();

    // WSSharedDoc (y-durableobjects 2.x) stops the y-protocols Awareness
    // interval and clears the server's own awareness state in its
    // constructor. The interval would keep the object out of hibernation and
    // broadcast the server's presence every 15 seconds.

    const loadResult = await this.docStorage.loadAndReplay(documentId, {
      // Incremental rows are wire-protocol frames captured from the notify
      // stream. Not WSSharedDoc.update(): since y-durableobjects 2.x it throws
      // when Yjs refuses an update, and loadAndReplay would purge the row.
      applyFrame: (frame) =>
        applyPersistedFrame(sharedDoc, frame, (err) => {
          projDOLog.error(`Failed to apply a stored update for ${documentId}`, err);
        }),
      // The snapshot is a raw Y.encodeStateAsUpdate payload with no wire
      // header — the wire-frame parser would misread its leading client-struct
      // count as a message type and throw or silently drop the whole state.
      applySnapshot: (bytes) => Y.applyUpdate(sharedDoc, bytes),
    });

    if (loadResult.incrementalKeys.length > 0) {
      void this.compactDocument(documentId, sharedDoc, loadResult.incrementalKeys);
    }

    let pendingSinceCompact = 0;

    // When the document loaded with no incremental rows (blank load or
    // sealed-blank snapshot), the next browser sync is the first opportunity
    // to write real content to durable storage.  A full tree sync produces
    // only ~5-15 Yjs frames — far below COMPACT_THRESHOLD (50) — so without
    // priming the counter the tree would live only in RAM and be lost when
    // the DO hibernates.  Priming at THRESHOLD-1 means the very first
    // successful persist triggers an immediate compaction, writing the
    // snapshot before the DO can evict.
    //
    // The regression guard (#1273) ensures this is safe: if the browser
    // pushes an empty state the guard blocks the compaction; if it pushes
    // real content the guard allows it and the sealed-blank snapshot is
    // overwritten.
    if (loadResult.incrementalKeys.length === 0) {
      pendingSinceCompact = COMPACT_THRESHOLD - 1;
    }

    // Updates are written in batches: see yjs-do-write-batch.ts. The write
    // runs detached from any request, so it MUST NOT reject: `persist()` only
    // guards `storage.put`, but the key build (`persistUpdateKey`,
    // `crypto.getRandomValues`) can still throw. In workerd an unhandled
    // rejection in a DO async callback surfaces as an empty isolate crash (no
    // JS stack) that takes the whole DO down — the recurring intermittent
    // Wrangler e2e failure. Log and swallow.
    const writeBatch = new DocWriteBatch(
      async (frame) => {
        try {
          const key = await this.docStorage.persist(documentId, frame);
          if (!key) return;
          pendingSinceCompact++;
          if (pendingSinceCompact >= COMPACT_THRESHOLD) {
            pendingSinceCompact = 0;
            void this.compactDocument(documentId, sharedDoc);
          }
        } catch (err) {
          projDOLog.error(`Failed to persist update for ${documentId}`, err);
        }
      },
      {
        onMergeError: (err) =>
          projDOLog.error(
            `Failed to merge updates for ${documentId}; writing them one by one`,
            err
          ),
      }
    );
    this.writeBatches.get(documentId)?.dispose();
    this.writeBatches.set(documentId, writeBatch);

    sharedDoc.notify((update: Uint8Array) => {
      writeBatch.add(update);
      // A sync update to the elements doc may have (re-)introduced duplicate-id
      // rows (e.g. a dirty client reconnecting). Debounce a heal so the burst of
      // frames from one merge collapses to a single pass.
      this.scheduleDedupeHeal(documentId, sharedDoc);
    });

    // Subscribe every open socket that was attached to this document before
    // the object hibernated, whichever event woke it (a WebSocket message or
    // an HTTP request such as an MCP write). Done before anything can change
    // the document, so no update — the heal below included — misses them.
    this.attachDetachedSockets(documentId, sharedDoc);

    // Heal any identical duplicate rows left by a prior double-seed BEFORE we
    // hand the doc back, so every reader (REST + the about-to-register WS
    // client's initial sync) sees a clean bundle. Awaited: the resulting delete
    // transact is captured by the notify handler above, so it persists and (for
    // WS) broadcasts. Idempotent — a clean doc returns 0 with no transaction.
    if (isElementsDoc(documentId)) {
      try {
        this.dedupeIdenticalRows(sharedDoc);
      } catch (err) {
        projDOLog.error(`Initial dedupe heal failed for ${documentId}`, err);
      }
    }

    projDOLog.debug(`Created new shared doc for ${documentId}`);
    return sharedDoc;
  }

  /**
   * Encode the current document state and compact storage. Fire-and-forget —
   * failures are logged but never propagate to callers.
   */
  private compactDocument(
    documentId: string,
    sharedDoc: WSSharedDoc,
    knownKeys?: string[]
  ): Promise<void> {
    // Compaction rewrites rows; a rename copying them must not race it. It
    // is only an optimization, so the next load after the rename compacts.
    if (isRenameLockActive(this.renameLockUntil, Date.now())) {
      return Promise.resolve();
    }
    const run = this.runCompaction(documentId, sharedDoc, knownKeys).finally(() => {
      this.pendingCompactions.delete(run);
    });
    this.pendingCompactions.add(run);
    return run;
  }

  private async runCompaction(
    documentId: string,
    sharedDoc: WSSharedDoc,
    knownKeys?: string[]
  ): Promise<void> {
    try {
      const encoded = Y.encodeStateAsUpdate(sharedDoc);
      // Regression guard: never let a compaction collapse a populated stored
      // tree into a blank/failed-load state. If the in-memory doc has an empty
      // state vector (it never loaded its history) while storage still holds
      // content, compact() aborts — writing nothing and deleting nothing — so
      // the existing snapshot + incrementals survive as the recovery path. A
      // genuinely emptied tree has an advanced state vector, so real user
      // deletes still compact normally.
      await this.docStorage.compact(documentId, encoded, knownKeys, {
        skipCompaction: (existing, next) => hasDocContent(existing) && isBlankStateVector(next),
      });
    } catch (err) {
      projDOLog.error(`Compaction failed for ${documentId}`, err);
    }
  }

  /**
   * Read one top-level id-array as plain-JSON rows in array order, suitable for
   * {@link planIdenticalDedupe}. Non-object entries become `null` (the planner
   * ignores them). Indices in the returned array line up with the `Y.Array`
   * positions so a plan's `deleteIndices` can be applied directly.
   */
  private bundleRows(sharedDoc: WSSharedDoc, arrayName: string): DedupeRow[] {
    const arr = sharedDoc.getArray<unknown>(arrayName);
    const rows: DedupeRow[] = [];
    for (let i = 0; i < arr.length; i++) {
      const value = arr.get(i);
      if (value && typeof value === 'object') {
        const json = this.yValueToJson(value);
        rows.push(
          json && typeof json === 'object' && !Array.isArray(json)
            ? (json as Record<string, unknown>)
            : null
        );
      } else {
        rows.push(null);
      }
    }
    return rows;
  }

  /**
   * Remove content-identical duplicate-id rows from every array in the elements
   * bundle, in a single transaction so the heal is atomic and produces one
   * broadcast/persist update. Only *identical* duplicates are deleted (lossless
   * — the surviving row equals the removed ones); ids whose duplicates differ
   * in content are left intact and logged as a warning for manual resolution.
   *
   * Safe to call repeatedly: when no identical duplicates remain the planner
   * returns no deletions and no transaction runs, so the on-sync debounce and
   * the on-load call both quiesce to a cheap read.
   *
   * Returns the number of rows removed (0 when already clean).
   */
  private dedupeIdenticalRows(sharedDoc: WSSharedDoc): number {
    // Plan every array first (read-only), then mutate once. Deletions are
    // collected per array as `Y.Array` positions; within the transaction each
    // array is drained from highest position to lowest so earlier indices stay
    // valid as later rows are removed.
    const deletions = new Map<string, number[]>();
    let totalRemoved = 0;
    const allConflicting: string[] = [];

    for (const arrayName of ELEMENT_BUNDLE_ARRAYS) {
      const rows = this.bundleRows(sharedDoc, arrayName);
      const plan = planIdenticalDedupe(rows);
      if (plan.conflictingIds.length > 0) {
        allConflicting.push(...plan.conflictingIds.map((id) => `${arrayName}:${id}`));
      }
      if (plan.deleteIndices.length > 0) {
        deletions.set(arrayName, plan.deleteIndices);
        totalRemoved += plan.deleteIndices.length;
      }
    }

    if (allConflicting.length > 0) {
      // Differing-content duplicates need a human / divergence-flow decision;
      // surface them but never auto-delete (deleting would discard an edit).
      projDOLog.warn('Elements document has conflicting duplicate ids (not auto-healed)', {
        conflicting: allConflicting,
      });
    }

    if (totalRemoved === 0) return 0;

    sharedDoc.transact(() => {
      for (const [arrayName, indices] of deletions) {
        const arr = sharedDoc.getArray<unknown>(arrayName);
        const descending = [...indices].sort((a, b) => b - a);
        for (const idx of descending) {
          // Guard against a concurrent length change between plan and transact.
          if (idx < arr.length) arr.delete(idx, 1);
        }
      }
    });

    projDOLog.info(`Auto-healed ${totalRemoved} identical duplicate row(s) from elements bundle`);
    return totalRemoved;
  }

  /**
   * Schedule a debounced duplicate-id heal for the elements document after a
   * sync update. Closes the re-poisoning loop: a client whose IndexedDB still
   * holds duplicate rows re-merges them on connect; this re-deletes them on the
   * server and the resulting delete ops propagate back to that client until its
   * local copy is clean too. No-op for non-elements documents.
   */
  private scheduleDedupeHeal(documentId: string, sharedDoc: WSSharedDoc): void {
    if (!isElementsDoc(documentId)) return;
    const existing = this.dedupeTimers.get(documentId);
    if (existing) clearTimeout(existing);
    this.dedupeTimers.set(
      documentId,
      setTimeout(() => {
        this.dedupeTimers.delete(documentId);
        try {
          this.dedupeIdenticalRows(sharedDoc);
        } catch (err) {
          projDOLog.error(`Dedupe heal failed for ${documentId}`, err);
        }
      }, DEDUPE_DEBOUNCE_MS)
    );
  }

  /**
   * Register WebSocket with document-specific message handling
   *
   * @param skipInitialSync When true, the y-protocols sync step 1 + awareness
   *   broadcast is suppressed. Used by `rehydrateConnection()` after a
   *   hibernation wake — the client already completed the initial sync
   *   handshake and resending it would cause an unnecessary state echo.
   */
  private registerWebSocketForDocument(
    ws: WebSocket,
    sharedDoc: WSSharedDoc,
    documentId: string,
    options: { skipInitialSync?: boolean } = {}
  ) {
    // Subscribe to document updates and send to this WebSocket. Passing `ws`
    // as the origin means this socket gets only the replies to its own
    // messages (the sync step 2 for its step 1) and never its own edits back;
    // every other socket gets its edits. See applyDocumentMessage.
    const unsubscribe = sharedDoc.notify((message: Uint8Array) => {
      if (ws.readyState !== WebSocket.OPEN) {
        // Socket is CLOSING/CLOSED. Unsubscribe immediately so the dead
        // socket stops receiving notifications — otherwise every doc
        // update will invoke this callback, no-op, forever, keeping the
        // DO awake and accrueing GB-s.
        try {
          unsubscribe();
        } catch {
          /* already unsubscribed */
        }
        return;
      }
      try {
        ws.send(message);
      } catch (error) {
        // Send failed (socket died mid-flight). Unsubscribe so we don't
        // keep trying to send to a dead socket, which would otherwise
        // throw on every subsequent update and risk triggering
        // webSocketError → rehydrate → loadDocumentFromStorage loop.
        projDOLog.error(`Error sending to WebSocket for ${documentId}:`, error);
        try {
          unsubscribe();
        } catch {
          /* already unsubscribed */
        }
      }
    }, ws);

    // Store unsubscribe function and register awareness tracker so we can
    // evict this connection's awareness client IDs on disconnect.
    const connInfo = this.connections.get(ws);
    if (connInfo) {
      connInfo.unsubscribe = unsubscribe;
      const awarenessListener = (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ) => {
        if (origin !== ws) return;
        for (const id of added) connInfo.awarenessClientIds.add(id);
        for (const id of updated) connInfo.awarenessClientIds.add(id);
        for (const id of removed) connInfo.awarenessClientIds.delete(id);
      };
      sharedDoc.awareness.on('update', awarenessListener);
      connInfo.awarenessListener = awarenessListener;
    }

    // Send initial sync state to the new client
    // This triggers the Yjs sync protocol to exchange document state
    if (!options.skipInitialSync) {
      this.sendInitialSyncState(ws, sharedDoc, documentId);
    }
  }

  /**
   * Send initial sync state to a newly connected client
   * This is critical for syncing existing document state to new clients
   * Implements the y-protocols sync step 1 handshake
   */
  private sendInitialSyncState(ws: WebSocket, sharedDoc: WSSharedDoc, documentId: string): void {
    try {
      // Send sync step 1 - this tells the client what state we have
      // and triggers the client to send us any updates we're missing
      {
        const encoder = createEncoder();
        writeVarUint(encoder, Y_MESSAGE_SYNC);
        writeSyncStep1(encoder, sharedDoc);
        const syncMessage = toUint8Array(encoder);
        ws.send(syncMessage);
        projDOLog.debug(`📤 Sent sync step 1 for ${documentId} (${syncMessage.byteLength} bytes)`);
      }

      // Send awareness state
      {
        const awarenessStates = sharedDoc.awareness.getStates();
        if (awarenessStates.size > 0) {
          const encoder = createEncoder();
          writeVarUint(encoder, Y_MESSAGE_AWARENESS);
          const awarenessUpdate = encodeAwarenessUpdate(
            sharedDoc.awareness,
            Array.from(awarenessStates.keys())
          );
          writeVarUint8Array(encoder, awarenessUpdate);
          ws.send(toUint8Array(encoder));
          projDOLog.debug(`📤 Sent awareness for ${documentId} (${awarenessStates.size} clients)`);
        }
      }
    } catch (error) {
      projDOLog.error(`Error sending initial sync state for ${documentId}:`, error);
    }
  }

  /**
   * Rebuild in-memory ConnectionInfo for a WebSocket after a hibernation
   * wake.
   *
   * Cloudflare evicts the DO from memory between events when WebSockets
   * are accepted via `state.acceptWebSocket()` and no timers / pending I/O
   * are pinning the instance. On the next event the constructor reruns
   * and `this.connections` (plus `this.documents`) are empty — but the
   * runtime preserves the WebSocket objects themselves and any value we
   * stashed via `ws.serializeAttachment()`.
   *
   * This method is idempotent within a single wake cycle: subsequent
   * calls return the cached ConnectionInfo without rebuilding listeners.
   *
   * Returns `null` if the WebSocket has no attachment (which would only
   * happen for a connection accepted before this code shipped, or a
   * malformed handshake — in either case the caller should drop it).
   *
   * @param skipDocLoad When true, do NOT call getOrCreateDocument / load
   *   the full update history from storage. Used by the close/error path:
   *   teardown only needs the attachment metadata (documentId, userId, word
   *   counts for session finalization). Loading the document during close
   *   is pure waste — the client is already gone — and each load reads
   *   every update row, which amplified into a sustained read storm when
   *   combined with the dead-socket broadcast loop.
   */
  private async rehydrateConnection(
    ws: WebSocket,
    skipDocLoad = false
  ): Promise<ConnectionInfo | null> {
    const existing = this.connections.get(ws);
    if (existing) {
      // A presence frame (or a close/error event) may have woken the object
      // and recorded this connection without loading its document. A later
      // document frame must attach it now: before this check, every Yjs
      // update the socket sent was dropped and nothing was broadcast to it
      // until the client reconnected.
      if (!skipDocLoad && this.isDetachedAuthenticated(existing)) {
        await this.rehydrateAuthenticatedConnection(ws, existing);
      }
      return existing;
    }

    const attachment = ws.deserializeAttachment() as WSAttachment | null;
    if (!attachment?.documentId) {
      projDOLog.warn('Cannot rehydrate WebSocket: missing attachment');
      return null;
    }

    this.restoreProjectIdFromDocumentId(attachment.documentId);

    const connInfo = this.connectionInfoFromAttachment(attachment);
    this.connections.set(ws, connInfo);

    // If this connection had already authenticated before hibernation,
    // re-attach it to the document so outbound broadcasts resume.
    // Awareness state is in-memory only and is rebuilt lazily as clients
    // resend their awareness updates (every ~3s via y-protocols).
    //
    // In the close/error path we skip this: the document load reads every
    // persisted update row and is only useful when we expect the client to
    // keep exchanging messages. On close/error the client is gone, so
    // loading is pure waste + read-amplification.
    if (connInfo.authenticated && !skipDocLoad) {
      await this.rehydrateAuthenticatedConnection(ws, connInfo);
    }

    return connInfo;
  }

  private restoreProjectIdFromDocumentId(documentId: string): void {
    // Restore projectId from documentId so HTTP API logs and any future
    // logic that reads it stay accurate after a wake.
    const parts = documentId.split(':');
    if (parts.length >= 2) {
      this.projectId = `${parts[0]}:${parts[1]}`;
    }
  }

  private connectionInfoFromAttachment(
    attachment: WSAttachment,
    sharedDoc?: WSSharedDoc
  ): ConnectionInfo {
    return {
      documentId: attachment.documentId,
      userId: attachment.userId,
      username: attachment.username,
      authenticated: attachment.authenticated,
      canWrite: attachment.canWrite,
      pendingMessages: [],
      awarenessClientIds: new Set(),
      sharedDoc,
      writingSessionId: attachment.writingSessionId,
      trackedProjectId: attachment.trackedProjectId,
      trackedUserId: attachment.trackedUserId,
      trackedElementId: attachment.trackedElementId,
      trackedProjectOwner: attachment.trackedProjectOwner,
      trackedProjectSlug: attachment.trackedProjectSlug,
      trackedElementName: attachment.trackedElementName,
    };
  }

  private async rehydrateAuthenticatedConnection(
    ws: WebSocket,
    connInfo: ConnectionInfo
  ): Promise<void> {
    try {
      const sharedDoc = await this.getOrCreateDocument(connInfo.documentId);
      // Idempotent: a fresh load has already attached every socket of this
      // document (see loadDocument); a cached document has not.
      this.registerRehydratedSocket(ws, connInfo, sharedDoc);
      this.attachDetachedSockets(connInfo.documentId, sharedDoc);

      projDOLog.debug(
        `🔄 Rehydrated authenticated connection for ${connInfo.documentId} after wake`
      );
    } catch (error) {
      projDOLog.error(`Failed to rehydrate document for ${connInfo.documentId}:`, error);
    }
  }

  /**
   * Subscribe every open, authenticated socket of `documentId` that is not
   * yet listening to `sharedDoc`. Cloudflare keeps hibernated sockets open but
   * forgets their listeners, so after a wake each one must be re-attached
   * before the document changes, or it neither receives broadcasts nor has
   * its own updates applied. Idempotent: attached sockets are skipped.
   *
   * CRITICAL: skip sockets that are not OPEN. getWebSockets() returns
   * sockets in CLOSING/CLOSED states too, and re-subscribing a dead
   * socket to sharedDoc.notify() causes ws.send() to throw, which fires
   * webSocketError, which rehydrates again, which reloads the full
   * document history from storage, which broadcasts to dead sockets
   * again... a self-perpetuating loop that exhausts row-read quota.
   */
  private attachDetachedSockets(documentId: string, sharedDoc: WSSharedDoc): void {
    for (const ws of this.state.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const existing = this.connections.get(ws);
      if (existing) {
        if (existing.documentId === documentId && this.isDetachedAuthenticated(existing)) {
          this.registerRehydratedSocket(ws, existing, sharedDoc);
        }
        continue;
      }
      const attachment = ws.deserializeAttachment() as WSAttachment | null;
      if (attachment?.documentId !== documentId || !attachment.authenticated) continue;
      const connInfo = this.connectionInfoFromAttachment(attachment);
      this.connections.set(ws, connInfo);
      this.registerRehydratedSocket(ws, connInfo, sharedDoc);
    }
  }

  /**
   * An authenticated connection with no document subscription, other than one
   * whose auth handshake is still loading the document (that path registers
   * it itself, then drains its queued frames).
   */
  private isDetachedAuthenticated(connInfo: ConnectionInfo): boolean {
    return connInfo.authenticated && !connInfo.loadingDocument && !connInfo.unsubscribe;
  }

  private registerRehydratedSocket(
    ws: WebSocket,
    connInfo: ConnectionInfo,
    sharedDoc: WSSharedDoc
  ): void {
    if (connInfo.unsubscribe) return;
    connInfo.sharedDoc = sharedDoc;
    // Do NOT resend sync step 1 here: these clients already completed the
    // initial sync before hibernation. Any persisted updates were replayed
    // when the document was loaded.
    this.registerWebSocketForDocument(ws, sharedDoc, connInfo.documentId, {
      skipInitialSync: true,
    });
  }

  /**
   * Handle incoming WebSocket messages
   * Text messages: Authentication (first message must be JWT token)
   * Binary messages: Yjs sync protocol (only after auth)
   *
   * Presence frames (Y_MESSAGE_PRESENCE) are dispatched with a lightweight
   * rehydration (skipDocLoad) because they never touch the Yjs document —
   * they only update the in-memory presence registry. Loading the full
   * document history from storage on every presence frame is pure waste and
   * was a major source of rows_read amplification.
   */
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    // Sent before the client heard that its socket is closed (see
    // closeOutdatedSockets()). It keeps the change and sends it once it may sync.
    if (ws.readyState !== WebSocket.OPEN) return;

    let connInfo: ConnectionInfo | null = null;
    try {
      // Peek at binary message type before rehydrating so presence frames can
      // skip the expensive document load.
      const isPresenceFrame =
        typeof message !== 'string' && frameMessageType(message) === Y_MESSAGE_PRESENCE;

      connInfo = await this.rehydrateConnection(ws, /* skipDocLoad */ isPresenceFrame);
      if (!connInfo) {
        projDOLog.warn('Received message from unknown connection');
        try {
          // Transient (45xx): the client reconnects and re-authenticates, which
          // is the correct recovery for a connection the DO can't re-attach.
          ws.close(WS_CLOSE_SERVER_ERROR, 'Unknown connection');
        } catch {
          // already closed
        }
        return;
      }

      if (typeof message === 'string') {
        await this.handleTextMessage(ws, connInfo, message);
      } else {
        this.handleBinaryMessage(ws, connInfo, message);
      }
    } catch (error) {
      // Any rejection here (storage read, token verify, deserialize) would
      // otherwise be an unhandled rejection of this async DO handler, which
      // the workerd runtime surfaces as an empty isolate crash that takes the
      // whole DO down — the recurring intermittent Wrangler e2e failure. A
      // single bad message must never kill the DO; log and drop it.
      projDOLog.error(
        `Error handling WebSocket message for ${connInfo?.documentId ?? '<unknown>'}`,
        error
      );
      try {
        // Transient (45xx): a single bad message must not make the client give
        // up — it reconnects and resyncs.
        ws.close(WS_CLOSE_SERVER_ERROR, 'Message handling error');
      } catch {
        // already closed
      }
    }
  }

  private async handleTextMessage(
    ws: WebSocket,
    connInfo: ConnectionInfo,
    message: string
  ): Promise<void> {
    if (message === PRESENCE_KEEPALIVE_PING) {
      if (connInfo.authenticated) safeSend(ws, PRESENCE_KEEPALIVE_PONG);
      return;
    }
    if (connInfo.authenticated) {
      // Already authenticated, ignore text messages
      return;
    }
    await this.handleAuthMessage(ws, connInfo, message);
  }

  private handleBinaryMessage(ws: WebSocket, connInfo: ConnectionInfo, message: ArrayBuffer): void {
    if (!connInfo.authenticated || connInfo.loadingDocument) {
      const queuedBytes = connInfo.pendingBytes ?? 0;
      if (!preAuthQueueAccepts(connInfo.pendingMessages.length, queuedBytes, message.byteLength)) {
        projDOLog.warn(`Pre-auth queue overflow for ${connInfo.documentId}; closing`);
        connInfo.pendingMessages = [];
        connInfo.pendingBytes = 0;
        safeSend(ws, 'access-denied:queue-overflow');
        safeClose(ws, WS_CLOSE_PREAUTH_OVERFLOW, 'Authenticate before syncing');
        return;
      }
      connInfo.pendingMessages.push(message);
      connInfo.pendingBytes = queuedBytes + message.byteLength;
      return;
    }
    this.dispatchAuthenticatedFrame(ws, connInfo, message);
  }

  /**
   * Route one binary frame from an AUTHENTICATED connection to the presence
   * registry or the Yjs document, applying the read-only-viewer write gate.
   *
   * This is the single dispatch path for both live frames (arriving after
   * auth) and frames that were queued in `pendingMessages` while the auth
   * handshake was in flight. The two paths used to diverge: the queue drain
   * called `applyDocumentMessage` directly, so a viewer could queue a
   * mutation frame before authenticating and have it applied — and broadcast
   * to every peer — the moment auth completed. Any reconnect could trigger it
   * accidentally, since y-websocket starts syncing before it hears
   * `authenticated`.
   */
  private dispatchAuthenticatedFrame(
    ws: WebSocket,
    connInfo: ConnectionInfo,
    message: ArrayBuffer
  ): void {
    // Dispatch presence frames WITHOUT requiring sharedDoc. Presence frames
    // only touch the in-memory presence registry — loading the full document
    // from storage to handle them is pure waste (and was a major source of
    // rows_read amplification, since presence frames fire frequently).
    if (frameMessageType(message) === Y_MESSAGE_PRESENCE) {
      if (!connInfo.userId || connInfo.userId === PUBLIC_VIEWER_ID) return;
      // Guarded like the Yjs path below: an unhandled throw here would reject
      // the async webSocketMessage and, in the workerd runtime, surface as an
      // empty isolate crash (no JS stack) that takes the whole DO down — the
      // recurring intermittent Wrangler e2e failure. Presence is best-effort;
      // a malformed/edge frame must never kill the DO.
      try {
        this.handlePresenceFrame(ws, connInfo, message);
      } catch (error) {
        projDOLog.error('Error handling presence frame:', error);
      }
      return;
    }

    const sharedDoc = connInfo.sharedDoc;
    if (!sharedDoc) {
      // Never drop a frame silently: the client believes it was applied and
      // would keep editing a copy the server never sees. Close with a
      // transient code so it reconnects and both sides resync.
      projDOLog.warn(`No document state for ${connInfo.documentId}; closing to force a resync`);
      safeClose(ws, WS_CLOSE_SERVER_ERROR, 'Document not attached');
      return;
    }

    try {
      // Public viewers are anonymous: no awareness (cursor, name) from them.
      if (
        connInfo.userId === PUBLIC_VIEWER_ID &&
        frameMessageType(message) === Y_MESSAGE_AWARENESS
      ) {
        return;
      }
      if (!connInfo.canWrite && isYjsFrameBlockedForViewer(message)) {
        projDOLog.debug(`Blocked write frame from read-only viewer for ${connInfo.documentId}`);
        return;
      }
      this.applyDocumentMessage(sharedDoc, ws, message);
    } catch (error) {
      projDOLog.error('Error handling WebSocket message:', error);
    }
  }

  /**
   * Replay frames queued while the auth handshake and document load were in
   * flight, in arrival order, through the same gate as live frames (viewer
   * write-block, presence routing). The queue is cleared first so a frame
   * that throws cannot be replayed.
   */
  private drainPendingMessages(ws: WebSocket, connInfo: ConnectionInfo): void {
    const queued = connInfo.pendingMessages;
    connInfo.pendingMessages = [];
    connInfo.pendingBytes = 0;
    connInfo.loadingDocument = false;
    for (const data of queued) {
      this.dispatchAuthenticatedFrame(ws, connInfo, data);
    }
  }

  /**
   * Handle a Y_MESSAGE_PRESENCE binary frame. Presence frames never touch the
   * Yjs document — they only update the in-memory presence registry — so the
   * caller skips the document load (skipDocLoad) before dispatching here.
   */
  private handlePresenceFrame(ws: WebSocket, connInfo: ConnectionInfo, data: ArrayBuffer): void {
    const documentId = connInfo.documentId;
    if (!documentId || !this.isElementsDocumentId(documentId)) {
      projDOLog.debug(`Ignoring presence frame on non-elements doc ${documentId ?? '<unknown>'}`);
      return;
    }
    const projectKey = this.projectKeyForDocumentId(documentId);
    if (!projectKey) return;
    const message = new Uint8Array(data);
    const decoder = createDecoder(message);
    // Skip the outer Y_MESSAGE_PRESENCE tag that applyDocumentMessage would
    // have peeled — we read it via frameMessageType above, so advance the
    // decoder past it before handing to the presence service.
    readVarUint(decoder);
    const authUser =
      connInfo.userId && connInfo.username
        ? { id: connInfo.userId, username: connInfo.username }
        : undefined;
    this.presence.handleMessage(
      projectKey,
      ws as unknown as PresenceSocket,
      decoder,
      message,
      authUser
    );
  }

  /**
   * Build a Drizzle-D1 database handle from the DO env binding.
   * Returns null if the DB binding is unavailable (e.g. in tests without
   * a configured wrangler env). Callers should treat that as a soft
   * failure — sync must continue to work even if metadata writes don't.
   */
  private getDb(): D1DatabaseInstance | null {
    if (!this.env.DB) {
      projDOLog.warn('No D1 binding (env.DB) available in DO — auth + session tracking disabled');
      return null;
    }
    return makeD1Database(this.env.DB);
  }

  /**
   * Parse the project owner + slug out of a Yjs document id. Uses the parser
   * the Worker route and the Bun WS route share (`utils/yjs-document-id.ts`),
   * so access is always checked on the project this object was chosen for.
   */
  private parseDocumentOwner(documentId: string): { projectOwner: string; slug: string } | null {
    const parsed = parseDocumentId(documentId);
    return parsed ? { projectOwner: parsed.projectOwner, slug: parsed.slug } : null;
  }

  /**
   * Extract the trackable elementId from a documentId. Returns null for
   * project-level `elements` docs and `worldbuilding:` docs.
   */
  private parseTrackableElementId(documentId: string): string | null {
    return parseTrackableElementIdUtil(documentId);
  }

  /**
   * Best-effort: read the current word count from a live Yjs shared doc
   * by walking its `prosemirror` XmlFragment and those of its prose tabs.
   *
   * `WSSharedDoc` from `y-durableobjects` extends `Y.Doc` directly, so
   * `getXmlFragment` is available on the instance itself (no `.doc` wrapper).
   */
  private readWordCount(sharedDoc: WSSharedDoc | undefined): number {
    try {
      if (!sharedDoc) return 0;
      return countDocumentWords(sharedDoc);
    } catch {
      return 0;
    }
  }

  /**
   * The word count a writing session for this connection starts from, or
   * null when no session would be opened (read-only user, or a document id
   * that does not map to a trackable element).
   */
  private sessionStartWordCount(connInfo: ConnectionInfo): number | null {
    // Read-only sockets, public viewers included, never open a writing session.
    if (!connInfo.canWrite || !connInfo.userId || connInfo.userId === PUBLIC_VIEWER_ID) {
      return null;
    }
    if (!this.parseTrackableElementId(connInfo.documentId)) return null;
    return this.readWordCount(connInfo.sharedDoc);
  }

  /**
   * Open a writing session for this connection, starting from the baseline
   * taken by `sessionStartWordCount` (null: no session). Failures are swallowed.
   */
  private async tryStartSession(
    connInfo: ConnectionInfo,
    projectId: string,
    startWordCount: number | null
  ): Promise<void> {
    try {
      if (startWordCount === null || !connInfo.userId) return;
      const elementId = this.parseTrackableElementId(connInfo.documentId);
      if (!elementId) return;
      const db = this.getDb();
      if (!db) return;

      const id = await writingSessionService.start(db, {
        projectId,
        elementId,
        userId: connInfo.userId,
        startWordCount,
      });
      connInfo.writingSessionId = id;
      connInfo.trackedProjectId = projectId;
      connInfo.trackedUserId = connInfo.userId;
      connInfo.trackedElementId = elementId;
      const parsed = this.parseDocumentOwner(connInfo.documentId);
      connInfo.trackedProjectOwner = parsed?.projectOwner ?? null;
      connInfo.trackedProjectSlug = parsed?.slug ?? null;

      // Capture the element name now (at session start) so the activity event
      // at finalize time can show "edited <name>" even on the skipDocLoad
      // close path where sharedDoc is null. The elements doc is almost always
      // already loaded at this point (the frontend opens the elements socket
      // before individual document sockets).
      if (parsed) {
        const elementsDocId = `${parsed.projectOwner}:${parsed.slug}:elements`;
        const cachedElementsDoc = this.documents.get(elementsDocId);
        if (cachedElementsDoc) {
          try {
            const elementsDoc = await cachedElementsDoc;
            const arr = elementsDoc.getArray('elements');
            arr.forEach((value) => {
              if (
                connInfo.trackedElementName == null &&
                value &&
                typeof value === 'object' &&
                (value as Record<string, unknown>).id === elementId
              ) {
                const name = (value as Record<string, unknown>).name;
                if (typeof name === 'string') connInfo.trackedElementName = name;
              }
            });
          } catch {
            // Best-effort; name stays null.
          }
        }
      }

      projDOLog.debug(
        `Writing session started ${id} for ${connInfo.documentId} (start words: ${startWordCount})`
      );
    } catch (err) {
      projDOLog.error(`Failed to start writing session for ${connInfo.documentId}`, err);
    }
  }

  /**
   * Finalize the writing session on disconnect. Emits a `document_edit`
   * activity event when the session produced a non-zero word delta.
   */
  private async tryFinalizeSession(connInfo: ConnectionInfo): Promise<void> {
    if (!connInfo.writingSessionId) return;
    const id = connInfo.writingSessionId;
    const projectId = connInfo.trackedProjectId;
    const userId = connInfo.trackedUserId;
    const elementId = connInfo.trackedElementId;
    const projectOwner = connInfo.trackedProjectOwner;
    const projectSlug = connInfo.trackedProjectSlug;
    connInfo.writingSessionId = null; // prevent double-finalize
    try {
      const db = this.getDb();
      if (!db) return;
      const endWordCount = this.readWordCount(connInfo.sharedDoc);
      const result = await writingSessionService.finalize(db, id, endWordCount);
      projDOLog.debug(
        `Writing session finalized ${id} for ${connInfo.documentId} (end words: ${endWordCount}, delta: ${result?.wordsDelta ?? 'n/a'})`
      );
      if (result && result.wordsDelta !== 0 && projectId && userId && elementId) {
        // Use the name captured at session start (when the elements doc was
        // usually already loaded). Fall back to loading the elements doc only
        // if the name wasn't captured and the doc being closed is available
        // (i.e. not the skipDocLoad close path).
        let entityName: string | null = connInfo.trackedElementName ?? null;
        if (!entityName && projectOwner && projectSlug && connInfo.sharedDoc) {
          try {
            const elementsDoc = await this.getOrCreateDocument(
              `${projectOwner}:${projectSlug}:elements/`
            );
            const arr = elementsDoc.getArray('elements');
            arr.forEach((value) => {
              if (
                entityName === null &&
                value &&
                typeof value === 'object' &&
                (value as Record<string, unknown>).id === elementId
              ) {
                const name = (value as Record<string, unknown>).name;
                if (typeof name === 'string') entityName = name;
              }
            });
          } catch (err) {
            projDOLog.debug(
              `Failed to resolve element name for ${elementId} in ${projectOwner}/${projectSlug}: ${String(err)}`
            );
          }
        }
        await activityService.recordOrCoalesceEdit(db, {
          projectId,
          userId,
          entityId: elementId,
          entityName,
          wordsDelta: result.wordsDelta,
          endWordCount,
          durationMs: result.durationMs,
        });
      }
    } catch (err) {
      projDOLog.error(`Failed to finalize writing session ${id} for ${connInfo.documentId}`, err);
    }
  }

  /**
   * Check project access using the D1 database (full collaboration support).
   * Returns `{ canWrite, projectDbId }` or null if access was denied (response already sent).
   */
  private async checkAccessWithDb(
    db: D1DatabaseInstance,
    parsed: { projectOwner: string; slug: string },
    sessionData: SessionData,
    ws: WebSocket
  ): Promise<{ canWrite: boolean; projectDbId: string } | null> {
    const result = await resolveProjectAccess(db, parsed.projectOwner, parsed.slug, sessionData);
    if (!result.ok) {
      if (result.reason === 'project-not-found') {
        projDOLog.warn(`Project not found: ${parsed.projectOwner}/${parsed.slug}`);
        safeSend(ws, 'access-denied:project-not-found');
        safeClose(ws, WS_CLOSE_PROJECT_NOT_FOUND, 'Project not found');
      } else {
        projDOLog.warn(
          `User ${sessionData.username} attempted to access project ${parsed.projectOwner}/${parsed.slug}`
        );
        safeSend(ws, 'access-denied:forbidden');
        safeClose(ws, WS_CLOSE_FORBIDDEN, 'Access denied');
      }
      return null;
    }

    const { canWrite, projectDbId, role } = result.access;
    // With a D1 binding the resolved projectDbId is always present (the
    // owner shortcut and the collaborator lookup both carry the project id).
    projDOLog.info(
      `Collaborator ${sessionData.username} (${role}, canWrite: ${canWrite}) accessing ${parsed.projectOwner}/${parsed.slug}`
    );
    return { canWrite, projectDbId: projectDbId as string };
  }

  /** A member's access, or a public viewer's read-only access to a public project. */
  private resolveSocketAccess(
    db: D1DatabaseInstance,
    parsed: { projectOwner: string; slug: string },
    sessionData: SessionData | null,
    ws: WebSocket
  ): ReturnType<YjsProject['checkAccessWithDb']> {
    return sessionData
      ? this.checkAccessWithDb(db, parsed, sessionData, ws)
      : this.resolvePublicViewerAccess(db, parsed, ws);
  }

  private async resolvePublicViewerAccess(
    db: D1DatabaseInstance,
    parsed: { projectOwner: string; slug: string },
    ws: WebSocket
  ): Promise<{ canWrite: false; projectDbId: string } | null> {
    const project = await projectService.findByUsernameAndSlug(
      db,
      parsed.projectOwner,
      parsed.slug
    );
    if (!project) {
      safeSend(ws, 'access-denied:project-not-found');
      safeClose(ws, WS_CLOSE_PROJECT_NOT_FOUND, 'Project not found');
      return null;
    }
    if (!project.isPublic) {
      safeSend(ws, 'access-denied:forbidden');
      safeClose(ws, WS_CLOSE_FORBIDDEN, 'Access denied');
      return null;
    }
    return { canWrite: false, projectDbId: project.id };
  }

  /**
   * Verify the JWT token from a connection's first text message and, if
   * valid, transition the connection to authenticated and start Yjs sync.
   *
   * Extracted from webSocketMessage to keep cognitive complexity in check.
   */
  /**
   * The session a socket's auth message names: `null` for `public-view`,
   * which asks for read-only access to a public project and carries no
   * account. Closes the socket and returns `undefined` for an invalid token.
   */
  private async resolveSocketSession(
    ws: WebSocket,
    connInfo: ConnectionInfo,
    token: string
  ): Promise<SessionData | null | undefined> {
    if (token === PUBLIC_VIEW_TOKEN) return null;
    const sessionData = await this.verifyToken(token);
    if (!sessionData) {
      projDOLog.error(`Invalid auth token for ${connInfo.documentId}`);
      safeSend(ws, 'access-denied:invalid-token');
      safeClose(ws, WS_CLOSE_INVALID_TOKEN, 'Invalid token');
      return undefined;
    }
    return sessionData;
  }

  /**
   * Sharing may have been turned off while a public viewer's socket was
   * connecting, after the revoke pass that closes public sockets ran. Closes
   * a public viewer's socket and returns true when the project is no longer
   * public. Members' sockets are left alone. For a project that hides its
   * comments, this also removes comment text from the document before the
   * viewer is sent any of it.
   */
  private async closeIfNoLongerPublic(
    ws: WebSocket,
    db: D1DatabaseInstance,
    projectDbId: string,
    isPublicViewer: boolean,
    sharedDoc: WSSharedDoc
  ): Promise<boolean> {
    if (!isPublicViewer) return false;
    const project = await projectService.findById(db, projectDbId);
    if (project?.isPublic) {
      if (!project.publicComments) clearCommentMarkText(sharedDoc);
      return false;
    }
    safeSend(ws, 'access-denied:forbidden');
    safeClose(ws, WS_CLOSE_FORBIDDEN, 'Public sharing disabled');
    return true;
  }

  /**
   * Rate-limits reconnections per document and account (server-side DoS
   * immunity). Runs AFTER auth so callers without access can't use up
   * anybody's budget; public viewers have one of their own. A single
   * old/buggy/malicious client can otherwise reconnect every ~100ms, each
   * reconnect re-loading the full document from storage + re-running queries.
   * Closes the socket and returns true when the budget is used up.
   */
  private closeIfOpenedTooOften(
    ws: WebSocket,
    documentId: string,
    userId: string,
    isPublicViewer: boolean
  ): boolean {
    const rateLimit = checkWsRateLimit(
      this.wsRateBudgets,
      `${documentId}|${userId}`,
      Date.now(),
      isPublicViewer ? PUBLIC_WS_LIMIT : ACCOUNT_WS_LIMIT
    );
    if (rateLimit.allowed) return false;
    projDOLog.warn(
      `Rate-limited WS reconnect for ${documentId} (${rateLimit.retryAfterMs}ms cooldown remaining)`
    );
    safeSend(ws, 'access-denied:rate-limited');
    safeClose(ws, WS_CLOSE_RATE_LIMITED, 'access-denied:rate-limited');
    return true;
  }

  private async handleAuthMessage(
    ws: WebSocket,
    connInfo: ConnectionInfo,
    token: string
  ): Promise<void> {
    try {
      const sessionData = await this.resolveSocketSession(ws, connInfo, token);
      if (sessionData === undefined) return;
      const isPublicViewer = sessionData === null;

      // Validate project access with a collaboration lookup so collaborators
      // (editor/commenter/viewer) can sync via the Cloudflare Durable Object
      // runtime. Mirrors routes/yjs.routes.ts (Bun reference impl). The id
      // was checked when the socket was accepted; check again before use.
      const parsed = this.parseDocumentOwner(connInfo.documentId);
      if (!parsed) {
        projDOLog.error(`Invalid documentId format: ${connInfo.documentId}`);
        safeSend(ws, 'access-denied:invalid-document');
        safeClose(ws, WS_CLOSE_INVALID_DOCUMENT, 'Invalid document ID');
        return;
      }

      const db = this.getDb();
      if (!db) {
        safeSend(ws, 'access-denied:forbidden');
        safeClose(ws, WS_CLOSE_FORBIDDEN, 'Access denied');
        return;
      }
      const accessResult = await this.resolveSocketAccess(db, parsed, sessionData, ws);
      if (!accessResult) return;
      const { canWrite, projectDbId } = accessResult;

      // A rename is copying this project's rows: any edit made now would be
      // left behind. `error` makes the client retry later.
      if (await this.isRenameLocked()) {
        safeSend(ws, 'access-denied:error');
        safeClose(ws, WS_CLOSE_SERVER_ERROR, 'Project is being renamed');
        return;
      }

      // Authentication successful! Frames keep queueing until the document
      // is loaded and drained below (see `loadingDocument`).
      connInfo.authenticated = true;
      connInfo.loadingDocument = true;
      const identity = socketIdentity(sessionData);
      connInfo.userId = identity.userId;
      connInfo.username = identity.username;
      connInfo.canWrite = canWrite;

      // Persist the new authenticated state (including canWrite) so a
      // hibernation wake will re-attach this socket without a new DB lookup.
      // Kept for the periodic session re-check (see alarm()).
      const sessionCheck = {
        iat: sessionData?.iat,
        exp: sessionData?.exp,
        checkedAt: Date.now(),
      };
      const attachment: WSAttachment = {
        documentId: connInfo.documentId,
        authenticated: true,
        protocol: PROTOCOL_VERSION,
        userId: connInfo.userId,
        username: connInfo.username,
        canWrite,
        ...sessionCheck,
      };
      ws.serializeAttachment(attachment);
      if (!isPublicViewer) {
        await this.scheduleAlarmBy(sessionCheck.checkedAt + SESSION_RECHECK_MS);
      }

      projDOLog.debug(
        `WS authenticated for ${connInfo.documentId} (user: ${identity.label}, canWrite: ${canWrite})`
      );

      // Send success message
      if (!safeSend(ws, 'authenticated')) {
        // Socket closed while we were authenticating. Abort — no document
        // setup or session-start work for a dead connection. There is nothing
        // to close (the client is already gone) so we just bail.
        return;
      }

      if (this.closeIfOpenedTooOften(ws, connInfo.documentId, identity.userId, isPublicViewer)) {
        return;
      }

      // Now set up Yjs connection
      const sharedDoc = await this.getOrCreateDocument(connInfo.documentId);
      connInfo.sharedDoc = sharedDoc;
      if (await this.closeIfNoLongerPublic(ws, db, projectDbId, isPublicViewer, sharedDoc)) return;

      // The client may have disconnected while we awaited document setup.
      // Re-check the socket before doing any further (possibly side-effecting)
      // work — registering the connection or opening a writing session for a
      // dead socket would be wasted work and could leave a stale entry.
      if (ws.readyState !== WebSocket.OPEN) {
        projDOLog.debug(
          `WS closed before sync setup for ${connInfo.documentId}; skipping registration`
        );
        return;
      }

      this.registerWebSocketForDocument(ws, sharedDoc, connInfo.documentId);

      // If this is the elements doc, attach the snapshot-diff observer so
      // element creates/renames/deletes are recorded as activity events.
      if (db && projectDbId && isElementsDoc(connInfo.documentId)) {
        this.watchElementsDocDO(sharedDoc, connInfo.documentId, projectDbId, db);
      }

      // The writing session's baseline is taken before the queued frames are
      // applied, so edits sent during auth count towards this session.
      const startWordCount = this.sessionStartWordCount(connInfo);

      // Process binary messages that arrived during auth and the document
      // load (including any sent after the client saw `authenticated`). This
      // runs before the writing-session database call below: frames arriving
      // during that await go straight to the document instead of filling the
      // bounded queue.
      this.drainPendingMessages(ws, connInfo);

      // Open a writing session for this connection (best-effort).
      if (projectDbId) {
        await this.tryStartSession(connInfo, projectDbId, startWordCount);
      }

      // Re-serialize the attachment now that tryStartSession may have populated
      // writing-session fields (writingSessionId, tracked*, trackedElementName).
      // Without this re-serialization the fields would be lost on hibernation
      // and tryFinalizeSession couldn't emit a document_edit event with the
      // correct element name after a wake.
      ws.serializeAttachment({
        documentId: connInfo.documentId,
        authenticated: true,
        protocol: PROTOCOL_VERSION,
        userId: connInfo.userId,
        username: connInfo.username,
        canWrite,
        ...sessionCheck,
        writingSessionId: connInfo.writingSessionId,
        trackedProjectId: connInfo.trackedProjectId,
        trackedUserId: connInfo.trackedUserId,
        trackedElementId: connInfo.trackedElementId,
        trackedProjectOwner: connInfo.trackedProjectOwner,
        trackedProjectSlug: connInfo.trackedProjectSlug,
        trackedElementName: connInfo.trackedElementName,
      } satisfies WSAttachment);

      projDOLog.debug(
        `Yjs sync started for ${connInfo.documentId} (${this.documents.size} docs in DO)`
      );
    } catch (error) {
      projDOLog.error(`Auth error for ${connInfo.documentId}:`, error);
      safeSend(ws, 'access-denied:error');
      safeClose(ws, WS_CLOSE_SERVER_ERROR, 'Authentication error');
    } finally {
      // Every path that returns before the drain (socket gone, rate-limited,
      // error) leaves a connection that will never sync: release its queue.
      if (connInfo.loadingDocument) {
        connInfo.loadingDocument = false;
        connInfo.pendingMessages = [];
        connInfo.pendingBytes = 0;
      }
    }
  }

  /**
   * Project key (`username:slug`) used to scope presence broadcasts: the
   * first two segments of the id, read with the parser the Bun route uses
   * (`utils/yjs-document-id.ts`) so both runtimes agree on grouping.
   */
  private projectKeyForDocumentId(documentId: string): string | null {
    const parsed = parseDocumentId(documentId);
    return parsed ? documentProjectKey(parsed) : null;
  }

  /**
   * Presence multiplexes onto the elements WS ONLY. See `yjs.routes.ts` for
   * the full rationale — duplicated here so the CF runtime enforces the same
   * invariant a buggy/forked client could otherwise violate to inflate the
   * registry with N sessions per user.
   */
  private isElementsDocumentId(documentId: string): boolean {
    return parseDocumentId(documentId)?.isElements ?? false;
  }

  /**
   * Dispatch a client frame to the shared document.
   *
   * Awareness messages are applied here with `origin = ws` so disconnect
   * cleanup can evict that socket's awareness states (y-durableobjects 1.x
   * applied them with `origin = null`).
   *
   * A message outside the limits in `utils/yjs-message-limits.ts` is dropped
   * before anything is applied, as on Bun (`YjsService.handleMessage`).
   */
  private applyDocumentMessage(sharedDoc: WSSharedDoc, ws: WebSocket, data: ArrayBuffer): void {
    const message = new Uint8Array(data);
    if (!isYjsMessageWithinLimits(message)) {
      projDOLog.warn(
        `Dropped a message that does not decode or nests values more than ${MAX_YJS_JSON_DEPTH} levels deep`
      );
      return;
    }
    const decoder = createDecoder(message);
    const messageType = readVarUint(decoder);

    if (messageType === Y_MESSAGE_AWARENESS) {
      applyAwarenessUpdate(sharedDoc.awareness, readVarUint8Array(decoder), ws);
      return;
    }

    // Y_MESSAGE_PRESENCE is handled earlier in handleBinaryMessage (before
    // the sharedDoc guard) so presence frames never trigger a document load.

    // `ws` is the origin: the sync step 2 that answers a step 1 goes to this
    // socket only, and an update reaches every socket but this one (it
    // already has it). Without an origin, every client on the document got a
    // copy of each step 2, which is a full document for a fresh client.
    sharedDoc.update(message, ws);
  }

  /**
   * Handle WebSocket close
   */
  async webSocketClose(ws: WebSocket) {
    try {
      // Rehydrate so the cleanup path can find the connection even if the
      // DO hibernated between the upgrade and the close event.
      //
      // skipDocLoad: the client is already gone. Loading the full update
      // history from storage here is pure waste and was a major contributor
      // to the sustained row-read storm — every close event re-read every
      // update row for the document, only to throw the doc away moments
      // later during cleanup.
      await this.rehydrateConnection(ws, /* skipDocLoad */ true);

      // Finalize the writing session BEFORE cleanup so we read the final word
      // count while the doc is still in connInfo. Fire-and-forget. `void`
      // must be paired with `.catch` — tryFinalizeSession guards its DB work
      // internally, but a rejection outside that try would otherwise be an
      // unhandled rejection that crashes the whole DO isolate in workerd
      // (empty `[WebServer] ERROR`), the recurring intermittent Wrangler e2e
      // failure. Log and swallow.
      const connInfo = this.connections.get(ws);
      if (connInfo) {
        void this.tryFinalizeSession(connInfo).catch((err) => {
          projDOLog.error(`tryFinalizeSession failed for ${connInfo.documentId}`, err);
        });
      }

      this.cleanupConnection(ws);

      // Write what the document's batch collected rather than holding it
      // for the rest of the window: the edits of a client that has left
      // can't be sent again if the object restarts.
      if (connInfo) await this.writeBatches.get(connInfo.documentId)?.flush();

      // Close WebSocket from server side
      try {
        ws.close(1000, 'Server acknowledged close');
      } catch {
        // Already closed
      }

      const allSockets = this.state.getWebSockets();
      if (allSockets.length === 0) {
        projDOLog.debug(`No connections for project ${this.projectId} - can hibernate`);
      }
    } catch (error) {
      // A rejection here (e.g. rehydrateConnection storage read) would
      // otherwise crash the whole DO isolate in workerd with an empty error.
      projDOLog.error(`Error in webSocketClose for ${this.projectId}`, error);
      try {
        this.cleanupConnection(ws);
      } catch {
        // already cleaned up
      }
    }
  }

  /**
   * Handle WebSocket errors
   */
  async webSocketError(ws: WebSocket) {
    try {
      projDOLog.error(`WebSocket error for project ${this.projectId}`);
      // skipDocLoad: same rationale as webSocketClose — the client is gone
      // (or about to be), loading the doc only amplifies storage reads.
      await this.rehydrateConnection(ws, /* skipDocLoad */ true);
      const connInfo = this.connections.get(ws);
      if (connInfo) {
        projDOLog.error(`Error was for document: ${connInfo.documentId}`);
        void this.tryFinalizeSession(connInfo).catch((err) => {
          projDOLog.error(`tryFinalizeSession failed for ${connInfo.documentId}`, err);
        });
      }
      this.cleanupConnection(ws);
    } catch (error) {
      projDOLog.error(`Error in webSocketError for ${this.projectId}`, error);
      try {
        this.cleanupConnection(ws);
      } catch {
        // already cleaned up
      }
    }
  }

  /**
   * Shared teardown used by both close and error paths: unsubscribes from
   * document updates, removes awareness states controlled by this socket so
   * remote peers drop the ghost user, and purges our tracking map.
   */
  private cleanupConnection(ws: WebSocket): void {
    // Always evict from presence — safe no-op if the socket never sent Hello.
    // Done unconditionally (before the connInfo guard) so presence is cleaned
    // even on sockets we failed to fully register (e.g. auth aborted).
    this.presence.removeSocket(ws as unknown as PresenceSocket);

    const connInfo = this.connections.get(ws);
    if (!connInfo) return;

    connInfo.unsubscribe?.();

    if (connInfo.sharedDoc) {
      if (connInfo.awarenessListener) {
        connInfo.sharedDoc.awareness.off('update', connInfo.awarenessListener);
      }
      if (connInfo.awarenessClientIds.size > 0) {
        removeAwarenessStates(
          connInfo.sharedDoc.awareness,
          Array.from(connInfo.awarenessClientIds),
          null
        );
      }
    }

    this.connections.delete(ws);
  }
}
