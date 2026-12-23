import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { authService } from '../services/auth.service';
import { isUsernameConflict, userService } from '../services/user.service';
import { configService } from '../services/config.service';
import { aiAllowedFromPreferences } from '../services/appearance.service';
import { emailService } from '../services/email.service';
import { welcomeEmail, awaitingApprovalEmail } from '../services/email-templates';
import { getBaseUrl } from '../services/url.service';
import { legalService } from '../services/legal.service';
import { ingressAuthService } from '../services/ingress-auth.service';
import { getIngressUser } from '../utils/ingress';
import type { User } from '../db/schema';
import { getPasswordPolicy, validatePassword } from '../services/password-validation.service';
import { type AppContext, type DatabaseInstance } from '../types/context';
import {
  LoginRequestSchema,
  LoginResponseSchema,
  OAuthProvidersResponseSchema,
  RegisterRequestSchema,
  RegisterResponseSchema,
} from '../schemas/auth.schemas';
import { errorResponse, MessageResponseSchema } from '../schemas/common.schemas';

const authRoutes = new OpenAPIHono<AppContext>();

/** Registration refused because an account has the username, ignoring case. */
const USERNAME_TAKEN = { error: 'Username already taken', code: 'USERNAME_TAKEN' } as const;

/** The user object returned alongside a session token. */
function loginUser(user: User) {
  return {
    id: user.id,
    username: user.username || '',
    name: user.name,
    email: user.email || undefined,
    approved: user.approved,
    enabled: user.enabled,
    isAdmin: user.isAdmin,
    hasAvatar: user.hasAvatar,
    bio: user.bio ?? null,
    profileVisibility: user.profileVisibility,
    activityVisibility: user.activityVisibility,
    projectsVisibility: user.projectsVisibility,
    aiAllowed: aiAllowedFromPreferences(user.preferences),
  };
}

