import {
  expect,
  type Page,
  test as base,
  type WebSocketRoute,
} from '@playwright/test';

import { TEST_PASSWORDS } from '../common/test-credentials';

export type { Page };

/**
 * Interface for controlling server availability in tests.
 * Attached to serverUnavailablePage as page.serverControl
 */
export interface ServerControl {
  /** Restore server connectivity (stop blocking requests) */
  restore: () => Promise<void>;
  /** Block server again after restoring */
  block: () => Promise<void>;
  /** Block only specific API endpoints */
  blockEndpoints: (endpoints: string[]) => Promise<void>;
  /** Simulate slow/unreliable network (delays then fails) */
  simulateUnreliable: (delayMs?: number) => Promise<void>;
}

/**
 * Extended Page type with server control methods
 */
export type ServerUnavailablePage = Page & {
  serverControl: ServerControl;
  testCredentials: {
    username: string;
    password: string;
    isServerDown: boolean;
  };
};

/**
 * Page signed in as a freshly registered user, carrying that user's credentials.
 */
export type AuthenticatedPage = Page & {
  testCredentials: {
    username: string;
    password: string;
  };
};

/**
 * Online Test Fixtures
 *
 * These fixtures work with the REAL backend server, not mocked APIs.
 * They provide utilities for setting up different user states and scenarios.
 *
 * The backend runs with an in-memory SQLite database for test isolation.
 */

/**
 * Get the API base URL from Playwright config or environment.
 * Reads from API_BASE_URL env var (set dynamically by playwright configs).
 * Falls back to http://localhost:9333 for manual/legacy runs.
 */
export function getApiBaseUrl(): string {
  // Check for explicit API URL override
  if (process.env['API_BASE_URL']) {
    return process.env['API_BASE_URL'];
  }
  // Use PLAYWRIGHT_BASE_URL if set (used by Docker tests)
  if (process.env['PLAYWRIGHT_BASE_URL']) {
    return process.env['PLAYWRIGHT_BASE_URL'];
  }
  // Default for online tests (backend runs on port 9333)
  return 'http://localhost:9333';
}

/**
 * Makes the API server unreachable for one page: refusing, or just silent. To
 * be called before the page opens its Yjs sockets; those that are open stay
 * connected until the page is reloaded.
 */
export async function controlServer(page: Page) {
  const apiRoutes = `${getApiBaseUrl()}/api/**`;
  let state: 'up' | 'down' | 'silent' = 'up';
  const abortApi = (route: { abort: (code: string) => Promise<void> }) =>
    route.abort('connectionfailed');
  const leaveWaiting = (): void => {};
  const open = new Set<WebSocketRoute>();

  await page.routeWebSocket(/\/api\/v1\/ws\/yjs/, ws => {
    if (state === 'up') {
      open.add(ws).add(ws.connectToServer());
    } else if (state === 'down') {
      void ws.close();
    }
  });

  return {
    async takeDown(): Promise<void> {
      state = 'down';
      await page.route(apiRoutes, abortApi);
    },
    /** What an address out of reach is like: no refusal and no answer. */
    async fallSilent(): Promise<void> {
      state = 'silent';
      await page.route(apiRoutes, leaveWaiting);
    },
    async bringUp(): Promise<void> {
      state = 'up';
      await page.unroute(apiRoutes, abortApi);
    },
    /** The open connections break off, as when a laptop was asleep. */
    async breakConnections(): Promise<void> {
      const broken = [...open];
      open.clear();
      await Promise.all(broken.map(ws => ws.close()));
    },
  };
}

/**
 * Holds back everything a page and the server send each other over the Yjs
 * sockets, so that edits in two browsers are made without either having seen the
 * other's, as when they happen at the same moment.
 */
export async function controlSync(page: Page) {
  let held = false;
  const waiting: Array<() => void> = [];
  const pass = (send: () => void) => {
    if (held) waiting.push(send);
    else send();
  };
  await page.routeWebSocket(/\/api\/v1\/ws\/yjs/, ws => {
    const server = ws.connectToServer();
    ws.onMessage(message => pass(() => server.send(message)));
    server.onMessage(message => pass(() => ws.send(message)));
  });
  return {
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      waiting.splice(0).forEach(send => send());
    },
  };
}

/**
 * Default admin credentials (must match playwright.online.config.ts)
 */
