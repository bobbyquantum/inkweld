/**
 * Editing commands for the branching blocks of a conversation: choices,
 * passages and story steps. Like the conversation commands they are plain
 * ProseMirror commands, tested against an `EditorState` without a view.
 */
import {
  CHOICE_NODE_NAME,
  type ChoiceNodeAttrs,
  PASSAGE_NODE_NAME,
  type PassageNodeAttrs,
  STORY_STEP_NODE_NAME,
  type StoryStepKind,
  type StoryStepNodeAttrs,
} from '@inkweld/prosemirror/schema';
import {
  type Attrs,
  Fragment,
  type Node as PMNode,
  type NodeType,
  Slice,
} from 'prosemirror-model';
import {
  type Command,
  NodeSelection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';

import {
  insertAfterCurrent,
  nodeAt,
  type TopBlock,
  topBlockAt,
  topBlocks,
} from '../conversation/conversation-commands';

export type ChoiceNode = PMNode & { readonly attrs: ChoiceNodeAttrs };
export type PassageNode = PMNode & { readonly attrs: PassageNodeAttrs };
export type StoryStepNode = PMNode & { readonly attrs: StoryStepNodeAttrs };
export type StoryBlockNode = ChoiceNode | PassageNode | StoryStepNode;

type MaybeNode = PMNode | null | undefined;

export function isChoice(node: MaybeNode): node is ChoiceNode {
  return node?.type.name === CHOICE_NODE_NAME;
}

export function isPassage(node: MaybeNode): node is PassageNode {
  return node?.type.name === PASSAGE_NODE_NAME;
}

export function isStoryStep(node: MaybeNode): node is StoryStepNode {
  return node?.type.name === STORY_STEP_NODE_NAME;
}

export function isStoryBlock(node: MaybeNode): node is StoryBlockNode {
  return isChoice(node) || isPassage(node) || isStoryStep(node);
}

/** A passage as choices and jumps refer to it. */
export interface PassageEntry {
  id: string;
  title: string;
}

/** What the branching blocks of a document add up to. */
export interface StoryOutline {
  /** In document order. */
  passages: PassageEntry[];
  /** Passage id → choices and jumps in this document that lead to it. */
  incoming: ReadonlyMap<string, number>;
  /** Changes whenever anything a story block displays about others does. */
  signature: string;
}

const outlines = new WeakMap<PMNode, StoryOutline>();

/** The outline of `doc`, worked out once per document state. */
export function storyOutline(doc: PMNode): StoryOutline {
  let outline = outlines.get(doc);
  if (!outline) {
    outline = readOutline(doc);
    outlines.set(doc, outline);
  }
  return outline;
}

function readOutline(doc: PMNode): StoryOutline {
  const passages: PassageEntry[] = [];
  const incoming = new Map<string, number>();
  doc.forEach(node => {
    if (isPassage(node)) {
      const { id } = node.attrs;
      passages.push({ id, title: node.textContent.trim() });
    } else if (isChoice(node) || isStoryStep(node)) {
      const { target } = node.attrs;
      if (target) incoming.set(target, (incoming.get(target) ?? 0) + 1);
    }
  });
  return {
    passages,
    incoming,
    signature: JSON.stringify([passages, [...incoming]]),
  };
}

const MAX_ID_LENGTH = 40;

/** Letters without those that are easily taken for each other. */
const ID_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

function randomId(): string {
  const values = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(values, n => ID_LETTERS[n % ID_LETTERS.length]).join('');
}

/**
 * An id for a new passage, readable when it has a title so that conditions
 * such as `seen("ask-about-the-ship")` make sense to a person. Without one it
 * is random: two writers who are offline would both make the same.
 */
export function newPassageId(
  title: string,
  taken: ReadonlySet<string>
): string {
  const base =
    title
      .normalize('NFC')
      .toLocaleLowerCase('en')
      .replaceAll(/['’]/g, '')
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter(Boolean)
      .join('-')
      .slice(0, MAX_ID_LENGTH)
      .replace(/-$/, '') || `passage-${randomId()}`;
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    id = `${base}-${n}`;
    n++;
  }
  return id;
}

function passageIds(doc: PMNode): Set<string> {
  return new Set(storyOutline(doc).passages.map(passage => passage.id));
}

/** The passages a condition asks about. */
const SEEN = /\bseen\s*\(\s*(["'])(.*?)\1/g;

/**
 * The ids a new passage of `doc` may not get: those of its passages, and
 * those that choices, jumps and conditions still use for one that was
 * deleted. They would lead to the new one without a word.
 */
function takenIds(doc: PMNode): Set<string> {
  const taken = new Set([
    ...passageIds(doc),
    ...storyOutline(doc).incoming.keys(),
  ]);
  doc.forEach(({ attrs }) => {
    for (const source of [attrs['when'], attrs['effects']] as unknown[]) {
      if (typeof source !== 'string') continue;
      for (const [, , id] of source.matchAll(SEEN)) taken.add(id);
    }
  });
  return taken;
}

function cursorIn(tr: Transaction, pos: number): Transaction {
  return tr.setSelection(TextSelection.create(tr.doc, pos));
}

/** Add an empty choice after the current block. */
export const addChoice: Command = (state, dispatch) => {
  const block = topBlockAt(state.selection.$from);
  if (isChoice(block?.node) && block.node.content.size === 0) return false;
  if (dispatch) {
    const choice = state.schema.nodes[CHOICE_NODE_NAME].create();
    const { tr, pos } = insertAfterCurrent(state.tr, choice);
    dispatch(cursorIn(tr, pos + 1).scrollIntoView());
  }
  return true;
};

/** Where the section holding `block` ends: the next passage or the end. */
function sectionEnd(doc: PMNode, block: TopBlock | null): number {
  const next = topBlocks(doc).find(
    ({ node, index }) => block && index > block.index && isPassage(node)
  );
  return next?.pos ?? doc.content.size;
}

/**
 * Add an empty passage after the section holding the cursor, so that the
 * lines below the cursor stay where they were read.
 */
export const addPassage: Command = (state, dispatch) => {
  if (dispatch) {
    const { tr, pos } = insertPassage(state.tr, '');
    dispatch(cursorIn(tr, pos + 1).scrollIntoView());
  }
  return true;
};

function insertPassage(
  tr: Transaction,
  title: string
): { tr: Transaction; pos: number; id: string } {
  const { doc } = tr;
  const { schema } = doc.type;
  const id = newPassageId(title, takenIds(doc));
  const passage = schema.nodes[PASSAGE_NODE_NAME].create(
    { id },
    title ? schema.text(title) : null
  );
  const pos = sectionEnd(doc, topBlockAt(tr.selection.$from));
  tr.insert(pos, [passage, schema.nodes['paragraph'].create()]);
  return { tr, pos, id };
}

/** Add a story step after the current block and select it. */
export function addStep(
  kind: StoryStepKind,
  attrs: Partial<StoryStepNodeAttrs> = {}
): Command {
  return (state, dispatch) => {
    if (dispatch) {
      const step = state.schema.nodes[STORY_STEP_NODE_NAME].create({
        ...attrs,
        kind,
      });
      const { tr, pos } = insertAfterCurrent(state.tr, step);
      dispatch(selectStep(tr, pos).scrollIntoView());
    }
    return true;
  };
}

/** Add an "otherwise" and an empty description after it to go on writing in. */
export const addElse: Command = (state, dispatch) => {
  if (dispatch) {
    const { nodes } = state.schema;
    const step = nodes[STORY_STEP_NODE_NAME].create({ kind: 'else' });
    const { tr, pos } = insertAfterCurrent(state.tr, step);
    dispatch(writeBelow(tr, pos).scrollIntoView());
  }
  return true;
};

/** Put the cursor in an empty description below the step at `pos`. */
function writeBelow(tr: Transaction, pos: number): Transaction {
  const next = tr.doc.nodeAt(pos + 1);
  if (next?.type.name !== 'paragraph' || next.content.size > 0) {
    tr.insert(pos + 1, tr.doc.type.schema.nodes['paragraph'].create());
  }
  return cursorIn(tr, pos + 2);
}

/**
 * Move on from a selected step to the line below it. Without this, what is
 * typed next would take the place of the step.
 */
export const leaveStep: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || !isStoryStep(selection.node)) {
    return false;
  }
  dispatch?.(writeBelow(state.tr, selection.from).scrollIntoView());
  return true;
};

/** Select a step, with somewhere to go on writing below it. */
function selectStep(tr: Transaction, pos: number): Transaction {
  if (pos + 1 >= tr.doc.content.size) {
    tr.insert(pos + 1, tr.doc.type.schema.nodes['paragraph'].create());
  }
  return tr.setSelection(NodeSelection.create(tr.doc, pos));
}

/** Add an `if` with its `endif` and an empty description between them. */
export const addIf: Command = (state, dispatch) => {
  if (dispatch) {
    const { nodes } = state.schema;
    const step = nodes[STORY_STEP_NODE_NAME];
    const { tr, pos } = insertAfterCurrent(
      state.tr,
      step.create({ kind: 'if' })
    );
    tr.insert(pos + 1, [
      nodes['paragraph'].create(),
      step.create({ kind: 'endif' }),
    ]);
    const end = pos + 4;
    if (end >= tr.doc.content.size) {
      tr.insert(end, nodes['paragraph'].create());
    }
    dispatch(selectStep(tr, pos).scrollIntoView());
  }
  return true;
};

/** The `if` blocks around `pos` that have not been closed before it. */
export function openIfsAt(doc: PMNode, pos: number): number {
  let open = 0;
  doc.forEach((node, at) => {
    if (at >= pos) return;
    if (isPassage(node)) open = 0;
    const kind = isStoryStep(node) ? node.attrs.kind : null;
    if (kind === 'if') open++;
    else if (kind === 'endif') open = Math.max(0, open - 1);
  });
  return open;
}

/** Change attributes of the story block at `pos`. Blank strings are stored as unset. */
export function setStoryAttrs(
  pos: number,
  attrs: Record<string, string | null>
): Command {
  return (state, dispatch) => {
    const node = nodeAt(state.doc, pos);
    if (!isStoryBlock(node)) return false;
    if (dispatch) {
      const next = Object.fromEntries(
        Object.entries(attrs).map(([key, value]) => [key, value || null])
      );
      const selection = state.selection;
      const tr = state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        ...next,
      });
      if (selection instanceof NodeSelection && selection.from === pos) {
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      }
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Point the choice or jump at `pos` to a new passage named after it, added
 * at the end of its section, and put the cursor there to write it.
 */
export function branchToNewPassage(pos: number, title = ''): Command {
  return (state, dispatch) => {
    const node = nodeAt(state.doc, pos);
    if (!isChoice(node) && !isStoryStep(node)) return false;
    if (dispatch) {
      const tr = cursorNear(state.tr, pos);
      const name = title || (isChoice(node) ? node.textContent.trim() : '');
      const { pos: at, id } = insertPassage(tr, name);
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, target: id });
      // Straight into the words when the passage already has its name.
      const passage = tr.doc.nodeAt(at)!;
      cursorIn(tr, name ? at + passage.nodeSize + 1 : at + 1);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

function cursorNear(tr: Transaction, pos: number): Transaction {
  return tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
}

/** Put the cursor in the passage `id`. */
export function goToPassage(id: string): Command {
  return (state, dispatch) => {
    const found = topBlocks(state.doc).find(
      ({ node }) => isPassage(node) && node.attrs.id === id
    );
    if (!found) return false;
    if (dispatch) dispatch(cursorIn(state.tr, found.pos + 1).scrollIntoView());
    return true;
  };
}

/** Steps that belong to an `if` before them. */
const PARTNER_KINDS: ReadonlySet<string> = new Set(['elseif', 'else', 'endif']);

/**
 * The steps that only make sense with the `if` at `pos`: its own "otherwise"
 * steps and its end, not those of conditions inside it.
 */
function partnersOf(doc: PMNode, pos: number): TopBlock[] {
  const after = topBlocks(doc).filter(block => block.pos > pos);
  const passage = after.findIndex(({ node }) => isPassage(node));
  const section = passage === -1 ? after : after.slice(0, passage);
  const partners: TopBlock[] = [];
  let depth = 1;
  for (const block of section) {
    const kind = isStoryStep(block.node) ? block.node.attrs.kind : '';
    if (kind === 'if') depth++;
    if (depth === 1 && PARTNER_KINDS.has(kind)) partners.push(block);
    if (kind === 'endif') depth--;
    if (depth === 0) break;
  }
  return partners;
}

/**
 * Delete the story block at `pos`. With an `if` go its "otherwise" steps and
 * its end, which would otherwise belong to the condition around it; the lines
 * between them stay. The cursor goes where the block was, unless it is to
 * stay in the line it is in.
 */
export function deleteStoryBlock(pos: number, keepCursor = false): Command {
  return (state, dispatch) => {
    const node = nodeAt(state.doc, pos);
    if (!isStoryBlock(node)) return false;
    if (dispatch) {
      const tr = state.tr;
      if (isStoryStep(node) && node.attrs.kind === 'if') {
        // From the last, so that the positions before it stay right.
        for (const partner of partnersOf(state.doc, pos).reverse()) {
          tr.delete(partner.pos, partner.pos + partner.node.nodeSize);
        }
      }
      if (tr.doc.childCount === 1) {
        tr.replaceWith(
          pos,
          pos + node.nodeSize,
          state.schema.nodes['paragraph'].create()
        );
      } else {
        tr.delete(pos, pos + node.nodeSize);
      }
      if (!keepCursor) {
        const near = Math.min(pos, tr.doc.content.size);
        tr.setSelection(TextSelection.near(tr.doc.resolve(near), -1));
      }
      dispatch(tr);
    }
    return true;
  };
}

/**
 * Enter in a choice adds the next choice, and on an empty one ends the menu.
 * Enter in a passage's name, or on a selected step, moves on to a line below.
 * Words selected in either are replaced, as in any line.
 */
export const enterInStory: Command = (state, dispatch) => {
  if (leaveStep(state, dispatch)) return true;
  const { $from, $to, empty } = state.selection;
  const block = topBlockAt($from);
  if (!block || !$from.sameParent($to) || $from.depth !== 1) return false;
  if (!isChoice(block.node) && !isPassage(block.node)) return false;
  if (!dispatch) return true;
  const tr = empty ? state.tr : state.tr.deleteSelection();
  if (isPassage(block.node)) startPassage(tr, block);
  else if (block.node.content.size === 0) {
    tr.setNodeMarkup(block.pos, state.schema.nodes['paragraph'], null);
  } else splitChoice(tr, block.pos, $from.parentOffset);
  dispatch(tr.scrollIntoView());
  return true;
};

/** Move from the name of a passage to an empty line below it. */
function startPassage(tr: Transaction, { pos, index }: TopBlock): void {
  const { doc } = tr;
  const after = pos + doc.child(index).nodeSize;
  const next = doc.maybeChild(index + 1);
  if (!next?.isTextblock || next.content.size > 0 || isPassage(next)) {
    tr.insert(after, doc.type.schema.nodes['paragraph'].create());
  }
  cursorIn(tr, after + 1);
}

/**
 * Split the choice at `pos`. Where it leads and what it needs stay with its
 * first words, so at their start the new choice goes above them.
 */
function splitChoice(tr: Transaction, pos: number, offset: number): void {
  const choice = tr.doc.nodeAt(pos)!;
  if (offset === 0 && choice.content.size > 0) {
    tr.insert(pos, choice.type.create());
    return;
  }
  const rest = choice.content.cut(offset);
  tr.delete(pos + 1 + offset, pos + 1 + choice.content.size);
  const after = pos + 1 + offset + 1;
  tr.insert(after, choice.type.create(null, rest));
  cursorIn(tr, after + 1);
}

/** Backspace or Delete with a step selected. */
const deleteSelectedStep: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || !isStoryStep(selection.node)) {
    return false;
  }
  return deleteStoryBlock(selection.from)(state, dispatch);
};

/**
 * Backspace at the start of a choice turns it into a description, or removes
 * it when empty. A passage's name never merges with the line above, because
 * choices would lose where they lead; an empty one is removed. At the start of
 * a line below a step it deletes the step with all that belongs to it.
 */
export const backspaceInStory: Command = (state, dispatch) => {
  if (deleteSelectedStep(state, dispatch)) return true;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || $from.depth !== 1) return false;
  const block = topBlockAt($from);
  if (!block) return false;
  if (!isStoryBlock(block.node)) {
    const above = state.doc.resolve(block.pos).nodeBefore;
    if (!isStoryStep(above) || block.node.content.size === 0) return false;
    const pos = block.pos - above.nodeSize;
    return deleteStoryBlock(pos, true)(state, dispatch);
  }
  if (block.node.content.size === 0) {
    return deleteStoryBlock(block.pos)(state, dispatch);
  }
  if (isPassage(block.node)) return true;
  if (dispatch) {
    const paragraph = state.schema.nodes['paragraph'];
    dispatch(state.tr.setNodeMarkup(block.pos, paragraph, null));
  }
  return true;
};

/**
 * Delete at the end of a line never pulls the name of the passage below into
 * it: choices would lose where they lead. A line without words above one goes
 * itself. A step below goes with all that belongs to it.
 */
export const deleteInStory: Command = (state, dispatch) => {
  if (deleteSelectedStep(state, dispatch)) return true;
  const { $from, empty } = state.selection;
  if (!empty || $from.depth === 0) return false;
  const after = $from.after(1);
  if (after - $from.pos !== $from.depth) return false;
  const [block, next] = [$from.node(1), state.doc.nodeAt(after)];
  // Pictures and mentions have no text, but the line isn't empty with them.
  const isBlank = block.textBetween(0, block.content.size, '', '*') === '';
  if (isStoryStep(next)) {
    return !isBlank && deleteStoryBlock(after, true)(state, dispatch);
  }
  // A passage without a name can go, and so can an empty line above one.
  if (!isPassage(next) || next.content.size === 0) return false;
  if (!isBlank) return true;
  // ProseMirror would keep an empty speech and pull the name into it.
  if (block.content.size === 0) return false;
  if (dispatch) {
    const start = $from.before(1);
    const tr = state.tr.delete(start, after);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(start))));
  }
  return true;
};

