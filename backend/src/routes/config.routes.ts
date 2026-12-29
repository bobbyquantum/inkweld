import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { config } from '../config/env';
import { PROTOCOL_VERSION, MIN_CLIENT_VERSION } from '../config/protocol';
import { resolveImagePromptModel } from '../services/image-prompt-model';
import { imageGenerationService } from '../services/image-generation.service';
import { configService } from '../services/config.service';
import { getPasswordPolicy } from '../services/password-validation.service';
import { LEGAL_DOCUMENTS, legalService } from '../services/legal.service';
import type { AppContext } from '../types/context';
import { errorResponse } from '../schemas/common.schemas';
import { resolveAiKillSwitch } from '../utils/ai-kill-switch';

const configRoutes = new OpenAPIHono<AppContext>();

const isTruthy = (v: string) => v === 'true' || v === '1';

// Schema definitions
const ConfigResponseSchema = z
  .object({
    version: z.string().openapi({ example: '1.0.0', description: 'Application version' }),
    protocolVersion: z.number().openapi({
      example: 1,
      description: 'API protocol version for client compatibility checking',
    }),
    minClientVersion: z.string().openapi({
      example: '0.1.0',
      description: 'Minimum client version required to connect to this server',
    }),
    userApprovalRequired: z
      .boolean()
      .openapi({ example: false, description: 'Whether admin approval is required for new users' }),
    githubEnabled: z
      .boolean()
      .openapi({ example: true, description: 'Whether GitHub OAuth is enabled' }),
  })
  .openapi('ConfigResponse');

const SystemFeaturesSchema = z
  .object({
    aiKillSwitch: z.boolean().openapi({
      example: true,
      description:
        'Master kill switch for ALL AI features. When true (default), all AI features are disabled.',
    }),
    aiKillSwitchLockedByEnv: z.boolean().openapi({
      example: false,
      description:
        'Whether the AI kill switch is locked by environment variable and cannot be changed in admin UI.',
    }),
    aiAutoReview: z
      .boolean()
      .openapi({ example: true, description: 'Whether AI-powered auto-review is available' }),
    aiImagePrompt: z.boolean().optional().openapi({
      example: true,
      description: 'Whether a text model can improve image prompts',
    }),
    aiImageGeneration: z
      .boolean()
      .openapi({ example: true, description: 'Whether AI-powered image generation is available' }),
    appMode: z
      .enum(['ONLINE', 'LOCAL', 'BOTH'])
      .openapi({ example: 'BOTH', description: 'Application mode configuration' }),
    defaultServerName: z.string().optional().openapi({
      example: 'http://localhost:3000',
      description: 'Default server name to pre-populate in setup form',
    }),
    userApprovalRequired: z
      .boolean()
      .openapi({ example: false, description: 'Whether admin approval is required for new users' }),
    emailEnabled: z.boolean().openapi({
      example: false,
      description: 'Whether transactional email is enabled (affects forgot-password availability)',
    }),
    requireEmail: z.boolean().openapi({
      example: false,
      description: 'Whether email address is required during registration',
    }),
    passwordPolicy: z
      .object({
        minLength: z.number().openapi({ example: 8, description: 'Minimum password length' }),
        requireUppercase: z
          .boolean()
          .openapi({ example: true, description: 'Require uppercase letter' }),
        requireLowercase: z
          .boolean()
          .openapi({ example: true, description: 'Require lowercase letter' }),
        requireNumber: z.boolean().openapi({ example: true, description: 'Require number' }),
        requireSymbol: z
          .boolean()
          .openapi({ example: true, description: 'Require special character' }),
      })
      .openapi({
        description: 'Password policy configuration for registration and password reset',
      }),
    passkeysEnabled: z.boolean().openapi({
      example: true,
      description:
        'Whether passkey (WebAuthn) authentication is enabled. When false, all passkey endpoints return 403.',
    }),
    passwordLoginEnabled: z.boolean().openapi({
      example: false,
      description:
        'Whether username/password authentication is enabled. When false the app is fully ' +
        'passwordless: /login, /forgot-password, /reset-password and registration password ' +
        'fields are all disabled. The frontend uses this to hide password UI entirely.',
    }),
    oidcOnly: z.boolean().openapi({
      example: false,
      description:
        'Whether OIDC is the only supported sign-in method. When true, password, passkey, ' +
        'GitHub and Home Assistant ingress sign-in are disabled.',
    }),
    emailRecoveryEnabled: z.boolean().openapi({
      example: false,
      description:
        'Whether email-based recovery is enabled. When passwords are off, this controls the ' +
        'magic-link passkey-enrolment recovery flow. When passwords are on, this gates the ' +
        'forgot-password reset email.',
    }),
    mcpEnabled: z.boolean().openapi({
      example: true,
      description:
        'Whether MCP (Model Context Protocol) access is enabled. The AI kill switch takes ' +
        'precedence: when the kill switch is on, MCP is disabled regardless of this flag.',
    }),
    privacyPolicyUrl: z
      .string()
      .optional()
      .openapi({
        example: 'https://example.com/privacy',
        description:
          'External URL of the instance privacy policy, if configured by an admin. Absent when ' +
          'unset or when the policy text is hosted by Inkweld itself (see hasPrivacyPolicy).',
      }),
    termsUrl: z
      .string()
      .optional()
      .openapi({
        example: 'https://example.com/terms',
        description:
          'External URL of the instance terms of service, if configured by an admin. Absent when ' +
          'unset or when the terms are hosted by Inkweld itself (see hasTerms).',
      }),
    hasPrivacyPolicy: z.boolean().openapi({
      example: true,
      description: 'Whether /privacy has anything to show (hosted text or an external URL).',
    }),
    hasTerms: z.boolean().openapi({
      example: false,
      description: 'Whether /terms has anything to show (hosted text or an external URL).',
    }),
    policyVersion: z
      .string()
      .optional()
      .openapi({
        example: '3f2a9c0d1b4e5f67',
        description:
          'Opaque token for the current wording of the legal documents. Changes when an admin ' +
          'edits either document. Absent when neither is configured.',
      }),
    requirePolicyAcceptance: z.boolean().openapi({
      example: false,
      description:
        'Whether users must accept policyVersion (at registration, and again after changes).',
    }),
  })
  .openapi('SystemFeatures');

