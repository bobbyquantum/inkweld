import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { isOfAnotherProject } from './project-origin';

describe('isOfAnotherProject', () => {
  /** The elements of a project, as one device made them. */
  function newTree(clientId?: number): Y.Doc {
    const doc = new Y.Doc();
    if (clientId) doc.clientID = clientId;
    doc.getArray('elements').push([{ id: `by-${doc.clientID}` }]);
    return doc;
  }

  function copyOf(doc: Y.Doc): Y.Doc {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    return copy;
  }

  const file = (doc: Y.Doc): Uint8Array => Y.encodeStateAsUpdate(doc);

  it('says no of the same project, whoever wrote in it last', () => {
    const here = newTree();
    const there = copyOf(here);
    here.getArray('elements').push([{ id: 'here' }]);
    there.getArray('elements').push([{ id: 'there' }]);

    expect(isOfAnotherProject(here, [], file(there))).toBe(false);
    expect(isOfAnotherProject(here, [], file(here))).toBe(false);
  });

  it('says no even if all of it was deleted since', () => {
    const here = newTree();
    const there = copyOf(here);
    there.getArray('elements').delete(0, 1);

    expect(isOfAnotherProject(here, [], file(there))).toBe(false);
    expect(isOfAnotherProject(there, [], file(here))).toBe(false);
  });

  it('says yes of a project that was made on its own', () => {
    expect(isOfAnotherProject(newTree(), [], file(newTree()))).toBe(true);
  });

  it('knows a project by what was synced before the copy here got lost', () => {
    const there = newTree();
    const { clientID } = there;

    expect(isOfAnotherProject(newTree(), [clientID], file(there))).toBe(false);
    expect(isOfAnotherProject(newTree(), [clientID + 1], file(there))).toBe(
      true
    );
  });

  it.each<[string, Y.Doc, Y.Doc]>([
    ['here', new Y.Doc(), newTree()],
    ['in the cloud', newTree(), new Y.Doc()],
  ])('has nothing to say while there is nothing %s', (_, here, there) => {
    expect(isOfAnotherProject(here, [], file(there))).toBe(false);
  });

  it('does not go by ids that two projects from one backup share', () => {
    // Such as the one that a canvas is written with for the first time
    const fixedId = 2 ** 33 + 7;
    const drawn = (doc: Y.Doc): Y.Doc => {
      Y.applyUpdate(doc, file(newTree(fixedId)));
      return doc;
    };

    expect(
      isOfAnotherProject(drawn(newTree()), [], file(drawn(newTree())))
    ).toBe(true);
    expect(isOfAnotherProject(newTree(), [], file(drawn(new Y.Doc())))).toBe(
      false
    );
  });
});
