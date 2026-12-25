import { Fragment, type Node, Slice } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';

/** Marks carrying a fixed text or highlight colour. */
const COLOR_MARKS = new Set(['text_color', 'text_background_color']);

function withoutColors(fragment: Fragment): Fragment {
  const nodes: Node[] = [];
  fragment.forEach(node => {
    const marks = node.marks.filter(mark => !COLOR_MARKS.has(mark.type.name));
    nodes.push(
      (node.isLeaf ? node : node.copy(withoutColors(node.content))).mark(marks)
    );
  });
  return Fragment.fromArray(nodes);
}

/**
 * Drops text and highlight colours from pasted content. Google Docs and Word
 * put an explicit black on everything, which can't be read in the dark theme,
 * and the editor has no control to change a colour.
 */
export function createPasteColorPlugin(): Plugin {
  return new Plugin({
    props: {
      transformPasted: slice =>
        new Slice(withoutColors(slice.content), slice.openStart, slice.openEnd),
    },
  });
}
