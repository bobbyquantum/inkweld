import { type APIRequestContext } from '@playwright/test';

import { expect, mcpCallTool, test } from './fixtures';

/**
 * MCP Mutation Tools E2E Tests
 *
 * Tests all write/mutation tools via direct JSON-RPC calls
 * to the MCP Streamable HTTP endpoint.
 */

interface TreeNode {
  name: string;
  children: TreeNode[];
}

interface Target {
  apiRequest: APIRequestContext;
  mcpContext: { mcpToken: string; projectKey: string };
}

/** Call a tool that must succeed; returns its structured result. */
async function callOk<T>(
  { apiRequest, mcpContext }: Target,
  name: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const response = await mcpCallTool(apiRequest, mcpContext.mcpToken, name, {
    project: mcpContext.projectKey,
    ...args,
  });
  expect(response.error).toBeUndefined();
  const result = response.result as {
    content: Array<{ text: string }>;
    isError?: boolean;
    structuredContent?: unknown;
  };
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return result.structuredContent as T;
}

/** Create an element and return its id. */
async function createElement(
  target: Target,
  name: string,
  type: 'FOLDER' | 'ITEM' | 'WORLDBUILDING',
  parentId?: string
): Promise<string> {
  const { element } = await callOk<{ element: { id: string } }>(
    target,
    'create_element',
    { name, type, ...(parentId ? { parentId } : {}) }
  );
  return element.id;
}

/** The project tree as "Parent/Child" paths, top to bottom. */
async function treePaths(target: Target): Promise<string[]> {
  const { tree } = await callOk<{ tree: TreeNode[] }>(
    target,
    'get_project_tree'
  );
  return tree.flatMap(function paths(node: TreeNode): string[] {
    return [
      node.name,
      ...node.children.flatMap(paths).map(path => `${node.name}/${path}`),
    ];
  });
}

test.describe('tree tools', () => {
  test('creates elements of each type, at the root and in a folder', async ({
    mcpContext,
    apiRequest,
  }) => {
    const target = { mcpContext, apiRequest };
    const before = await treePaths(target);

    const folder = await createElement(target, 'New Chapter', 'FOLDER');
    await createElement(target, 'Dragon King', 'WORLDBUILDING');
    await createElement(target, 'Scene 1', 'ITEM', folder);

    expect(await treePaths(target)).toEqual([
      ...before,
      'New Chapter',
      'New Chapter/Scene 1',
      'Dragon King',
    ]);
  });

  test('keeps every element when several are created at once', async ({
    mcpContext,
    apiRequest,
  }) => {
    const target = { mcpContext, apiRequest };
    const folder = await createElement(target, 'Planets', 'FOLDER');
    const names = Array.from({ length: 10 }, (_, i) => `Planet ${i}`);

    await Promise.all(
      names.map(name => createElement(target, name, 'WORLDBUILDING', folder))
    );

    const paths = await treePaths(target);
    expect(paths.filter(path => path.startsWith('Planets/')).sort()).toEqual(
      names.map(name => `Planets/${name}`)
    );
  });

  test('renames and deletes an element', async ({ mcpContext, apiRequest }) => {
    const target = { mcpContext, apiRequest };
    const before = await treePaths(target);
    const elementId = await createElement(target, 'Original Name', 'ITEM');

    await callOk(target, 'update_element', { elementId, name: 'Updated Name' });
    expect(await treePaths(target)).toEqual([...before, 'Updated Name']);

    await callOk(target, 'delete_element', { elementId });
    expect(await treePaths(target)).toEqual(before);
  });

  test('sorts, reorders and moves elements', async ({
    mcpContext,
    apiRequest,
  }) => {
    const target = { mcpContext, apiRequest };
    const folder = await createElement(target, 'Fruit', 'FOLDER');
    await createElement(target, 'Pear', 'ITEM', folder);
    await createElement(target, 'Apple', 'ITEM', folder);
    const mango = await createElement(target, 'Mango', 'ITEM', folder);
    const inFruit = async () =>
      (await treePaths(target)).filter(path => path.startsWith('Fruit/'));

    await callOk(target, 'sort_elements', { parentId: folder, sortBy: 'name' });
    expect(await inFruit()).toEqual([
      'Fruit/Apple',
      'Fruit/Mango',
      'Fruit/Pear',
    ]);

    await callOk(target, 'reorder_element', { elementId: mango, position: 0 });
    expect(await inFruit()).toEqual([
      'Fruit/Mango',
      'Fruit/Apple',
      'Fruit/Pear',
    ]);

    const basket = await createElement(target, 'Basket', 'FOLDER');
    await callOk(target, 'move_elements', {
      elementIds: [mango],
      newParentId: basket,
    });
    expect(await inFruit()).toEqual(['Fruit/Apple', 'Fruit/Pear']);
    expect(await treePaths(target)).toContain('Basket/Mango');
  });

  test('replaces the whole tree, and names the elements that are gone', async ({
    mcpContext,
    apiRequest,
  }) => {
    const target = { mcpContext, apiRequest };
    const oldId = await createElement(target, 'Old Element', 'ITEM');
    const sceneId = await createElement(target, 'Scene', 'ITEM');

    const { kept, added, deleted } = await callOk<{
      kept: number;
      added: number;
      deleted: Array<{ id: string; name: string }>;
    }>(target, 'replace_all_elements', {
      elements: [
        { id: 'new-1', name: 'Act 1', type: 'FOLDER', level: 0 },
        { id: sceneId, name: 'Scene 1', type: 'ITEM', level: 1 },
        { id: 'new-3', name: 'Act 2', type: 'FOLDER', level: 0 },
        { id: 'new-4', name: 'Scene 2', type: 'ITEM', level: 1 },
      ],
    });
    expect({ kept, added }).toEqual({ kept: 1, added: 3 });
    expect(deleted).toContainEqual({ id: oldId, name: 'Old Element' });

    expect(await treePaths(target)).toEqual([
      'Act 1',
      'Act 1/Scene 1',
      'Act 2',
      'Act 2/Scene 2',
    ]);
  });
});

