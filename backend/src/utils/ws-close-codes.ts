/**
 * WebSocket close codes for the Yjs document sockets, following the
 * y-websocket 3.1 convention for the RFC 6455 private-use range (4000-4999):
 *
 * - 4400-4499: PERMANENT. The server made a deliberate decision that
 *   reconnecting cannot fix (bad token, no access, missing project/document).
 *   y-websocket's default `shouldReconnect` treats this band as terminal: the
 *   provider stops its internal reconnect loop and emits `closed`.
 * - 4500-4599: TRANSIENT. The matching "try again later" band (server-side
 *   failures, rate limiting). y-websocket keeps reconnecting with backoff.
 *
 * The trailing digits are an HTTP mnemonic only (4401 ~ 401, 4529 ~ 429); the
 * band is what carries the semantics.
 *
 * Every denial close is still preceded by an `access-denied:<reason>` TEXT
 * frame (the primary signal the frontend reacts to); the close code is the
 * backstop that also stops y-websocket's internal reconnect loop if the text
 * frame is ever lost. The frontend maps these codes back to denial reasons in
 * `frontend/src/app/services/sync/access-denial.ts` — keep the two in sync.
 */

/** Permanent: the JWT was missing/invalid/expired. Re-authenticating with a new token is required. */
export const WS_CLOSE_INVALID_TOKEN = 4401;
/** Permanent: the documentId is not parseable. Retrying with the same ID can never succeed. */
export const WS_CLOSE_INVALID_DOCUMENT = 4400;
/** Permanent: the project does not exist (deleted or never existed). */
export const WS_CLOSE_PROJECT_NOT_FOUND = 4404;
/** Permanent: the user has no access to this project. */
export const WS_CLOSE_FORBIDDEN = 4403;
/**
 * Permanent: the client's sync protocol or app version is not one this server
 * syncs with (`utils/sync-client-gate.ts`). Only a different build can fix it.
 */
export const WS_CLOSE_VERSION_MISMATCH = 4426;
/** Transient: a server-side failure (DO load error, storage error). Self-heals; retry later. */
export const WS_CLOSE_SERVER_ERROR = 4500;
/** Transient: reconnect rate limit hit. The client must honour the cooldown. */
export const WS_CLOSE_RATE_LIMITED = 4529;
/** Transient: no auth token arrived within the pre-auth window. Reconnect and authenticate promptly. */
export const WS_CLOSE_AUTH_TIMEOUT = 4508;
/** Transient: too many / too large frames queued before authentication. Reconnect and authenticate first. */
export const WS_CLOSE_PREAUTH_OVERFLOW = 4513;
/**
 * Transient: the user's role on this project changed while connected. The
 * client reconnects and re-authenticates, picking up the new access level.
 */
export const WS_CLOSE_ACCESS_CHANGED = 4530;
/**
 * Transient: the server was updated to another sync protocol while the socket
 * was open. The client reconnects, and is told why it can't sync any more
 * (`utils/sync-client-gate.ts`).
 */
export const WS_CLOSE_SERVER_UPDATED = 4526;
