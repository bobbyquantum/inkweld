import { API_BASE, expect, INSPECTOR_URL, test } from './fixtures';

/**
 * MCP Inspector UI E2E Tests
 *
 * Tests interacting with the MCP Inspector web UI to connect to
 * the Inkweld MCP server, browse tools/resources, and call tools.
 *
 * The Inspector is started as a background webServer in the
 * Playwright config and connected to the backend via Streamable HTTP.
 */

const MCP_ENDPOINT = `${API_BASE}/api/v1/ai/mcp`;
const INSPECTOR_WITH_PARAMS = `${INSPECTOR_URL}/?transport=streamable-http&serverUrl=${encodeURIComponent(MCP_ENDPOINT)}`;

test.describe('Inspector connection', () => {
  test('should load with pre-configured transport and URL, and start OAuth without a token', async ({
    page,
  }) => {
    await page.goto(INSPECTOR_WITH_PARAMS);

    // Transport should show Streamable HTTP
    const selectTrigger = page.getByLabel('Transport Type');
    await expect(selectTrigger).toBeVisible();
    await expect(selectTrigger).toContainText('Streamable HTTP');

    // URL should be pre-populated
    const urlInput = page.locator('#sse-url-input');
    await expect(urlInput).toBeVisible();
    await expect(urlInput).toHaveValue(MCP_ENDPOINT);

    // Connecting without a token: the backend's 401 sends the Inspector through
    // OAuth discovery and client registration to the consent page.
    const connectButton = page.getByRole('button', { name: 'Connect' });
    await connectButton.click();

    await page.waitForURL(/\/oauth\/authorize\?.*client_id=/);
  });
});

test.describe('Inspector tool browsing', () => {
  test('should list tools and call one', async ({ page, mcpContext }) => {
    await connectInspector(page, mcpContext.mcpToken);
    await page.goto(`${INSPECTOR_WITH_PARAMS}#tools`);

    // Click "List Tools" to populate the tool list (Inspector 0.22.0 loads it
    // on demand, and lists tools by their `title`).
    await page.getByRole('button', { name: 'List Tools' }).click();
    await page.getByText('Get Project Tree').click();

    // The tool details panel shows an input for the `project` parameter.
    await page.locator('#project').fill(mcpContext.projectKey);
    await page.getByRole('button', { name: /run tool/i }).click();

    // The result panel shows the tool's actual output.
    await expect(page.getByText(/Tool Result:\s*Success/)).toBeVisible();
    await expect(page.getByText(/Project tree \(/).first()).toBeVisible();
  });
});

test.describe('Inspector resource browsing', () => {
  test('should list resources and read one', async ({ page, mcpContext }) => {
    await connectInspector(page, mcpContext.mcpToken);
    await page.goto(`${INSPECTOR_WITH_PARAMS}#resources`);

    // Click "List Resources" and open the projects resource, which reads it.
    await page.getByRole('button', { name: 'List Resources' }).click();
    await page.getByText('Authorized Projects').first().click();

    // The resource contents include the project key for the authorized project.
    await expect(page.getByText(mcpContext.projectKey).first()).toBeVisible();
  });
});

test.describe('Inspector disconnect', () => {
  test('should disconnect and clear state', async ({ page, mcpContext }) => {
    await connectInspector(page, mcpContext.mcpToken);

    // Click Disconnect
    const disconnectButton = page.getByRole('button', {
      name: 'Disconnect',
    });
    await disconnectButton.click();

    // Should show disconnected state (gray dot)
    await expect(page.locator('.bg-gray-500')).toBeVisible();

    // Connect button should reappear
    await expect(page.getByRole('button', { name: 'Connect' })).toBeVisible();
  });
});

/**
 * Helper to connect the MCP Inspector to our backend server.
 * Inspector 0.22.0 auth UI: "Header Name"/"Header Value" inputs + "Add".
 */
async function connectInspector(
  page: import('@playwright/test').Page,
  accessToken: string
) {
  await page.goto(INSPECTOR_WITH_PARAMS);

  // Open Authentication section
  await page.getByRole('button', { name: 'Authentication' }).click();

  // Set Authorization header
  await page.getByPlaceholder('Header Name').fill('Authorization');
  await page.getByPlaceholder('Header Value').fill(`Bearer ${accessToken}`);
  await page.getByRole('button', { name: 'Add' }).click();

  // Enable the added header via its toggle switch.
  const headerSwitch = page
    .locator('input[type="checkbox"], [role="switch"]')
    .first();
  if (!(await headerSwitch.isChecked().catch(() => false))) {
    await headerSwitch.click();
  }

  // Connect
  const connectButton = page.getByRole('button', { name: 'Connect' });
  await connectButton.click();

  // Wait for green status dot (connected)
  await expect(page.locator('.bg-green-500')).toBeVisible();
}
