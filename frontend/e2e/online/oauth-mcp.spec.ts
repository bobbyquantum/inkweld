import { type Browser, type Locator, type Page } from '@playwright/test';

import { canStartIsolatedBackend } from '../common/isolated-backend';
import { TEST_PASSWORDS } from '../common/test-credentials';
import { mcpCallTool, performOAuthFlow } from '../mcp/fixtures';
import { authenticateUser, expect, test } from './fixtures';

const API_BASE = process.env['API_BASE_URL'] ?? 'http://localhost:9333';

/**
 * OAuth 2.1 & MCP Discovery / DCR / MCP-auth Tests
 *
 * Pure-HTTP suite consolidated into a single test: discovery endpoints,
 * Dynamic Client Registration, and the unauthenticated MCP rejection check.
 * Uses anonymousPage (no auth) since none of these flows need a session,
 * which avoids paying the auth setup cost N times.
 */
test.describe('OAuth Discovery, DCR, and MCP unauth', () => {
  test('discovery, DCR, and MCP unauth checks', async ({
    anonymousPage: page,
  }) => {
    await test.step('serves Protected Resource Metadata', async () => {
      const response = await page.request.get(
        `${API_BASE}/.well-known/oauth-protected-resource`
      );
      expect(response.ok()).toBeTruthy();
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata['resource']).toBeDefined();
      expect(metadata['authorization_servers']).toBeDefined();
      expect(metadata['scopes_supported']).toBeDefined();
      const scopes = metadata['scopes_supported'] as string[];
      expect(scopes).toContain('mcp:tools');
      expect(scopes).toContain('mcp:resources');
      expect(scopes).toContain('read:project');
    });

    await test.step('serves path-specific Protected Resource Metadata', async () => {
      const response = await page.request.get(
        `${API_BASE}/.well-known/oauth-protected-resource/api/v1/ai/mcp`
      );
      expect(response.ok()).toBeTruthy();
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata['resource']).toContain('/api/v1/ai/mcp');
    });

    await test.step('serves Authorization Server Metadata', async () => {
      const response = await page.request.get(
        `${API_BASE}/.well-known/oauth-authorization-server`
      );
      expect(response.ok()).toBeTruthy();
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata['issuer']).toBeDefined();
      expect(metadata['authorization_endpoint']).toBeDefined();
      expect(metadata['token_endpoint']).toBeDefined();
      expect(metadata['registration_endpoint']).toBeDefined();
      expect(metadata['revocation_endpoint']).toBeDefined();
      expect(metadata['response_types_supported']).toEqual(['code']);
      expect(metadata['grant_types_supported']).toEqual([
        'authorization_code',
        'refresh_token',
      ]);
      expect(metadata['code_challenge_methods_supported']).toEqual(['S256']);
      const scopes = metadata['scopes_supported'] as string[];
      expect(scopes).toContain('mcp:tools');
      expect(scopes).toContain('mcp:resources');
    });

    await test.step('serves OpenID Connect Discovery', async () => {
      const response = await page.request.get(
        `${API_BASE}/.well-known/openid-configuration`
      );
      expect(response.ok()).toBeTruthy();
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata['issuer']).toBeDefined();
      expect(metadata['authorization_endpoint']).toBeDefined();
      expect(metadata['token_endpoint']).toBeDefined();
    });

    await test.step('registers a public OAuth client', async () => {
      const response = await page.request.post(`${API_BASE}/oauth/register`, {
        data: {
          client_name: `E2E Test Client ${Date.now()}`,
          redirect_uris: ['http://localhost:3000/callback'],
          token_endpoint_auth_method: 'none',
        },
      });
      expect(response.ok()).toBeTruthy();
      const client = (await response.json()) as Record<string, unknown>;
      expect(client['client_id']).toBeDefined();
      expect(client['client_name']).toBeDefined();
      expect(client['redirect_uris']).toEqual([
        'http://localhost:3000/callback',
      ]);
      expect(client['token_endpoint_auth_method']).toBe('none');
      expect(client['client_secret']).toBeUndefined();
    });

    await test.step('registers a confidential OAuth client', async () => {
      const response = await page.request.post(`${API_BASE}/oauth/register`, {
        data: {
          client_name: `E2E Confidential Client ${Date.now()}`,
          redirect_uris: ['http://localhost:3000/callback'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
      });
      expect(response.ok()).toBeTruthy();
      const client = (await response.json()) as Record<string, unknown>;
      expect(client['client_id']).toBeDefined();
      expect(client['client_secret']).toBeDefined();
      expect(
        (client['client_secret'] as string).startsWith('iw_cs_')
      ).toBeTruthy();
    });

    await test.step('rejects DCR without client_name', async () => {
      const response = await page.request.post(`${API_BASE}/oauth/register`, {
        data: {
          redirect_uris: ['http://localhost:3000/callback'],
        },
      });
      expect(response.ok()).toBeFalsy();
    });

    await test.step('rejects unauthenticated MCP request with 401 + WWW-Authenticate', async () => {
      const response = await page.request.post(`${API_BASE}/api/v1/ai/mcp`, {
        headers: {
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'server/discover',
        },
        data: {
          jsonrpc: '2.0',
          method: 'server/discover',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': {
                name: 'test',
                version: '1.0.0',
              },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
          id: 1,
        },
      });
      expect(response.status()).toBe(401);
      const wwwAuth = response.headers()['www-authenticate'];
      expect(wwwAuth).toBeDefined();
      expect(wwwAuth).toContain('Bearer');
      expect(wwwAuth).toContain('resource_metadata');
    });
  });
});

