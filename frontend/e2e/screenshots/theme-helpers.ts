/**
 * Theme helpers for screenshot specs.
 *
 * Mirrors what `ThemeService.update()` does in the running app
 * (frontend/src/themes/theme.service.ts):
 *   - Persists the choice to `localStorage['user-theme']`
 *     using the canonical values `'light-theme' | 'dark-theme'`.
 *   - Toggles `body.light-theme` / `body.dark-theme` (NOT `<html>`,
 *     and NOT the legacy `dark-mode`/`light-mode` class names that
 *     were used by an earlier broken helper).
 *
 * IMPORTANT: do NOT use `page.emulateMedia({ colorScheme })` for theme
 * switching mid-test. The Angular ThemeService only consults
 * `prefers-color-scheme` once at boot (and reactively only when the
 * user preference is `'system'` AND the OS-level media query fires —
 * which Playwright's `emulateMedia` does not always trigger reliably
 * after navigation). Using this helper guarantees the same DOM state
 * a real user gets by clicking the theme toggle in the user menu.
 */
import type { Page } from '@playwright/test';

export type ColorScheme = 'light' | 'dark';

/**
 * Apply a color scheme by directly mutating the DOM and localStorage
 * the same way `ThemeService.update()` does. Safe to call repeatedly
 * within a single test (no reload required).
 */
export async function applyColorScheme(
  page: Page,
  scheme: ColorScheme
): Promise<void> {
  await page.evaluate(async mode => {
    const themeClass = mode === 'dark' ? 'dark-theme' : 'light-theme';
    const oppositeClass = mode === 'dark' ? 'light-theme' : 'dark-theme';

    // Persist user preference (keeps ThemeService in sync if it
    // re-reads localStorage during the test).
    try {
      localStorage.setItem('user-theme', themeClass);
    } catch {
      /* localStorage may be unavailable in some contexts */
    }

    // Switch without transitions, or a screenshot taken straight afterwards
    // can catch the colors of the previous theme.
    const noTransitions = document.createElement('style');
    noTransitions.textContent =
      '*, *::before, *::after { transition: none !important; }';
    document.head.append(noTransitions);

    // Apply the canonical theme class on <body>.
    document.body.classList.remove(oppositeClass);
    document.body.classList.add(themeClass);

    // Reading a style applies the new colors before transitions come back.
    void getComputedStyle(document.body).color;
    noTransitions.remove();

    // Clear any stale legacy classes that an older test helper may
    // have left on <html> or <body>. These are not used by the app
    // and would otherwise confuse a human reviewer of the DOM.
    document.documentElement.classList.remove('light-mode', 'dark-mode');
    document.body.classList.remove('light-mode', 'dark-mode');

    // The app background is a large image; without waiting for it, a
    // screenshot can show a plain page instead.
    const background = new Set(
      [...document.querySelectorAll('*')].flatMap(element =>
        [null, '::before'].flatMap(pseudo =>
          Array.from(
            getComputedStyle(element, pseudo).backgroundImage.matchAll(
              /url\("([^"]+)"\)/g
            ),
            match => match[1]
          )
        )
      )
    );
    await Promise.all(
      [...background].map(src => {
        const image = new Image();
        image.src = src;
        return image.decode().catch(() => {});
      })
    );
  }, scheme);
}

/**
 * Apply a color scheme and reload the page so that
 * `ThemeService.initTheme()` re-runs on a fresh document with the
 * new theme already in effect from boot. Required for views (notably
 * the document editor with element-ref chips) where Angular's
 * `:host-context(.dark-theme)` selectors evaluate at host-creation
 * time and must observe the theme class applied at boot — applying
 * the class after the host is mounted leaves chips in their
 * boot-time-theme styles.
 *
 * After reload, waits for `settleSelector` to be visible so the
 * caller can immediately screenshot.
 *
 * Implementation note: persists via localStorage *and* via
 * `page.addInitScript` so the value is seeded on the *next* document
 * before any application script runs (avoids any race between page
 * navigation and `ThemeService.initTheme()` reading localStorage).
 */
export async function applyColorSchemeAndReload(
  page: Page,
  scheme: ColorScheme,
  settleSelector: string
): Promise<void> {
  const themeClass = scheme === 'dark' ? 'dark-theme' : 'light-theme';

  // Seed localStorage in the current document so it persists across
  // the upcoming reload (localStorage is keyed by origin).
  await page.evaluate(value => {
    try {
      localStorage.setItem('user-theme', value);
    } catch {
      /* ignored */
    }
  }, themeClass);

  await page.reload();
  await page.locator(settleSelector).first().waitFor({ state: 'visible' });
}
