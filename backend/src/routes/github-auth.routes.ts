import { Hono } from 'hono';
import { githubAuth } from '@hono/oauth-providers/github';
import { authService } from '../services/auth.service';
import { GithubEmailInUseError, userService } from '../services/user.service';
import { oauthLoginCodeService } from '../services/oauth-login-code.service';
import { configService } from '../services/config.service';
import { getBaseUrl } from '../services/url.service';
import type { AppContext } from '../types/context';
import { logger } from '../services/logger.service';
import { resolveGithubProfile } from '../utils/github-emails';

const log = logger.child('GitHubAuth');

const githubAuthRoutes = new Hono<AppContext>();

/**
 * One-time authorization codes for secure token exchange.
 * Instead of passing the JWT in a query parameter (which leaks in browser history,
 * Referer headers, and server logs), we pass a short-lived opaque code that the
 * frontend exchanges for the JWT via a POST request. Codes are stored (hashed)
 * in the database — see oauthLoginCodeService — so the exchange works whichever
 * instance or Workers isolate receives it.
 */

/** The app explains why sign-in failed on `/oauth/callback`. */
function failedSignInUrl(baseUrl: string, error: string): string {
  const query = new URLSearchParams({ error, provider: 'github' });
  return `${baseUrl}/oauth/callback?${query.toString()}`;
}

/**
 * Where to send the browser when the callback cannot sign the user in. A new
 * GitHub identity whose verified email another account uses gets its own
 * error code; GitHub is not attached to that account. Any other failure is the generic one.
 */
function failedCallbackRedirect(
  baseUrl: string,
  error: unknown,
  login: string | undefined
): string {
  if (error instanceof GithubEmailInUseError) {
    log.info(`GitHub user ${login} has an email address another account uses`);
    return failedSignInUrl(baseUrl, 'email_in_use');
  }
  log.error('GitHub OAuth user creation failed:', error);
  return failedSignInUrl(baseUrl, 'github_auth_failed');
}

/**
 * GET /github
 *
 * Initiates or completes the GitHub OAuth flow using @hono/oauth-providers.
 *
 * Flow:
 * 1. First request (no code param): Redirects the user to GitHub's authorization page
 * 2. GitHub redirects back with ?code=...&state=...
 * 3. The middleware exchanges the code for an access token and fetches user info
 * 4. Our handler creates/updates the user and redirects to the frontend with a JWT token
 */