export const DEFAULT_ADMIN = {
  username: 'e2e-admin',
  password: TEST_PASSWORDS.ADMIN,
};

export type OnlineTestFixtures = {
  /**
   * Anonymous page (no authentication).
   * Configured for server mode but not logged in.
   */
  anonymousPage: Page;

  /**
   * Authenticated user page.
   * Creates and logs in a unique test user via the real backend.
   */
  authenticatedPage: AuthenticatedPage;

  /**
   * Admin user page.
   * Logs in the pre-seeded admin user (e2e-admin).
   * Use this for testing admin functionality.
   */
  adminPage: Page;

  /**
   * Offline mode page (configured for offline storage).
   * Used for testing migration scenarios where we switch between modes.
   */
  offlinePage: Page;

  /**
   * Server unavailable page.
   * Configured for server mode but with API requests blocked.
   * Useful for testing local-first fallback behavior.
   */
  serverUnavailablePage: Page;

  /**
   * Whether the authenticated and admin pages start with the user's AI
   * preference on "Allow AI". AI is opt-in per user (default "No AI"), so a
   * spec that exercises AI features sets `test.use({ allowAi: true })`.
   */
  allowAi: boolean;
};

/**
 * Make this page's AI choice win over the one stored on the account, as a
 * choice does that was made in the browser and not sent yet: the app adopts
 * the account's on load otherwise, and an account that never chose is on
 * "No AI". The pre-seeded admin is shared by every worker too, so without
 * this an `allowAi` spec could turn AI on (or off) for another worker's
 * admin page.
 */
async function pinAiChoiceInPage(page: Page, allow: boolean): Promise<void> {
  await page.addInitScript((allowAi: boolean) => {
    localStorage.setItem('inkweld-ai', allowAi ? 'allow' : 'none');
    localStorage.setItem('inkweld-ai-unsynced', '1');
    localStorage.removeItem('inkweld-ai-account');
  }, allow);
}

/**
 * Generate a unique test identifier
 */
