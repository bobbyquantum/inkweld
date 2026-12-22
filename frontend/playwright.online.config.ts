import { defineConfig, devices } from '@playwright/test';

import {
  TEST_API_KEYS,
  TEST_PASSWORDS,
  TEST_SESSION_SECRETS,
} from './e2e/common/test-credentials';
import { getPort } from './e2e/common/free-port';

/**
 * Online E2E Test Configuration
 *
 * This configuration runs tests against both the Angular frontend
 * and the real Bun backend server with an in-memory database.
 *
 * Used for:
 * - Migration tests (offline → server)
 * - Server mode functionality
 * - Authentication flows with real backend
 * - API integration testing
 *
 * Usage:
 *   npm run e2e:online
 *   npm run e2e:online:ci
 */

export default (async () => {
  const frontendPort = await getPort('PLAYWRIGHT_FRONTEND_PORT');
  const backendPort = await getPort('PLAYWRIGHT_BACKEND_PORT');
  const frontendUrl = `http://localhost:${frontendPort}`;
  const backendUrl = `http://localhost:${backendPort}`;

  // Expose ports to globalSetup and test workers via environment variables
  process.env['API_BASE_URL'] = backendUrl;
  process.env['PLAYWRIGHT_FRONTEND_PORT'] = String(frontendPort);
  process.env['PLAYWRIGHT_BACKEND_PORT'] = String(backendPort);
  // Specs that must flip instance-wide flags start their own Bun backend
  // (e2e/common/isolated-backend.ts); only this config can do that.
  process.env['E2E_BACKEND_RUNTIME'] = 'bun';

  return defineConfig({
    testDir: './e2e/online',

    /* Global setup - verifies backend health and admin user exists */
    globalSetup: require.resolve('./e2e/online-setup.ts'),

    /* Run tests in files in parallel */
    fullyParallel: true, // Sequential for database state management

    /* Fail the build on CI if you accidentally left test.only in the source code. */
    forbidOnly: !!process.env['CI'],

    /* Retry failed tests in CI for stability */
    retries: process.env['CI'] ? 1 : 0,

    /* Reporter to use */
    reporter: [['list'], ['html', { open: 'never' }]],

    /* Expect timeout */
    expect: {
      timeout: 45000,
    },

    /* Shared settings for all the projects below */
    use: {
      /* Run with prefers-reduced-motion, as CI browsers do not have a user
         setting. Transitions that cover the page while they play — the
         project cover opening into the editor — then resolve instantly
         instead of holding up clicks and screenshots for a second. */
      reducedMotion: 'reduce',
      /* Base URL to use in actions like `await page.goto('/')` */
      baseURL: frontendUrl,

      /* Action timeout for slow CI environments */
      actionTimeout: 30000,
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
         page's own requests wait. Only service-worker-offline.spec.ts needs it
         and turns it back on. */
      serviceWorkers: 'block',

      /* Ensure each test gets a fresh browser context */
      contextOptions: {
        storageState: undefined,
      },
    },

    /* Configure web servers for both frontend and backend */
    webServer: [
      {
        // Backend server with in-memory database (dedicated e2e port to avoid clashing with dev server)
        command: 'bun src/bun-runner.ts',
        cwd: '../backend',
        url: `${backendUrl}/api/v1/health`,
        reuseExistingServer: false,
        timeout: 60000,
        env: {
          // Inherit existing environment (includes PATH, HOME, etc. needed for Bun to run)
          ...process.env,
          // Override with test-specific values
          NODE_ENV: 'test',
          PORT: String(backendPort),
          DB_TYPE: 'sqlite',
          DB_DATABASE: ':memory:',
          SESSION_SECRET: TEST_SESSION_SECRETS.ONLINE,
          ALLOWED_ORIGINS: frontendUrl,
          USER_APPROVAL_REQUIRED: 'false',
          GITHUB_ENABLED: 'false',
          DATA_PATH: './test-data/e2e',
          // Disable AI kill switch to allow AI feature testing
          AI_KILL_SWITCH: 'false',
          // Enable AI image generation for e2e testing
          AI_IMAGE_ENABLED: 'true',
          // Enable AI text features (auto-review) so the toolbar button
          // shows up and the /review endpoint doesn't 503. The actual LLM
          // call is faked via the mock LLM server started in globalSetup
          // and pointed at by the AI_OPENAI_ENDPOINT config key.
          AI_TEXT_ENABLED: 'true',
          // Fake OpenAI key so /config/features reports aiAutoReview: true.
          // The actual model call is intercepted by the mock LLM server
          // (see e2e/common/mock-llm-server.ts + online-setup.ts).
          OPENAI_API_KEY: TEST_API_KEYS.FAKE_OPENAI,
          // Default admin for e2e tests
          DEFAULT_ADMIN_USERNAME: 'e2e-admin',
          DEFAULT_ADMIN_PASSWORD: TEST_PASSWORDS.ADMIN,
          // Existing online e2e suite assumes classic password login is on
          // (the fixtures register/login users via the password API). Backend
          // production defaults are now passwordless-first per NIST SP 800-63B
          // Rev. 4, so the test backend has to opt back in. The dedicated
          // `passwordless.spec.ts` turns it off on a private backend of its own
          // (e2e/common/isolated-backend.ts), never on this shared one.
          PASSWORD_LOGIN_ENABLED: 'true',
          // Enable email-based passkey recovery so the recovery e2e tests can
          // hit the request endpoint. They don't actually consume the magic
          // link (the token is hashed at rest and SMTP isn't configured); the
          // redeem flow is covered by unit tests + backend integration tests.
          EMAIL_RECOVERY_ENABLED: 'true',
        },
      },
      {
        // Frontend server (dedicated e2e port to avoid clashing with dev server)
        command:
          process.env['E2E_MODE'] === 'prod'
            ? `npx http-server dist/browser -p ${frontendPort} -c-1 --proxy ${frontendUrl}?`
            : `npm start -- --port ${frontendPort}`,
        url: frontendUrl,
        reuseExistingServer: !process.env['CI'],
        timeout: 120000,
      },
    ],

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
