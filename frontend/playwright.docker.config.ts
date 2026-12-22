import { defineConfig, devices } from '@playwright/test';

import { getPort } from './e2e/common/free-port';

/**
 * Docker E2E Test Configuration
 *
 * This configuration runs the online e2e tests against the production
 * Docker image to verify that the container builds and runs correctly.
 *
 * Prerequisites:
 *   - Docker must be running
 *   - Image will be built automatically via docker compose
 *
 * Usage:
 *   npm run e2e:docker       - Build image and run tests
 *   npm run e2e:docker:ui    - Run with Playwright UI
 *   npm run e2e:docker:debug - Run in debug mode
 *
 * This catches issues like:
 *   - Missing native module builds (leveldown, classic-level, etc.)
 *   - Dockerfile syntax errors
 *   - Runtime environment issues
 *   - Production build problems
 */

export default (async () => {
  const dockerPort = await getPort('PLAYWRIGHT_DOCKER_PORT');

  // Expose to globalSetup so it can map the correct host port
  process.env['PLAYWRIGHT_DOCKER_PORT'] = String(dockerPort);
  process.env['API_BASE_URL'] = `http://localhost:${dockerPort}`;

  return defineConfig({
    // Reuse the online tests - Docker serves both frontend and API on the allocated port
    testDir: './e2e/online',

    /* Needs the mock LLM, which only the online suite starts */
    testIgnore: '**/auto-review.spec.ts',

    /* Fail the build on CI if you accidentally left test.only in the source code. */
    forbidOnly: !!process.env['CI'],

    /* Retry failed tests in CI for stability */
    retries: process.env['CI'] ? 1 : 0,

    /* Reporter to use */
    reporter: [['list'], ['html', { open: 'never' }]],

    /* Test timeout - Docker is slower, needs more time */
    timeout: 60000,

    /* Expect timeout */
    expect: {
      timeout: 30000,
    },

    /* Global setup/teardown for Docker container management */
    globalSetup: './e2e/docker/global-setup.ts',
    globalTeardown: './e2e/docker/global-teardown.ts',

    /* Shared settings for all the projects below */
    use: {
      /* Run with prefers-reduced-motion, as CI browsers do not have a user
         setting. Transitions that cover the page while they play — the
         project cover opening into the editor — then resolve instantly
         instead of holding up clicks and screenshots for a second. */
      reducedMotion: 'reduce',
      /* Base URL - Docker container serves both frontend and backend on the allocated port */
      baseURL: `http://localhost:${dockerPort}`,

      /* Action timeout for slow CI environments */
      actionTimeout: 15000,
      navigationTimeout: 30000,

      /* Trace the first attempt and keep it only when that attempt fails, so
         a flaky test's failing run (not its passing retry) is preserved.
         Traces land in test-results/ and are uploaded by CI. */
      trace: 'retain-on-first-failure',

      /* Screenshot on failure */
      screenshot: 'only-on-failure',

      /* Video on failure */
      video: 'retain-on-failure',

      /* A production build registers the service worker, which then downloads the
         whole app into its cache for every new context: about 4 s in which the
         page's own requests wait. Specs that take the server down need it and
         turn it back on. */
      serviceWorkers: 'block',

      /* Ensure each test gets a fresh browser context */
      contextOptions: {
        storageState: undefined,
      },
    },

    /* No webServer config - Docker container is managed by global setup/teardown */

    /* Configure projects for major browsers */
    projects: [
      {
        name: 'chromium',
        use: { ...devices['Desktop Chrome'] },
      },

      // Uncomment for additional browser coverage
      // {
      //   name: 'firefox',
      //   use: { ...devices['Desktop Firefox'] },
      // },
      // {
      //   name: 'webkit',
      //   use: { ...devices['Desktop Safari'] },
      // },
    ],
  });
})();
