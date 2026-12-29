/**
 * MCP OAuth 2.1 Service
 *
 * Implements OAuth 2.1 authorization for MCP clients with:
 * - Dynamic Client Registration (RFC 7591)
 * - PKCE (RFC 7636) - mandatory
 * - JWT access tokens with permission snapshots
 * - Refresh token rotation
 *
 * This service handles all OAuth operations and integrates with the
 * project collaborators system for permission management.
 */

import { eq, and, not, isNull, or, lt, gt, inArray, notInArray, isNotNull, sql } from 'drizzle-orm';
import { sign, verify } from 'hono/jwt';
import type { DatabaseInstance } from '../types/context';
import type { D1DatabaseInstance } from '../db/d1';
import {
  mcpOAuthClients,
  type McpOAuthClient,
  type InsertMcpOAuthClient,
  type PublicOAuthClient,
} from '../db/schema/mcp-oauth-clients';
import {
  mcpOAuthSessions,
  type InsertMcpOAuthSession,
  type McpOAuthSession,
  type PublicOAuthSession,
} from '../db/schema/mcp-oauth-sessions';
import {
  mcpOAuthCodes,
  type InsertMcpOAuthCode,
  type OAuthCodeGrant,
} from '../db/schema/mcp-oauth-codes';
import {
  projectCollaborators,
  roleToMcpPermissions,
  type CollaboratorRole,
} from '../db/schema/project-collaborators';
import { projects } from '../db/schema/projects';
import { users } from '../db/schema/users';
import { logger } from './logger.service';
import { projectService } from './project.service';
import { signingSecret } from '../config/signing-secret';
import { generateSecureRandom, hashString, verifyPkce } from '../utils/oauth-crypto';
import { isSessionRevoked as predatesSessionWatermark } from '../utils/session-validity';
import {
  OAuthError,
  type ClientRegistrationResult,
  type CloudflareEnv,
  type McpAccessTokenPayload,
  type TokenResult,
  type ValidatedAuthRequest,
} from './mcp-oauth.types';
import { forEachSequential } from '@inkweld/async';
import { isAllowedRedirectUri } from '../utils/oauth-redirect-uri';

const oauthLog = logger.child('OAuth');

// Token configuration
const ACCESS_TOKEN_TTL = 60 * 60; // 1 hour in seconds
const REFRESH_TOKEN_TTL = 30 * 24 * 60 * 60; // 30 days in seconds
const AUTH_CODE_TTL = 5 * 60 * 1000; // 5 minutes in milliseconds
const PREV_TOKEN_GRACE_PERIOD = 60 * 1000; // 1 minute grace period for token rotation
/** Default ceiling on dynamically registered clients; override with MCP_MAX_DYNAMIC_CLIENTS. */
const DEFAULT_MAX_DYNAMIC_CLIENTS = 500;
/** A dynamic client with no session after this long is considered abandoned. */
const UNUSED_DYNAMIC_CLIENT_TTL_MS = 24 * 60 * 60 * 1000;

/** Read the cap at call time, so the environment the server runs with applies. */
function maxDynamicClients(): number {
  const raw = typeof process !== 'undefined' ? process.env['MCP_MAX_DYNAMIC_CLIENTS'] : undefined;
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_DYNAMIC_CLIENTS;
}

/**
 * Whether an account lets a session or authorization code created at
 * `createdAtMs` act for it. These outlive a login and pass through none of the
 * login checks, so they answer here to the same things: the account can still
 * sign in, and has not ended its sessions since (users.sessionsValidFrom).
 */
function accountAllows(
  user: { enabled: boolean; approved: boolean; sessionsValidFrom: number },
  createdAtMs: number
): boolean {
  return (
    user.enabled &&
    user.approved &&
    !predatesSessionWatermark(user, { iat: Math.floor(createdAtMs / 1000) })
  );
}

/**
 * MCP OAuth Service
 */
class McpOAuthService {
  /**
   * Get JWT signing secret from Cloudflare env bindings or config
   *
   * On Cloudflare Workers, secrets are only available via c.env bindings,
   * not process.env. The env parameter must be passed from route handlers.
   * Throws SigningSecretError when there is no usable key (see signingSecret).
   *
   * @param env - Optional Cloudflare env bindings (required on Workers)
   */
  private getSecret(env?: CloudflareEnv): string {
    return signingSecret(env);
  }

  // Note: issuer URL is passed as parameter from route handlers
  // to support Cloudflare Workers where process.env doesn't work

  // ============================================
  // Client Management (DCR)
  // ============================================

  /**
   * Registration is anonymous (RFC 7591), so an unauthenticated caller could
   * insert client rows without limit. Keep the table bounded: when the cap is
   * reached, first drop dynamic clients that never obtained a session and are
   * older than a day (abandoned registrations), then refuse if still full.
   */
  private async enforceDynamicClientCap(db: DatabaseInstance): Promise<void> {
    const cap = maxDynamicClients();
    let total = await db.$count(mcpOAuthClients, eq(mcpOAuthClients.isDynamic, true));
    if (total < cap) return;

    const cutoff = Date.now() - UNUSED_DYNAMIC_CLIENT_TTL_MS;
    // Field-select needs the concrete Drizzle type; the union hides the overload.
    const usedClientIds = (db as D1DatabaseInstance)
      .select({ clientId: mcpOAuthSessions.clientId })
      .from(mcpOAuthSessions);
    const pruned = await db
      .delete(mcpOAuthClients)
      .where(
        and(
          eq(mcpOAuthClients.isDynamic, true),
          lt(mcpOAuthClients.createdAt, cutoff),
          notInArray(mcpOAuthClients.id, usedClientIds)
        )
      )
      .returning();
    if (pruned.length > 0) {
      oauthLog.info(`Pruned ${pruned.length} unused dynamic OAuth clients`);
    }

    total = await db.$count(mcpOAuthClients, eq(mcpOAuthClients.isDynamic, true));
    if (total >= cap) {
      throw new OAuthError(
        'temporarily_unavailable',
        'Too many registered clients; try again later',
        503
      );
    }
  }

