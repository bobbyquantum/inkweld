import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

/**
 * Application configuration stored in the database.
 *
 * This table stores encrypted key-value pairs for application settings.
 * Values can override environment variable defaults, allowing runtime
 * configuration changes via the admin panel.
 *
 * Encryption uses AES-256-GCM with the DATABASE_KEY environment variable.
 * The `encrypted` flag indicates whether the value needs decryption.
 *
 * Categories help organize settings in the admin UI:
 * - 'auth': Authentication settings (user approval, local users, etc.)
 * - 'ai': AI feature settings (lint, image generation, etc.)
 * - 'github': GitHub OAuth settings
 * - 'appearance': Look-and-feel settings (login/home backgrounds)
 * - 'general': General application settings
 */
export const config = sqliteTable('config', {
  // The config key (e.g., 'USER_APPROVAL_REQUIRED', 'OPENAI_API_KEY')
  key: text('key').primaryKey(),

  // The value (possibly encrypted)
  value: text('value').notNull(),

  // Whether the value is encrypted (for sensitive data like API keys)
  encrypted: integer('encrypted', { mode: 'boolean' }).notNull().default(false),

  // Category for organizing in admin UI
  category: text('category').notNull().default('general'),

  // Human-readable description
  description: text('description'),

  // Timestamps
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export type Config = typeof config.$inferSelect;
export type InsertConfig = typeof config.$inferInsert;

/**
 * Config categories for the admin UI
 */
export const CONFIG_CATEGORIES = [
  'auth',
  'ai',
  'github',
  'email',
  'appearance',
  'general',
] as const;
export type ConfigCategory = (typeof CONFIG_CATEGORIES)[number];

/**
 * Known config keys with their metadata.
 * This defines what settings are available and their default behavior.
 */
export const CONFIG_KEYS = {
  // Auth settings
  USER_APPROVAL_REQUIRED: {
    category: 'auth' as ConfigCategory,
    description: 'Require admin approval for new user registrations',
    encrypted: false,
    envVar: 'USER_APPROVAL_REQUIRED',
    type: 'boolean' as const,
  },
  LOCAL_USERS_ENABLED: {
    category: 'auth' as ConfigCategory,
    description: 'Allow local username/password authentication',
    encrypted: false,
    envVar: 'LOCAL_USERS_ENABLED',
    type: 'boolean' as const,
  },
  REQUIRE_EMAIL: {
    category: 'auth' as ConfigCategory,
    description: 'Require email address during registration',
    encrypted: false,
    envVar: 'REQUIRE_EMAIL',
    type: 'boolean' as const,
  },

  // Password policy settings
  PASSWORD_MIN_LENGTH: {
    category: 'auth' as ConfigCategory,
    description: 'Minimum password length (default: 8)',
    encrypted: false,
    envVar: 'PASSWORD_MIN_LENGTH',
    type: 'string' as const,
  },
  PASSWORD_REQUIRE_UPPERCASE: {
    category: 'auth' as ConfigCategory,
    description: 'Require at least one uppercase letter in passwords',
    encrypted: false,
    envVar: 'PASSWORD_REQUIRE_UPPERCASE',
    type: 'boolean' as const,
  },
  PASSWORD_REQUIRE_LOWERCASE: {
    category: 'auth' as ConfigCategory,
    description: 'Require at least one lowercase letter in passwords',
    encrypted: false,
    envVar: 'PASSWORD_REQUIRE_LOWERCASE',
    type: 'boolean' as const,
  },
  PASSWORD_REQUIRE_NUMBER: {
    category: 'auth' as ConfigCategory,
    description: 'Require at least one number in passwords',
    encrypted: false,
    envVar: 'PASSWORD_REQUIRE_NUMBER',
    type: 'boolean' as const,
  },
  PASSWORD_REQUIRE_SYMBOL: {
    category: 'auth' as ConfigCategory,
    description: 'Require at least one special character (e.g. ! @ # $ % - _ .) in passwords',
    encrypted: false,
    envVar: 'PASSWORD_REQUIRE_SYMBOL',
    type: 'boolean' as const,
  },

  // Passkey (WebAuthn) settings
  PASSKEYS_ENABLED: {
    category: 'auth' as ConfigCategory,
    description:
      'Enable passkey (WebAuthn) authentication. When disabled, all passkey endpoints return 403.',
    encrypted: false,
    envVar: 'PASSKEYS_ENABLED',
    type: 'boolean' as const,
  },

  // Password login: when disabled the app is fully passwordless. Existing
  // password hashes remain in the DB (for re-enable) but the /login route,
  // forgot/reset routes and password fields in the UI are all gated off.
  // Defaults to false so new deployments get the secure-by-default posture
  // recommended by current cybersecurity guidance (NIST SP 800-63B Rev. 4).
  PASSWORD_LOGIN_ENABLED: {
    category: 'auth' as ConfigCategory,
    description:
      'Enable username/password authentication. Disable for a fully passwordless deployment ' +
      '(passkeys only). Existing password hashes are preserved but cannot be used while disabled.',
    encrypted: false,
    envVar: 'PASSWORD_LOGIN_ENABLED',
    type: 'boolean' as const,
  },
  OIDC_ENABLED: {
    category: 'auth' as ConfigCategory,
    description: 'Enable OpenID Connect authentication',
    encrypted: false,
    envVar: 'OIDC_ENABLED',
    type: 'boolean' as const,
  },
  OIDC_ONLY: {
    category: 'auth' as ConfigCategory,
    description:
      'Require OpenID Connect for sign-in and disable password, passkey, GitHub and ingress login',
    encrypted: false,
    envVar: 'OIDC_ONLY',
    type: 'boolean' as const,
  },
  OIDC_ISSUER_URL: {
    category: 'auth' as ConfigCategory,
    description: 'OpenID Connect issuer URL used for discovery',
    encrypted: false,
    envVar: 'OIDC_ISSUER_URL',
    type: 'string' as const,
  },
  OIDC_CLIENT_ID: {
    category: 'auth' as ConfigCategory,
    description: 'OpenID Connect client ID',
    encrypted: false,
    envVar: 'OIDC_CLIENT_ID',
    type: 'string' as const,
  },
  OIDC_CLIENT_SECRET: {
    category: 'auth' as ConfigCategory,
    description: 'OpenID Connect client secret',
    encrypted: true,
    envVar: 'OIDC_CLIENT_SECRET',
    type: 'string' as const,
  },
  OIDC_CALLBACK_URL: {
    category: 'auth' as ConfigCategory,
    description: 'OpenID Connect callback URL (required; must match the provider registration)',
    encrypted: false,
    envVar: 'OIDC_CALLBACK_URL',
    type: 'string' as const,
  },

  // Email-based recovery: when passwords are off this enables a magic-link
  // flow that lets a user re-enrol a passkey from a verified email. When
  // passwords are on it is unused (the existing forgot-password flow handles
  // that case). Defaults to false so operators must consciously opt in to
  // the email-as-recovery-channel attack surface.
  EMAIL_RECOVERY_ENABLED: {
    category: 'auth' as ConfigCategory,
    description:
      'Enable email-based account recovery (magic-link). Used to send a passkey-enrolment ' +
      'link when passwords are disabled, or a password-reset link when passwords are enabled.',
    encrypted: false,
    envVar: 'EMAIL_RECOVERY_ENABLED',
    type: 'boolean' as const,
  },

  // Lets the official hosted app (https://inkweld.app) sign in to this
  // server: adds it to the CORS/CSRF origins and
  // the WebAuthn expected origins, and serves /.well-known/webauthn so
  // browsers accept this server's passkeys there. See
  // services/inkweld-app-client.service.ts.
  ALLOW_INKWELD_APP_CLIENT: {
    category: 'auth' as ConfigCategory,
    description:
      'Allow people to sign in to this server from the official Inkweld app at inkweld.app. ' +
      'Keep this server up to date: the official app follows the latest ' +
      'release, and an older server may stop working with it after a sync protocol change.',
    encrypted: false,
    envVar: 'ALLOW_INKWELD_APP_CLIENT',
    type: 'boolean' as const,
  },

  // MCP (Model Context Protocol) access as a whole. Distinct from the AI kill
  // switch: the kill switch is the master (when ON it forces MCP off regardless
  // of this flag), and when the kill switch is OFF this flag decides whether the
  // MCP endpoint is available at all. Defaults to true so MCP is available by
  // default whenever the AI kill switch is off.
  MCP_ENABLED: {
    category: 'auth' as ConfigCategory,
    description:
      'Enable MCP (Model Context Protocol) access to projects. The AI kill switch takes ' +
      'precedence: when the kill switch is on, MCP is disabled regardless of this flag.',
    encrypted: false,
    envVar: 'MCP_ENABLED',
    type: 'boolean' as const,
  },

  // GitHub OAuth settings
  GITHUB_ENABLED: {
    category: 'github' as ConfigCategory,
    description: 'Enable GitHub OAuth authentication',
    encrypted: false,
    envVar: 'GITHUB_ENABLED',
    type: 'boolean' as const,
  },
  GITHUB_CLIENT_ID: {
    category: 'github' as ConfigCategory,
    description: 'GitHub OAuth application client ID',
    encrypted: false,
    envVar: 'GITHUB_CLIENT_ID',
    type: 'string' as const,
  },
  GITHUB_CLIENT_SECRET: {
    category: 'github' as ConfigCategory,
    description: 'GitHub OAuth application client secret',
    encrypted: true,
    envVar: 'GITHUB_CLIENT_SECRET',
    type: 'string' as const,
  },
  GITHUB_CALLBACK_URL: {
    category: 'github' as ConfigCategory,
    description: 'GitHub OAuth callback URL (auto-detected if not set)',
    encrypted: false,
    envVar: 'GITHUB_CALLBACK_URL',
    type: 'string' as const,
  },

  // AI settings
  AI_KILL_SWITCH: {
    category: 'ai' as ConfigCategory,
    description:
      'Master kill switch for ALL AI features. When enabled (default), all AI features are disabled. Must be explicitly disabled to enable AI.',
    encrypted: false,
    envVar: 'AI_KILL_SWITCH',
    type: 'boolean' as const,
  },
  AI_LINT_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable AI-powered writing lint/suggestions',
    encrypted: false,
    envVar: 'AI_LINT_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable AI image generation (master switch)',
    encrypted: false,
    envVar: 'AI_IMAGE_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_DEFAULT_PROVIDER: {
    category: 'ai' as ConfigCategory,
    description:
      'Default image generation provider (openai, openrouter, stable-diffusion, comfyui, falai, workersai)',
    encrypted: false,
    envVar: 'AI_IMAGE_DEFAULT_PROVIDER',
    type: 'string' as const,
  },
  AI_IMAGE_DEFAULT_MODEL: {
    category: 'ai' as ConfigCategory,
    description:
      'Default model for image generation (e.g., gpt-image-2.6-flare, black-forest-labs/flux-1.1-pro)',
    encrypted: false,
    envVar: 'AI_IMAGE_DEFAULT_MODEL',
    type: 'string' as const,
  },

  // ============================================================================
  // Shared AI Provider Configuration (used by both Image and Text features)
  // ============================================================================
  AI_OPENAI_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'OpenAI API key (shared across all AI features)',
    encrypted: true,
    envVar: 'OPENAI_API_KEY',
    type: 'string' as const,
  },
  AI_OPENAI_ENDPOINT: {
    category: 'ai' as ConfigCategory,
    description: 'OpenAI API endpoint URL (for OpenAI-compatible services)',
    encrypted: false,
    envVar: 'OPENAI_API_BASE',
    type: 'string' as const,
  },
  AI_OPENROUTER_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'OpenRouter API key (shared across all AI features)',
    encrypted: true,
    envVar: 'OPENROUTER_API_KEY',
    type: 'string' as const,
  },
  AI_ANTHROPIC_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'Anthropic API key for Claude models',
    encrypted: true,
    envVar: 'ANTHROPIC_API_KEY',
    type: 'string' as const,
  },
  AI_SD_ENDPOINT: {
    category: 'ai' as ConfigCategory,
    description: 'Stable Diffusion API endpoint URL',
    encrypted: false,
    envVar: 'SD_API_ENDPOINT',
    type: 'string' as const,
  },
  AI_SD_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'Stable Diffusion API key (if required)',
    encrypted: true,
    envVar: 'SD_API_KEY',
    type: 'string' as const,
  },
  AI_COMFYUI_ENDPOINT: {
    category: 'ai' as ConfigCategory,
    description: 'ComfyUI server URL',
    encrypted: false,
    envVar: 'COMFYUI_API_ENDPOINT',
    type: 'string' as const,
  },
  AI_COMFYUI_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'Bearer token for a proxy in front of ComfyUI (if required)',
    encrypted: true,
    envVar: 'COMFYUI_API_KEY',
    type: 'string' as const,
  },
  AI_FALAI_API_KEY: {
    category: 'ai' as ConfigCategory,
    description: 'Fal.ai API key for AI features',
    encrypted: true,
    envVar: 'FALAI_API_KEY',
    type: 'string' as const,
  },
  AI_WORKERSAI_API_TOKEN: {
    category: 'ai' as ConfigCategory,
    description: 'Cloudflare Workers AI API token (for REST API access)',
    encrypted: true,
    envVar: 'WORKERSAI_API_TOKEN',
    type: 'string' as const,
  },
  AI_WORKERSAI_ACCOUNT_ID: {
    category: 'ai' as ConfigCategory,
    description: 'Cloudflare account ID (for REST API access)',
    encrypted: false,
    envVar: 'WORKERSAI_ACCOUNT_ID',
    type: 'string' as const,
  },

  // ============================================================================
  // Image Generation Feature Settings
  // ============================================================================
  AI_IMAGE_OPENAI_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable OpenAI for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_OPENAI_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_OPENAI_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available OpenAI models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_IMAGE_OPENAI_MODELS',
    type: 'string' as const,
  },
  AI_IMAGE_OPENROUTER_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable OpenRouter for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_OPENROUTER_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_OPENROUTER_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available OpenRouter models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_IMAGE_OPENROUTER_MODELS',
    type: 'string' as const,
  },
  AI_IMAGE_SD_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable Stable Diffusion for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_SD_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_COMFYUI_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable ComfyUI for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_COMFYUI_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_FALAI_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable Fal.ai for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_FALAI_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_FALAI_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available Fal.ai models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_IMAGE_FALAI_MODELS',
    type: 'string' as const,
  },
  AI_IMAGE_WORKERSAI_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable Cloudflare Workers AI for image generation',
    encrypted: false,
    envVar: 'AI_IMAGE_WORKERSAI_ENABLED',
    type: 'boolean' as const,
  },
  AI_IMAGE_WORKERSAI_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available Workers AI models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_IMAGE_WORKERSAI_MODELS',
    type: 'string' as const,
  },
  AI_IMAGE_CUSTOM_SIZES: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of custom image size profiles',
    encrypted: false,
    envVar: 'AI_IMAGE_CUSTOM_SIZES',
    type: 'string' as const,
  },

  // ============================================================================
  // Text-to-Text AI Settings
  // ============================================================================
  AI_TEXT_ENABLED: {
    category: 'ai' as ConfigCategory,
    description: 'Enable AI text-to-text features (linting, prompt optimization)',
    encrypted: false,
    envVar: 'AI_TEXT_ENABLED',
    type: 'boolean' as const,
  },
  AI_TEXT_DEFAULT_PROVIDER: {
    category: 'ai' as ConfigCategory,
    description: 'Default text-to-text provider (openai, openrouter, anthropic)',
    encrypted: false,
    envVar: 'AI_TEXT_DEFAULT_PROVIDER',
    type: 'string' as const,
  },
  AI_TEXT_LINT_MODEL: {
    category: 'ai' as ConfigCategory,
    description: 'Model to use for AI linting (e.g., gpt-6-luna, claude-haiku-5-5)',
    encrypted: false,
    envVar: 'AI_TEXT_LINT_MODEL',
    type: 'string' as const,
  },
  AI_TEXT_LINT_PROMPT: {
    category: 'ai' as ConfigCategory,
    description: 'Custom system prompt for AI linting (leave empty for default)',
    encrypted: false,
    envVar: 'AI_TEXT_LINT_PROMPT',
    type: 'string' as const,
  },
  AI_TEXT_IMAGE_PROMPT_MODEL: {
    category: 'ai' as ConfigCategory,
    description: 'Model to use for image prompt optimization',
    encrypted: false,
    envVar: 'AI_TEXT_IMAGE_PROMPT_MODEL',
    type: 'string' as const,
  },
  AI_TEXT_IMAGE_PROMPT_TEMPLATE: {
    category: 'ai' as ConfigCategory,
    description: 'Custom system prompt for image prompt optimization (leave empty for default)',
    encrypted: false,
    envVar: 'AI_TEXT_IMAGE_PROMPT_TEMPLATE',
    type: 'string' as const,
  },
  AI_TEXT_OPENAI_ENABLED: {
    category: 'ai' as ConfigCategory,
    description:
      'Whether texts may be sent to OpenAI (AI review, prompt optimization). On until it is switched off.',
    encrypted: false,
    envVar: 'AI_TEXT_OPENAI_ENABLED',
    type: 'boolean' as const,
  },
  AI_TEXT_OPENAI_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available OpenAI text models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_TEXT_OPENAI_MODELS',
    type: 'string' as const,
  },
  AI_TEXT_OPENROUTER_ENABLED: {
    category: 'ai' as ConfigCategory,
    description:
      'Whether texts may be sent to OpenRouter (AI review, prompt optimization). On until it is switched off.',
    encrypted: false,
    envVar: 'AI_TEXT_OPENROUTER_ENABLED',
    type: 'boolean' as const,
  },
  AI_TEXT_OPENROUTER_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available OpenRouter text models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_TEXT_OPENROUTER_MODELS',
    type: 'string' as const,
  },
  AI_TEXT_ANTHROPIC_ENABLED: {
    category: 'ai' as ConfigCategory,
    description:
      'Whether texts may be sent to Anthropic (AI review, prompt optimization). On until it is switched off.',
    encrypted: false,
    envVar: 'AI_TEXT_ANTHROPIC_ENABLED',
    type: 'boolean' as const,
  },
  AI_TEXT_ANTHROPIC_MODELS: {
    category: 'ai' as ConfigCategory,
    description: 'JSON array of available Anthropic models (leave empty for defaults)',
    encrypted: false,
    envVar: 'AI_TEXT_ANTHROPIC_MODELS',
    type: 'string' as const,
  },

  // ============================================================================
  // Email Settings
  // ============================================================================
  EMAIL_ENABLED: {
    category: 'email' as ConfigCategory,
    description: 'Enable transactional email sending (welcome emails, password resets)',
    encrypted: false,
    envVar: 'EMAIL_ENABLED',
    type: 'boolean' as const,
  },
  EMAIL_HOST: {
    category: 'email' as ConfigCategory,
    description: 'SMTP server hostname',
    encrypted: false,
    envVar: 'EMAIL_HOST',
    type: 'string' as const,
  },
  EMAIL_PORT: {
    category: 'email' as ConfigCategory,
    description: 'SMTP server port (e.g. 587 for STARTTLS, 465 for TLS, 25 for none)',
    encrypted: false,
    envVar: 'EMAIL_PORT',
    type: 'string' as const,
  },
  EMAIL_ENCRYPTION: {
    category: 'email' as ConfigCategory,
    description: 'SMTP encryption method: starttls, tls, or none',
    encrypted: false,
    envVar: 'EMAIL_ENCRYPTION',
    type: 'string' as const,
  },
  EMAIL_USERNAME: {
    category: 'email' as ConfigCategory,
    description: 'SMTP authentication username',
    encrypted: false,
    envVar: 'EMAIL_USERNAME',
    type: 'string' as const,
  },
  EMAIL_PASSWORD: {
    category: 'email' as ConfigCategory,
    description: 'SMTP authentication password',
    encrypted: true,
    envVar: 'EMAIL_PASSWORD',
    type: 'string' as const,
  },
  EMAIL_FROM: {
    category: 'email' as ConfigCategory,
    description: 'Sender email address (e.g. noreply@example.com)',
    encrypted: false,
    envVar: 'EMAIL_FROM',
    type: 'string' as const,
  },
  EMAIL_FROM_NAME: {
    category: 'email' as ConfigCategory,
    description: 'Sender display name (e.g. Inkweld)',
    encrypted: false,
    envVar: 'EMAIL_FROM_NAME',
    type: 'string' as const,
  },

  // Appearance settings — the login/home background images and their
  // treatment. Two independent surfaces:
  //   'login' → the pre-auth surfaces (welcome/login, setup, approval-pending,
  //             password + passkey recovery). Nobody is signed in, so this can
  //             only ever be set by an admin.
  //   'home'  → the post-auth surfaces (home, create-project, user profile).
  // Each resolves as: uploaded asset → external URL → bundled default. The
  // login surface falls back to the home surface before the bundled default so
  // an admin who uploads a single branding image gets it on both.
  LOGIN_BACKGROUND_ASSET: {
    category: 'appearance' as ConfigCategory,
    description:
      'Version token for the admin-uploaded login background. Set automatically on upload; ' +
      'empty means no uploaded asset. Used to cache-bust the public image URL.',
    encrypted: false,
    envVar: 'LOGIN_BACKGROUND_ASSET',
    type: 'string' as const,
  },
  HOME_BACKGROUND_ASSET: {
    category: 'appearance' as ConfigCategory,
    description:
      'Version token for the admin-uploaded home background. Set automatically on upload; ' +
      'empty means no uploaded asset. Used to cache-bust the public image URL.',
    encrypted: false,
    envVar: 'HOME_BACKGROUND_ASSET',
    type: 'string' as const,
  },
  LOGIN_BACKGROUND_URL: {
    category: 'appearance' as ConfigCategory,
    description:
      'External image URL for the login/pre-auth background. Only used when no asset has ' +
      'been uploaded. Must be https — viewers load it directly, so their IP reaches that host.',
    encrypted: false,
    envVar: 'LOGIN_BACKGROUND_URL',
    type: 'string' as const,
  },
  HOME_BACKGROUND_URL: {
    category: 'appearance' as ConfigCategory,
    description:
      'External image URL for the home/post-auth background. Only used when no asset has ' +
      'been uploaded. Must be https — viewers load it directly, so their IP reaches that host.',
    encrypted: false,
    envVar: 'HOME_BACKGROUND_URL',
    type: 'string' as const,
  },
  BACKGROUND_OVERLAY_OPACITY: {
    category: 'appearance' as ConfigCategory,
    description:
      'Opacity (0–0.95) of the scrim drawn over the background image to keep text readable. ' +
      'Empty keeps the per-theme defaults (0.5 dark / 0.7 light).',
    encrypted: false,
    envVar: 'BACKGROUND_OVERLAY_OPACITY',
    type: 'string' as const,
  },
  BACKGROUND_BLUR: {
    category: 'appearance' as ConfigCategory,
    description:
      'Blur radius in pixels (0–40) applied to the background image behind the scrim. ' +
      '0 disables the effect entirely (no compositing layer is created).',
    encrypted: false,
    envVar: 'BACKGROUND_BLUR',
    type: 'string' as const,
  },
  USER_BACKGROUND_ENABLED: {
    category: 'appearance' as ConfigCategory,
    description:
      'Allow users to pick their own background from the built-in presets. Only affects the ' +
      "post-auth surfaces — the login background is always the admin's.",
    encrypted: false,
    envVar: 'USER_BACKGROUND_ENABLED',
    type: 'boolean' as const,
  },
  USER_BACKGROUND_UPLOAD_ENABLED: {
    category: 'appearance' as ConfigCategory,
    description:
      'Allow users to upload their own background image (one slot each, stored server-side). ' +
      'Requires USER_BACKGROUND_ENABLED. Off by default because it consumes storage per user.',
    encrypted: false,
    envVar: 'USER_BACKGROUND_UPLOAD_ENABLED',
    type: 'boolean' as const,
  },

  // General settings
  SITE_URL: {
    category: 'general' as ConfigCategory,
    description:
      'Public site URL used in email links and notifications (e.g. https://inkweld.example.com)',
    encrypted: false,
    envVar: 'SITE_URL',
    type: 'string' as const,
  },

  // Legal / compliance links. Shown in the login and registration dialogs
  // when set. Inkweld itself sets only strictly-necessary cookies, so no
  // consent banner is required by default — but operators who enable third
  // party tracking via CUSTOM_*_HTML must link their own policy here.
  PRIVACY_POLICY_URL: {
    category: 'general' as ConfigCategory,
    description: 'URL of the privacy policy shown in login/registration dialogs',
    encrypted: false,
    envVar: 'PRIVACY_POLICY_URL',
    type: 'string' as const,
  },
  TERMS_OF_SERVICE_URL: {
    category: 'general' as ConfigCategory,
    description: 'URL of the terms of service shown in login/registration dialogs',
    encrypted: false,
    envVar: 'TERMS_OF_SERVICE_URL',
    type: 'string' as const,
  },
  // Hosted legal documents. Markdown rendered by the anonymous /privacy and
  // /terms pages. When both a URL and content are set, the content wins and
  // the URL is ignored for that document.
  PRIVACY_POLICY_CONTENT: {
    category: 'general' as ConfigCategory,
    description:
      'Privacy policy text (Markdown) served at /privacy. Takes precedence over the URL.',
    encrypted: false,
    envVar: 'PRIVACY_POLICY_CONTENT',
    type: 'string' as const,
  },
  TERMS_OF_SERVICE_CONTENT: {
    category: 'general' as ConfigCategory,
    description:
      'Terms of service text (Markdown) served at /terms. Takes precedence over the URL.',
    encrypted: false,
    envVar: 'TERMS_OF_SERVICE_CONTENT',
    type: 'string' as const,
  },
  // When on (and at least one legal document is configured) new accounts must
  // tick "I agree" at registration, and existing users are asked to accept
  // again whenever the documents change.
  REQUIRE_POLICY_ACCEPTANCE: {
    category: 'general' as ConfigCategory,
    description:
      'Require users to accept the privacy policy / terms at registration and again whenever they change',
    encrypted: false,
    envVar: 'REQUIRE_POLICY_ACCEPTANCE',
    type: 'boolean' as const,
  },

  // Sync capacity. The default per-user storage allowance in bytes, applied
  // when a user has no individual override (users.syncQuotaBytes IS NULL).
  // Admins can raise an individual's limit without changing this. Stored as a
  // string (config values are text); parsed with parseSyncQuotaBytes so a
  // malformed or negative value falls back to the hard default rather than
  // silently disabling enforcement.
  // Sync capacity (per-user storage quotas). Off by default so upgrading a
  // self-hosted instance never starts refusing uploads; usage is still
  // measured and shown either way.
  SYNC_QUOTA_ENABLED: {
    category: 'general' as ConfigCategory,
    description:
      'Enforce per-user sync capacity. When enabled, media uploads, published files and new projects are refused once an account reaches its allowance. Editing and syncing are never blocked.',
    encrypted: false,
    envVar: 'SYNC_QUOTA_ENABLED',
    type: 'boolean' as const,
  },
  SYNC_QUOTA_DEFAULT_BYTES: {
    category: 'general' as ConfigCategory,
    description:
      'Default per-user sync capacity in bytes (default: 104857600 = 100 MB). Individual users can be granted more.',
    encrypted: false,
    envVar: 'SYNC_QUOTA_DEFAULT_BYTES',
    type: 'string' as const,
  },

  // Custom HTML injection slots. Raw HTML injected into every served page —
  // NOT sanitized by design (that is the feature). Admins can add analytics,
  // consent-manager scripts, verification meta tags, etc. Only expose this
  // trust boundary to trusted admins (requireAdmin already gates writes).
  CUSTOM_HEAD_HTML: {
    category: 'general' as ConfigCategory,
    description:
      'Raw HTML injected into the <head> of every served page (analytics, consent manager, meta tags). Injected verbatim — only safe values from trusted admins.',
    encrypted: false,
    envVar: 'CUSTOM_HEAD_HTML',
    type: 'string' as const,
  },
  CUSTOM_BODY_HTML: {
    category: 'general' as ConfigCategory,
    description:
      'Raw HTML injected at the end of <body> of every served page (tracking pixels, chat widgets). Injected verbatim — only safe values from trusted admins.',
    encrypted: false,
    envVar: 'CUSTOM_BODY_HTML',
    type: 'string' as const,
  },
  // Content-Security-Policy sent with the app's index.html (see utils/csp.ts).
  // Inline and <script src> scripts in the custom HTML above are allowed
  // automatically; scripts they load at runtime need their origins listed.
  CONTENT_SECURITY_POLICY_MODE: {
    category: 'general' as ConfigCategory,
    description:
      'Content-Security-Policy for the web app: "enforce" (default), "report-only" (log violations in the browser console without blocking) or "off".',
    encrypted: false,
    envVar: 'CONTENT_SECURITY_POLICY_MODE',
    type: 'string' as const,
  },
  CONTENT_SECURITY_POLICY_TRUSTED_SOURCES: {
    category: 'general' as ConfigCategory,
    description:
      'Extra origins allowed to serve scripts, styles, fonts and frames, separated by spaces (e.g. https://www.googletagmanager.com). Needed when custom HTML loads further scripts at runtime.',
    encrypted: false,
    envVar: 'CONTENT_SECURITY_POLICY_TRUSTED_SOURCES',
    type: 'string' as const,
  },
} as const;

export type ConfigKey = keyof typeof CONFIG_KEYS;
