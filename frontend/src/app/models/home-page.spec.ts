import { describe, expect, it } from 'vitest';

import {
  createHomeBlock,
  defaultHomeBlocks,
  HOME_BLOCK_TYPES,
  isDefaultHomePage,
  parseHomePage,
  serializeHomePage,
} from './home-page';

describe('home page model', () => {
  it('round-trips a page with every block type', () => {
    const blocks = HOME_BLOCK_TYPES.map(createHomeBlock);
    expect(parseHomePage(serializeHomePage({ blocks }))).toEqual({ blocks });
  });

  it('keeps the settings of each block', () => {
    const page = {
      blocks: [
        { id: 'l', type: 'links', width: 'half', elementIds: ['a', 'b'] },
        { id: 'f', type: 'folder', width: 'full', elementId: 'folder' },
        {
          id: 'd',
          type: 'document',
          width: 'full',
          title: 'Start',
          elementId: 'doc',
          excerpt: true,
        },
        {
          id: 'i',
          type: 'image',
          width: 'full',
          image: 'media://map.png',
          alt: 'Map',
          caption: 'The coast',
          elementId: 'map',
        },
      ],
    };
    expect(parseHomePage(JSON.stringify(page))).toEqual(page);
  });

  it('drops blocks and fields that make no sense', () => {
    const page = parseHomePage({
      blocks: [
        null,
        'text',
        { type: 'text' },
        { id: 'x', type: 'script' },
        { id: 'a', type: 'text', width: 'huge', title: 5, markdown: {} },
        { id: 'a', type: 'recent' },
        { id: 'b', type: 'links', elementIds: ['e', 7, 'e'] },
        { id: 'c', type: 'links', elementIds: 'e' },
      ],
    });
    expect(page?.blocks).toEqual([
      { id: 'a', type: 'text', width: 'full', markdown: '' },
      { id: 'b', type: 'links', width: 'full', elementIds: ['e'] },
      { id: 'c', type: 'links', width: 'full', elementIds: [] },
    ]);
  });

  it.each([
    undefined,
    '',
    'not json',
    'null',
    '[]',
    '{"blocks":{}}',
    '{"blocks":[]}',
  ])('treats %j as not customized', raw => {
    expect(parseHomePage(raw)).toBeUndefined();
  });

  it('recognizes the default page', () => {
    expect(isDefaultHomePage(defaultHomeBlocks())).toBe(true);
    expect(isDefaultHomePage(defaultHomeBlocks().slice(1))).toBe(false);
  });
});