test.describe('tags', () => {
  interface ToolResult {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  }

  async function callTool(
    apiRequest: Parameters<typeof mcpCallTool>[0],
    token: string,
    name: string,
    args: Record<string, unknown>
  ): Promise<ToolResult> {
    const response = await mcpCallTool(apiRequest, token, name, args);
    expect(response.error).toBeUndefined();
    return response.result as ToolResult;
  }

  test('creates a tag, puts it on an element and lists it', async ({
    mcpContext,
    apiRequest,
  }) => {
    const { mcpToken: token, projectKey: project } = mcpContext;
    const created = await callTool(apiRequest, token, 'create_element', {
      project,
      name: 'Tagged Element',
      type: 'ITEM',
    });
    const elementId = (created.structuredContent?.['element'] as { id: string })
      .id;

    const tag = await callTool(apiRequest, token, 'create_tag', {
      project,
      name: 'Needs revision',
      icon: 'edit_note',
      color: '#FF8C00',
    });
    expect(tag.isError).toBeUndefined();

    const tagged = await callTool(apiRequest, token, 'tag_element', {
      project,
      elementId,
      add: ['needs revision'],
    });
    expect(tagged.isError).toBeUndefined();

    const listed = await callTool(apiRequest, token, 'list_tags', {
      project,
      elementId,
    });
    expect(listed.structuredContent?.['tags']).toEqual([
      expect.objectContaining({
        name: 'Needs revision',
        icon: 'edit_note',
        color: '#FF8C00',
      }),
    ]);
  });

  test('refuses a tag that does not exist in the project', async ({
    mcpContext,
    apiRequest,
  }) => {
    const { mcpToken: token, projectKey: project } = mcpContext;
    const created = await callTool(apiRequest, token, 'create_element', {
      project,
      name: 'Untagged Element',
      type: 'ITEM',
    });
    const elementId = (created.structuredContent?.['element'] as { id: string })
      .id;

    const result = await callTool(apiRequest, token, 'tag_element', {
      project,
      elementId,
      add: ['no-such-tag'],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('create_tag');
  });
});

test.describe('update_worldbuilding', () => {
  /**
   * Regression test for bug: update_worldbuilding writes to wrong Yjs map
   *
   * ISSUE: Fields updated via update_worldbuilding are written to the 'identity' Yjs map
   * instead of the 'worldbuilding' map. This causes:
   * - Fields to appear with 'identity.' prefix when read (e.g., 'identity.age' instead of 'age')
   * - Updates to not actually modify the schema-defined root fields
   * - Inconsistent data structure between UI-created and MCP-created data
   *
   * EXPECTED: Regular fields (age, occupation, etc.) should be stored in the 'worldbuilding' map
   * and appear without 'identity.' prefix when retrieved via get_element_full.
   */
  test('should write fields to worldbuilding map, not identity map (regression)', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a worldbuilding element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Test Character Mira',
        type: 'WORLDBUILDING',
      }
    );
    expect(createResult.error).toBeUndefined();

    // Extract element ID from structuredContent
    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Update worldbuilding fields
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_worldbuilding',
      {
        project: mcpContext.projectKey,
        elementId,
        fields: {
          age: '25',
          occupation: 'Mage',
          fullName: 'Mira Starweaver',
        },
      }
    );
    expect(updateResult.error).toBeUndefined();

    // 3. Read the element to verify the data structure
    const readResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_element_full',
      {
        project: mcpContext.projectKey,
        elementId,
      }
    );
    expect(readResult.error).toBeUndefined();

    const readContent = readResult.result as {
      content: Array<{ type: string; text: string }>;
    };

    // 4. Verify the fields are in the correct namespace
    // get_element_full returns JSON as text, parse it
    const textContent = readContent.content?.[0]?.text;
    expect(textContent).toBeTruthy();
    const elementData = JSON.parse(textContent) as {
      worldbuilding?: Record<string, unknown>;
      identity?: Record<string, unknown>;
    };

    const worldbuilding = elementData.worldbuilding;
    expect(worldbuilding).toBeDefined();

    // BUG CHECK: Fields should appear WITHOUT 'identity.' prefix in worldbuilding
    // If the bug exists, we'll see 'identity.age' instead of 'age'
    const hasIdentityPrefix = Object.keys(worldbuilding ?? {}).some(k =>
      k.startsWith('identity.')
    );
    const hasRootAgeField = 'age' in (worldbuilding ?? {});
    const hasRootOccupationField = 'occupation' in (worldbuilding ?? {});
    const hasRootFullNameField = 'fullName' in (worldbuilding ?? {});

    // These assertions will FAIL if the bug exists (fields go to identity.* namespace)
    expect(hasIdentityPrefix).toBe(false); // Should NOT have identity. prefixed keys
    expect(hasRootAgeField).toBe(true); // Should have 'age' at root level
    expect(hasRootOccupationField).toBe(true); // Should have 'occupation' at root level
    expect(hasRootFullNameField).toBe(true); // Should have 'fullName' at root level

    // Also verify the actual values
    expect(worldbuilding?.['age']).toBe('25');
    expect(worldbuilding?.['occupation']).toBe('Mage');
    expect(worldbuilding?.['fullName']).toBe('Mira Starweaver');
  });

  test('should write identity fields to top-level identity object', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a worldbuilding element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Test Character Identity',
        type: 'WORLDBUILDING',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Update with identity field (description)
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_worldbuilding',
      {
        project: mcpContext.projectKey,
        elementId,
        fields: {
          description: 'A mysterious wanderer',
          age: '30',
        },
      }
    );
    expect(updateResult.error).toBeUndefined();

    // 3. Read the element
    const readResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_element_full',
      {
        project: mcpContext.projectKey,
        elementId,
      }
    );
    expect(readResult.error).toBeUndefined();

    const readContent = readResult.result as {
      content: Array<{ type: string; text: string }>;
    };
    const textContent = readContent.content?.[0]?.text;
    expect(textContent).toBeTruthy();

    const elementData = JSON.parse(textContent) as {
      worldbuilding?: Record<string, unknown>;
      identity?: Record<string, unknown>;
    };

    // Identity should be a top-level key, not nested in worldbuilding
    expect(elementData.identity).toBeDefined();
    expect(elementData.identity?.['description']).toBe('A mysterious wanderer');

    // Age should be in worldbuilding, not identity
    expect(elementData.worldbuilding?.['age']).toBe('30');
    expect(elementData.worldbuilding?.['description']).toBeUndefined();
  });
});

