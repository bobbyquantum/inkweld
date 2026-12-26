import { eq, sql } from 'drizzle-orm';
import { users } from '../db/schema/users';
import type { DatabaseInstance } from '../types/context';
import { configService } from './config.service';
import { logger } from './logger.service';

/**
 * The two independently themeable background surfaces.
 *
 * - `login` covers the pre-auth pages (welcome/login, setup, approval-pending,
 *   password and passkey recovery). Nobody is signed in when they render, so
 *   only an admin can ever influence them.
 * - `home` covers the post-auth pages (home, create-project, user profile),
 *   where a user's own choice may take precedence.
 */
export const BACKGROUND_SURFACES = ['login', 'home'] as const;
export type BackgroundSurface = (typeof BACKGROUND_SURFACES)[number];

export function isBackgroundSurface(value: string): value is BackgroundSurface {
  return (BACKGROUND_SURFACES as readonly string[]).includes(value);
}

/**
 * Built-in background presets a user may choose from.
 *
 * The ids are duplicated in the frontend (`BACKGROUND_PRESETS` in
 * `frontend/src/app/config/background-presets.ts`), which owns the actual
 * visuals — all but `bundled` are pure CSS gradients, so nothing is stored
 * server-side. The list lives here too so a preference can be validated rather
 * than trusted, and the two must be kept in step.
 */
export const BACKGROUND_PRESET_IDS = [
  'bundled',
  'foundry',
  'lighthouse',
  'orrery',
  'highlands',
  'ink',
  'midnight',
  'dusk',
  'forest',
  'parchment',
  'slate',
  'none',
] as const;
export type BackgroundPresetId = (typeof BACKGROUND_PRESET_IDS)[number];

/** How a resolved background gets its image. */
export type BackgroundSource = 'default' | 'asset' | 'url';

export interface SurfaceBackground {
  source: BackgroundSource;
  /**
   * For `asset`, a server-relative API path (the client prefixes its server
   * URL). For `url`, the absolute external URL. Null for `default`, meaning
   * the client's own bundled image.
   */
  value: string | null;
}

/** What a user has chosen for their own post-auth background. */
export interface BackgroundPreference {
  /**
   * - `default` follows whatever the admin configured.
   * - `preset` uses one of {@link BACKGROUND_PRESET_IDS}.
   * - `upload` uses the image the user uploaded.
   */
  kind: 'default' | 'preset' | 'upload';
  presetId?: BackgroundPresetId;
}

/**
 * What a user has chosen as the backdrop of their own public profile page.
 *
 * Separate from {@link BackgroundPreference} because the audience differs: the
 * app background is seen only by the user, the profile background by everyone
 * who can see the profile. Uploads are therefore not an option here — the
 * banner is the personal image slot for the profile — and `plain` (the theme's
 * own surface colour) is the default so a fresh profile stays uncluttered.
 */
export type ProfileBackgroundPreference =
  { kind: 'plain' } | { kind: 'preset'; presetId: BackgroundPresetId };

/** Device-independent per-user UI preferences (the `users.preferences` JSON). */
export interface UserPreferences {
  background?: BackgroundPreference;
  profileBackground?: ProfileBackgroundPreference;
  /**
   * The user's "No AI / Allow AI" choice, so it follows them to every device.
   * Absent until they first choose (or until a browser that already had a
   * choice signs in and uploads it).
   */
  aiAllowed?: boolean;
}

/**
 * Parse a `users.preferences` blob. Malformed JSON is treated as empty rather
 * than fatal — a corrupt blob should not lock someone out of the app.
 */
export function parseUserPreferences(raw: string | null | undefined): UserPreferences {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as UserPreferences;
    }
  } catch {
    logger.warn('Appearance', 'Discarding unparseable user preferences blob');
  }
  return {};
}

/**
 * The stored "No AI / Allow AI" choice from a `users.preferences` blob, or
 * `null` when the user has never chosen. Only ever sent to the user themself.
 */
