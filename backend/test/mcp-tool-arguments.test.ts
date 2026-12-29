/**
 * What clients and assistants really send, read by the input schema of the
 * tool before it runs.
 */
import { describe, expect, it } from 'bun:test';
import type { McpTool } from '../src/mcp/mcp.types';
import { readToolArguments } from '../src/mcp/tool-arguments';

const tool: McpTool = {
  name: 'arrange',
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string' },
      target: { type: 'string', nullable: true },
      deep: { type: 'boolean' },
      limit: { type: 'number' },
      position: { type: 'integer' },
      by: { type: 'string', enum: ['name', 'Type'] },
      ids: { type: 'array', items: { type: 'string' } },
      flags: { type: 'array', items: { type: 'boolean' } },
      rows: { type: 'array', items: { type: ['object', 'null'] } },
      fields: { type: 'object' },
      anything: {},
    },
    required: ['project'],
  },
};

const read = (args: Record<string, unknown>) => {
  const { project, ...rest } = readToolArguments(tool, { project: 'alice/novel', ...args });
  expect(project).toBe('alice/novel');
  return rest;
};

describe('readToolArguments', () => {
  it.each([
    [{ deep: 'false' }, { deep: false }],
    [{ deep: ' True ' }, { deep: true }],
    [{ limit: '2.5' }, { limit: 2.5 }],
    [{ position: '-1' }, { position: -1 }],
    [{ ids: '["a","b"]' }, { ids: ['a', 'b'] }],
    [{ flags: '["true", false]' }, { flags: [true, false] }],
    [{ rows: '[{"id":"a"},null]' }, { rows: [{ id: 'a' }, null] }],
    [{ fields: '{"age":"7"}' }, { fields: { age: '7' } }],
  ])('reads text as what the schema asks for: %p', (sent, expected) => {
    expect(read(sent)).toEqual(expected);
  });

  it.each([
    [{ ids: 'a' }, { ids: ['a'] }],
    [{ ids: [1984] }, { ids: ['1984'] }],
    [{ target: 1984 }, { target: '1984' }],
    [{ by: 'type' }, { by: 'Type' }],
  ])('takes a value that can only mean one thing: %p', (sent, expected) => {
    expect(read(sent)).toEqual(expected);
  });

  it.each([
    [{ target: 'false' }, { target: 'false' }],
    [{ target: '' }, { target: '' }],
    [{ target: null }, { target: null }],
    [{ anything: null }, { anything: null }],
    [{ fields: { deep: 'false' } }, { fields: { deep: 'false' } }],
  ])('leaves alone what the schema allows: %p', (sent, expected) => {
    expect(read(sent)).toEqual(expected);
  });

  it('counts null and empty text as left out where they can not be a value', () => {
    expect(read({ deep: null, ids: null, limit: '', position: ' ', by: '', fields: '' })).toEqual(
      {}
    );
  });

  it.each([
    [{ deep: 'yes' }, 'deep must be true or false.'],
    [{ limit: 'ten' }, 'limit must be a number.'],
    [{ position: 1.5 }, 'position must be a whole number.'],
    [{ position: '1.5' }, 'position must be a whole number.'],
    [{ target: ['a'] }, 'target must be a string or null.'],
    [{ ids: { a: 1 } }, 'ids must be an array.'],
    [{ ids: ['a', true] }, 'ids[1] must be a string.'],
    [{ rows: ['a'] }, 'rows[0] must be an object or null.'],
    [{ fields: '[1]' }, 'fields must be an object.'],
    [{ by: 'size' }, 'by must be one of "name", "Type" (got "size").'],
  ])('refuses what does not fit: %p', (sent, message) => {
    expect(() => read(sent)).toThrow(message);
  });

  it('names everything that is wrong at once', () => {
    expect(() => readToolArguments(tool, { parent: 'a', deep: 'yes', ID: 'b' })).toThrow(
      'deep must be true or false. Missing: project. ' +
        "arrange doesn't know parent, ID. Its arguments are project, target, deep, limit, " +
        'position, by, ids, flags, rows, fields, anything.'
    );
  });

  it('wants an object', () => {
    expect(() => readToolArguments(tool, 'project')).toThrow('The arguments must be an object.');
    expect(() => readToolArguments(tool, null)).toThrow('Missing: project.');
  });

  it('lets a tool without arguments run whatever a client makes up for it', () => {
    const list: McpTool = { name: 'list', inputSchema: { type: 'object', properties: {} } };
    expect(readToolArguments(list, { random_string: 'x' })).toEqual({});
  });
});
