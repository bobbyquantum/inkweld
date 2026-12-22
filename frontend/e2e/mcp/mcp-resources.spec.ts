import { expect, mcpCallTool, mcpRequest, test } from './fixtures';

/**
 * MCP Resources E2E Tests
 *
 * Tests MCP resource listing and reading via direct JSON-RPC
 * to the MCP Streamable HTTP endpoint.
 */

test.describe('resources/list', () => {
  test('should list available resources', async ({
    mcpContext,
    apiRequest,
  }) => {
    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/list',
      {}
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toBeDefined();

    const resources = (
      result.result as { resources: Array<{ uri: string; name: string }> }
    ).resources;
    expect(Array.isArray(resources)).toBe(true);
    expect(resources.length).toBeGreaterThan(0);

    // The projects list resource should always be available
    const projectsResource = resources.find(
      r => r.uri === 'inkweld://projects'
    );
    expect(projectsResource).toBeDefined();
    expect(projectsResource!.name).toBeTruthy();

    // Project resource URIs follow the pattern inkweld://project/{username}/{slug}
    const projectResource = resources.find(r =>
      r.uri.includes(
        `inkweld://project/${mcpContext.username}/${mcpContext.projectSlug}`
      )
    );
    // Project resource should exist since we created a project in fixture
    expect(projectResource).toBeDefined();
  });
});

test.describe('resources/read', () => {
  test('should read the projects list resource', async ({
    mcpContext,
    apiRequest,
  }) => {
    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/read',
      { uri: 'inkweld://projects' }
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toBeDefined();

    const contents = (
      result.result as {
        contents: Array<{ uri: string; text?: string; mimeType?: string }>;
      }
    ).contents;
    expect(Array.isArray(contents)).toBe(true);
    expect(contents.length).toBeGreaterThan(0);

    // At least one content entry should reference our project
    const hasProject = contents.some(
      c =>
        c.text?.includes(mcpContext.projectSlug) ||
        c.uri?.includes(mcpContext.projectSlug)
    );
    expect(hasProject).toBe(true);
  });

  test('should read a specific project resource', async ({
    mcpContext,
    apiRequest,
  }) => {
    const projectUri = `inkweld://project/${mcpContext.username}/${mcpContext.projectSlug}`;

    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/read',
      { uri: projectUri }
    );

    expect(result.error).toBeUndefined();
    expect(result.result).toBeDefined();

    const contents = (
      result.result as {
        contents: Array<{ uri: string; text?: string; mimeType?: string }>;
      }
    ).contents;
    expect(Array.isArray(contents)).toBe(true);
    expect(contents.length).toBeGreaterThan(0);

    // Should contain project information
    const firstContent = contents[0];
    expect(firstContent.uri).toContain(mcpContext.projectSlug);
    expect(firstContent.text || firstContent.mimeType).toBeTruthy();
  });

  test('should read project elements resource', async ({
    mcpContext,
    apiRequest,
  }) => {
    const created = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Listed Element',
        type: 'ITEM',
      }
    );
    expect(created.error).toBeUndefined();

    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/read',
      {
        uri: `inkweld://project/${mcpContext.username}/${mcpContext.projectSlug}/elements`,
      }
    );

    expect(result.error).toBeUndefined();
    const contents = (
      result.result as { contents: Array<{ uri: string; text?: string }> }
    ).contents;
    expect(contents[0].text).toContain('Listed Element');
  });

  test('should read project worldbuilding resource', async ({
    mcpContext,
    apiRequest,
  }) => {
    const created = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Listed Element',
        type: 'WORLDBUILDING',
      }
    );
    expect(created.error).toBeUndefined();
    const elementId = (
      created.result as { structuredContent: { element: { id: string } } }
    ).structuredContent.element.id;
    const updated = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_worldbuilding',
      {
        project: mcpContext.projectKey,
        elementId,
        fields: { occupation: 'Lamplighter' },
      }
    );
    expect(updated.error).toBeUndefined();

    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/read',
      {
        uri: `inkweld://project/${mcpContext.username}/${mcpContext.projectSlug}/worldbuilding`,
      }
    );

    expect(result.error).toBeUndefined();
    const contents = (
      result.result as { contents: Array<{ uri: string; text?: string }> }
    ).contents;
    expect(contents[0].text).toContain('Listed Element');
    expect(contents[0].text).toContain('Lamplighter');
  });

  test('should error for unknown resource URI', async ({
    mcpContext,
    apiRequest,
  }) => {
    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/read',
      { uri: 'inkweld://nonexistent/resource' }
    );

    // Should return an error
    expect(result.error).toBeDefined();
  });
});

test.describe('resource templates and prompts', () => {
  test('should answer with empty lists, not errors', async ({
    mcpContext,
    apiRequest,
  }) => {
    // The server defines neither, but clients ask for both on connecting.
    const templates = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'resources/templates/list'
    );
    expect(templates.error).toBeUndefined();
    expect(templates.result).toMatchObject({ resourceTemplates: [] });

    const prompts = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'prompts/list'
    );
    expect(prompts.error).toBeUndefined();
    expect(prompts.result).toMatchObject({ prompts: [] });
  });
});