  /**
   * Register a new OAuth client (Dynamic Client Registration)
   */
  async registerClient(
    db: DatabaseInstance,
    data: {
      clientName: string;
      redirectUris: string[];
      clientUri?: string;
      logoUri?: string;
      contactEmail?: string;
      policyUri?: string;
      tosUri?: string;
      clientType?: 'public' | 'confidential';
      /** The method the client asked for; the token endpoint takes either. */
      tokenEndpointAuthMethod?: ClientRegistrationResult['tokenEndpointAuthMethod'];
    }
  ): Promise<ClientRegistrationResult> {
    await this.enforceDynamicClientCap(db);

    const clientId = crypto.randomUUID();
    const isConfidential = data.clientType === 'confidential';

    let clientSecretHash: string | null = null;
    let clientSecretPrefix: string | null = null;
    let clientSecret: string | undefined;

    if (isConfidential) {
      clientSecret = `iw_cs_${generateSecureRandom(32)}`;
      clientSecretHash = await hashString(clientSecret);
      clientSecretPrefix = clientSecret.substring(0, 10);
    }

    const clientData: InsertMcpOAuthClient = {
      id: clientId,
      clientName: data.clientName,
      redirectUris: JSON.stringify(data.redirectUris),
      clientUri: data.clientUri ?? null,
      logoUri: data.logoUri ?? null,
      contactEmail: data.contactEmail ?? null,
      policyUri: data.policyUri ?? null,
      tosUri: data.tosUri ?? null,
      clientType: data.clientType ?? 'public',
      clientSecretHash,
      clientSecretPrefix,
      isDynamic: true,
      createdAt: Date.now(),
    };

    await db.insert(mcpOAuthClients).values(clientData);

    oauthLog.info(`Registered OAuth client: ${data.clientName} (${clientId})`);

    // Build response - only include optional URI fields if they were provided
    // Returning null/empty strings can cause Claude's Zod validation to fail
    const result: ClientRegistrationResult = {
      clientId,
      clientSecret,
      clientSecretExpiresAt: 0, // Never expires
      clientName: data.clientName,
      redirectUris: data.redirectUris,
      tokenEndpointAuthMethod: isConfidential
        ? (data.tokenEndpointAuthMethod ?? 'client_secret_basic')
        : 'none',
    };

    // Only include URIs if they were actually provided (not empty/null)
    if (data.clientUri) result.clientUri = data.clientUri;
    if (data.logoUri) result.logoUri = data.logoUri;
    if (data.policyUri) result.policyUri = data.policyUri;
    if (data.tosUri) result.tosUri = data.tosUri;

    return result;
  }

  /**
   * Look up a client by ID
   */
  async lookupClient(db: DatabaseInstance, clientId: string): Promise<McpOAuthClient | null> {
    const [client] = await db
      .select()
      .from(mcpOAuthClients)
      .where(eq(mcpOAuthClients.id, clientId))
      .limit(1);

    return client ?? null;
  }

  /**
   * Get public client info (safe for consent UI)
   */
  async getPublicClient(db: DatabaseInstance, clientId: string): Promise<PublicOAuthClient | null> {
    const client = await this.lookupClient(db, clientId);
    if (!client) return null;

    return {
      id: client.id,
      clientName: client.clientName,
      clientUri: client.clientUri,
      logoUri: client.logoUri,
    };
  }

  /**
   * Validate client secret (for confidential clients)
   */
  async validateClientSecret(
    db: DatabaseInstance,
    clientId: string,
    clientSecret: string
  ): Promise<boolean> {
    const client = await this.lookupClient(db, clientId);
    if (client?.clientType !== 'confidential' || !client?.clientSecretHash) {
      return false;
    }

    const secretHash = await hashString(clientSecret);
    return secretHash === client.clientSecretHash;
  }

  /**
   * Delete a client
   */
  async deleteClient(db: DatabaseInstance, clientId: string): Promise<void> {
    await db.delete(mcpOAuthClients).where(eq(mcpOAuthClients.id, clientId));
    oauthLog.info(`Deleted OAuth client: ${clientId}`);
  }

  // ============================================
  // Authorization Flow
  // ============================================