/**
 * Make the selected lines paragraphs or headings. Choices and passages stay
 * what they are, as they would lose where they lead.
 */
export function setLineType(
  type: NodeType,
  attrsOf: (node: PMNode) => Attrs = () => ({})
): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    const tr = state.tr;
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock || isStoryBlock(node)) return;
      const start = tr.mapping.map(pos + 1);
      tr.setBlockType(start, start + node.content.size, type, attrsOf);
    });
    dispatch?.(tr);
    return true;
  };
}

/**
 * What a paste puts in: words copied from within one choice or passage are
 * just words. ProseMirror would put the whole block in place of an empty line.
 */
export function wordsOfStoryBlock(slice: Slice): Slice {
  const { content, openStart, openEnd } = slice;
  const block = content.childCount === 1 ? content.firstChild : null;
  const isWords = openStart > 0 && openEnd > 0;
  return isWords && (isChoice(block) || isPassage(block))
    ? new Slice(block.content, 0, 0)
    : slice;
}

/**
 * Give pasted passages ids that are free in `doc`, and point the choices
 * pasted along with them to the new ones.
 */
export function withUniquePassages(slice: Slice, doc: PMNode): Slice {
  // One that is cut and pasted keeps the id that is used for it.
  const present = passageIds(doc);
  const taken = takenIds(doc);
  const renamed = new Map<string, string>();
  slice.content.forEach(node => {
    if (!isPassage(node)) return;
    const { id } = node.attrs;
    const next =
      id && !present.has(id) ? id : newPassageId(node.textContent, taken);
    present.add(next);
    taken.add(next);
    if (next !== id) renamed.set(id, next);
  });
  if (renamed.size === 0) return slice;
  const blocks: PMNode[] = [];
  const used = new Set<string>();
  slice.content.forEach(node => blocks.push(rename(node, renamed, used)));
  return new Slice(Fragment.fromArray(blocks), slice.openStart, slice.openEnd);
}

/** Give a pasted passage its new id, and pasted choices the way to it. */
function rename(
  node: PMNode,
  renamed: ReadonlyMap<string, string>,
  used: Set<string>
): PMNode {
  if (isPassage(node)) {
    const id = renamed.get(node.attrs.id);
    if (!id || used.has(id)) return node;
    used.add(id);
    return node.type.create({ id }, node.content);
  }
  if (!isChoice(node) && !isStoryStep(node)) return node;
  const target = renamed.get(node.attrs.target ?? '');
  return target
    ? node.type.create({ ...node.attrs, target }, node.content)
    : node;
}