function generateTestId(): string {
  return `test-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Extended test with online fixtures
 */
export const test = base.extend<OnlineTestFixtures>({
  allowAi: [false, { option: true }],

  // Anonymous page (no authentication)
  anonymousPage: async ({ browser }, use) => {
    // Create a new context for isolation
    const context = await browser.newContext();
    const page = await context.newPage();

    // Suppress console logs for cleaner test output
    page.on('console', () => {});

    const apiUrl = getApiBaseUrl();

    // Set up app configuration for server mode (v2 format)
    await page.addInitScript((serverUrl: string) => {
      const now = Date.now();
      localStorage.setItem(
        'inkweld-app-config',
        JSON.stringify({
          version: 2,
          activeConfigId: 'server-1',
          configurations: [
            {
              id: 'server-1',
              type: 'server',
              displayName: 'Test Server',
              serverUrl,
              addedAt: now,
              lastUsedAt: now,
            },
          ],
        })
      );

      // Keep the guided tour from auto-starting during unrelated tests
      localStorage.setItem('inkweld-tutorial-autostart', 'off');
    }, apiUrl);

    await use(page);

    // Cleanup
    await context.close();
  },

  // Authenticated user page
  authenticatedPage: async ({ browser, allowAi }, use) => {
    // Create a new context for isolation
    const context = await browser.newContext();
    const page = await context.newPage();
    if (allowAi) await pinAiChoiceInPage(page, true);

    // Suppress console logs for cleaner test output
    page.on('console', () => {});

    const testId = generateTestId();
    const username = `testuser-${testId}`;
    const password = TEST_PASSWORDS.USER;

    // Register and authenticate user via API (before any navigation)
    const token = await authenticateUser(page, username, password, true);

    const apiUrl = getApiBaseUrl();

    // Set up app configuration with auth token in one addInitScript (v2 format)
    await page.addInitScript(
      ({ authToken, serverUrl }: { authToken: string; serverUrl: string }) => {
        const now = Date.now();
        localStorage.setItem(
          'inkweld-app-config',
          JSON.stringify({
            version: 2,
            activeConfigId: 'server-1',
            configurations: [
              {
                id: 'server-1',
                type: 'server',
                displayName: 'Test Server',
                serverUrl,
                addedAt: now,
                lastUsedAt: now,
              },
            ],
          })
        );

        // Store token with server-specific prefix (matches AuthTokenService)
        localStorage.setItem('srv:server-1:auth_token', authToken);

        // Keep the guided tour from auto-starting during unrelated tests
        localStorage.setItem('inkweld-tutorial-autostart', 'off');
      },
      { authToken: token, serverUrl: apiUrl }
    );

    // Capture console logs for debugging (set before navigation)
    const consoleLogs: string[] = [];
    page.on('console', msg => {
      consoleLogs.push(`[${msg.type()}] ${msg.text()}`);
    });

    // Capture network requests to see if auth token is being sent
    const networkRequests: string[] = [];
    page.on('request', request => {
      const auth = request.headers()['authorization'] || 'none';
      networkRequests.push(
        `${request.method()} ${request.url().split('?')[0]} auth=${auth.substring(0, 30)}`
      );
    });

    // Navigate to the app with both config and token already set
    await page.goto('/');

    // Wait for the user menu button to be visible - this is the most reliable
    // indicator that authentication succeeded and the app is fully initialized.
    // Don't wait for `networkidle` first — wrangler dev can hold long-poll/sse
    // connections that prevent it ever firing. Poll the user-menu button
    // directly with a generous timeout; the diagnostic error path runs only
    // if it really doesn't appear.
    try {
      await page
        .locator('[data-testid="user-menu-button"]')
        .waitFor({ timeout: 60000 });
    } catch {
      // If user menu didn't appear, check what state we're in for better error message
      const welcomeHeading = await page
        .locator('[data-testid="welcome-heading"]')
        .isVisible()
        .catch(() => false);
      const approvalPending = page.url().includes('approval-pending');
      const currentUrl = page.url();

      if (welcomeHeading) {
        // Get localStorage state for debugging
        const localStorageState = await page.evaluate(() => {
          const state: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key) {
              state[key] = localStorage.getItem(key)?.substring(0, 100) || '';
            }
          }
          return state;
        });
        throw new Error(
          `authenticatedPage fixture failed: app shows welcome/login screen instead of authenticated state. ` +
            `Token may be invalid or not being sent. URL: ${currentUrl}\n` +
            `Console logs: ${consoleLogs.join('\\n')}\n` +
            `Network requests: ${networkRequests.join('\\n')}\n` +
            `LocalStorage: ${JSON.stringify(localStorageState, null, 2)}`
        );
      } else if (approvalPending) {
        throw new Error(
          `authenticatedPage fixture failed: user is pending approval. URL: ${currentUrl}`
        );
      } else {
        throw new Error(
          `authenticatedPage fixture failed: user menu not visible after 60s. URL: ${currentUrl}`
        );
      }
    }

    // Store credentials for potential later use
    await use(Object.assign(page, { testCredentials: { username, password } }));

    // Cleanup
    await context.close();
  },

  // Admin user page (uses pre-seeded admin)
  adminPage: async ({ browser, allowAi }, use) => {
    // Create a new context for isolation
    const context = await browser.newContext();
    const page = await context.newPage();
    await pinAiChoiceInPage(page, allowAi);

    // Suppress console logs for cleaner test output
    page.on('console', () => {});

    // Login as the pre-seeded admin user (created by DEFAULT_ADMIN_USERNAME/PASSWORD env vars)
    const token = await authenticateUser(
      page,
      DEFAULT_ADMIN.username,
      DEFAULT_ADMIN.password,
      false // login, not register
    );

    const apiUrl = getApiBaseUrl();

    // Set up app configuration with auth token (v2 format)
    await page.addInitScript(
      ({ authToken, serverUrl }: { authToken: string; serverUrl: string }) => {
        const now = Date.now();
        localStorage.setItem(
          'inkweld-app-config',
          JSON.stringify({
            version: 2,
            activeConfigId: 'server-1',
            configurations: [
              {
                id: 'server-1',
                type: 'server',
                displayName: 'Test Server',
                serverUrl,
                addedAt: now,
                lastUsedAt: now,
              },
            ],
          })
        );

        // Store token with server-specific prefix (matches AuthTokenService)
        localStorage.setItem('srv:server-1:auth_token', authToken);

        // Keep the guided tour from auto-starting during unrelated tests
        localStorage.setItem('inkweld-tutorial-autostart', 'off');
      },
      { authToken: token, serverUrl: apiUrl }
    );

    // Navigate to the app with config and token already set
    await page.goto('/');

    // Wait for the user menu button to be visible - this is the most reliable
    // indicator that authentication succeeded and the app is fully initialized.
    // Don't wait for `networkidle` first — wrangler dev can hold long-poll/sse
    // connections that prevent it ever firing. Poll the user-menu button
    // directly with a generous timeout; the diagnostic error path runs only
    // if it really doesn't appear.
    try {
      await page
        .locator('[data-testid="user-menu-button"]')
        .waitFor({ timeout: 60000 });
    } catch {
      // If user menu didn't appear, check what state we're in for better error message
      const welcomeHeading = await page
        .locator('[data-testid="welcome-heading"]')
        .isVisible()
        .catch(() => false);
      const approvalPending = page.url().includes('approval-pending');
      const currentUrl = page.url();

      if (welcomeHeading) {
        throw new Error(
          `adminPage fixture failed: app shows welcome/login screen instead of authenticated state. ` +
            `Token may be invalid or not being sent. URL: ${currentUrl}`
        );
      } else if (approvalPending) {
        throw new Error(
          `adminPage fixture failed: admin user is pending approval. URL: ${currentUrl}`
        );
      } else {
        throw new Error(
          `adminPage fixture failed: user menu not visible after 60s. URL: ${currentUrl}`
        );
      }
    }

    // Store admin credentials for potential later use
    // @ts-expect-error - Dynamic property for test context
    page.testCredentials = {
      username: DEFAULT_ADMIN.username,
      password: DEFAULT_ADMIN.password,
      isAdmin: true,
    };

    await use(page);

    // Cleanup
    await context.close();
  },

  // Offline mode page
  offlinePage: async ({ browser }, use) => {
    // Create a new context for isolation
    const context = await browser.newContext();
    const page = await context.newPage();

    // Suppress console logs for cleaner test output
    page.on('console', () => {});

    const testId = generateTestId();
    const username = `offline-user-${testId}`;

    // Navigate first
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Set up app configuration for offline mode (v2 format, one-time, not on every navigation)
    await page.evaluate(user => {
      const userProfile = {
        id: user,
        username: user,
        name: user,
        enabled: true,
      };

      const now = Date.now();
      localStorage.setItem(
        'inkweld-app-config',
        JSON.stringify({
          version: 2,
          activeConfigId: 'local',
          configurations: [
            {
              id: 'local',
              type: 'local',
              displayName: 'Browser',
              userProfile,
              addedAt: now,
              lastUsedAt: now,
            },
          ],
        })
      );

      // IMPORTANT: Also set the offline user directly so OfflineUserService recognizes authentication
      localStorage.setItem(
        'local:inkweld-local-user',
        JSON.stringify(userProfile)
      );

      // Clear any existing offline projects
      localStorage.removeItem('local:inkweld-local-projects');

      // Keep the guided tour from auto-starting during unrelated tests
      localStorage.setItem('inkweld-tutorial-autostart', 'off');
    }, username);

    // Reload to apply the configuration
    await page.reload({ waitUntil: 'domcontentloaded' });

    await use(page);

    // Cleanup
    await context.close();
  },

  // Server unavailable page - authenticated user but with API blocked
  serverUnavailablePage: async ({ browser }, use) => {
    // Create a new context for isolation
    const context = await browser.newContext();
    const page = await context.newPage();

    // Suppress console logs for cleaner test output
    page.on('console', () => {});

    const testId = generateTestId();
    // Usernames are at most 39 characters; the test id takes 27.
    const username = `unavail-${testId}`;
    const password = TEST_PASSWORDS.USER;

    const apiUrl = getApiBaseUrl();

    // Step 1: Register and authenticate user FIRST (server must be up)
    const token = await authenticateUser(page, username, password, true);

    // Step 2: Set up app configuration with auth token (v2 format)
    await page.addInitScript(
      ({ authToken, serverUrl }: { authToken: string; serverUrl: string }) => {
        const now = Date.now();
        localStorage.setItem(
          'inkweld-app-config',
          JSON.stringify({
            version: 2,
            activeConfigId: 'server-1',
            configurations: [
              {
                id: 'server-1',
                type: 'server',
                displayName: 'Test Server',
                serverUrl,
                addedAt: now,
                lastUsedAt: now,
              },
            ],
          })
        );
        // Store token with server-specific prefix (matches AuthTokenService)
        localStorage.setItem('srv:server-1:auth_token', authToken);

        // Keep the guided tour from auto-starting during unrelated tests
        localStorage.setItem('inkweld-tutorial-autostart', 'off');
      },
      { authToken: token, serverUrl: apiUrl }
    );

    // Step 3: Navigate to app and confirm auth works while server is up
    await page.goto('/');

    // Wait for auth to complete — poll the user menu button directly
    // (don't wait for networkidle first; wrangler dev can hold
    // long-poll/sse connections that prevent it ever firing).
    try {
      await page
        .locator('[data-testid="user-menu-button"]')
        .waitFor({ timeout: 60000 });
    } catch {
      throw new Error(
        `serverUnavailablePage fixture failed: authentication did not complete. URL: ${page.url()}`
      );
    }

    // Step 4: NOW block the server to simulate it going down
    await page.route(`${apiUrl}/**`, async route => {
      await route.abort('connectionfailed');
    });

    // Also block WebSocket connections to simulate full server unavailability
    await page.route('ws://**', async route => {
      await route.abort('connectionfailed');
    });

    // Attach helper methods to the page for dynamic control
    // @ts-expect-error - Dynamic property for test context
    page.serverControl = {
      /**
       * Restore server connectivity (stop blocking requests)
       */
      restore: async () => {
        await page.unroute(`${apiUrl}/**`);
        await page.unroute('ws://**');
      },
      /**
       * Block server again after restoring
       */
      block: async () => {
        await page.route(`${apiUrl}/**`, async route => {
          await route.abort('connectionfailed');
        });
        await page.route('ws://**', async route => {
          await route.abort('connectionfailed');
        });
      },
      /**
       * Block only specific API endpoints
       */
      blockEndpoints: async (endpoints: string[]) => {
        for (const endpoint of endpoints) {
          await page.route(`${apiUrl}${endpoint}`, async route => {
            await route.abort('connectionfailed');
          });
        }
      },
      /**
       * Simulate slow/unreliable network (delays then fails)
       */
      simulateUnreliable: async (delayMs: number = 3000) => {
        await page.unroute(`${apiUrl}/**`);
        await page.route(`${apiUrl}/**`, async route => {
          await new Promise(resolve => setTimeout(resolve, delayMs));
          await route.abort('connectionfailed');
        });
      },
    };

    // Store test credentials for reference
    // @ts-expect-error - Dynamic property for test context
    page.testCredentials = {
      username,
      password,
      isServerDown: true,
    };

    await use(page);

    // Cleanup
    await context.close();
  },
});