test.describe('relationships', () => {
  test('creates, finds and deletes a relationship', async ({
    mcpContext,
    apiRequest,
  }) => {
    const target = { mcpContext, apiRequest };
    // A relationship field brings its kind of relationship into the project
    await callOk(target, 'create_schema', {
      name: 'Faction',
      tabs: [
        {
          label: 'Bonds',
          fields: [{ label: 'Ally of', type: 'relationship', multiple: true }],
        },
      ],
    });
    const { element: source } = await callOk<{ element: { id: string } }>(
      target,
      'create_element',
      { name: 'Alliance Source', type: 'WORLDBUILDING', schemaId: 'Faction' }
    );
    const sourceId = source.id;
    const targetId = await createElement(
      target,
      'Alliance Target',
      'WORLDBUILDING'
    );
    const found = () =>
      callOk<{ relationships: Array<{ id: string; targetName: string }> }>(
        target,
        'search_relationships',
        { elementId: sourceId }
      );

    const { relationship } = await callOk<{ relationship: { id: string } }>(
      target,
      'create_relationship',
      {
        sourceId,
        targetId,
        type: 'ally of',
        details: 'Sworn allies since the Great War',
      }
    );
    expect((await found()).relationships).toEqual([
      expect.objectContaining({
        id: relationship.id,
        targetName: 'Alliance Target',
      }),
    ]);

    await callOk(target, 'delete_relationship', {
      relationshipId: relationship.id,
    });
    expect((await found()).relationships).toEqual([]);

    const refused = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_relationship',
      {
        project: mcpContext.projectKey,
        sourceId,
        targetId,
        type: 'sworn enemy of',
      }
    );
    expect(refused.result).toMatchObject({ isError: true });
    expect((await found()).relationships).toEqual([]);
  });
});

