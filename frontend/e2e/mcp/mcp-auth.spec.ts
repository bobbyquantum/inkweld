import { TEST_PASSWORDS } from '../common/test-credentials';
import {
  API_BASE,
  expect,
  MCP_PROTOCOL_VERSION,
  mcpCallTool,
  mcpDiscover,
  mcpRequest,
  performOAuthFlow,
  test,
} from './fixtures';

/**
 * MCP Authentication E2E Tests
 *
 * Tests access-token auth (the fixture gets its token through the full PKCE
 * flow), token refresh and revocation, and read-only grants
 * against the real MCP server (stateless protocol 2026-07-28).
 */
test.describe('Access Token Authentication', () => {
  test('should discover MCP server with a valid access token', async ({
    mcpContext,
    apiRequest,
  }) => {
    const result = await mcpDiscover(apiRequest, mcpContext.mcpToken);

    expect(result.error).toBeUndefined();
    expect(result.result).toBeDefined();

    const discover = result.result as {
      resultType: string;
      supportedVersions: string[];
      capabilities: Record<string, unknown>;
      _meta: {
        'io.modelcontextprotocol/serverInfo': { name: string; version: string };
      };
    };
    expect(discover.resultType).toBe('complete');
    expect(discover.supportedVersions).toContain(MCP_PROTOCOL_VERSION);
    expect(discover.capabilities['resources']).toBeDefined();
    expect(discover.capabilities['tools']).toBeDefined();
    expect(discover._meta['io.modelcontextprotocol/serverInfo'].name).toBe(
      'inkweld-mcp'
    );
    expect(discover._meta['io.modelcontextprotocol/serverInfo'].version).toBe(
      '1.0.0'
    );
  });
});

test.describe('OAuth Tokens', () => {
  test('should refresh OAuth token', async ({ mcpContext, apiRequest }) => {
    const oauth = await performOAuthFlow(
      apiRequest,
      mcpContext.authToken,
      mcpContext.projectSlug
    );

    // Refresh the token
    const refreshResponse = await apiRequest.post(`${API_BASE}/oauth/token`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: `grant_type=refresh_token&refresh_token=${oauth.refreshToken}&client_id=${oauth.clientId}`,
    });
    expect(refreshResponse.ok()).toBeTruthy();

    const refreshed = (await refreshResponse.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshed.access_token).toBeDefined();
    expect(refreshed.refresh_token).toBeDefined();
    // Tokens should be different
    expect(refreshed.access_token).not.toBe(oauth.accessToken);
    expect(refreshed.refresh_token).not.toBe(oauth.refreshToken);

    // New token should work for MCP
    const result = await mcpRequest(
      apiRequest,
      refreshed.access_token,
      'server/discover'
    );
    expect(result.error).toBeUndefined();
  });

  test('should revoke OAuth token', async ({ mcpContext, apiRequest }) => {
    const oauth = await performOAuthFlow(
      apiRequest,
      mcpContext.authToken,
      mcpContext.projectSlug
    );

    // Revoke the refresh token
    const revokeResponse = await apiRequest.post(`${API_BASE}/oauth/revoke`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: `token=${oauth.refreshToken}&client_id=${oauth.clientId}`,
    });
    // RFC 7009: always returns 200, so check that access really ended
    expect(revokeResponse.ok()).toBeTruthy();
    const result = await mcpDiscover(apiRequest, oauth.accessToken);
    expect(result.error).toBeDefined();
    expect(result.result).toBeUndefined();
  });
});

test.describe('Read-Only Grant Permissions', () => {
  test('should deny write operations with a viewer grant', async ({
    apiRequest,
  }) => {
    // Register user and create project
    const testId = `readonly-${Date.now()}`;
    const regResp = await apiRequest.post(`${API_BASE}/api/v1/auth/register`, {
      data: { username: testId, password: TEST_PASSWORDS.USER },
    });
    const { token } = (await regResp.json()) as { token: string };

    const slug = `ro-project-${Date.now()}`;
    await apiRequest.post(`${API_BASE}/api/v1/projects`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { title: 'Read-Only Test', slug },
    });

    // Authorize a client with read-only (viewer) access
    const { accessToken } = await performOAuthFlow(
      apiRequest,
      token,
      slug,
      'viewer'
    );

    // Try a write operation - should fail
    const result = await mcpCallTool(
      apiRequest,
      accessToken,
      'create_element',
      {
        project: `${testId}/${slug}`,
        name: 'Test Element',
        type: 'FOLDER',
      }
    );

    expect(result.error).toBeDefined();
    expect(result.error!.message).toContain('Permission denied');
  });
});