/**
 * Helper to register an OAuth public client via DCR.
 */
async function registerClient(
  page: import('@playwright/test').Page,
  name: string
): Promise<{ client_id: string; client_name: string }> {
  const response = await page.request.post(`${API_BASE}/oauth/register`, {
    data: {
      client_name: name,
      redirect_uris: ['http://localhost:3000/callback'],
      token_endpoint_auth_method: 'none',
    },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as { client_id: string; client_name: string };
}

/**
 * Helper to build the consent-screen URL with sane defaults.
 */
function consentUrl(
  clientId: string,
  opts: { state?: string; scope?: string; codeChallenge?: string } = {}
): string {
  const challenge =
    opts.codeChallenge ?? 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: 'http://localhost:3000/callback',
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (opts.scope) params.set('scope', opts.scope);
  if (opts.state) params.set('state', opts.state);
  return `/oauth/authorize?${params.toString()}`;
}

/**
 * Consent screen UI: covers display, deny, invalid client, and missing
 * parameters. Authorizing is covered by the full token exchange below.
 */
test.describe('OAuth Consent Screen', () => {
  test('display, deny, and validation errors', async ({
    authenticatedPage: page,
  }) => {
    // With a project to grant, Authorize must still wait for a selection.
    const projectSlug = `oauth-consent-${Date.now()}`;
    const authToken = await page.evaluate(() =>
      localStorage.getItem('srv:server-1:auth_token')
    );
    const createProjectResponse = await page.request.post(
      `${API_BASE}/api/v1/projects`,
      {
        headers: { Authorization: `Bearer ${authToken}` },
        data: { title: 'OAuth Consent Project', slug: projectSlug },
      }
    );
    expect(createProjectResponse.ok()).toBeTruthy();

    await test.step('displays consent screen with client info; Authorize disabled when no project selected', async () => {
      const client = await registerClient(
        page,
        `Consent Display ${Date.now()}`
      );
      await page.goto(consentUrl(client.client_id, { scope: 'mcp' }));

      await expect(
        page.locator('mat-card-title', { hasText: client.client_name })
      ).toBeVisible();
      await expect(page.getByText('OAuth Consent Project')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Authorize' })
      ).toBeDisabled();
    });

    await test.step('deny redirects with access_denied error', async () => {
      const client = await registerClient(page, `Deny ${Date.now()}`);
      await page.goto(consentUrl(client.client_id, { state: 'deny-test' }));

      await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible();

      let deniedUrl = '';
      await page.route('**/localhost:3000/callback**', async route => {
        deniedUrl = route.request().url();
        await route.abort();
      });

      await page.getByRole('button', { name: 'Deny' }).click();

      await expect.poll(() => deniedUrl, { timeout: 5_000 }).toBeTruthy();
      const url = new URL(deniedUrl);
      expect(url.searchParams.get('error')).toBe('access_denied');
      expect(url.searchParams.get('state')).toBe('deny-test');

      await page.unroute('**/localhost:3000/callback**');
    });

    await test.step('shows error for invalid client_id', async () => {
      await page.goto(
        `/oauth/authorize?client_id=nonexistent-client&redirect_uri=${encodeURIComponent(
          'http://localhost:3000/callback'
        )}&response_type=code&code_challenge=test&code_challenge_method=S256`
      );
      await expect(page.getByText('Authorization Error')).toBeVisible();
    });

    await test.step('shows error for missing required parameters', async () => {
      await page.goto('/oauth/authorize?client_id=test');
      await expect(
        page.getByText('The link that brought you here is incomplete')
      ).toBeVisible();
    });
  });
});

/**
 * Full PKCE authorization-code flow including token exchange, MCP call,
 * and refresh-token rotation. Left as a single comprehensive happy-path
 * test — splitting it would require re-doing the entire setup per step.
 */
test.describe('Full OAuth Token Exchange', () => {
  test('should complete full PKCE authorization code flow', async ({
    authenticatedPage: page,
  }) => {
    // Step 1: Create a project
    const projectSlug = `token-test-${Date.now()}`;
    const authToken = await page.evaluate(() =>
      localStorage.getItem('srv:server-1:auth_token')
    );
    const createResponse = await page.request.post(
      `${API_BASE}/api/v1/projects`,
      {
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
        data: {
          title: 'Token Test Project',
          slug: projectSlug,
        },
      }
    );
    expect(createResponse.ok()).toBeTruthy();

    // Step 2: Register a client
    const client = await registerClient(page, `Token Flow Test ${Date.now()}`);

    // Step 3: Generate PKCE pair
    const codeVerifier = 'a'.repeat(43); // Min 43 chars per RFC 7636
    const encoder = new TextEncoder();
    const data = encoder.encode(codeVerifier);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hashArray = new Uint8Array(digest);
    const codeChallenge = btoa(String.fromCharCode(...hashArray))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');

    // Step 4: Navigate to consent screen
    await page.goto(
      consentUrl(client.client_id, {
        scope: 'mcp',
        state: 'token-test',
        codeChallenge,
      })
    );

    // Step 5: Select project and authorize
    await expect(page.getByText('Token Test Project')).toBeVisible();
    const checkbox = page
      .getByTestId('project-grant-row')
      .filter({ hasText: 'Token Test Project' })
      .getByRole('checkbox');
    await checkbox.click();
    await expect(page.getByRole('button', { name: 'Authorize' })).toBeEnabled();

    // Intercept the redirect to capture the callback URL.
    let callbackUrl = '';
    await page.route('**/localhost:3000/callback**', async route => {
      callbackUrl = route.request().url();
      await route.abort();
    });

    await page.getByRole('button', { name: 'Authorize' }).click();

    await expect.poll(() => callbackUrl, { timeout: 5000 }).toBeTruthy();

    const redirectUrl = new URL(callbackUrl);
    const authCode = redirectUrl.searchParams.get('code');
    expect(authCode).toBeTruthy();
    expect(redirectUrl.searchParams.get('state')).toBe('token-test');

    // Step 6: Exchange auth code for tokens
    const tokenResponse = await page.request.post(`${API_BASE}/oauth/token`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: `grant_type=authorization_code&code=${authCode}&redirect_uri=${encodeURIComponent('http://localhost:3000/callback')}&code_verifier=${codeVerifier}&client_id=${client.client_id}`,
    });
    expect(tokenResponse.ok()).toBeTruthy();

    const tokens = (await tokenResponse.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token: string;
      scope: string;
    };
    expect(tokens.access_token).toBeDefined();
    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.expires_in).toBeGreaterThan(0);
    expect(tokens.refresh_token).toBeDefined();
    expect(tokens.scope).toContain('mcp:tools');
    expect(tokens.scope).toContain('mcp:resources');

    // Step 7: Use token to make MCP request
    const mcpResponse = await page.request.post(`${API_BASE}/api/v1/ai/mcp`, {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'server/discover',
      },
      data: {
        jsonrpc: '2.0',
        method: 'server/discover',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'e2e-test',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
        id: 1,
      },
    });
    expect(mcpResponse.ok()).toBeTruthy();

    const mcpResult = (await mcpResponse.json()) as {
      jsonrpc: string;
      result?: {
        supportedVersions: string[];
        resultType: string;
        _meta: unknown;
      };
      id: number;
    };
    expect(mcpResult.jsonrpc).toBe('2.0');
    expect(mcpResult.result).toBeDefined();
    expect(mcpResult.result?.resultType).toBe('complete');
    expect(mcpResult.result?.supportedVersions).toContain('2026-07-28');
    expect(mcpResult.id).toBe(1);

    // Step 7b: Discover the granted project with list_projects, then read its
    // schemas with the returned key. Clients that only surface tools (not
    // resources) rely on these two to find anything at all.
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const response = await page.request.post(`${API_BASE}/api/v1/ai/mcp`, {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'tools/call',
          'Mcp-Name': name,
        },
        data: {
          jsonrpc: '2.0',
          method: 'tools/call',
          params: {
            name,
            arguments: args,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': {
                name: 'e2e-test',
                version: '1.0.0',
              },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
          id: 2,
        },
      });
      expect(response.ok()).toBeTruthy();
      const body = (await response.json()) as {
        result?: { content: { text: string }[]; isError?: boolean };
      };
      expect(body.result?.isError).toBeFalsy();
      return JSON.parse(body.result?.content[0]?.text ?? '{}') as unknown;
    };

    const listed = (await callTool('list_projects', {})) as {
      projects: { projectKey: string }[];
    };
    const projectKey = listed.projects
      .map(p => p.projectKey)
      .find(key => key.endsWith(`/${projectSlug}`));
    expect(projectKey).toBeDefined();

    const schemas = (await callTool('get_project_schemas', {
      project: projectKey,
    })) as { total: number; schemas: unknown[] };
    expect(schemas.schemas).toHaveLength(schemas.total);

    // Step 8: Refresh the token
    const refreshResponse = await page.request.post(`${API_BASE}/oauth/token`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: `grant_type=refresh_token&refresh_token=${tokens.refresh_token}&client_id=${client.client_id}`,
    });
    expect(refreshResponse.ok()).toBeTruthy();

    const refreshedTokens = (await refreshResponse.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshedTokens.access_token).toBeDefined();
    expect(refreshedTokens.refresh_token).toBeDefined();
    expect(refreshedTokens.access_token).not.toBe(tokens.access_token);
    expect(refreshedTokens.refresh_token).not.toBe(tokens.refresh_token);
  });
});