  /**
   * Parse and validate an authorization request
   */
  async parseAuthorizationRequest(
    db: DatabaseInstance,
    params: Record<string, string | undefined>
  ): Promise<ValidatedAuthRequest> {
    const {
      client_id,
      redirect_uri,
      response_type,
      scope,
      state,
      code_challenge,
      code_challenge_method,
    } = params;

    // Validate required parameters
    if (!client_id) {
      throw new OAuthError('invalid_request', 'client_id is required');
    }
    if (!redirect_uri) {
      throw new OAuthError('invalid_request', 'redirect_uri is required');
    }
    if (response_type !== 'code') {
      throw new OAuthError('unsupported_response_type', 'Only response_type=code is supported');
    }
    if (!code_challenge) {
      throw new OAuthError('invalid_request', 'code_challenge is required (PKCE mandatory)');
    }
    if (code_challenge_method !== 'S256') {
      throw new OAuthError('invalid_request', 'code_challenge_method must be S256');
    }

    // Look up client
    const client = await this.lookupClient(db, client_id);
    if (!client) {
      throw new OAuthError('invalid_client', 'Client not found');
    }

    // Validate redirect URI
    const allowedUris: string[] = JSON.parse(client.redirectUris);
    if (!allowedUris.includes(redirect_uri)) {
      throw new OAuthError('invalid_request', 'redirect_uri not registered for this client');
    }
    // Clients registered before the scheme rule was enforced may still hold
    // a URI the consent page must never navigate to.
    if (!isAllowedRedirectUri(redirect_uri)) {
      throw new OAuthError('invalid_request', 'redirect_uri is not an allowed redirect URI');
    }

    return {
      clientId: client_id,
      redirectUri: redirect_uri,
      responseType: response_type,
      scope: scope ?? undefined,
      state: state ?? undefined,
      codeChallenge: code_challenge,
      codeChallengeMethod: code_challenge_method,
      client,
    };
  }

  /**
   * Create an authorization code after user consent
   */
  async createAuthorizationCode(
    db: DatabaseInstance,
    data: {
      userId: string;
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      codeChallengeMethod: string;
      grants: OAuthCodeGrant[];
      scope?: string;
      state?: string;
      accessAllProjects?: boolean;
      defaultRole?: CollaboratorRole;
    }
  ): Promise<string> {
    // Generate authorization code
    const code = generateSecureRandom(48);
    const codeHash = await hashString(code);

    const now = Date.now();
    const codeData: InsertMcpOAuthCode = {
      codeHash,
      userId: data.userId,
      clientId: data.clientId,
      codeChallenge: data.codeChallenge,
      codeChallengeMethod: data.codeChallengeMethod,
      redirectUri: data.redirectUri,
      grants: JSON.stringify(data.grants),
      scope: data.scope ?? null,
      state: data.state ?? null,
      accessAllProjects: data.accessAllProjects ?? false,
      defaultRole: data.defaultRole ?? null,
      createdAt: now,
      expiresAt: now + AUTH_CODE_TTL,
    };

    await db.insert(mcpOAuthCodes).values(codeData);

    oauthLog.info(`Created authorization code for user ${data.userId}, client ${data.clientId}`);

    return code;
  }

  /**
   * Exchange authorization code for tokens
   *
   * @param db - Database instance
   * @param data - The exchange data
   * @param env - Optional Cloudflare env bindings (required on Workers)
   */
  async exchangeAuthorizationCode(
    db: DatabaseInstance,
    data: {
      code: string;
      codeVerifier: string;
      clientId: string;
      clientSecret?: string;
      redirectUri: string;
      issuer: string;
      clientIp?: string;
      userAgent?: string;
    },
    env?: CloudflareEnv
  ): Promise<TokenResult> {
    const codeHash = await hashString(data.code);

    // Look up code
    const [authCode] = await db
      .select()
      .from(mcpOAuthCodes)
      .where(eq(mcpOAuthCodes.codeHash, codeHash))
      .limit(1);

    if (!authCode) {
      throw new OAuthError('invalid_grant', 'Authorization code not found');
    }

    // Check if already used
    if (authCode.usedAt) {
      throw new OAuthError('invalid_grant', 'Authorization code already used');
    }

    // Check if expired
    if (Date.now() > authCode.expiresAt) {
      throw new OAuthError('invalid_grant', 'Authorization code expired');
    }

    // Verify PKCE first - this is the primary security mechanism for public clients
    const pkceValid = await verifyPkce(data.codeVerifier, authCode.codeChallenge);
    if (!pkceValid) {
      throw new OAuthError('invalid_grant', 'PKCE verification failed');
    }

    // Validate redirect URI (must match exactly)
    if (authCode.redirectUri !== data.redirectUri) {
      throw new OAuthError('invalid_grant', 'Redirect URI mismatch');
    }

    // Client ID must match exactly (RFC 6749 §4.1.3)
    if (authCode.clientId !== data.clientId) {
      throw new OAuthError('invalid_grant', 'Client ID mismatch');
    }

    // Validate client_secret for confidential clients
    const client = await this.lookupClient(db, data.clientId);
    if (!client) {
      throw new OAuthError('invalid_client', 'Client not found');
    }
    if (client.clientType === 'confidential') {
      if (!data.clientSecret) {
        throw new OAuthError(
          'invalid_client',
          'client_secret is required for confidential clients'
        );
      }
      const secretValid = await this.validateClientSecret(db, data.clientId, data.clientSecret);
      if (!secretValid) {
        throw new OAuthError('invalid_client', 'Invalid client_secret');
      }
    }

    // Mark code as used
    await db
      .update(mcpOAuthCodes)
      .set({ usedAt: Date.now() })
      .where(eq(mcpOAuthCodes.id, authCode.id));

    // Parse grants
    const grants: OAuthCodeGrant[] = JSON.parse(authCode.grants);

    // Get user info
    const [user] = await db.select().from(users).where(eq(users.id, authCode.userId)).limit(1);

    if (!user?.username) {
      throw new OAuthError('server_error', 'User not found');
    }

    // The account can have changed in the minutes since the user gave consent.
    if (!accountAllows(user, authCode.createdAt)) {
      throw new OAuthError('invalid_grant', 'Authorization code has been revoked');
    }

    // Create session and collaborator entries
    const session = await this.createSession(
      db,
      {
        userId: authCode.userId,
        clientId: authCode.clientId,
        grants,
        issuer: data.issuer,
        clientIp: data.clientIp,
        userAgent: data.userAgent,
        accessAllProjects: authCode.accessAllProjects,
        defaultRole: authCode.defaultRole ?? undefined,
      },
      env
    );

    oauthLog.info(
      `Exchanged authorization code for tokens: session ${session.sessionId}, user ${authCode.userId}`
    );

    return session.tokens;
  }