export function aiAllowedFromPreferences(raw: string | null | undefined): boolean | null {
  const value = parseUserPreferences(raw).aiAllowed;
  return typeof value === 'boolean' ? value : null;
}

export function isBackgroundPresetId(value: unknown): value is BackgroundPresetId {
  return typeof value === 'string' && (BACKGROUND_PRESET_IDS as readonly string[]).includes(value);
}

/**
 * Normalise a stored profile background so callers never see an invalid one.
 * A preset that has since been removed, or a `preset` kind with no id, both
 * degrade to `plain` rather than surfacing as an error on a public page.
 */
export function resolveProfileBackground(
  stored: ProfileBackgroundPreference | undefined
): ProfileBackgroundPreference {
  if (stored?.kind === 'preset' && isBackgroundPresetId(stored.presetId)) {
    return { kind: 'preset', presetId: stored.presetId };
  }
  return { kind: 'plain' };
}

export interface AppearanceConfig {
  login: SurfaceBackground;
  home: SurfaceBackground;
  /**
   * Opacity of the scrim over the background image, or null to keep the
   * per-theme defaults (0.5 dark / 0.7 light).
   */
  overlayOpacity: number | null;
  /** Blur radius in pixels applied behind the scrim. 0 disables the effect. */
  blur: number;
  userBackgroundEnabled: boolean;
  userBackgroundUploadEnabled: boolean;
}

/** Public path serving an admin-uploaded background for a surface. */
export function brandingAssetPath(surface: BackgroundSurface, version: string): string {
  return `/api/v1/appearance/background/${surface}?v=${encodeURIComponent(version)}`;
}

/** Storage slot key for an admin-uploaded background. */
export function brandingSlotKey(surface: BackgroundSurface): string {
  return `background-${surface}`;
}

/**
 * Accept an external background URL only if it is an absolute https URL and
 * contains nothing that could break out of the CSS `url("…")` token the client
 * builds from it. Plain http is refused: the app itself is served over https,
 * so browsers would block the image as mixed content anyway. The client sanitises too, but a value that can never be
 * rendered safely has no business being served in the first place.
 */