/**
 * An app opens the approval page in a browser that has never used Inkweld.
 * The request has to survive adding the server and signing in.
 */
test.describe('Approving an app on a first visit', () => {
  // Elsewhere the app comes with its server already set up
  test.skip(!canStartIsolatedBackend(), 'Needs an app without a server');

  // Several full page loads each
  test.slow();

  const APP = 'First Visit App';

  async function openRequestAndAddServer(browser: Browser): Promise<Page> {
    const page = await (await browser.newContext()).newPage();
    const response = await page.request.post(`${API_BASE}/oauth/register`, {
      data: {
        client_name: APP,
        redirect_uris: ['http://localhost:3000/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    const client = (await response.json()) as { client_id: string };
    const request = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: 'http://localhost:3000/callback',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      state: 'first-visit',
    });
    await page.goto(`/oauth/authorize?${request.toString()}`);

    await expect(page).toHaveURL(/\/setup/);
    await page.getByTestId('server-mode-button').click();
    await page.getByTestId('server-url-input').fill(API_BASE);
    await page.getByTestId('connect-server-button').click();
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    return page;
  }

  async function expectApprovalPage(page: Page): Promise<void> {
    await expect(page).toHaveURL(/\/oauth\/authorize\?.*state=first-visit/);
    await expect(page.getByText(APP).first()).toBeVisible();
  }

  test('comes back after a login', async ({ browser }) => {
    const page = await openRequestAndAddServer(browser);
    const username = `visitor${Date.now()}`;
    await authenticateUser(page, username, TEST_PASSWORDS.VALID);
    // Forget the session cookie the API call left, so that nobody is signed in
    await page.context().clearCookies();

    await page.getByTestId('welcome-login-button').click();
    await page.getByTestId('username-input').fill(username);
    await page.getByTestId('password-input').fill(TEST_PASSWORDS.VALID);
    await page.getByTestId('login-button').click();

    await expectApprovalPage(page);
    await page.context().close();
  });

  test('comes back after creating an account', async ({ browser }) => {
    const page = await openRequestAndAddServer(browser);

    await page.getByTestId('welcome-register-button').click();
    await page.getByTestId('username-input').fill(`newcomer${Date.now()}`);
    await page.getByTestId('username-input').blur();
    await expect(page.getByTestId('username-available-icon')).toBeVisible();
    await page.getByTestId('password-input').fill(TEST_PASSWORDS.VALID);
    await page.getByTestId('confirm-password-input').fill(TEST_PASSWORDS.VALID);
    await page.getByTestId('confirm-password-input').blur();
    await page
      .getByTestId('register-dialog')
      .getByTestId('register-button')
      .click();

    await expectApprovalPage(page);
    await page.context().close();
  });
});

test.describe('Authorized Apps', () => {
  test('keeps one project from an app that may use all others', async ({
    authenticatedPage: page,
  }) => {
    const authToken = (await page.evaluate(() =>
      localStorage.getItem('srv:server-1:auth_token')
    )) as string;
    const createProject = async (title: string) => {
      const slug = `${title.toLowerCase()}-${Date.now()}`;
      const response = await page.request.post(`${API_BASE}/api/v1/projects`, {
        headers: { Authorization: `Bearer ${authToken}` },
        data: { title, slug },
      });
      expect(response.ok()).toBeTruthy();
      return slug;
    };
    const novel = await createProject('Novel');
    const diary = await createProject('Diary');
    const { accessToken } = await performOAuthFlow(
      page.request,
      authToken,
      novel,
      'editor'
    );
    const works = async (tool: string, args: Record<string, unknown> = {}) => {
      const { error, result } = await mcpCallTool(
        page.request,
        accessToken,
        tool,
        { project: `${page.testCredentials.username}/${diary}`, ...args }
      );
      return !error && !(result as { isError?: boolean }).isError;
    };
    const canRead = () => works('get_project_tree');
    const canChange = () =>
      works('create_element', { name: 'Entry', type: 'ITEM' });
    const row = page
      .getByTestId('project-grant-row')
      .filter({ hasText: 'Diary' });
    const choose = async (select: Locator, option: string) => {
      await select.click();
      await page.getByRole('option', { name: option }).click();
      await expect(select).toContainText(option);
    };

    await page.goto('/settings');
    await page.getByTestId('authorized-app-expand').click();
    const allProjects = page.getByTestId('project-grant-all-projects');
    await allProjects.getByRole('checkbox').click();
    await choose(
      page.getByTestId('project-grant-default-role-select'),
      'View and edit'
    );
    await expect(row).toContainText('View and edit');
    expect(await canChange()).toBe(true);

    await choose(row.getByTestId('project-grant-role-select'), 'View only');
    await expect(page.getByText('Permission updated')).toBeVisible();
    expect(await canChange()).toBe(false);
    expect(await canRead()).toBe(true);

    await row.getByTestId('project-grant-remove').click();
    await page.getByTestId('confirm-delete-button').click();
    await expect(row).toHaveCount(0);
    expect(await canRead()).toBe(false);

    // It isn't back when the page is opened again
    await page.reload();
    await page.getByTestId('authorized-app-expand').click();
    await expect(page.getByTestId('project-grant-row')).toHaveCount(1);
    await expect(row).toHaveCount(0);
  });
});
