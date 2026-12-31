import * as Y from 'yjs';

/**
 * Yjs keeps everything in a document under the id of its writer, a random
 * number below this one, for as long as the document exists. The app's own
 * fixed ids are above it (`canvasCreatorId` in `@inkweld/canvas`): two projects
 * made from the same backup can have those in common.
 */
const FIRST_FIXED_ID = 2 ** 32;

/** Starts the id of a project that came from the project list in the cloud */
export const ADOPTED_ID_PREFIX = 'cloud-';

/** The folder of a project in the cloud belongs to another project by now. */
export class OtherProjectError extends Error {
  constructor(projectKey: string) {
    super(`The cloud has another project at ${projectKey}`);
  }
}

/** A project has to leave its address, and all like it are taken. */
export class NoFreeAddressError extends Error {
  constructor(projectKey: string) {
    super(`No free address for ${projectKey}`);
  }
}

/**
 * Whether the elements that the cloud has at a project's address are those of
 * another project. An address says nothing about that: a project can have been
 * deleted on another device, and a new one made there under the same name.
 *
 * Two copies of a project always have writers in common, at least the one who
 * made it, and two projects never do. Each device gives a project an id of its
 * own, and versions of the app that know nothing of this would drop one from
 * the files in the cloud. This mark they keep.
 *
 * @param doc - The project's elements on this device
 * @param recorded - The writers that the last sync noted, if there was one
 * @param update - The file in the cloud
 */
export function isOfAnotherProject(
  doc: Y.Doc,
  recorded: Iterable<number>,
  update: Uint8Array
): boolean {
  if (doc.store.clients.size === 0) return false;
  const ours = new Set([...doc.store.clients.keys(), ...recorded]);
  const theirs = [
    ...Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).keys(),
  ].filter(writer => writer < FIRST_FIXED_ID);
  return theirs.length > 0 && !theirs.some(writer => ours.has(writer));
}
