/**
 * The Inkweld docs site. Every deployment links to it — inkweld.app, its
 * preview, self-hosted servers and the desktop app — because there is one
 * docs site, built from `main` (`docs/site`, published to GitHub Pages).
 * preview.inkweld.org redirects here.
 */
export const DOCS_ORIGIN = 'https://inkweld.org';

/** Absolute URL of `path` on the docs site */
export function docsUrl(path: string): string {
  return DOCS_ORIGIN + path;
}

/**
 * Privacy policy of the Inkweld app itself (not of any server it connects
 * to — those publish their own at `/privacy`). App stores require a link to it
 * inside the app, in every storage mode, so it is shown on the setup screen
 * and the About page.
 */
export const APP_PRIVACY_POLICY_PATH = '/privacy';

/** What becomes of the projects when the app is installed on an Apple device */
export const APPLE_INSTALL_GUIDE_PATH =
  '/user-guide/getting-started/install-app#iphone-and-ipad';

/** What to do when the browser doesn't store what is written */
export const STORAGE_REFUSAL_GUIDE_PATH =
  '/user-guide/organizing/local-first-design#when-the-browser-doesnt-save';

/** Where each browser has the setting that keeps websites from storing */
export const STORAGE_BLOCKED_GUIDE_PATH =
  '/user-guide/organizing/local-first-design#when-the-browser-blocks-storage';

/** When a browser deletes projects by itself, and how to keep a second copy */
export const STORAGE_DELETION_GUIDE_PATH =
  '/user-guide/organizing/local-first-design#when-the-browser-deletes-by-itself';
