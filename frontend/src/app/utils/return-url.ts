const RETURN_URL_KEY = 'oauth_return_url';

/** Remember the page to come back to once the user has signed in */
export function saveReturnUrl(url: string): void {
  sessionStorage.setItem(RETURN_URL_KEY, url);
}

/**
 * The page a sign-in should return to, or null. It is handed out once, so a
 * later sign-in doesn't go back to it too.
 */
export function takeReturnUrl(): string | null {
  const url = sessionStorage.getItem(RETURN_URL_KEY);
  sessionStorage.removeItem(RETURN_URL_KEY);
  return url;
}