githubAuthRoutes.get(
  '/github',
  async (c, next) => {
    const db = c.get('db');

    if (await configService.getBoolean(db, 'OIDC_ONLY')) {
      return c.json({ error: 'GitHub sign-in is disabled on this server' }, 403);
    }

    // Check if GitHub OAuth is enabled (from DB config, falling back to env)
    const githubEnabled = await configService.getBoolean(db, 'GITHUB_ENABLED');
    if (!githubEnabled) {
      return c.json({ error: 'GitHub OAuth is not enabled' }, 403);
    }

    // GitHub sends the user back with an error and no code when they cancel.
    // The middleware reads "no code" as a new sign-in and would send them
    // straight back to GitHub.
    const githubError = c.req.query('error');
    if (githubError) {
      const known = githubError === 'access_denied' ? 'access_denied' : 'github_auth_failed';
      return c.redirect(failedSignInUrl(await getBaseUrl(db), known));
    }

    // Read credentials from DB config (falls back to env vars automatically)
    const clientIdConfig = await configService.get(db, 'GITHUB_CLIENT_ID');
    const clientSecretConfig = await configService.get(db, 'GITHUB_CLIENT_SECRET');

    const clientId = clientIdConfig.value;
    const clientSecret = clientSecretConfig.value;

    if (!clientId || !clientSecret) {
      log.error('GitHub OAuth credentials not configured');
      return c.json({ error: 'GitHub OAuth is not properly configured' }, 500);
    }

    // Determine the redirect URI (callback URL) from DB config, env, or headers
    const callbackUrlConfig = await configService.get(db, 'GITHUB_CALLBACK_URL');
    const callbackUrl =
      (callbackUrlConfig.source !== 'default' && callbackUrlConfig.value) ||
      `${c.req.header('x-forwarded-proto') || 'http'}://${c.req.header('host')}/api/v1/auth/github`;

    // Apply the GitHub OAuth middleware dynamically with DB-sourced credentials
    const middleware = githubAuth({
      client_id: clientId,
      client_secret: clientSecret,
      scope: ['read:user', 'user:email'],
      oauthApp: true,
      redirect_uri: callbackUrl,
    });

    return middleware(c, next);
  },
  async (c) => {
    // This handler runs after the OAuth middleware has completed the token exchange
    const db = c.get('db');
    const githubUser = c.get('user-github');
    const baseUrl = await getBaseUrl(db);

    if (!githubUser?.id) {
      log.error('GitHub OAuth callback: no user data received');
      return c.redirect(failedSignInUrl(baseUrl, 'github_auth_failed'));
    }

    log.info(`GitHub OAuth callback for user: ${githubUser.login} (ID: ${githubUser.id})`);

    try {
      // Check user approval setting
      const userApprovalRequired = await configService.getBoolean(db, 'USER_APPROVAL_REQUIRED');

      // The middleware's `githubUser.email` ignores GitHub's `verified` flag.
      // Ask GitHub for the address list ourselves and only keep a verified
      // one. Accounts are matched by GitHub id, never by this address.
      const profile = await resolveGithubProfile(githubUser, c.get('token')?.token);
      if (!profile.emailVerified) {
        log.info(`GitHub user ${githubUser.login} has no verified email`);
      }

      // Create or update the GitHub user in our database
      const user = await userService.createOrUpdateGithubUser(db, profile);

      // Check if this is the first user — auto-approve and make admin
      const userCount = await userService.countUsers(db);
      if (userCount === 1) {
        // This is the only user, make them admin and approve
        await userService.setUserAdmin(db, user.id, true);
        await userService.approveUser(db, user.id);
      } else if (!user.approved && user.rejectedAt === null && !userApprovalRequired) {
        // Auto-approve if approval is not required (never one an admin rejected)
        await userService.approveUser(db, user.id);
      }

      // Re-fetch user to get updated approval/admin status
      const updatedUser = (await userService.findById(db, user.id)) ?? user;

      // Check if user can log in
      if (!userService.canLogin(updatedUser)) {
        if (!updatedUser.enabled) {
          log.warn(`GitHub user ${githubUser.login} account is disabled`);
          return c.redirect(failedSignInUrl(baseUrl, 'account_disabled'));
        }
        if (updatedUser.rejectedAt !== null) {
          log.info(`GitHub user ${githubUser.login} was rejected`);
          return c.redirect(`${baseUrl}/approval-pending?status=rejected`);
        }
        if (!updatedUser.approved) {
          log.info(`GitHub user ${githubUser.login} requires approval`);
          return c.redirect(`${baseUrl}/approval-pending`);
        }
      }

      // Generate a one-time authorization code (avoids leaking the JWT in
      // the URL). The session itself is minted when the code is exchanged.
      const code = await oauthLoginCodeService.issue(db, updatedUser.id);

      // Redirect to frontend with the opaque code
      return c.redirect(`${baseUrl}/oauth/callback?code=${encodeURIComponent(code)}`);
    } catch (error) {
      return c.redirect(failedCallbackRedirect(baseUrl, error, githubUser.login));
    }
  }
);

/**
 * POST /exchange-code
 *
 * Exchanges a one-time authorization code for a JWT token.
 * The code is generated during the OAuth callback and is valid for 60 seconds.
 */
githubAuthRoutes.post('/exchange-code', async (c) => {
  if (await configService.getBoolean(c.get('db'), 'OIDC_ONLY')) {
    return c.json({ error: 'GitHub sign-in is disabled on this server' }, 403);
  }

  const body = await c.req.json<{ code?: string }>().catch(() => ({}) as { code?: string });
  const code = body.code;

  if (!code || typeof code !== 'string') {
    return c.json({ error: 'Authorization code is required' }, 400);
  }

  const db = c.get('db');
  const userId = await oauthLoginCodeService.redeem(db, code, 'github');
  if (!userId) {
    return c.json({ error: 'Invalid or expired authorization code' }, 401);
  }

  // The account state is re-checked here rather than trusted from the
  // callback: an admin may have disabled the user in the meantime.
  const user = await userService.findById(db, userId);
  if (!user || !userService.canLogin(user)) {
    return c.json({ error: 'Invalid or expired authorization code' }, 401);
  }

  const token = await authService.createSession(c, user);
  return c.json({ token });
});

export default githubAuthRoutes;
