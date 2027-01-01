import { nanoid } from 'nanoid';

import { stableStringify } from '../utils/schema-hash';

/**
 * A project's own home page: the blocks shown on the project's Home tab, in
 * order. A project without one shows {@link defaultHomeBlocks}.
 *
 * Stored in the elements document (see `project-lists.ts` of
 * `@inkweld/project-library`), so it syncs to collaborators, public links and
 * Cloud Sync with the rest of the project. When two people change the page,
 * the changes to different blocks all count.
 *
 * Blocks point at elements and media by id. Something deleted since is simply
 * not shown, so a restored element comes back on its own.
 */
export interface HomePage {
  blocks: HomeBlock[];
}

/** `half` blocks share a row when there is room; on phones all are full. */
export type HomeBlockWidth = 'full' | 'half';

interface HomeBlockBase {
  id: string;
  width: HomeBlockWidth;
  /** Heading above the block. Blank uses the block's own default, if any. */
  title?: string;
}

/** Cover, title and description of the project. */
export interface HomeHeaderBlock extends HomeBlockBase {
  type: 'header';
}

/** The project's pinned elements. */
export interface HomePinnedBlock extends HomeBlockBase {
  type: 'pinned';
}

/** What this visitor opened recently on this device. */
export interface HomeRecentBlock extends HomeBlockBase {
  type: 'recent';
}

/** Text written for the home page, in Markdown. */
export interface HomeTextBlock extends HomeBlockBase {
  type: 'text';
  markdown: string;
}

/** Hand-picked elements. */
export interface HomeLinksBlock extends HomeBlockBase {
  type: 'links';
  elementIds: string[];
}

/** Everything directly inside a folder. */
export interface HomeFolderBlock extends HomeBlockBase {
  type: 'folder';
  elementId?: string;
}

/** The text of one of the project's documents. */
export interface HomeDocumentBlock extends HomeBlockBase {
  type: 'document';
  elementId?: string;
  /** Show only the beginning, with a link to the rest. */
  excerpt?: boolean;
}

/** An image from the project's media library. */
export interface HomeImageBlock extends HomeBlockBase {
  type: 'image';
  /** `media://<filename>` reference. */
  image?: string;
  /** Description for people who can't see the image. */
  alt?: string;
  caption?: string;
  /** Element the image opens when clicked. */
  elementId?: string;
}

export type HomeBlock =
  | HomeHeaderBlock
  | HomePinnedBlock
  | HomeRecentBlock
  | HomeTextBlock
  | HomeLinksBlock
  | HomeFolderBlock
  | HomeDocumentBlock
  | HomeImageBlock;

export type HomeBlockType = HomeBlock['type'];

/** Every block type, in the order the "Add block" menu lists them. */
export const HOME_BLOCK_TYPES: readonly HomeBlockType[] = [
  'text',
  'document',
  'links',
  'folder',
  'image',
  'header',
  'pinned',
  'recent',
];

/** Blocks with nothing to configure: a second one would only repeat it. */
export const SINGLE_HOME_BLOCKS: ReadonlySet<HomeBlockType> = new Set([
  'header',
  'pinned',
  'recent',
]);

export const HOME_BLOCK_ICONS: Record<HomeBlockType, string> = {
  text: 'notes',
  document: 'description',
  links: 'link',
  folder: 'folder',
  image: 'image',
  header: 'menu_book',
  pinned: 'push_pin',
  recent: 'history',
};

/** The home page of a project that has not customized it. */
export function defaultHomeBlocks(): HomeBlock[] {
  return [
    { id: 'header', type: 'header', width: 'full' },
    { id: 'pinned', type: 'pinned', width: 'half' },
    { id: 'recent', type: 'recent', width: 'half' },
  ];
}

/** Whether the blocks are exactly the default page. */
export function isDefaultHomePage(blocks: readonly HomeBlock[]): boolean {
  return stableStringify(blocks) === stableStringify(defaultHomeBlocks());
}

/** A new, empty block of a type. */
export function createHomeBlock(type: HomeBlockType): HomeBlock {
  const id = nanoid(10);
  switch (type) {
    case 'text':
      return { id, type, width: 'full', markdown: '' };
    case 'links':
      return { id, type, width: 'full', elementIds: [] };
    case 'pinned':
    case 'recent':
      return { id, type, width: 'half' };
    default:
      return { id, type, width: 'full' };
  }
}

/** Serialise a home page for a string-valued Yjs map. */
export function serializeHomePage(page: HomePage): string {
  return JSON.stringify(page);
}

/**
 * Read a stored home page. Anyone who can edit the project can store any
 * value, so every field is checked: blocks that don't make sense are left
 * out, and a page with none left counts as not customized. So is a second block
 * of a type that says nothing new twice: two people can have added one each.
 */
export function parseHomePage(raw: unknown): HomePage | undefined {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
  }
  const stored = isRecord(value) ? value['blocks'] : undefined;
  if (!Array.isArray(stored)) return undefined;

  const seen = new Set<string>();
  const types = new Set<HomeBlockType>();
  const blocks: HomeBlock[] = [];
  for (const candidate of stored as unknown[]) {
    const block = parseHomeBlock(candidate);
    if (!block || seen.has(block.id)) continue;
    if (SINGLE_HOME_BLOCKS.has(block.type) && types.has(block.type)) continue;
    seen.add(block.id);
    types.add(block.type);
    blocks.push(block);
  }
  return blocks.length > 0 ? { blocks } : undefined;
}

function parseHomeBlock(raw: unknown): HomeBlock | null {
  if (!isRecord(raw)) return null;
  const id = text(raw['id']);
  if (!id) return null;
  const base = {
    id,
    width: raw['width'] === 'half' ? ('half' as const) : ('full' as const),
    ...optional('title', raw['title']),
  };
  switch (raw['type']) {
    case 'header':
    case 'pinned':
    case 'recent':
      return { ...base, type: raw['type'] };
    case 'text':
      return { ...base, type: 'text', markdown: text(raw['markdown']) ?? '' };
    case 'links': {
      const ids = Array.isArray(raw['elementIds'])
        ? (raw['elementIds'] as unknown[])
        : [];
      return {
        ...base,
        type: 'links',
        elementIds: [
          ...new Set(ids.filter((v): v is string => typeof v === 'string')),
        ],
      };
    }
    case 'folder':
      return {
        ...base,
        type: 'folder',
        ...optional('elementId', raw['elementId']),
      };
    case 'document':
      return {
        ...base,
        type: 'document',
        ...optional('elementId', raw['elementId']),
        ...(raw['excerpt'] === true ? { excerpt: true } : {}),
      };
    case 'image':
      return {
        ...base,
        type: 'image',
        ...optional('image', raw['image']),
        ...optional('alt', raw['alt']),
        ...optional('caption', raw['caption']),
        ...optional('elementId', raw['elementId']),
      };
    default:
      return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** `{ key: value }` for a non-empty string, else nothing. */
function optional<K extends string>(
  key: K,
  value: unknown
): Partial<Record<K, string>> {
  const checked = text(value);
  return checked === undefined
    ? {}
    : ({ [key]: checked } as Partial<Record<K, string>>);
}