/**
 * Helper to authenticate user and store token for API requests
 * @param page - Playwright page
 * @param username - Username
 * @param password - Password
 * @param isRegister - Whether to register (true) or login (false)
 */
export async function authenticateUser(
  page: Page,
  username: string,
  password: string,
  isRegister: boolean = true
): Promise<string> {
  const apiUrl = getApiBaseUrl();
  const maxRetries = 3;
  const retryDelay = 500;

  if (isRegister) {
    // Register via API with retry for network issues, which can happen when
    // the server is under heavy load during parallel tests
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      // A short suffix keeps the name within the 39-character limit.
      const usernameToTry = attempt > 1 ? `${username}-r${attempt}` : username;

      let registerResponse;
      try {
        registerResponse = await page.request.post(
          `${apiUrl}/api/v1/auth/register`,
          {
            data: {
              username: usernameToTry,
              password,
            },
          }
        );
      } catch (networkError) {
        // Handle network errors (socket hang up, connection refused, etc.)
        if (attempt < maxRetries) {
          console.warn(
            `Network error during registration (attempt ${attempt}/${maxRetries}):`,
            networkError
          );
          await new Promise(r => setTimeout(r, retryDelay * attempt));
          continue;
        }
        throw new Error(
          `Registration failed after ${maxRetries} network error attempts: ${String(networkError)}`,
          { cause: networkError }
        );
      }

      if (!registerResponse.ok()) {
        throw new Error(
          `Registration failed: ${registerResponse.status()} ${await registerResponse.text()}`
        );
      }

      const registerData = (await registerResponse.json()) as {
        token?: string;
        requiresApproval?: boolean;
        message?: string;
      };

      if (registerData.requiresApproval) {
        throw new Error(
          `Registration requires approval - USER_APPROVAL_REQUIRED may be incorrectly set. ` +
            `Message: ${registerData.message}`
        );
      }

      if (!registerData.token) {
        throw new Error(
          `Registration succeeded but no token returned. Response: ${JSON.stringify(registerData)}`
        );
      }

      return registerData.token;
    }

    throw new Error('Registration failed after max retries');
  } else {
    // Login via API
    const loginResponse = await page.request.post(
      `${apiUrl}/api/v1/auth/login`,
      {
        data: {
          username,
          password,
        },
      }
    );

    if (!loginResponse.ok()) {
      throw new Error(
        `Login failed: ${loginResponse.status()} ${await loginResponse.text()}`
      );
    }

    const loginData = (await loginResponse.json()) as { token: string };
    return loginData.token;
  }
}