  // ============================================
  // Session & Token Management
  // ============================================

  /**
   * Create a new OAuth session with project grants
   *
   * @param db - Database instance
   * @param data - The session data
   * @param env - Optional Cloudflare env bindings (required on Workers)
   */
  async createSession(
    db: DatabaseInstance,
    data: {
      userId: string;
      clientId: string;
      grants: OAuthCodeGrant[];
      clientIp?: string;
      userAgent?: string;
      issuer: string;
      accessAllProjects?: boolean;
      defaultRole?: CollaboratorRole;
    },
    env?: CloudflareEnv
  ): Promise<{ sessionId: string; tokens: TokenResult }> {
    const sessionId = crypto.randomUUID();
    const refreshToken = `iw_rt_${generateSecureRandom(48)}`;
    const refreshTokenHash = await hashString(refreshToken);
    const now = Date.now();

    // Create session
    const sessionData: InsertMcpOAuthSession = {
      id: sessionId,
      userId: data.userId,
      clientId: data.clientId,
      refreshTokenHash,
      createdAt: now,
      lastUsedAt: now,
      lastUsedIp: data.clientIp ?? null,
      lastUsedUserAgent: data.userAgent ?? null,
      expiresAt: now + REFRESH_TOKEN_TTL * 1000,
      accessAllProjects: data.accessAllProjects ?? false,
      defaultRole: data.defaultRole ?? null,
    };

    await db.insert(mcpOAuthSessions).values(sessionData);

    // Revoke any previous sessions for the same user+client combination.
    // This ensures that relinking an agent (e.g. after delink/relink) replaces
    // the old collaborator entries rather than creating duplicates.
    const existingSessions = await db
      .select()
      .from(mcpOAuthSessions)
      .where(
        and(
          eq(mcpOAuthSessions.userId, data.userId),
          eq(mcpOAuthSessions.clientId, data.clientId),
          not(eq(mcpOAuthSessions.id, sessionId)),
          isNull(mcpOAuthSessions.revokedAt)
        )
      );

    await forEachSequential(existingSessions, (existing) =>
      this.revokeSession(db, existing.id, 'Superseded by new session')
    );

    // Create collaborator entries for each explicitly granted project.
    // These rows are honoured as per-project overrides even when the session
    // also has accessAllProjects set (the default role applies to every other
    // project the user owns, and explicit grants take precedence).
    await forEachSequential(data.grants, (grant) =>
      db.insert(projectCollaborators).values({
        projectId: grant.projectId,
        userId: data.userId,
        mcpSessionId: sessionId,
        collaboratorType: 'oauth_app',
        role: grant.role,
        status: 'accepted',
        invitedBy: data.userId,
        invitedAt: now,
        acceptedAt: now,
      })
    );

    // Generate access token
    const tokens = await this.generateTokens(db, sessionId, refreshToken, data.issuer, env);

    return { sessionId, tokens };
  }

  /**
   * Refresh tokens using refresh token
   *
   * @param db - Database instance
   * @param refreshToken - The refresh token
   * @param issuer - The issuer URL
   * @param options - Optional: clientIp, userAgent, and Cloudflare env bindings
   */
  async refreshTokens(
    db: DatabaseInstance,
    refreshToken: string,
    clientId: string,
    clientSecret: string | undefined,
    issuer: string,
    options?: { clientIp?: string; userAgent?: string; env?: CloudflareEnv }
  ): Promise<TokenResult> {
    const { clientIp, userAgent, env } = options ?? {};
    const refreshTokenHash = await hashString(refreshToken);
    const now = Date.now();

    // Look up session by the current token, or by the immediately previous
    // token while its rotation grace period is still running. The grace
    // predicate must compare the stored deadline against `now` — it used to
    // compare against `now + GRACE`, which is true forever, so a superseded
    // refresh token never expired.
    const [session] = await db
      .select()
      .from(mcpOAuthSessions)
      .where(
        or(
          eq(mcpOAuthSessions.refreshTokenHash, refreshTokenHash),
          and(
            eq(mcpOAuthSessions.previousRefreshTokenHash, refreshTokenHash),
            isNotNull(mcpOAuthSessions.previousTokenExpiresAt),
            gt(mcpOAuthSessions.previousTokenExpiresAt, now)
          )
        )
      )
      .limit(1);

    if (!session) {
      // A superseded token presented after its grace period is either a
      // client that lost the rotation response or a stolen token being
      // replayed. Both are indistinguishable server-side, so revoke the
      // session (RFC 6819 §5.2.2.3) and force a fresh authorization.
      // Field-select needs the concrete Drizzle type; the union hides the overload.
      const [replayed] = await (db as D1DatabaseInstance)
        .select({ id: mcpOAuthSessions.id, revokedAt: mcpOAuthSessions.revokedAt })
        .from(mcpOAuthSessions)
        .where(eq(mcpOAuthSessions.previousRefreshTokenHash, refreshTokenHash))
        .limit(1);
      if (replayed && !replayed.revokedAt) {
        await db
          .update(mcpOAuthSessions)
          .set({ revokedAt: now, revokedReason: 'Refresh token reuse detected' })
          .where(eq(mcpOAuthSessions.id, replayed.id));
        oauthLog.warn(`Revoked session ${replayed.id}: superseded refresh token reused`);
      }
      throw new OAuthError('invalid_grant', 'Invalid refresh token');
    }

    // Check if session is revoked, or its account has ended it
    if (await this.isSessionRevoked(db, session.id)) {
      throw new OAuthError('invalid_grant', 'Session has been revoked');
    }

    // Check if session is expired
    if (session.expiresAt && session.expiresAt < now) {
      throw new OAuthError('invalid_grant', 'Session has expired');
    }

    // Validate client_id matches the session's client
    if (session.clientId !== clientId) {
      throw new OAuthError('invalid_grant', 'Client ID mismatch');
    }

    // Validate client_secret for confidential clients
    const client = await this.lookupClient(db, session.clientId);
    if (!client) {
      throw new OAuthError('invalid_client', 'Client not found');
    }
    if (client.clientType === 'confidential') {
      if (!clientSecret) {
        throw new OAuthError(
          'invalid_client',
          'client_secret is required for confidential clients'
        );
      }
      const secretValid = await this.validateClientSecret(db, session.clientId, clientSecret);
      if (!secretValid) {
        throw new OAuthError('invalid_client', 'Invalid client_secret');
      }
    }

    // Rotate refresh token
    const newRefreshToken = `iw_rt_${generateSecureRandom(48)}`;
    const newRefreshTokenHash = await hashString(newRefreshToken);

    await db
      .update(mcpOAuthSessions)
      .set({
        refreshTokenHash: newRefreshTokenHash,
        previousRefreshTokenHash: session.refreshTokenHash,
        previousTokenExpiresAt: now + PREV_TOKEN_GRACE_PERIOD,
        lastUsedAt: now,
        lastUsedIp: clientIp ?? session.lastUsedIp,
        lastUsedUserAgent: userAgent ?? session.lastUsedUserAgent,
        expiresAt: now + REFRESH_TOKEN_TTL * 1000,
      })
      .where(eq(mcpOAuthSessions.id, session.id));

    oauthLog.info(`Refreshed tokens for session ${session.id}`);

    // Generate new access token with current permissions
    return this.generateTokens(db, session.id, newRefreshToken, issuer, env);
  }

