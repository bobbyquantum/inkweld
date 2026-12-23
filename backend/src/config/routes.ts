/**
 * Centralized route configuration for all runtime environments
 * ONLY includes routes that are safe for ALL runtimes (Bun, Node.js, Workers)
 * Specialized routes (WebSocket/Yjs) are registered per-app
 */

// Import COMMON routes that work across all runtimes
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import authRoutes from '../routes/auth.routes';
import userRoutes from '../routes/user.routes';
import profileRoutes from '../routes/profile.routes';
import projectRoutes from '../routes/project.routes';
import healthRoutes from '../routes/health.routes';
import configRoutes from '../routes/config.routes';
import { rateLimit, rateLimitsDisabled } from '../middleware/rate-limit';

import imageRoutes from '../routes/image.routes';
import snapshotRoutes from '../routes/snapshot.routes';
import documentRoutes from '../routes/document.routes';
import elementRoutes from '../routes/element.routes';
import lintRoutes from '../routes/lint.routes';
import autoReviewRoutes from '../routes/auto-review.routes';
import aiImageRoutes from '../routes/ai-image.routes';
import { aiTextRoutes } from '../routes/ai-text.routes';
import { aiProvidersRoutes } from '../routes/ai-providers.routes';
import mcpRoutes from '../routes/mcp.routes';
import mcpUploadRoutes from '../routes/mcp-upload.routes';
import { collaborationRoutes } from '../routes/collaboration.routes';
import mediaRoutes from '../routes/media.routes';
import { commentRoutes } from '../routes/comment.routes';
import { publishedFileRoutes } from '../routes/published-file.routes';
import { shareRoutes } from '../routes/share.routes';
import sharePageRoutes from '../routes/share-page.routes';
import adminRoutes from '../routes/admin.routes';
import { adminConfigRoutes } from '../routes/admin-config.routes';
import { adminStatsRoutes } from '../routes/admin-stats.routes';
import appearanceRoutes from '../routes/appearance.routes';
import { adminAppearanceRoutes } from '../routes/admin-appearance.routes';
import { imageProfileUserRoutes, imageProfileAdminRoutes } from '../routes/image-profile.routes';
import { imageAuditAdminRoutes } from '../routes/image-audit.routes';
import {
  publicAnnouncementRoutes,
  announcementRoutes,
  adminAnnouncementRoutes,
} from '../routes/announcement.routes';
import oauthRoutes from '../routes/oauth.routes';
import githubAuthRoutes from '../routes/github-auth.routes';
import oidcAuthRoutes from '../routes/oidc-auth.routes';
import robotsRoutes from '../routes/robots.routes';
import webauthnRelatedOriginsRoutes from '../routes/webauthn-related-origins.routes';
import passwordResetRoutes from '../routes/password-reset.routes';
import passkeyRoutes, { passkeyManagementHandlers } from '../routes/passkey.routes';
import passkeyRecoveryRoutes from '../routes/passkey-recovery.routes';
import { adminEmailRoutes } from '../routes/admin-email.routes';
import statsRoutes from '../routes/stats.routes';
import activityRoutes from '../routes/activity.routes';

/**
 * Register per-endpoint rate-limit middleware on auth paths.
 *
 * Applied on the parent app *before* sub-routers so they run for every
 * matching request regardless of how the sub-router dispatches internally.
 *
 * Off when {@link rateLimitsDisabled}.
 */