/**
 * Helper to register a user via UI (for tests that need to go through the full flow)
 */
export async function registerUser(
  page: Page,
  username: string,
  password: string
): Promise<void> {
  // Go to home page and open register dialog
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  // Click the register button on the welcome section to open the dialog
  await page.locator('[data-testid="welcome-register-button"]').click();

  // Wait for the dialog to appear
  await expect(page.getByTestId('register-dialog')).toBeVisible();

  // Wait for OAuth providers to load (which enables the register button once form is valid)
  // Register button remains disabled until providersLoaded is true
  const loadingSpinner = page.locator(
    'mat-dialog-container mat-progress-spinner'
  );
  if (await loadingSpinner.isVisible().catch(() => false)) {
    await loadingSpinner.waitFor({ state: 'hidden' });
  }

  await page.locator('[data-testid="username-input"]').fill(username);
  await page.locator('[data-testid="username-input"]').blur();

  // Wait for username availability check (async validation) with retry pattern
  // Sometimes the check takes a moment to complete
  await expect(
    page.locator('[data-testid="username-available-icon"]')
  ).toBeVisible();

  await page.locator('[data-testid="password-input"]').fill(password);
  await page.locator('[data-testid="confirm-password-input"]').fill(password);

  // Blur the last field to trigger validation
  await page.locator('[data-testid="confirm-password-input"]').blur();

  // Wait for the form to be valid: the register button stays disabled until
  // validation passes. Use toPass for resilience against race conditions.
  const registerButton = page.locator(
    'mat-dialog-container [data-testid="register-button"]'
  );
  await expect(async () => {
    await expect(registerButton).toBeEnabled();
  }).toPass();

  // Click register and wait for dialog to close
  await registerButton.click();

  // Wait for dialog to close (indicates success)
  await expect(page.getByTestId('register-dialog')).toBeHidden();

  // Verify token was stored (registration should auto-login)
  // Note: Token is stored with server-specific prefix (srv:server-1:auth_token)
  const token = await page.evaluate(() => {
    // Check for prefixed token first (new format), fallback to old format
    return (
      localStorage.getItem('srv:server-1:auth_token') ||
      localStorage.getItem('auth_token')
    );
  });
  if (!token) {
    throw new Error(
      'registerUser: Expected auth_token in localStorage after registration, but none found'
    );
  }

  // Wait for the user menu to appear (indicates successful authentication)
  try {
    await expect(
      page.locator('[data-testid="user-menu-button"]')
    ).toBeVisible();
  } catch {
    // Log diagnostic info
    const url = page.url();
    const hasToken = await page.evaluate(() => {
      return !!(
        localStorage.getItem('srv:server-1:auth_token') ||
        localStorage.getItem('auth_token')
      );
    });
    throw new Error(
      `registerUser: User menu not visible after registration. ` +
        `URL: ${url}, Has token: ${hasToken}`
    );
  }
}

