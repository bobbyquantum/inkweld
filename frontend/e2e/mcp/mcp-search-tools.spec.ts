import { expect, mcpCallTool, mcpRequest, test } from './fixtures';

/**
 * MCP Search & Query Tools E2E Tests
 *
 * Tests all read/query tools via direct JSON-RPC calls
 * to the MCP Streamable HTTP endpoint.
 */

test.describe('tools/list', () => {
  test('should list all available tools', async ({
    mcpContext,
    apiRequest,
  }) => {
    const result = await mcpRequest(
      apiRequest,
      mcpContext.mcpToken,
      'tools/list'
    );

    expect(result.error).toBeUndefined();
    const toolsResult = result.result as {
      tools: Array<{
        name: string;
        description?: string;
        inputSchema: unknown;
      }>;
    };
    expect(toolsResult.tools).toBeDefined();
    expect(toolsResult.tools.length).toBeGreaterThan(0);

    // Verify expected search tools are present
    const toolNames = toolsResult.tools.map(t => t.name);
    expect(toolNames).toContain('get_project_tree');
    expect(toolNames).toContain('search_elements');
    expect(toolNames).toContain('search_worldbuilding');
    expect(toolNames).toContain('get_element_full');
    expect(toolNames).toContain('get_document_content');
    expect(toolNames).toContain('get_project_metadata');

    // Verify expected mutation tools are present
    expect(toolNames).toContain('create_element');
    expect(toolNames).toContain('update_element');
    expect(toolNames).toContain('delete_element');
    expect(toolNames).toContain('move_elements');

    // Each tool should have an inputSchema
    for (const tool of toolsResult.tools) {
      expect(tool.inputSchema).toBeDefined();
      expect((tool.inputSchema as { type: string }).type).toBe('object');
    }
  });
});

test.describe('get_project_tree', () => {
  test('should return tree with elements after creating some', async ({
    mcpContext,
    apiRequest,
  }) => {
    // Create a folder first
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Chapter 1',
        type: 'FOLDER',
      }
    );
    expect(createResult.error).toBeUndefined();

    // Now get the tree
    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_project_tree',
      { project: mcpContext.projectKey }
    );

    expect(result.error).toBeUndefined();
    const toolResult = result.result as {
      content: Array<{ type: string; text: string }>;
    };

    // Parse the response text to verify the folder appears
    const responseText = toolResult.content.map(c => c.text).join('\n');
    expect(responseText).toContain('Chapter 1');
  });
});

test.describe('search_elements', () => {
  test('should search elements by name', async ({ mcpContext, apiRequest }) => {
    // Create elements to search
    await mcpCallTool(apiRequest, mcpContext.mcpToken, 'create_element', {
      project: mcpContext.projectKey,
      name: 'Prologue',
      type: 'ITEM',
    });
    await mcpCallTool(apiRequest, mcpContext.mcpToken, 'create_element', {
      project: mcpContext.projectKey,
      name: 'Epilogue',
      type: 'ITEM',
    });

    // Search for prologue
    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'search_elements',
      {
        project: mcpContext.projectKey,
        query: 'Prologue',
      }
    );

    expect(result.error).toBeUndefined();
    const toolResult = result.result as {
      content: Array<{ type: string; text: string }>;
    };
    const responseText = toolResult.content.map(c => c.text).join('\n');
    expect(responseText).toContain('Prologue');
    expect(responseText).not.toContain('Epilogue');
  });

  test('should filter by element type', async ({ mcpContext, apiRequest }) => {
    await mcpCallTool(apiRequest, mcpContext.mcpToken, 'create_element', {
      project: mcpContext.projectKey,
      name: 'TypeTestFolder',
      type: 'FOLDER',
    });
    await mcpCallTool(apiRequest, mcpContext.mcpToken, 'create_element', {
      project: mcpContext.projectKey,
      name: 'TypeTestItem',
      type: 'ITEM',
    });

    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'search_elements',
      {
        project: mcpContext.projectKey,
        query: 'TypeTest',
        types: ['FOLDER'],
      }
    );

    expect(result.error).toBeUndefined();
    const toolResult = result.result as {
      content: Array<{ type: string; text: string }>;
    };
    const responseText = toolResult.content.map(c => c.text).join('\n');
    expect(responseText).toContain('TypeTestFolder');
    expect(responseText).not.toContain('TypeTestItem');
  });
});

test.describe('search_worldbuilding', () => {
  test('should search worldbuilding content', async ({
    mcpContext,
    apiRequest,
  }) => {
    // Create a worldbuilding element
    const createElement = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Sir Lancelot',
        type: 'WORLDBUILDING',
      }
    );
    expect(createElement.error).toBeUndefined();

    // Search for it
    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'search_worldbuilding',
      {
        project: mcpContext.projectKey,
        query: 'Lancelot',
      }
    );

    expect(result.error).toBeUndefined();
    // The text only counts the matches; the entries are structured.
    const { structuredContent } = result.result as {
      structuredContent: { total: number; results: unknown[] };
    };
    expect(structuredContent.total).toBe(1);
    expect(JSON.stringify(structuredContent.results)).toContain('Sir Lancelot');
  });
});

test.describe('get_project_metadata', () => {
  test('should return project metadata', async ({ mcpContext, apiRequest }) => {
    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_project_metadata',
      { project: mcpContext.projectKey }
    );

    expect(result.error).toBeUndefined();
    const toolResult = result.result as {
      content: Array<{ type: string; text: string }>;
    };
    expect(toolResult.content).toBeDefined();
    expect(toolResult.content.length).toBeGreaterThan(0);

    const responseText = toolResult.content.map(c => c.text).join('\n');
    expect(responseText).toContain('MCP Test Project');
  });
});

test.describe('get_element_full', () => {
  test('should return full element data', async ({
    mcpContext,
    apiRequest,
  }) => {
    // Create an element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Full Data Element',
        type: 'WORLDBUILDING',
      }
    );
    expect(createResult.error).toBeUndefined();

    const elementId = (
      createResult.result as {
        structuredContent: { element: { id: string } };
      }
    ).structuredContent.element.id;
    const result = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_element_full',
      {
        project: mcpContext.projectKey,
        elementId,
      }
    );

    expect(result.error).toBeUndefined();
    const toolResult = result.result as {
      content: Array<{ type: string; text: string }>;
    };
    expect(toolResult.content).toBeDefined();
    const responseText = toolResult.content.map(c => c.text).join('\n');
    expect(responseText).toContain('Full Data Element');
  });
});
