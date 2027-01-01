import {
  PROJECT_LISTS_KEY,
  type ProjectListRow,
  readProjectList,
  writeProjectList,
} from '@inkweld/project-library';
import { parseCoverSource, serializeCoverSource } from '@models/cover-source';
import {
  defaultHomeBlocks,
  type HomePage,
  isDefaultHomePage,
  parseHomePage,
} from '@models/home-page';
import type * as Y from 'yjs';

import type { ProjectMeta } from './element-sync-provider.interface';

const metaOf = (doc: Y.Doc): Y.Map<string> => doc.getMap('projectMeta');

const listsOf = (doc: Y.Doc): Y.Array<ProjectListRow> =>
  doc.getArray(PROJECT_LISTS_KEY);

/** The home page that is stored, or undefined if it is the default one. */
function readHomePage(doc: Y.Doc): HomePage | undefined {
  const page = parseHomePage(
    readProjectList(metaOf(doc), listsOf(doc), 'homePage')
  );
  return page && isDefaultHomePage(page.blocks) ? undefined : page;
}

/** What a project's elements document says about the project itself. */
export function readProjectMeta(doc: Y.Doc): ProjectMeta | undefined {
  const meta = metaOf(doc);
  // Not by the name: pins and covers saved in a Browser profile have none.
  if (meta.size === 0) return undefined;
  const pins = readProjectList(meta, listsOf(doc), 'pinnedElementIds');
  return {
    name: meta.get('name') ?? '',
    description: meta.get('description') ?? '',
    coverMediaId: meta.get('coverMediaId'),
    coverSource: parseCoverSource(meta.get('coverSource')),
    pinnedElementIds: Array.isArray(pins) ? (pins as string[]) : undefined,
    homePage: readHomePage(doc),
    updatedAt: meta.get('updatedAt') ?? new Date().toISOString(),
  };
}

/**
 * Store the fields that `meta` has, as far as they are new: writing back the
 * others, say the description with a new title, would undo what somebody else
 * changed meanwhile. `coverSource` and `homePage` are cleared by `undefined`
 * with the key there. Call inside a transaction.
 */
export function writeProjectMeta(doc: Y.Doc, meta: Partial<ProjectMeta>): void {
  const map = metaOf(doc);
  const set = (field: string, text: string | undefined): void => {
    if (text !== undefined && text !== map.get(field)) map.set(field, text);
  };
  set('name', meta.name);
  set('description', meta.description);
  set('coverMediaId', meta.coverMediaId);
  if (meta.coverSource) {
    set('coverSource', serializeCoverSource(meta.coverSource));
  } else if ('coverSource' in meta) {
    map.delete('coverSource');
  }
  const lists = listsOf(doc);
  if (meta.pinnedElementIds) {
    writeProjectList(map, lists, 'pinnedElementIds', meta.pinnedElementIds);
  }
  if ('homePage' in meta) {
    // The default page is stored block by block, too, so that going back to it
    // doesn't take away what somebody else changed in one of its blocks.
    const initial: HomePage = { blocks: defaultHomeBlocks() };
    const page = meta.homePage ?? initial;
    writeProjectList(map, lists, 'homePage', page, initial);
  }
  map.set('updatedAt', new Date().toISOString());
}

/** Call `onChange` whenever {@link readProjectMeta} can say something else. */
export function observeProjectMeta(doc: Y.Doc, onChange: () => void): void {
  metaOf(doc).observe(onChange);
  listsOf(doc).observe(onChange);
}