/**
 * Helper to create a project via UI
 */
export async function createProject(
  page: Page,
  title: string,
  slug: string,
  description?: string
): Promise<void> {
  await page.goto('/create-project');

  // Verify we're on the create project page (not redirected to login)
  const url = page.url();
  if (url.includes('welcome') || url.includes('login')) {
    throw new Error(
      `createProject: Expected /create-project but landed on ${url}. ` +
        `Token in localStorage: ${await page.evaluate(() => localStorage.getItem('srv:server-1:auth_token') || localStorage.getItem('auth_token'))}`
    );
  }

  // Step 1: Worldbuilding (Empty), a project with just a README
  // (readme-001) that these specs build on. Not the default, which is Novel.
  await page.getByTestId('template-group-worldbuilding').click();
  await page.getByTestId('template-worldbuilding-empty').click();
  await page.getByRole('button', { name: /next/i }).click();

  // Wait for Step 2 elements to be visible
  await expect(
    page.locator('[data-testid="project-title-input"]')
  ).toBeVisible();

  // Step 2: Fill in project details
  await page.locator('[data-testid="project-title-input"]').fill(title);
  await page.locator('[data-testid="project-slug-input"]').fill(slug);

  if (description) {
    await page
      .locator('[data-testid="project-description-input"]')
      .fill(description);
  }

  await page.locator('[data-testid="create-project-button"]').click();

  // Wait for navigation to project page
  await expect(page).toHaveURL(new RegExp(`.*${slug}.*`));
}

