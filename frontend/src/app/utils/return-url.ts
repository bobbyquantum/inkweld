const RETURN_URL_KEY = 'oauth_return_url';
const RETURN_USER_KEY = 'oauth_return_user';

/** Where GitHub and single sign-on logins end; its code works only once */
const SIGN_IN_CALLBACK = /^\/oauth\/callback(?:[/?#]|$)/;

/** Pages that show everybody their own content, so they belong to nobody */
const SHARED_PAGE = /^\/(?:oauth|settings|messages|create-project)(?:[/?#]|$)/;

const normalize = (username: string): string => username.trim().toLowerCase();

/** The `/username/slug` part of a project's address */
const projectOf = (url: string | null): string | undefined =>
  url === null ? undefined : /^\/[^/?#]+\/[^/?#]+/.exec(url)?.[0];

/**
 * Remember the page to come back to once the user has signed in.
 *
 * @param username Who had the page open, when their session expired on it: it
 * is then only handed to them, unless it is a page everybody has. Without a
 * name (a link opened while signed out) it goes to whoever signs in, unless
 * this tab already keeps that project for somebody (pressing Back after their
 * session expired).
 */
export function saveReturnUrl(url: string, username?: string | null): void {
  // Coming back to a used sign-in code would undo every later sign-in
  if (SIGN_IN_CALLBACK.test(url)) return;
  const previous = sessionStorage.getItem(RETURN_URL_KEY);
  sessionStorage.setItem(RETURN_URL_KEY, url);
  if (username && !SHARED_PAGE.test(url)) {
    sessionStorage.setItem(RETURN_USER_KEY, normalize(username));
  } else if (SHARED_PAGE.test(url) || projectOf(url) !== projectOf(previous)) {
    sessionStorage.removeItem(RETURN_USER_KEY);
  }
}

/**
 * The page `username`, who has just signed in, should return to, or null. It
 * is handed out once, so a later sign-in doesn't go back to it too, and a page
 * somebody else had open is dropped.
 */
export function takeReturnUrl(username: string): string | null {
  const url = sessionStorage.getItem(RETURN_URL_KEY);
  const owner = sessionStorage.getItem(RETURN_USER_KEY);
  sessionStorage.removeItem(RETURN_URL_KEY);
  sessionStorage.removeItem(RETURN_USER_KEY);
  return owner === null || owner === normalize(username) ? url : null;
}

/**
 * Where to load the app when it moves to another server profile: the page to
 * come back to if everybody has it, such as an application's request for
 * access, or home. A project's address can be another project there.
 */
export function takeReturnUrlForNewProfile(): string {
  const url = sessionStorage.getItem(RETURN_URL_KEY);
  sessionStorage.removeItem(RETURN_URL_KEY);
  sessionStorage.removeItem(RETURN_USER_KEY);
  return url !== null && SHARED_PAGE.test(url) ? url : '/';
}
