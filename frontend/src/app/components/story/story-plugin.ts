/**
 * ProseMirror plugin for the branching blocks of a conversation: their node
 * views, Enter and Backspace inside them, indentation between `if` and
 * `endif`, and unique passage ids for pasted content.
 *
 * Installed in every document, since the blocks can appear in any; it does
 * nothing in documents without them.
 */
import {
  CHOICE_NODE_NAME,
  PASSAGE_NODE_NAME,
  STORY_STEP_NODE_NAME,
} from '@inkweld/prosemirror/schema';
import { isMacPlatform } from '@utils/keyboard-shortcut';
import { keydownHandler } from 'prosemirror-keymap';
import { type Node as PMNode } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from 'prosemirror-state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeViewConstructor,
} from 'prosemirror-view';
import { ySyncPluginKey } from 'y-prosemirror';

import { elementRefPluginKey } from '../element-ref/element-ref-plugin';
import {
  backspaceInStory,
  deleteInStory,
  enterInStory,
  isChoice,
  isPassage,
  isStoryBlock,
  isStoryStep,
  leaveStep,
  storyOutline,
  withUniquePassages,
  wordsOfStoryBlock,
} from './story-commands';
import {
  ChoiceView,
  PassageView,
  type StoryBlockView,
  StoryStepView,
  type StoryViewHost,
} from './story-node-views';

interface StoryPluginState {
  decorations: DecorationSet;
  /** Position of the block whose editor is open. */
  editing: number | null;
}

const storyPluginKey = new PluginKey<StoryPluginState>('story');

/** Deepest indentation drawn for nested conditions. */
const MAX_DEPTH = 4;

/** Classes for a choice that begins or ends its menu. */
function menuEdges(doc: PMNode, index: number): string[] {
  const classes: string[] = [];
  if (index === 0 || !isChoice(doc.child(index - 1))) {
    classes.push('story-choice--first');
  }
  if (!isChoice(doc.maybeChild(index + 1))) {
    classes.push('story-choice--last');
  }
  return classes;
}

/**
 * Indent what stands between `if` and `endif`, mark the first and last
 * choice of a menu, and prompt in empty choices and passages.
 */
export function storyDecorations(
  doc: PMNode,
  label: (key: string) => string = key => key
): DecorationSet {
  const decorations: Decoration[] = [];
  let depth = 0;
  doc.forEach((node, pos, index) => {
    const kind = isStoryStep(node) ? node.attrs.kind : null;
    if (isPassage(node)) depth = 0;
    if (kind === 'endif') depth = Math.max(0, depth - 1);
    const branch = kind === 'elseif' || kind === 'else';
    const indent = Math.min(MAX_DEPTH, branch ? Math.max(0, depth - 1) : depth);
    const attrs: Record<string, string> = {};
    const classes = isChoice(node) ? menuEdges(doc, index) : [];
    if (indent > 0) classes.push('story-indent', `story-indent--${indent}`);
    if ((isChoice(node) || isPassage(node)) && node.content.size === 0) {
      classes.push('is-empty');
      attrs['data-placeholder'] = label(
        isChoice(node) ? 'choicePlaceholder' : 'passagePlaceholder'
      );
    }
    if (classes.length > 0) attrs['class'] = classes.join(' ');
    if (Object.keys(attrs).length > 0) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, attrs));
    }
    if (kind === 'if') depth++;
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * The keys of the story blocks, with all that ProseMirror gives to Backspace
 * and Delete. Some do so only on a Mac: elsewhere Ctrl+H means "Replace".
 */
export function storyKeymap(isMac: boolean): Record<string, Command> {
  return {
    Enter: enterInStory,
    'Shift-Enter': leaveStep,
    Backspace: backspaceInStory,
    'Mod-Backspace': backspaceInStory,
    'Shift-Backspace': backspaceInStory,
    Delete: deleteInStory,
    'Mod-Delete': deleteInStory,
    ...(isMac && {
      'Ctrl-h': backspaceInStory,
      'Alt-Backspace': backspaceInStory,
      'Ctrl-d': deleteInStory,
      'Ctrl-Alt-Backspace': deleteInStory,
      'Alt-Delete': deleteInStory,
      'Alt-d': deleteInStory,
    }),
  };
}

const storyKeys = keydownHandler(storyKeymap(isMacPlatform()));

/** The story blocks on screen, per editor. */
const liveViews = new WeakMap<EditorView, Set<StoryBlockView>>();

function viewsOf(view: EditorView): Set<StoryBlockView> {
  let views = liveViews.get(view);
  if (!views) {
    views = new Set();
    liveViews.set(view, views);
  }
  return views;
}

/**
 * Draw the story blocks of `view` again after something outside the document
 * that they describe has changed, such as the novel's variables.
 */
export function refreshStoryBlocks(view: EditorView): void {
  for (const block of viewsOf(view)) block.refresh();
}

/** A story block and where it is. */
export interface StoryBlockAt {
  node: PMNode;
  pos: number;
}