// Get app configuration route
const getConfigRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Configuration'],
  operationId: 'getAppConfiguration',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: ConfigResponseSchema,
        },
      },
      description: 'Application configuration',
    },
  },
});

configRoutes.openapi(getConfigRoute, async (c) => {
  // Report the effective settings (admin Settings, then env, then default):
  // the same values registration and the GitHub routes act on.
  const cfg = await configService.getMany(c.get('db'), [
    'USER_APPROVAL_REQUIRED',
    'GITHUB_ENABLED',
  ] as const);
  return c.json({
    version: config.version,
    protocolVersion: PROTOCOL_VERSION,
    minClientVersion: MIN_CLIENT_VERSION,
    userApprovalRequired: isTruthy(cfg.USER_APPROVAL_REQUIRED.value),
    githubEnabled: isTruthy(cfg.GITHUB_ENABLED.value),
  });
});

// Get system features configuration route
const getFeaturesRoute = createRoute({
  method: 'get',
  path: '/features',
  tags: ['Configuration'],
  operationId: 'getSystemFeatures',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: SystemFeaturesSchema,
        },
      },
      description: 'System features configuration',
    },
  },
});

configRoutes.openapi(getFeaturesRoute, async (c) => {
  const db = c.get('db');

  // Every flag below is a config lookup; fetch them in ONE round trip (this
  // public endpoint is hit on every page load and used to issue ~15 serial
  // queries), and run the independent async checks concurrently.
  const [cfg, passwordPolicy, legal] = await Promise.all([
    configService.getMany(db, [
      'AI_KILL_SWITCH',
      'AI_TEXT_ENABLED',
      'AI_TEXT_DEFAULT_PROVIDER',
      'AI_OPENROUTER_API_KEY',
      'AI_ANTHROPIC_API_KEY',
      'AI_OPENAI_API_KEY',
      'USER_APPROVAL_REQUIRED',
      'EMAIL_ENABLED',
      'REQUIRE_EMAIL',
      'PASSKEYS_ENABLED',
      'PASSWORD_LOGIN_ENABLED',
      'OIDC_ONLY',
      'EMAIL_RECOVERY_ENABLED',
      'MCP_ENABLED',
    ] as const),
    getPasswordPolicy(db),
    legalService.getLegalState(db),
  ]);

  // AI kill switch: the env var locks it, otherwise database or default
  // (true = AI disabled). Same rule the AI endpoints enforce.
  const lockedByEnv = config.aiKillSwitch.lockedByEnv;
  const aiKillSwitch = resolveAiKillSwitch(cfg.AI_KILL_SWITCH.value);

  // If kill switch is ON (enabled = true), all AI features are disabled
  let hasOpenAI = false;
  let hasImagePrompt = false;
  let hasImageGeneration = false;

  if (!aiKillSwitch) {
    // Kill switch is OFF, check actual AI availability
    if (isTruthy(cfg.AI_TEXT_ENABLED.value)) {
      // Check if the configured default provider has an API key
      const provider = cfg.AI_TEXT_DEFAULT_PROVIDER.value || 'openai';
      let providerKey: string;
      if (provider === 'openrouter') {
        providerKey = cfg.AI_OPENROUTER_API_KEY.value || process.env.AI_OPENROUTER_API_KEY || '';
      } else if (provider === 'anthropic') {
        providerKey = cfg.AI_ANTHROPIC_API_KEY.value || process.env.AI_ANTHROPIC_API_KEY || '';
      } else {
        providerKey = cfg.AI_OPENAI_API_KEY.value || process.env.OPENAI_API_KEY || '';
      }
      hasOpenAI = providerKey.trim().length > 0;
      hasImagePrompt = !('error' in (await resolveImagePromptModel(db)));
    }

    // Check if ANY image generation provider is available
    // This properly checks OpenAI, OpenRouter, Fal.ai, and Stable Diffusion
    hasImageGeneration = await imageGenerationService.isAvailable(db);
  }

  // Get app mode configuration
  const appModeEnv = process.env.APP_MODE?.toUpperCase() || 'BOTH';
  const appMode = ['ONLINE', 'LOCAL', 'BOTH'].includes(appModeEnv)
    ? (appModeEnv as 'ONLINE' | 'LOCAL' | 'BOTH')
    : 'BOTH';

  // Get default server name
  const defaultServerName = process.env.DEFAULT_SERVER_NAME?.trim() || undefined;

  return c.json({
    aiKillSwitch,
    aiKillSwitchLockedByEnv: lockedByEnv,
    aiAutoReview: hasOpenAI,
    aiImagePrompt: hasImagePrompt,
    aiImageGeneration: hasImageGeneration,
    appMode,
    defaultServerName,
    userApprovalRequired: isTruthy(cfg.USER_APPROVAL_REQUIRED.value),
    emailEnabled: isTruthy(cfg.EMAIL_ENABLED.value),
    requireEmail: isTruthy(cfg.REQUIRE_EMAIL.value),
    passwordPolicy,
    passkeysEnabled: isTruthy(cfg.PASSKEYS_ENABLED.value) && !isTruthy(cfg.OIDC_ONLY.value),
    // Whether password login + email-recovery flows are available. These two
    // flags drive the "passwordless mode" UX in the frontend.
    passwordLoginEnabled:
      isTruthy(cfg.PASSWORD_LOGIN_ENABLED.value) && !isTruthy(cfg.OIDC_ONLY.value),
    oidcOnly: isTruthy(cfg.OIDC_ONLY.value),
    emailRecoveryEnabled:
      isTruthy(cfg.EMAIL_RECOVERY_ENABLED.value) && !isTruthy(cfg.OIDC_ONLY.value),
    // MCP access as a whole (default ON). The AI kill switch takes precedence.
    mcpEnabled: isTruthy(cfg.MCP_ENABLED.value),
    // Legal documents. The URLs are only present for externally-hosted
    // documents; hosted text is fetched separately from /config/legal/{document}.
    privacyPolicyUrl: legal.privacy.url,
    termsUrl: legal.terms.url,
    hasPrivacyPolicy: !!(legal.privacy.content || legal.privacy.url),
    hasTerms: !!(legal.terms.content || legal.terms.url),
    policyVersion: legal.version,
    requirePolicyAcceptance: legal.requireAcceptance,
  });
});