test.describe('update_document_content', () => {
  test('should update document content with XML format', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a document element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Content Test Document',
        type: 'ITEM',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Update its content with ProseMirror XML
    const xmlContent =
      '<paragraph>The dawn broke over the mountains.</paragraph><paragraph>A new chapter begins.</paragraph>';
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: xmlContent,
        format: 'prosemirror_xml',
      }
    );
    expect(updateResult.error).toBeUndefined();

    const updateContent = updateResult.result as {
      content: Array<{ type: string; text: string }>;
      structuredContent?: { success?: boolean; wordCount?: number };
    };
    expect(updateContent.content[0].text).toContain('Content Test Document');
    expect(updateContent.structuredContent?.success).toBe(true);
    expect(updateContent.structuredContent?.wordCount).toBeGreaterThan(0);

    // 3. Verify content was written by reading it back
    const readResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        format: 'text',
      }
    );
    expect(readResult.error).toBeUndefined();

    const readContent = readResult.result as {
      content: Array<{ type: string; text: string }>;
    };
    const textOutput = readContent.content.map(c => c.text).join('\n');
    expect(textOutput).toContain('dawn broke over the mountains');
    expect(textOutput).toContain('new chapter begins');
  });

  test('should update document content with markdown format', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a document element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Markdown Format Document',
        type: 'ITEM',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Update with markdown format (write side accepts prosemirror_xml or markdown)
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: 'First paragraph here.\n\nSecond paragraph here.',
        format: 'markdown',
      }
    );
    expect(updateResult.error).toBeUndefined();

    const updateContent = updateResult.result as {
      structuredContent?: { success?: boolean; format?: string };
    };
    expect(updateContent.structuredContent?.success).toBe(true);
    expect(updateContent.structuredContent?.format).toBe('markdown');

    // 3. Verify content
    const readResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        format: 'text',
      }
    );
    expect(readResult.error).toBeUndefined();

    const readContent = readResult.result as {
      content: Array<{ type: string; text: string }>;
    };
    const textOutput = readContent.content.map(c => c.text).join('\n');
    expect(textOutput).toContain('First paragraph here');
    expect(textOutput).toContain('Second paragraph here');
  });

  test('should reject non-document elements', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a folder (not a document)
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Not A Document',
        type: 'FOLDER',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Attempt to update content - should fail
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: '<paragraph>Should not work</paragraph>',
      }
    );

    // Should return an error (isError in the result)
    const resultContent = updateResult.result as {
      content: Array<{ type: string; text: string }>;
      isError?: boolean;
    };
    expect(resultContent.isError).toBe(true);
    expect(resultContent.content[0].text).toContain('not a document');
  });

  test('should handle empty content', async ({ mcpContext, apiRequest }) => {
    // 1. Create a document element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Empty Content Doc',
        type: 'ITEM',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Set some initial content
    await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: '<paragraph>Initial content</paragraph>',
      }
    );

    // 3. Clear it with empty content
    const clearResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: '',
      }
    );
    expect(clearResult.error).toBeUndefined();

    const clearContent = clearResult.result as {
      structuredContent?: { success?: boolean; wordCount?: number };
    };
    expect(clearContent.structuredContent?.success).toBe(true);
    expect(clearContent.structuredContent?.wordCount).toBe(0);
  });

  test('should replace existing content entirely', async ({
    mcpContext,
    apiRequest,
  }) => {
    // 1. Create a document element
    const createResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'create_element',
      {
        project: mcpContext.projectKey,
        name: 'Replace Content Doc',
        type: 'ITEM',
      }
    );
    expect(createResult.error).toBeUndefined();

    const createContent = createResult.result as {
      structuredContent?: { element?: { id?: string } };
    };
    const elementId = createContent.structuredContent?.element?.id;
    expect(elementId).toBeTruthy();

    // 2. Set initial content
    await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content:
          '<paragraph>Original content that should be replaced.</paragraph>',
      }
    );

    // 3. Replace with new content
    const updateResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'update_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        content: '<paragraph>Completely new content.</paragraph>',
      }
    );
    expect(updateResult.error).toBeUndefined();

    // 4. Verify old content is gone and new content is present
    const readResult = await mcpCallTool(
      apiRequest,
      mcpContext.mcpToken,
      'get_document_content',
      {
        project: mcpContext.projectKey,
        elementId,
        format: 'text',
      }
    );
    expect(readResult.error).toBeUndefined();

    const readContent = readResult.result as {
      content: Array<{ type: string; text: string }>;
    };
    const textOutput = readContent.content.map(c => c.text).join('\n');
    expect(textOutput).not.toContain('Original content');
    expect(textOutput).toContain('Completely new content');
  });
});