export function registerRateLimits(app: {
  use: (path: string, ...mw: MiddlewareHandler[]) => unknown;
}): void {
  if (!rateLimitsDisabled()) {
    // Password login — 5 attempts per minute per IP
    app.use('/api/v1/auth/login', rateLimit({ name: 'login', windowMs: 60_000, max: 5 }));
    const oidcLimiter = rateLimit({ name: 'oidc', windowMs: 60_000, max: 20 });
    app.use('/api/v1/auth/oidc/*', oidcLimiter);

    // Registration — 3 attempts per minute per IP (prevents spam sign-ups)
    app.use('/api/v1/auth/register', rateLimit({ name: 'register', windowMs: 60_000, max: 3 }));

    // Password reset — 3 requests and 5 reset attempts per minute per IP
    app.use(
      '/api/v1/auth/forgot-password',
      rateLimit({ name: 'forgot-password', windowMs: 60_000, max: 3 })
    );
    app.use(
      '/api/v1/auth/reset-password',
      rateLimit({ name: 'reset-password', windowMs: 60_000, max: 5 })
    );

    // Passkey login — 10 attempts per minute per IP (2 WebAuthn calls per ceremony)
    app.use(
      '/api/v1/auth/passkeys/login/*',
      rateLimit({ name: 'passkey-login', windowMs: 60_000, max: 10 })
    );

    // Passkey registration — 10 attempts per minute per IP
    app.use(
      '/api/v1/auth/passkeys/register/*',
      rateLimit({ name: 'passkey-register', windowMs: 60_000, max: 10 })
    );

    // Passkey recovery (magic-link) — 3 attempts per minute per IP
    app.use(
      '/api/v1/auth/passkey-recovery/*',
      rateLimit({ name: 'passkey-recovery', windowMs: 60_000, max: 3 })
    );

    // MCP OAuth dynamic client registration (RFC 7591) is anonymous by
    // design — 10 registrations per hour per IP. A total cap is enforced in
    // McpOAuthService.registerClient as well.
    app.use('/oauth/register', rateLimit({ name: 'oauth-register', windowMs: 3_600_000, max: 10 }));
    app.use('/register', rateLimit({ name: 'oauth-register', windowMs: 3_600_000, max: 10 }));

    // MCP OAuth token exchange and revocation — 60 per minute per IP
    const oauthTokenLimiter = rateLimit({ name: 'oauth-token', windowMs: 60_000, max: 60 });
    app.use('/oauth/token', oauthTokenLimiter);
    app.use('/oauth/revoke', oauthTokenLimiter);
  }
}

/** Where the main parts of the API live, as listed at `GET /api`. */
export const API_ENDPOINTS = {
  openapi: '/api/openapi.json',
  health: '/api/v1/health',
  config: '/api/v1/config',
  auth: '/api/v1/auth',
  users: '/api/v1/users',
  projects: '/api/v1/projects',
  documents: '/api/v1/projects/:username/:slug/docs',
  elements: '/api/v1/projects/:username/:slug/elements',
  cover: '/api/v1/projects/:username/:slug/cover',
  published: '/api/v1/projects/:username/:slug/published',
  snapshots: '/api/v1/snapshots/:username/:slug',
  media: '/api/v1/media/:username/:slug',
  comments: '/api/v1/comments',
  collaboration: '/api/v1/collaboration',
  aiImage: '/api/v1/ai/image',
  mcp: '/api/v1/ai/mcp',
  websocket: '/api/v1/ws/yjs',
} as const;

/** Largest request body the sign-in and OAuth endpoints read. */
const MAX_ANONYMOUS_BODY_BYTES = 256 * 1024;

