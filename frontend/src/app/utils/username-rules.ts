/**
 * The rule for a new account's username, the same as the server's
 * (`backend/src/schemas/auth.schemas.ts`): 3 to 39 ASCII letters, digits,
 * underscores and hyphens (`\w` is exactly `[A-Za-z0-9_]` without the `u`
 * flag). Only registration checks it; accounts created before the rule keep
 * their usernames.
 */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 39;
export const USERNAME_PATTERN = /^[\w-]+$/;

/**
 * Names that begin an address of the app or of the server (`/settings`,
 * `/public/…`), or that the server's storage uses. New accounts can't take
 * them: the server's rule has the same list (`RESERVED_USERNAMES` and
 * `RESERVED_STORAGE_NAMES`).
 */
const RESERVED_USERNAMES = new Set([
  'admin',
  'setup',
  'reset',
  'create-project',
  'welcome',
  'register',
  'approval-pending',
  'unavailable',
  'forgot-password',
  'reset-password',
  'recover-passkey',
  'about',
  'privacy',
  'terms',
  'delete-account',
  'share',
  'public',
  'settings',
  'messages',
  'oauth',
  'api',
  'assets',
  'static',
  '_next',
  'health',
  'ws',
  'avatars',
  'backgrounds',
  'banners',
  'branding',
  'worldbuilding',
]);

/** Whether a name is reserved. Compared ignoring case, as on the server. */
export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.has(username.toLowerCase());
}

/** Whether a name fits the length and character rule for new usernames. */
export function fitsUsernameRule(username: string): boolean {
  return (
    username.length >= USERNAME_MIN_LENGTH &&
    username.length <= USERNAME_MAX_LENGTH &&
    USERNAME_PATTERN.test(username)
  );
}

/** What keeps a name from being the username of a new profile */
export type UsernameProblem = 'characters' | 'reserved';

/**
 * Why a new profile on this device can't have a username; null when it can.
 * Nobody needs to register it, so it may be shorter than a server allows.
 */
export function usernameProblem(username: string): UsernameProblem | null {
  if (!USERNAME_PATTERN.test(username)) return 'characters';
  return isReservedUsername(username) ? 'reserved' : null;
}