// Registration endpoint
const registerRoute = createRoute({
  method: 'post',
  path: '/register',
  tags: ['Authentication'],
  operationId: 'registerUser',
  request: {
    body: {
      content: {
        'application/json': {
          schema: RegisterRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: RegisterResponseSchema,
        },
      },
      description: 'Registration successful',
    },
    400: errorResponse('Invalid input or username already exists'),
    403: errorResponse('Registration is only available through OpenID Connect'),
  },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns an error message string, or null when the input is valid. */
async function validateRegistrationInput(
  db: DatabaseInstance,
  input: { password: string | undefined; email: string | undefined }
): Promise<{ error: string } | { error: null; passwordLoginEnabled: boolean }> {
  const requireEmail = await configService.getBoolean(db, 'REQUIRE_EMAIL');
  if (requireEmail && !input.email) {
    return { error: 'Email address is required' };
  }

  const passwordLoginEnabled = await configService.getBoolean(db, 'PASSWORD_LOGIN_ENABLED');
  if (passwordLoginEnabled) {
    if (!input.password) {
      return { error: 'Password is required' };
    }
    const passwordPolicy = await getPasswordPolicy(db);
    const passwordErrors = validatePassword(input.password, passwordPolicy);
    if (passwordErrors.length > 0) {
      return { error: passwordErrors[0] };
    }
  }

  if (input.email) {
    const existingUser = await userService.findByEmail(db, input.email);
    if (existingUser) {
      return { error: 'Registration failed. Please try a different username or email.' };
    }
  }

  return { error: null, passwordLoginEnabled };
}

/**
 * Policy acceptance at registration. When required, the client must echo the
 * exact version it showed the user, so an edit made while the form was open
 * is not silently "accepted". Otherwise an accepted version is recorded only
 * if it matches what is current (a stale value would just be re-prompted).
 */
async function checkPolicyAcceptance(
  db: DatabaseInstance,
  acceptedPolicyVersion: string | undefined
): Promise<{ error: string } | { policyAcceptedVersion: string | undefined }> {
  const legal = await legalService.getLegalState(db);
  if (legalService.needsAcceptance(legal, acceptedPolicyVersion)) {
    return {
      error: acceptedPolicyVersion
        ? 'The privacy policy or terms have changed. Please review and accept them again.'
        : 'You must accept the privacy policy and terms to register.',
    };
  }
  return {
    policyAcceptedVersion:
      legal.version && acceptedPolicyVersion === legal.version ? legal.version : undefined,
  };
}

/** Create the account. The first one on a server is approved and made an admin. */
async function createAccount(
  db: DatabaseInstance,
  account: Parameters<typeof userService.create>[1],
  options: { isFirstUser: boolean; autoApprove: boolean }
): Promise<User> {
  const newUser = await userService.create(db, account, { autoApprove: options.autoApprove });
  if (!options.isFirstUser) return newUser;

  await userService.setUserAdmin(db, newUser.id, true);
  // Refetch to get updated isAdmin status
  return (await userService.findById(db, newUser.id)) ?? newUser;
}

/** The refusal for a create that lost a race for its username or email, or null. */
function registrationConflict(error: unknown): { error: string; code?: string } | null {
  if (isUsernameConflict(error)) return USERNAME_TAKEN;
  if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
    return { error: 'Registration failed. Please try a different username or email.' };
  }
  return null;
}

authRoutes.openapi(registerRoute, async (c) => {
  const db = c.get('db');
  if (await configService.getBoolean(db, 'OIDC_ONLY')) {
    return c.json({ error: 'Registration is only available through OpenID Connect' }, 403);
  }
  const { username, password, email, name, acceptedPolicyVersion } = c.req.valid('json');

  // A new username must differ from every existing one in more than letter
  // case. Checked here to answer early; userService.create checks again as
  // it inserts, for a sign-up that takes the name in the meantime.
  if (await userService.isUsernameTaken(db, username)) {
    return c.json(USERNAME_TAKEN, 400);
  }

  // Check USER_APPROVAL_REQUIRED from database config (set via admin UI)
  // configService reads database first, then environment, then defaults
  const userApprovalRequired = await configService.getBoolean(db, 'USER_APPROVAL_REQUIRED');

  // Validate all registration input (email required, password policy, duplicate email)
  const validation = await validateRegistrationInput(db, { password, email });
  if ('error' in validation && validation.error) {
    return c.json({ error: validation.error }, 400);
  }
  const { passwordLoginEnabled } = validation as { error: null; passwordLoginEnabled: boolean };

  const policy = await checkPolicyAcceptance(db, acceptedPolicyVersion);
  if ('error' in policy) {
    return c.json({ error: policy.error }, 400);
  }
  const { policyAcceptedVersion } = policy;

  // Passwordless mode: when PASSWORD_LOGIN_ENABLED is false the server creates
  // a user row with a NULL password column. The client is then responsible for
  // immediately running the WebAuthn registration ceremony against the
  // returned session — without a passkey the account is unreachable. We
  // explicitly ignore any password supplied in the request body in this mode
  // rather than silently storing it: re-enabling password login later should
  // not retroactively activate stale registration-time passwords.

  // Check if this is the first user - they automatically become admin
  // This enables testing on ephemeral hosts without pre-configured admin credentials
  const userCount = await userService.countUsers(db);
  const isFirstUser = userCount === 0;
  const autoApprove = isFirstUser || !userApprovalRequired;

  // Create user with auto-approve based on config (or if first user)
  try {
    const userToReturn = await createAccount(
      db,
      {
        username,
        password: passwordLoginEnabled ? password : undefined,
        email: email || null,
        name: name || username,
        policyAcceptedVersion,
      },
      { isFirstUser, autoApprove }
    );

    // Auto-login if approval not required OR if this is the first user (first user bypasses approval)
    if (autoApprove) {
      const token = await authService.createSession(c, userToReturn);

      // Send welcome email (best-effort — awaited so it completes on Workers)
      const baseUrl = await getBaseUrl(db);
      await emailService.sendEmail(db, {
        ...welcomeEmail({
          userName: userToReturn.name || userToReturn.username || 'User',
          loginUrl: baseUrl,
        }),
        to: userToReturn.email || '',
      });

      return c.json(
        {
          message: isFirstUser
            ? 'Registration successful. You are the first user and have been granted admin privileges.'
            : 'Registration successful',
          user: {
            id: userToReturn.id,
            username: userToReturn.username || '',
            name: userToReturn.name,
            email: userToReturn.email || undefined,
            approved: userToReturn.approved,
            enabled: userToReturn.enabled,
            hasAvatar: userToReturn.hasAvatar,
            // A new account has never chosen; the client uploads its browser's choice.
            aiAllowed: null,
          },
          token,
          requiresApproval: false,
        },
        200
      );
    }

    // Send awaiting approval email (best-effort — awaited so it completes on Workers)
    const instanceUrl = await getBaseUrl(db);
    await emailService.sendEmail(db, {
      ...awaitingApprovalEmail({
        userName: userToReturn.name || userToReturn.username || 'User',
        instanceUrl,
      }),
      to: userToReturn.email || '',
    });

    // Passwordless mode: the brand-new account has NO credential at all
    // (no password, no passkey). If we don't give the user a way to enrol
    // a passkey before the dialog closes they'll be permanently locked out
    // — admin approval would unlock an account they can't sign into.
    //
    // Mint a 15-minute enrolment-only token (see authService for scope
    // semantics). It can be used to call POST /passkeys/register/start +
    // /finish ONCE, and nothing else; every other middleware rejects the
    // 'enrol' scope outright. The frontend register dialog drives the
    // WebAuthn ceremony before navigating to /approval-pending.
    //
    // Password mode users don't need this — they already have a password
    // they can use to sign in once approved (and add a passkey from
    // settings if they want).
    let enrolmentToken: string | undefined;
    if (!passwordLoginEnabled) {
      enrolmentToken = await authService.createEnrolmentSession(c, userToReturn);
    }

    return c.json(
      {
        message: 'Registration successful. Please wait for admin approval.',
        user: {
          id: userToReturn.id,
          username: userToReturn.username || '',
          name: userToReturn.name,
          email: userToReturn.email || undefined,
          approved: userToReturn.approved,
          enabled: userToReturn.enabled,
          hasAvatar: userToReturn.hasAvatar,
        },
        enrolmentToken,
        requiresApproval: true,
      },
      200
    );
  } catch (error) {
    const conflict = registrationConflict(error);
    if (conflict) return c.json(conflict, 400);
    throw error;
  }
});

// Login endpoint
const loginRoute = createRoute({
  method: 'post',
  path: '/login',
  tags: ['Authentication'],
  operationId: 'login',
  request: {
    body: {
      content: {
        'application/json': {
          schema: LoginRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: LoginResponseSchema,
        },
      },
      description: 'Login successful',
    },
    401: errorResponse('Invalid credentials'),
    403: errorResponse(
      'Password login is disabled on this server, or the account is disabled / pending approval'
    ),
  },
});

authRoutes.openapi(loginRoute, async (c) => {
  const db = c.get('db');
  const { username, password } = c.req.valid('json');

  if (await configService.getBoolean(db, 'OIDC_ONLY')) {
    return c.json(
      { error: 'Password login is disabled. Please sign in with OpenID Connect.' },
      403
    );
  }

  // Hard-gate on PASSWORD_LOGIN_ENABLED. When the operator has chosen a
  // passwordless deployment we refuse password authentication outright
  // rather than silently accepting and then failing on a missing hash —
  // the client should be hiding password UI when the /config/features
  // flag is false, but a defence-in-depth check belongs here too.
  const passwordLoginEnabled = await configService.getBoolean(db, 'PASSWORD_LOGIN_ENABLED');
  if (!passwordLoginEnabled) {
    return c.json(
      {
        error: 'Password login is disabled on this server. Please sign in with a passkey instead.',
      },
      403
    );
  }

  // Authenticate user
  const user = await authService.authenticate(db, username, password);

  if (!user) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  // Check if user can login
  const refusal = userService.loginRefusal(user);
  if (refusal) {
    return c.json(refusal, 403);
  }

  // Create session and get JWT token
  const token = await authService.createSession(c, user);

  // Return user object with JWT token for client to store
  return c.json({ user: loginUser(user), token }, 200);
});

// Home Assistant ingress sign-in
const ingressLoginRoute = createRoute({
  method: 'post',
  path: '/ingress',
  tags: ['Authentication'],
  operationId: 'ingressLogin',
  description:
    'Sign in as the Home Assistant user that HA ingress authenticated. Only ' +
    'available when the server runs as a Home Assistant app (INGRESS_ENABLED) ' +
    'and the request came through the ingress proxy; otherwise 404.',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: LoginResponseSchema,
        },
      },
      description: 'Login successful',
    },
    403: errorResponse('The linked account is disabled or pending approval'),
    404: errorResponse('Not an ingress request'),
  },
});