/**
 * Register common API routes that work in all runtime environments
 * Each app can then register its own specialized routes (WebSocket, etc.)
 * @param app - Hono or OpenAPIHono app instance
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerCommonRoutes(app: any): void {
  // Sign-in and OAuth requests are small and come from anyone, so refuse a
  // large body before a handler reads it into memory.
  const smallBody = bodyLimit({ maxSize: MAX_ANONYMOUS_BODY_BYTES });
  for (const path of ['/api/v1/auth/*', '/oauth/*', '/register']) app.use(path, smallBody);

  // Rate limiting for auth endpoints
  registerRateLimits(app);

  // Authentication routes
  app.route('/api/v1/auth', authRoutes);

  // User management
  app.route('/api/v1/users', userRoutes);
  app.route('/api/v1/users', profileRoutes);

  // Admin routes (requires admin role)
  app.route('/api/v1/admin', adminRoutes);
  app.route('/api/v1/admin/config', adminConfigRoutes);
  app.route('/api/v1/admin', adminStatsRoutes);

  // Project routes (projects, documents, elements, images)
  // Covers have their own narrow public-read check, before project-wide auth.
  app.route('/api/v1/projects', imageRoutes);
  app.route('/api/v1/projects', publishedFileRoutes);
  app.route('/api/v1/projects', projectRoutes);
  app.route('/api/v1/projects', documentRoutes);
  app.route('/api/v1/projects', autoReviewRoutes);
  app.route('/api/v1/projects', elementRoutes);

  // Snapshots have their own base path to avoid conflicts
  app.route('/api/v1/snapshots', snapshotRoutes);

  // System endpoints - start with just health
  app.route('/api/v1/health', healthRoutes);
  app.route('/api/v1/config', configRoutes);

  // Appearance: public background config + image, plus the caller's own
  // background and preference. Admin upload lives under /admin/appearance.
  app.route('/api/v1/appearance', appearanceRoutes);
  app.route('/api/v1/admin/appearance', adminAppearanceRoutes);

  // AI services
  app.route('/api/v1/ai/lint', lintRoutes);
  app.route('/api/v1/ai/image', aiImageRoutes);
  app.route('/api/v1/ai/text', aiTextRoutes);
  app.route('/api/v1/ai/providers', aiProvidersRoutes);
  app.route('/api/v1/ai/mcp', mcpRoutes);
  app.route('/api/v1/ai/mcp/uploads', mcpUploadRoutes);

  // Image model profiles
  app.route('/api/v1/ai/image-profiles', imageProfileUserRoutes);
  app.route('/api/v1/admin/image-profiles', imageProfileAdminRoutes);

  // Image generation audits (admin only)
  app.route('/api/v1/admin/image-audits', imageAuditAdminRoutes);

  // MCP key management (for frontend to create/manage API keys)

  // Collaboration (project collaborators and invitations)
  app.route('/api/v1/collaboration', collaborationRoutes);

  // Comments (inline document comments and threads)
  app.route('/api/v1/comments', commentRoutes);

  // Media sync endpoints (list/download project media files)
  app.route('/api/v1/media', mediaRoutes);

  // Published files (exports/publishing)

  // Public share endpoints (no auth required)
  app.route('/api/v1/share', shareRoutes);
  // Landing page that share links point at (served here, not by the SPA, so
  // it works when the frontend is hosted on another origin)
  app.route('/share', sharePageRoutes);

  // Announcements
  app.route('/api/v1/announcements', publicAnnouncementRoutes);
  app.route('/api/v1/announcements', announcementRoutes);
  app.route('/api/v1/admin/announcements', adminAnnouncementRoutes);

  // Password reset (forgot password / reset password, no auth required)
  app.route('/api/v1/auth', passwordResetRoutes);

  // Passkeys (WebAuthn) — login routes are anonymous, others require auth.
  // DELETE /:id and PATCH /:id are registered directly on the parent app
  // *before* the sub-router mount because workerd's sub-router doesn't
  // propagate parametrised paths correctly (they return 404 in Wrangler).
  // Registering on the parent app first ensures these are matched in all runtimes.
  passkeyManagementHandlers(app);
  app.route('/api/v1/auth/passkeys', passkeyRoutes);

  // Passkey recovery (magic-link enrolment for users who lost their passkeys).
  // Anonymous + gated on EMAIL_RECOVERY_ENABLED && PASSKEYS_ENABLED — see
  // passkey-recovery.routes.ts for the threat-model rationale.
  app.route('/api/v1/auth/passkey-recovery', passkeyRecoveryRoutes);

  // GitHub OAuth (login via GitHub, no auth required)
  app.route('/api/v1/auth', githubAuthRoutes);
  app.route('/api/v1/auth', oidcAuthRoutes);

  // Admin email settings (test email)
  app.route('/api/v1/admin/email', adminEmailRoutes);

  // Writing statistics & activity feed (per-project + cross-project)
  app.route('/api/v1/stats', statsRoutes);
  app.route('/api/v1/activity', activityRoutes);

  // OAuth 2.1 for MCP authorization
  // Note: OAuth routes are mounted at root level for standard .well-known paths
  app.route('', oauthRoutes);

  // WebAuthn related origins (only while ALLOW_INKWELD_APP_CLIENT is on)
  app.route('/.well-known/webauthn', webauthnRelatedOriginsRoutes);

  // Robots.txt - blocks AI training bots, allows search engines
  app.route('/robots.txt', robotsRoutes);
}