  /**
   * Generate access and refresh tokens for a session
   *
   * @param db - Database instance
   * @param sessionId - The session ID
   * @param refreshToken - The refresh token
   * @param issuer - The issuer URL
   * @param env - Optional Cloudflare env bindings (required on Workers)
   */
  private async generateTokens(
    db: DatabaseInstance,
    sessionId: string,
    refreshToken: string,
    issuer: string,
    env?: CloudflareEnv
  ): Promise<TokenResult> {
    // Get session with user and client info
    const [session] = await db
      .select()
      .from(mcpOAuthSessions)
      .where(eq(mcpOAuthSessions.id, sessionId))
      .limit(1);

    if (!session) {
      throw new OAuthError('server_error', 'Session not found');
    }

    // Get user info
    const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);

    if (!user?.username) {
      throw new OAuthError('server_error', 'User not found');
    }

    // Get current grants for scope string only (not included in token to reduce size)
    const grants = await this.getSessionGrants(db, sessionId);

    // Build JWT payload (minimal - grants are looked up at request time)
    const now = Math.floor(Date.now() / 1000);
    const payload: McpAccessTokenPayload = {
      iss: issuer,
      sub: session.userId,
      aud: `${issuer}/api/v1/ai/mcp`,
      exp: now + ACCESS_TOKEN_TTL,
      iat: now,
      jti: crypto.randomUUID(),
      session_id: sessionId,
      client_id: session.clientId,
      username: user.username,
      grants: [], // Empty - grants looked up at request time from session
    };

    const accessToken = await sign(
      payload as unknown as Record<string, unknown>,
      this.getSecret(env),
      'HS256'
    );