authRoutes.openapi(ingressLoginRoute, async (c) => {
  if (await configService.getBoolean(c.get('db'), 'OIDC_ONLY')) {
    return c.json({ error: 'Home Assistant ingress sign-in is disabled' }, 403);
  }
  const haUser = getIngressUser(c);
  if (!haUser) {
    return c.json({ error: 'Not Found' }, 404);
  }

  const result = await ingressAuthService.signIn(c.get('db'), haUser);
  if (!result.ok) {
    return c.json({ error: result.error, code: result.code }, result.status);
  }

  const token = await authService.createSession(c, result.user);
  return c.json({ user: loginUser(result.user), token }, 200);
});

// Logout endpoint
const logoutRoute = createRoute({
  method: 'post',
  path: '/logout',
  tags: ['Authentication'],
  operationId: 'logout',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: MessageResponseSchema,
        },
      },
      description: 'Logout successful',
    },
  },
});

authRoutes.openapi(logoutRoute, (c) => {
  authService.destroySession(c);
  return c.json({ message: 'Logged out successfully' });
});

// List OAuth providers
const providersRoute = createRoute({
  method: 'get',
  path: '/providers',
  tags: ['Authentication'],
  operationId: 'listOAuthProviders',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: OAuthProvidersResponseSchema,
        },
      },
      description: 'Available OAuth providers',
    },
  },
});

authRoutes.openapi(providersRoute, async (c) => {
  const db = c.get('db');
  const [githubEnabled, oidcEnabled, oidcOnly] = await Promise.all([
    configService.getBoolean(db, 'GITHUB_ENABLED'),
    configService.getBoolean(db, 'OIDC_ENABLED'),
    configService.getBoolean(db, 'OIDC_ONLY'),
  ]);
  return c.json({
    providers: {
      github: githubEnabled && !oidcOnly,
      oidc: oidcEnabled || oidcOnly,
    },
  });
});

export default authRoutes;