/**
 * The block whose editor is open. Its position follows edits made elsewhere
 * in the document, by the writer or a collaborator.
 */
export function editingStoryBlock(state: EditorState): StoryBlockAt | null {
  const pos = storyPluginKey.getState(state)?.editing ?? null;
  const node = pos === null ? null : state.doc.nodeAt(pos);
  return pos !== null && isStoryBlock(node) ? { node, pos } : null;
}

/** Note that the editor of the block at `pos` has opened, or `null`: closed. */
export function setEditingStoryBlock(
  view: EditorView,
  pos: number | null
): void {
  if ((storyPluginKey.getState(view.state)?.editing ?? null) === pos) return;
  view.dispatch(
    view.state.tr
      .setMeta(storyPluginKey, { editing: pos })
      .setMeta('addToHistory', false)
  );
}

/**
 * Where the block at `pos` is after its whole surroundings were replaced, as
 * y-prosemirror does for every change by a collaborator and every undo.
 */
function findAgain(before: PMNode, after: PMNode, pos: number): number | null {
  const start = before.content.findDiffStart(after.content);
  if (start === null) return pos;
  const size = before.nodeAt(pos)?.nodeSize ?? 0;
  if (pos + size <= start) return pos;
  const end = before.content.findDiffEnd(after.content);
  if (end && pos >= end.a) return pos + end.b - end.a;
  // The change is in the block itself.
  return before.childCount === after.childCount ? pos : null;
}

function nextEditing(tr: Transaction, editing: number | null): number | null {
  const meta = tr.getMeta(storyPluginKey) as
    Pick<StoryPluginState, 'editing'> | undefined;
  if (meta) return meta.editing;
  if (editing === null || !tr.docChanged) return editing;
  const moved = tr.mapping.mapResult(editing, 1);
  const isReplaced = moved.deletedAcross && !!tr.getMeta(ySyncPluginKey);
  if (moved.deletedAcross && !isReplaced) return null;
  const pos = isReplaced ? findAgain(tr.before, tr.doc, editing) : moved.pos;
  return pos !== null && isStoryBlock(tr.doc.nodeAt(pos)) ? pos : null;
}

export function createStoryPlugin(
  host: StoryViewHost
): Plugin<StoryPluginState> {
  const nodeView =
    (View: typeof ChoiceView | typeof PassageView | typeof StoryStepView) =>
    (...[node, view, getPos]: Parameters<NodeViewConstructor>) =>
      new View(node, view, getPos, host, viewsOf(view));

  return new Plugin<StoryPluginState>({
    key: storyPluginKey,

    state: {
      init: (_config, state) => ({
        decorations: storyDecorations(state.doc, host.label),
        editing: null,
      }),
      apply: (tr, value) => {
        const editing = nextEditing(tr, value.editing);
        if (!tr.docChanged && editing === value.editing) return value;
        const decorations = tr.docChanged
          ? storyDecorations(tr.doc, host.label)
          : value.decorations;
        return { decorations, editing };
      },
    },

    // A choice shows the name of the passage it leads to, and a passage how
    // many ways lead to it, so both change with other blocks.
    view: () => ({
      update: (view, previous) => {
        if (view.state.doc === previous.doc) return;
        const { signature } = storyOutline(view.state.doc);
        if (signature !== storyOutline(previous.doc).signature) {
          refreshStoryBlocks(view);
        }
      },
    }),

    props: {
      decorations: state => {
        const value = storyPluginKey.getState(state);
        const block = value ? editingStoryBlock(state) : null;
        if (!value || !block) return value?.decorations;
        const { pos, node } = block;
        return value.decorations.add(state.doc, [
          Decoration.node(pos, pos + node.nodeSize, { class: 'is-editing' }),
        ]);
      },

      nodeViews: {
        [CHOICE_NODE_NAME]: nodeView(ChoiceView),
        [PASSAGE_NODE_NAME]: nodeView(PassageView),
        [STORY_STEP_NODE_NAME]: nodeView(StoryStepView),
      },

      // Moved by dragging, a passage keeps its id: the original goes away.
      transformPasted: (slice, view) => {
        const pasted = wordsOfStoryBlock(slice);
        return view.dragging?.move
          ? pasted
          : withUniquePassages(pasted, view.state.doc);
      },

      handleKeyDown(view, event) {
        if (elementRefPluginKey.getState(view.state)?.active) return false;
        return storyKeys(view, event);
      },

      // Writing with a step selected goes on below it instead of replacing it.
      handleTextInput(view, _from, _to, text) {
        if (!leaveStep(view.state, view.dispatch)) return false;
        view.dispatch(view.state.tr.insertText(text));
        return true;
      },

      handlePaste(view) {
        leaveStep(view.state, view.dispatch);
        return false;
      },

      handleDOMEvents: {
        compositionstart(view) {
          leaveStep(view.state, view.dispatch);
          return false;
        },
      },
    },
  });
}
