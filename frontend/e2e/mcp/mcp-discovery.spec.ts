import { expect, test } from '@playwright/test';

const API_BASE = process.env['API_BASE_URL'] ?? 'http://localhost:9333';

/**
 * OAuth 2.1 Discovery & Dynamic Client Registration Tests
 *
 * What backend/test/oauth-routes.test.ts, backend/test/mcp-routes.test.ts and
 * e2e/online/oauth-mcp.spec.ts leave out: the full list of supported scopes,
 * clients with several redirect URIs, and invalid access tokens.
 */
test.describe('OAuth Protected Resource Metadata', () => {
  test('should serve RFC 9728 protected resource metadata', async ({
    request,
  }) => {
    const response = await request.get(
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
    expect(scopes).toContain('read:elements');
    expect(scopes).toContain('write:elements');
    expect(scopes).toContain('read:worldbuilding');
    expect(scopes).toContain('write:worldbuilding');
  });
});

test.describe('Dynamic Client Registration (RFC 7591)', () => {
  test('should register with multiple redirect URIs', async ({ request }) => {
    const response = await request.post(`${API_BASE}/oauth/register`, {
      data: {
        client_name: `E2E Multi Redirect ${Date.now()}`,
        redirect_uris: [
          'http://localhost:3000/callback',
          'http://localhost:4000/oauth/callback',
        ],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(response.ok()).toBeTruthy();

    const client = (await response.json()) as Record<string, unknown>;
    expect(client['redirect_uris']).toEqual([
      'http://localhost:3000/callback',
      'http://localhost:4000/oauth/callback',
    ]);
  });
});

test.describe('MCP Endpoint Authentication', () => {
  test('should reject invalid token format', async ({ request }) => {
    const response = await request.post(`${API_BASE}/api/v1/ai/mcp`, {
      headers: {
        Authorization: 'Bearer invalid_token_format',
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
  });
});
