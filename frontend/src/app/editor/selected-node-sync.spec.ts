/**
 * What y-prosemirror does with a selected picture, mention or scene break when
 * a change arrives from elsewhere. Unpatched it throws once the node is gone,
 * goes on showing the old text and writes that over the new one at the next
 * click, for everybody. `patches/y-prosemirror@1.3.7.patch` repairs it: when
 * these tests fail after an update of the library, the patch has to be made
 * anew for the new version (`bun patch y-prosemirror`).
 */
import { type Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { prosemirrorToYXmlFragment, ySyncPlugin } from 'y-prosemirror';
import * as Y from 'yjs';

import { extendedSchema } from '../components/element-ref/extended-schema';

const text = (words: string) => ({ type: 'text', text: words });
const paragraph = (...content: object[]) => ({ type: 'paragraph', content });
const picture = (id: string) => ({
  type: 'image',
  attrs: { src: `media:${id}` },
});
const mention = {
  type: 'elementRef',
  attrs: {
    elementId: 'el-1',
    elementType: 'WORLDBUILDING',
    displayText: 'Mara',
    originalName: 'Mara',
  },
};

const chapter = extendedSchema.nodeFromJSON({
  type: 'doc',
  content: [
    paragraph(text('The key was with '), mention, text(' all night.')),
    { type: 'horizontal_rule' },
    paragraph(text('A map: '), picture('map')),
    paragraph(picture('harbour'), picture('ship')),
    paragraph(text('The rain stopped.')),
  ],
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

/** One device: a document of its own with an editor on it. */
class Device {
  readonly doc = new Y.Doc();
  readonly view: EditorView;

  constructor(stored: Uint8Array) {
    Y.applyUpdate(this.doc, stored);
    const fragment = this.doc.getXmlFragment('prosemirror');
    this.view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        schema: extendedSchema,
        plugins: [ySyncPlugin(fragment)],
      }),
    });
    views.push(this.view);
  }

  /** The nth node of a type, with its position. */
  find(type: string, nth = 0): { pos: number; node: ProseMirrorNode } {
    const found: { pos: number; node: ProseMirrorNode }[] = [];
    this.view.state.doc.descendants((node, pos) => {
      if (node.type.name === type) found.push({ pos, node });
    });
    return found[nth];
  }

  select(type: string, nth = 0): void {
    const { doc, tr } = this.view.state;
    const { pos } = this.find(type, nth);
    this.view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)));
  }

  delete(type: string, nth = 0): void {
    const { pos, node } = this.find(type, nth);
    this.view.dispatch(this.view.state.tr.delete(pos, pos + node.nodeSize));
  }

  writeAtTheEnd(words: string): void {
    const { doc, schema, tr } = this.view.state;
    const line = schema.nodes['paragraph'].create(null, schema.text(words));
    this.view.dispatch(tr.insert(doc.content.size, line));
  }

  /** A click into the first line. */
  click(): void {
    const { doc, tr } = this.view.state;
    this.view.dispatch(tr.setSelection(TextSelection.create(doc, 2)));
  }

  get words(): string {
    return this.view.state.doc.textContent;
  }

  count(type: string): number {
    let count = 0;
    this.view.state.doc.descendants(node => {
      if (node.type.name === type) count++;
    });
    return count;
  }
}

/** Two devices on one chapter, and what brings each up to date with the other. */
function twoDevices(): { mine: Device; theirs: Device; sync: () => void } {
  const shared = new Y.Doc();
  prosemirrorToYXmlFragment(chapter, shared.getXmlFragment('prosemirror'));
  const stored = Y.encodeStateAsUpdate(shared);
  const mine = new Device(stored);
  const theirs = new Device(stored);
  const bring = (from: Device, to: Device) =>
    Y.applyUpdate(
      to.doc,
      Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc))
    );
  const sync = () => {
    bring(theirs, mine);
    bring(mine, theirs);
  };
  return { mine, theirs, sync };
}

describe('a selected node while the chapter changes elsewhere', () => {
  it.each([
    ['picture', 'image', 0],
    ['picture in front of another one', 'image', 1],
    ['mention', 'elementRef', 0],
    ['scene break', 'horizontal_rule', 0],
    // Ctrl+click selects a whole block.
    ['paragraph', 'paragraph', 1],
  ])(
    'a deleted %s takes nothing with it, and nothing else is selected instead',
    (_, type, nth) => {
      const { mine, theirs, sync } = twoDevices();
      mine.select(type, nth);

      theirs.delete(type, nth);
      theirs.writeAtTheEnd('Then she left.');
      const left = theirs.count(type);
      sync();

      expect(mine.words).toBe(theirs.words);
      expect(mine.view.state.selection).toBeInstanceOf(TextSelection);

      mine.click();
      sync();
      expect(theirs.words).toContain('Then she left.');
      expect(theirs.count(type)).toBe(left);
    }
  );

  it('a deleted line with the picture in it leaves the cursor near its place', () => {
    const { mine, theirs, sync } = twoDevices();
    mine.select('image', 1);

    theirs.delete('paragraph', 2);
    theirs.writeAtTheEnd('Then she left.');
    sync();

    const { selection } = mine.view.state;
    expect(selection).toBeInstanceOf(TextSelection);
    expect(selection.$from.parent.textContent).toBe('The rain stopped.');
  });

  it.each([
    ['picture', 'image', 0],
    ['mention', 'elementRef', 0],
    ['scene break', 'horizontal_rule', 0],
  ])('a %s that is still there stays selected', (_, type, nth) => {
    const { mine, theirs, sync } = twoDevices();
    mine.select(type, nth);

    theirs.view.dispatch(theirs.view.state.tr.insertText('Look: ', 1));
    theirs.writeAtTheEnd('Then she left.');
    sync();

    expect(mine.words).toBe(theirs.words);
    const { selection } = mine.view.state;
    expect(selection).toBeInstanceOf(NodeSelection);
    expect((selection as NodeSelection).node.type.name).toBe(type);
    expect(selection.from).toBe(mine.find(type, nth).pos);
  });
});