// Get a legal document (privacy policy / terms of service). Anonymous: the
// /privacy and /terms pages must be readable before anyone signs in.
const LegalDocumentResponseSchema = z
  .object({
    document: z.enum(LEGAL_DOCUMENTS).openapi({ example: 'privacy' }),
    content: z.string().optional().openapi({
      description: 'Markdown body, when the document is hosted by Inkweld.',
      example: '# Privacy Policy\n\nWe store only what you write.',
    }),
    url: z.string().optional().openapi({
      description: 'External page to redirect to, when no hosted text is configured.',
      example: 'https://example.com/privacy',
    }),
    version: z.string().openapi({
      description: 'Same token as SystemFeatures.policyVersion.',
      example: '3f2a9c0d1b4e5f67',
    }),
  })
  .openapi('LegalDocumentResponse');

const getLegalDocumentRoute = createRoute({
  method: 'get',
  path: '/legal/{document}',
  tags: ['Configuration'],
  operationId: 'getLegalDocument',
  request: {
    params: z.object({
      document: z.enum(LEGAL_DOCUMENTS).openapi({ param: { name: 'document', in: 'path' } }),
    }),
  },
  responses: {
    200: {
      content: { 'application/json': { schema: LegalDocumentResponseSchema } },
      description: 'The legal document',
    },
    404: errorResponse('The admin has not configured this document'),
  },
});

configRoutes.openapi(getLegalDocumentRoute, async (c) => {
  const { document } = c.req.valid('param');
  const legal = await legalService.getLegalState(c.get('db'));
  const doc = legal[document];
  if (!legal.version || (!doc.content && !doc.url)) {
    return c.json({ error: 'Not configured' }, 404);
  }
  return c.json({ document, content: doc.content, url: doc.url, version: legal.version }, 200);
});

export default configRoutes;