    // Build scope string from grants (all unique permissions across all granted projects)
    // Always include mcp:tools and mcp:resources — some clients (e.g. Claude Desktop)
    // may expect these conventional MCP scopes to be present.
    const allPermissions = new Set<string>(['mcp:tools', 'mcp:resources']);
    for (const grant of grants) {
      for (const perm of grant.permissions) {
        allPermissions.add(perm);
      }
    }
    const scope = Array.from(allPermissions).join(' ');

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL,
      tokenType: 'Bearer',
      scope: scope || undefined,
    };
  }

  /**
   * Verify an access token and return the payload
   *
   * @param token - The JWT access token to verify
   * @param env - Optional Cloudflare env bindings (required on Workers)
   */
  async verifyAccessToken(
    token: string,
    env?: CloudflareEnv
  ): Promise<McpAccessTokenPayload | null> {
    // Outside the try: a missing key is a server error, not an invalid token.
    const secret = this.getSecret(env);
    try {
      const payload = await verify(token, secret, 'HS256');
      return payload as unknown as McpAccessTokenPayload;
    } catch {
      return null;
    }
  }

  /**
   * Revoke an OAuth session
   */
  async revokeSession(db: DatabaseInstance, sessionId: string, reason?: string): Promise<void> {
    const now = Date.now();

    await db
      .update(mcpOAuthSessions)
      .set({
        revokedAt: now,
        revokedReason: reason ?? 'User revoked',
      })
      .where(eq(mcpOAuthSessions.id, sessionId));

    // Remove collaborator entries for this session
    await db.delete(projectCollaborators).where(eq(projectCollaborators.mcpSessionId, sessionId));

    oauthLog.info(`Revoked OAuth session: ${sessionId}`);
  }

  /**
   * Revoke every OAuth session of a user and cancel their unused authorization
   * codes, when their account ends all its sessions. isSessionRevoked() refuses
   * those sessions from then on either way; this takes them off Authorized Apps
   * and removes their project grants.
   *
   * Grants go first and every step can run twice, so if a write fails no grant
   * outlives its session, and calling this again finishes the job.
   */
  async revokeUserSessions(db: DatabaseInstance, userId: string, reason: string): Promise<void> {
    // A row with a session is an agent's grant; the user's own invitations have none.
    await db
      .delete(projectCollaborators)
      .where(
        and(eq(projectCollaborators.userId, userId), isNotNull(projectCollaborators.mcpSessionId))
      );

    // The watermark is in whole seconds, so it can't stop a code from this same
    // second. Someone holding a stolen login could keep making codes to catch it.
    await db.delete(mcpOAuthCodes).where(eq(mcpOAuthCodes.userId, userId));

    await db
      .update(mcpOAuthSessions)
      .set({ revokedAt: Date.now(), revokedReason: reason })
      .where(and(eq(mcpOAuthSessions.userId, userId), isNull(mcpOAuthSessions.revokedAt)));

    oauthLog.info(`Revoked all OAuth sessions of user ${userId}: ${reason}`);
  }

  /**
   * Check if an OAuth session has been revoked, or its account has ended it
   */
  async isSessionRevoked(db: DatabaseInstance, sessionId: string): Promise<boolean> {
    const [session] = await (db as D1DatabaseInstance)
      .select({
        revokedAt: mcpOAuthSessions.revokedAt,
        createdAt: mcpOAuthSessions.createdAt,
        enabled: users.enabled,
        approved: users.approved,
        sessionsValidFrom: users.sessionsValidFrom,
      })
      .from(mcpOAuthSessions)
      .innerJoin(users, eq(mcpOAuthSessions.userId, users.id))
      .where(eq(mcpOAuthSessions.id, sessionId))
      .limit(1);

    // Session not found or has been revoked
    if (session?.revokedAt !== null) return true;

    return !accountAllows(session, session.createdAt);
  }

  /**
   * Revoke a refresh token
   */
  async revokeRefreshToken(db: DatabaseInstance, refreshToken: string): Promise<void> {
    const refreshTokenHash = await hashString(refreshToken);

    const [session] = await db
      .select()
      .from(mcpOAuthSessions)
      .where(eq(mcpOAuthSessions.refreshTokenHash, refreshTokenHash))
      .limit(1);

    if (session) {
      await this.revokeSession(db, session.id, 'Token revoked');
    }
  }

  // ============================================
  // Grant Management
  // ============================================

  /**
   * Get all project grants for a session: what the app may use now. Projects
   * that were taken away from an app with access to all projects are left out.
   */
  async getSessionGrants(
    db: DatabaseInstance,
    sessionId: string
  ): Promise<
    Array<{
      projectId: string;
      projectSlug: string;
      ownerUsername: string;
      role: CollaboratorRole;
      permissions: string[];
    }>
  > {
    const session = await this.lookupSession(db, sessionId);

    const collaborators = await (db as D1DatabaseInstance)
      .select({
        projectId: projectCollaborators.projectId,
        role: projectCollaborators.role,
        status: projectCollaborators.status,
        projectSlug: projects.slug,
        ownerUsername: users.username,
      })
      .from(projectCollaborators)
      .innerJoin(projects, eq(projectCollaborators.projectId, projects.id))
      .innerJoin(users, eq(projects.userId, users.id))
      .where(eq(projectCollaborators.mcpSessionId, sessionId));

    const explicit = collaborators
      .filter((c) => c.status !== 'declined')
      .map((c) => ({
        projectId: c.projectId,
        projectSlug: c.projectSlug,
        ownerUsername: c.ownerUsername || '',
        role: c.role as CollaboratorRole,
        permissions: roleToMcpPermissions(c.role as CollaboratorRole),
      }));

    // A revoked session grants no access, even if accessAllProjects is still
    // set on the row (revocation removes collaborator entries and must also
    // prevent the all-projects expansion).
    if (session?.revokedAt) {
      return [];
    }

    // If the session grants access to all of the user's projects, expand to the
    // full project set at the default role, letting explicit per-project grants
    // act as overrides. A project that was taken away stays out.
    if (session?.accessAllProjects) {
      const defaultRole: CollaboratorRole = session.defaultRole ?? 'viewer';
      const allProjects = await projectService.findByUserId(db, session.userId);
      const byProject = new Map(collaborators.map((c) => [c.projectId, c]));
      const merged = allProjects
        .filter((p) => byProject.get(p.id)?.status !== 'declined')
        .map((p) => {
          const role = (byProject.get(p.id)?.role as CollaboratorRole) ?? defaultRole;
          return {
            projectId: p.id,
            projectSlug: p.slug,
            ownerUsername: p.username,
            role,
            permissions: roleToMcpPermissions(role),
          };
        });
      // Preserve explicit grants to projects no longer in the owner's list
      // (shouldn't happen, but keeps behaviour predictable).
      for (const g of explicit) {
        if (!merged.some((m) => m.projectId === g.projectId)) {
          merged.push(g);
        }
      }
      return merged;
    }

    return explicit;
  }

  /**
   * Look up a session by ID (including all-projects fields)
   */
  private async lookupSession(
    db: DatabaseInstance,
    sessionId: string
  ): Promise<McpOAuthSession | undefined> {
    const [session] = await db
      .select()
      .from(mcpOAuthSessions)
      .where(eq(mcpOAuthSessions.id, sessionId))
      .limit(1);
    return session;
  }

  /**
   * Grant access to a project for an OAuth session
   */
  async grantProjectAccess(
    db: DatabaseInstance,
    sessionId: string,
    projectId: string,
    role: CollaboratorRole
  ): Promise<void> {
    await this.writeGrant(db, sessionId, projectId, role, 'accepted');
    oauthLog.info(`Granted ${role} access to project ${projectId} for session ${sessionId}`);
  }

  /**
   * Revoke access to a specific project for an OAuth session. An app that may
   * use all projects keeps a row that says "not this one": without one the
   * project would be back at the default role.
   */
  async revokeProjectAccess(
    db: DatabaseInstance,
    sessionId: string,
    projectId: string
  ): Promise<void> {
    const session = await this.lookupSession(db, sessionId);
    if (session?.accessAllProjects) {
      await this.writeGrant(db, sessionId, projectId, 'viewer', 'declined');
    } else {
      await db
        .delete(projectCollaborators)
        .where(
          and(
            eq(projectCollaborators.mcpSessionId, sessionId),
            eq(projectCollaborators.projectId, projectId)
          )
        );
    }

    oauthLog.info(`Revoked access to project ${projectId} for session ${sessionId}`);
  }

  /**
   * Update role for a project grant. For an app that may use all projects this
   * makes an exception from the default role. It never gives back a project that
   * was taken away, not even one that is taken away at this moment.
   */
  async updateProjectRole(
    db: DatabaseInstance,
    sessionId: string,
    projectId: string,
    role: CollaboratorRole
  ): Promise<void> {
    const updated = await db
      .update(projectCollaborators)
      .set({ role })
      .where(
        and(
          eq(projectCollaborators.mcpSessionId, sessionId),
          eq(projectCollaborators.projectId, projectId),
          eq(projectCollaborators.status, 'accepted')
        )
      )
      .returning();
    if (updated.length === 0) {
      const session = await this.lookupSession(db, sessionId);
      if (!session?.accessAllProjects) return;
      await db
        .insert(projectCollaborators)
        .values(this.grantRow(session.userId, sessionId, projectId, role, 'accepted'))
        .onConflictDoNothing();
    }
    oauthLog.info(`Updated role to ${role} for project ${projectId}, session ${sessionId}`);
  }

  /** The row that says what a session may do in one project. */
  private grantRow(
    userId: string,
    sessionId: string,
    projectId: string,
    role: CollaboratorRole,
    status: 'accepted' | 'declined'
  ): typeof projectCollaborators.$inferInsert {
    const now = Date.now();
    return {
      projectId,
      userId,
      mcpSessionId: sessionId,
      collaboratorType: 'oauth_app',
      role,
      status,
      invitedBy: userId,
      invitedAt: now,
      acceptedAt: status === 'accepted' ? now : null,
    };
  }

  /** Store what a session may do in one project, whether it has a row for it yet or not. */
  private async writeGrant(
    db: DatabaseInstance,
    sessionId: string,
    projectId: string,
    role: CollaboratorRole,
    status: 'accepted' | 'declined'
  ): Promise<void> {
    const session = await this.lookupSession(db, sessionId);
    if (!session) {
      throw new Error('Session not found');
    }

    const row = this.grantRow(session.userId, sessionId, projectId, role, status);
    await db
      .insert(projectCollaborators)
      .values(row)
      .onConflictDoUpdate({
        target: [projectCollaborators.projectId, projectCollaborators.mcpSessionId],
        targetWhere: isNotNull(projectCollaborators.mcpSessionId),
        set: { role, status, acceptedAt: row.acceptedAt },
      });
  }

  /**
   * Update the "all projects" + default role settings for a session.
   * When accessAllProjects is enabled, the session gains access to all of the
   * user's projects at the default role; explicit per-project grants remain
   * as overrides. Disabling restores per-project-only access.
   */
  async updateAllProjectsSettings(
    db: DatabaseInstance,
    sessionId: string,
    accessAllProjects: boolean,
    defaultRole?: CollaboratorRole
  ): Promise<void> {
    await db
      .update(mcpOAuthSessions)
      .set({
        accessAllProjects,
        defaultRole: accessAllProjects ? (defaultRole ?? 'viewer') : null,
      })
      .where(eq(mcpOAuthSessions.id, sessionId));

    oauthLog.info(
      `Updated all-projects=${accessAllProjects} defaultRole=${defaultRole ?? 'viewer'} for session ${sessionId}`
    );
  }

  // ============================================
  // Connected Apps UI
  // ============================================

  /**
   * Get all active OAuth sessions for a user (for Connected Apps UI)
   */
  async getUserSessions(db: DatabaseInstance, userId: string): Promise<PublicOAuthSession[]> {
    const sessions = await (db as D1DatabaseInstance)
      .select({
        id: mcpOAuthSessions.id,
        clientId: mcpOAuthSessions.clientId,
        clientName: mcpOAuthClients.clientName,
        logoUri: mcpOAuthClients.logoUri,
        createdAt: mcpOAuthSessions.createdAt,
        lastUsedAt: mcpOAuthSessions.lastUsedAt,
        accessAllProjects: mcpOAuthSessions.accessAllProjects,
        defaultRole: mcpOAuthSessions.defaultRole,
      })
      .from(mcpOAuthSessions)
      .innerJoin(mcpOAuthClients, eq(mcpOAuthSessions.clientId, mcpOAuthClients.id))
      .where(and(eq(mcpOAuthSessions.userId, userId), isNull(mcpOAuthSessions.revokedAt)));

    // Counts per session, resolved in a single query instead of one
    // getSessionGrants call per session: projects granted one by one, and
    // projects taken away from an app that may use all.
    const counts = await (db as D1DatabaseInstance)
      .select({
        sessionId: projectCollaborators.mcpSessionId,
        granted: sql<number>`sum(${projectCollaborators.status} <> 'declined')`,
        takenAway: sql<number>`sum(${projectCollaborators.status} = 'declined')`,
      })
      .from(projectCollaborators)
      .where(
        and(eq(projectCollaborators.userId, userId), isNotNull(projectCollaborators.mcpSessionId))
      )
      .groupBy(projectCollaborators.mcpSessionId);

    const countsBySession = new Map(counts.map((r) => [r.sessionId as string, r]));

    // For all-projects sessions the project count equals the user's project set.
    const allProjectsCount = (await projectService.findByUserId(db, userId)).length;

    return sessions.map((session) => ({
      id: session.id,
      client: {
        id: session.clientId,
        name: session.clientName,
        logoUri: session.logoUri,
      },
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      projectCount: session.accessAllProjects
        ? allProjectsCount - Number(countsBySession.get(session.id)?.takenAway ?? 0)
        : Number(countsBySession.get(session.id)?.granted ?? 0),
      accessAllProjects: session.accessAllProjects,
      defaultRole: session.defaultRole,
    }));
  }

  /**
   * Get session details with all grants
   */
  async getSessionDetails(
    db: DatabaseInstance,
    sessionId: string,
    userId: string
  ): Promise<{
    session: PublicOAuthSession;
    grants: Array<{
      projectId: string;
      projectTitle: string;
      projectSlug: string;
      role: CollaboratorRole;
    }>;
  } | null> {
    const sessions = await (db as D1DatabaseInstance)
      .select({
        id: mcpOAuthSessions.id,
        clientId: mcpOAuthSessions.clientId,
        clientName: mcpOAuthClients.clientName,
        logoUri: mcpOAuthClients.logoUri,
        createdAt: mcpOAuthSessions.createdAt,
        lastUsedAt: mcpOAuthSessions.lastUsedAt,
        accessAllProjects: mcpOAuthSessions.accessAllProjects,
        defaultRole: mcpOAuthSessions.defaultRole,
      })
      .from(mcpOAuthSessions)
      .innerJoin(mcpOAuthClients, eq(mcpOAuthSessions.clientId, mcpOAuthClients.id))
      .where(
        and(
          eq(mcpOAuthSessions.id, sessionId),
          eq(mcpOAuthSessions.userId, userId),
          isNull(mcpOAuthSessions.revokedAt)
        )
      )
      .limit(1);

    const session = sessions[0];
    if (!session) return null;

    // Expanded grants honour all-projects mode: when accessAllProjects is set,
    // this returns every project the user owns at the default role (with
    // explicit per-project grants as overrides). Project titles are resolved
    // in a follow-up query keyed by project ID.
    const expandedGrants = await this.getSessionGrants(db, session.id);

    let titleMap = new Map<string, string>();
    if (expandedGrants.length > 0) {
      const projectsRows = await (db as D1DatabaseInstance)
        .select({ id: projects.id, title: projects.title })
        .from(projects)
        .where(
          inArray(
            projects.id,
            expandedGrants.map((g) => g.projectId)
          )
        );
      titleMap = new Map(projectsRows.map((p) => [p.id, p.title]));
    }

    return {
      session: {
        id: session.id,
        client: {
          id: session.clientId,
          name: session.clientName,
          logoUri: session.logoUri,
        },
        createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt,
        projectCount: expandedGrants.length,
        accessAllProjects: session.accessAllProjects,
        defaultRole: session.defaultRole,
      },
      grants: expandedGrants.map((g) => ({
        projectId: g.projectId,
        projectTitle: titleMap.get(g.projectId) ?? g.projectSlug,
        projectSlug: g.projectSlug,
        role: g.role,
      })),
    };
  }

  // ============================================
  // Cleanup
  // ============================================

  /**
   * Clean up expired authorization codes
   */
  async cleanupExpiredCodes(db: DatabaseInstance): Promise<number> {
    const result = await db.delete(mcpOAuthCodes).where(lt(mcpOAuthCodes.expiresAt, Date.now()));

    return result.rowsAffected ?? 0;
  }

  /**
   * Clean up expired sessions
   */
  async cleanupExpiredSessions(db: DatabaseInstance): Promise<number> {
    const now = Date.now();

    // Get expired session IDs
    const expiredSessions = await db
      .select()
      .from(mcpOAuthSessions)
      .where(and(isNull(mcpOAuthSessions.revokedAt), lt(mcpOAuthSessions.expiresAt, now)));

    // Remove collaborator entries
    await forEachSequential(expiredSessions, (session) =>
      db.delete(projectCollaborators).where(eq(projectCollaborators.mcpSessionId, session.id))
    );

    // Delete sessions
    const result = await db
      .delete(mcpOAuthSessions)
      .where(and(isNull(mcpOAuthSessions.revokedAt), lt(mcpOAuthSessions.expiresAt, now)));

    return result.rowsAffected ?? 0;
  }
}

export { OAuthError } from './mcp-oauth.types';
export type {
  AuthorizationRequest,
  ClientRegistrationResult,
  CloudflareEnv,
  McpAccessTokenPayload,
  TokenResult,
  ValidatedAuthRequest,
} from './mcp-oauth.types';

export const mcpOAuthService = new McpOAuthService();
