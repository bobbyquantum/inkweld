/**
 * Vitest project that runs every story as a test (Storybook's addon-vitest).
 *
 * This is a separate config from `vitest.config.ts`, which the Angular CLI owns
 * for `ng test`. `npm test` runs the unit tests first and then this file via
 * `npm run test:stories`. Each story renders in a real Chromium page (Playwright)
 * and its `play` functions and component assertions run as tests.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import storybookTest from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const here = dirname(fileURLToPath(import.meta.url));

// Optional override for sandboxes whose preinstalled Chromium doesn't match the
// pinned Playwright version. CI leaves it unset and uses `playwright install`.
const executablePath = process.env['CHROMIUM_EXECUTABLE_PATH'] || undefined;

export default defineConfig({
  plugins: [
    storybookTest({
      configDir: join(here, '.storybook'),
    }),
  ],
  // Find every dependency the stories reach before the first test. One found
  // later makes Vite re-optimize and reload the page mid-run, which fails
  // whatever story is running.
  optimizeDeps: {
    entries: ['.storybook/preview.ts', 'src/**/*.stories.ts'],
  },
  test: {
    name: 'storybook',
    // Above the 10 s that `findBy…` waits (.storybook/preview.ts)
    testTimeout: 30_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ launchOptions: { executablePath } }),
      instances: [{ browser: 'chromium' }],
    },
  },
});