export function isSafeExternalImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }

  // Quotes, parens, backslashes and whitespace would all let a value escape
  // the url("…") wrapper; control characters are never legitimate here.
  // eslint-disable-next-line no-control-regex -- deliberately rejecting control chars
  if (/["'()\\\s]|[\u0000-\u001f\u007f]/.test(trimmed)) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Clamp an admin-entered overlay opacity. Returns null when unset or
 * unparseable so the client keeps its per-theme defaults rather than snapping
 * to an arbitrary number.
 */
export function parseOverlayOpacity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.min(0.95, Math.max(0, parsed));
}

/** Clamp an admin-entered blur radius to a sane pixel range. */
export function parseBlur(raw: string): number {
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.min(40, Math.round(parsed));
}

class AppearanceService {
  /**
   * Resolve one surface: uploaded asset wins over external URL, which wins
   * over the client's bundled default.
   */
  private async resolveSurface(
    db: DatabaseInstance,
    surface: BackgroundSurface
  ): Promise<SurfaceBackground> {
    const assetKey = surface === 'login' ? 'LOGIN_BACKGROUND_ASSET' : 'HOME_BACKGROUND_ASSET';
    const urlKey = surface === 'login' ? 'LOGIN_BACKGROUND_URL' : 'HOME_BACKGROUND_URL';

    const asset = (await configService.get(db, assetKey)).value.trim();
    if (asset) {
      return { source: 'asset', value: brandingAssetPath(surface, asset) };
    }

    const url = (await configService.get(db, urlKey)).value.trim();
    if (url) {
      if (isSafeExternalImageUrl(url)) {
        return { source: 'url', value: url };
      }
      logger.warn('Appearance', `Ignoring unsafe ${urlKey} value; falling back to default`);
    }

    return { source: 'default', value: null };
  }

  /**
   * Build the public appearance payload. Served unauthenticated because the
   * login page needs it before anyone can sign in.
   */
  async getConfig(db: DatabaseInstance): Promise<AppearanceConfig> {
    const [home, login] = await Promise.all([
      this.resolveSurface(db, 'home'),
      this.resolveSurface(db, 'login'),
    ]);

    const [overlayRaw, blurRaw, userEnabled, userUploadEnabled] = await Promise.all([
      configService.get(db, 'BACKGROUND_OVERLAY_OPACITY'),
      configService.get(db, 'BACKGROUND_BLUR'),
      configService.getBoolean(db, 'USER_BACKGROUND_ENABLED'),
      configService.getBoolean(db, 'USER_BACKGROUND_UPLOAD_ENABLED'),
    ]);

    return {
      // An admin who uploads a single branding image almost always wants it on
      // both surfaces, so an unset login background inherits the home one
      // rather than dropping back to the bundled default.
      login: login.source === 'default' ? home : login,
      home,
      overlayOpacity: parseOverlayOpacity(overlayRaw.value),
      blur: parseBlur(blurRaw.value),
      userBackgroundEnabled: userEnabled,
      // Uploads are meaningless when personalisation as a whole is off.
      userBackgroundUploadEnabled: userEnabled && userUploadEnabled,
    };
  }

  /** Read a user's stored preferences (see {@link parseUserPreferences}). */
  async getPreferences(db: DatabaseInstance, userId: string): Promise<UserPreferences> {
    // Full-row select rather than a projection: the DatabaseInstance union
    // (Bun / better-sqlite / D1) only agrees on the unprojected overload.
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return parseUserPreferences(rows[0]?.preferences);
  }

  /** The user's profile background, normalised (see {@link resolveProfileBackground}). */
  async getProfileBackground(
    db: DatabaseInstance,
    userId: string
  ): Promise<ProfileBackgroundPreference> {
    const preferences = await this.getPreferences(db, userId);
    return resolveProfileBackground(preferences.profileBackground);
  }

  /**
   * Write one key of the preferences blob in a single statement.
   *
   * `json_set` runs inside SQLite, so two requests updating different keys at
   * once (say, the app background and the profile background) cannot clobber
   * each other the way a read-modify-write of the whole blob could. A blob that
   * is null or corrupt is treated as empty rather than failing the write.
   */
  private async setPreferenceKey(
    db: DatabaseInstance,
    userId: string,
    key: keyof UserPreferences,
    value: unknown
  ): Promise<void> {
    const path = `$.${key}`;
    await db
      .update(users)
      .set({
        preferences: sql`json_set(
          CASE WHEN json_valid(${users.preferences}) THEN ${users.preferences} ELSE '{}' END,
          ${path},
          json(${JSON.stringify(value)})
        )`,
      })
      .where(eq(users.id, userId));
  }

  /** Store a profile background choice, normalised. */
  async setProfileBackground(
    db: DatabaseInstance,
    userId: string,
    profileBackground: ProfileBackgroundPreference
  ): Promise<ProfileBackgroundPreference> {
    const normalised = resolveProfileBackground(profileBackground);
    await this.setPreferenceKey(db, userId, 'profileBackground', normalised);
    return normalised;
  }

  /** Store the user's "No AI / Allow AI" choice. */
  async setAiAllowed(db: DatabaseInstance, userId: string, aiAllowed: boolean): Promise<void> {
    await this.setPreferenceKey(db, userId, 'aiAllowed', aiAllowed);
  }

  /** Store a background choice and return the resulting preferences. */
  async setBackgroundPreference(
    db: DatabaseInstance,
    userId: string,
    background: BackgroundPreference
  ): Promise<UserPreferences> {
    await this.setPreferenceKey(db, userId, 'background', background);
    return this.getPreferences(db, userId);
  }
}

export const appearanceService = new AppearanceService();