/**
 * Helper to create an offline project
 */
export async function createOfflineProject(
  page: Page,
  title: string,
  slug: string,
  description?: string
): Promise<void> {
  // Navigate directly to create project page
  await page.goto('/create-project');
  await page.waitForLoadState('domcontentloaded');

  // Step 1: Worldbuilding (Empty), a project with just a README
  // (readme-001) that these specs build on. Not the default, which is Novel.
  await page.getByTestId('template-group-worldbuilding').click();
  await page.getByTestId('template-worldbuilding-empty').click();
  await page.getByRole('button', { name: /next/i }).click();

  // Wait for Step 2 elements to be visible
  await expect(
    page.locator('[data-testid="project-title-input"]')
  ).toBeVisible();

  // Step 2: Fill project form using data-testids
  await page.locator('[data-testid="project-title-input"]').fill(title);
  await page.locator('[data-testid="project-slug-input"]').fill(slug);

  if (description) {
    await page
      .locator('[data-testid="project-description-input"]')
      .fill(description);
  }

  // Submit form
  await page.locator('[data-testid="create-project-button"]').click();

  // Wait for project to be created (URL changes to project page)
  await expect(page).toHaveURL(new RegExp(`.*${slug}.*`));

  // Wait for localStorage to be updated by checking it directly
  await page.waitForFunction(expectedSlug => {
    const stored = localStorage.getItem('local:inkweld-local-projects');
    if (!stored) return false;
    try {
      const projects = JSON.parse(stored) as Array<{ slug: string }>;
      return (
        Array.isArray(projects) && projects.some(p => p.slug === expectedSlug)
      );
    } catch {
      return false;
    }
  }, slug);
}

/**
 * Helper to open user settings
 */
export async function openUserSettings(page: Page): Promise<void> {
  // Look for user menu button by data-testid only (no fallback)
  const userMenuButton = page.locator('[data-testid="user-menu-button"]');

  // Wait for button to be visible
  await userMenuButton.waitFor();
  await userMenuButton.click();

  // Click settings option
  const settingsOption = page.getByRole('menuitem', { name: /settings/i });
  await settingsOption.waitFor();
  await settingsOption.click();
}

/**
 * Helper to verify offline project exists in localStorage
 */
export async function getOfflineProjects(
  page: Page
): Promise<Array<{ slug: string }>> {
  return page.evaluate(() => {
    const stored = localStorage.getItem('local:inkweld-local-projects');
    return stored ? (JSON.parse(stored) as Array<{ slug: string }>) : [];
  });
}

/**
 * Helper to verify app mode (supports both v1 and v2 config formats)
 */
export async function getAppMode(page: Page): Promise<string> {
  return page.evaluate(() => {
    const config = localStorage.getItem('inkweld-app-config');
    if (!config) return 'unknown';
    const parsed = JSON.parse(config) as {
      mode?: string;
      version?: number;
      activeConfigId?: string;
      configurations?: Array<{ id: string; type: string }>;
    };
    // v2 format
    if (parsed.version === 2) {
      const activeConfig = parsed.configurations?.find(
        c => c.id === parsed.activeConfigId
      );
      return activeConfig?.type || 'unknown';
    }
    // v1 format (legacy)
    return parsed.mode || 'unknown';
  });
}

// Re-export expect
export { expect } from '@playwright/test';

// Re-export common helpers
export * from '../common';
