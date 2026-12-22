/**
 * Branching story node specifications.
 *
 * A conversation becomes a chapter of a visual novel by adding three kinds
 * of block between its lines:
 *
 * ```xml
 * <choice target="foundry" when="charm >= 3" effects="trust += 1">How do I find the foundry?</choice>
 * <choice target="@next">Goodbye.</choice>
 *
 * <passage id="foundry">Ask about the foundry</passage>
 * <speech speakerName="Juno"><dialogue>You can't miss it.</dialogue></speech>
 * <story_step kind="jump" target="@choices"/>
 * ```
 *
 * - `choice`: one option the reader can pick. Neighbouring choices form one
 *   menu.
 * - `passage`: a named place in the chapter that choices and jumps lead to.
 *   The story never runs into one from above.
 * - `story_step`: an instruction with no words of its own (go somewhere,
 *   change the state, a condition, a backdrop).
 *
 * They are flat top-level blocks, like the rest of a conversation, because
 * concurrent Yjs edits to nested structures can merge into shapes the schema
 * rejects. What they mean is defined in `@inkweld/visual-novel`; here they
 * are only strings, so an unfinished condition is kept as it was typed.
 */

import { type Node, type NodeSpec } from 'prosemirror-model';

export const CHOICE_NODE_NAME = 'choice';
export const PASSAGE_NODE_NAME = 'passage';
export const STORY_STEP_NODE_NAME = 'story_step';

/** Every node name introduced by branching stories. */
export const STORY_NODE_NAMES: readonly string[] = [
  CHOICE_NODE_NAME,
  PASSAGE_NODE_NAME,
  STORY_STEP_NODE_NAME,
];

/** What a `story_step` does. */
export const STORY_STEP_KINDS = [
  'jump',
  'set',
  'if',
  'elseif',
  'else',
  'endif',
  'background',
] as const;

export type StoryStepKind = (typeof STORY_STEP_KINDS)[number];

export interface ChoiceNodeAttrs {
  /** Where the choice leads; empty continues below the menu. */
  target: string | null;
  /** Condition for offering the choice. */
  when: string | null;
  /** State changes made when it is picked. */
  effects: string | null;
  /** `'true'` when the choice disappears once picked. */
  once: string | null;
  /** `'hide'` leaves an unavailable choice out; otherwise it shows greyed out. */
  locked: string | null;
}

export interface PassageNodeAttrs {
  /** Unique within the document. Choices and jumps refer to it. */
  id: string;
}

export interface StoryStepNodeAttrs {
  kind: StoryStepKind;
  target: string | null;
  when: string | null;
  effects: string | null;
  /** Image for a `background` step (`media:` reference or URL). */
  src: string | null;
  /** Name of an ending, for a jump to `@end`. */
  label: string | null;
}

/** Attributes stored as strings: `data-<name>` in the DOM, absent when null. */
function stringAttrs(names: readonly string[]): NonNullable<NodeSpec['attrs']> {
  return Object.fromEntries(names.map((name) => [name, { default: null }]));
}

function readStrings(dom: HTMLElement, names: readonly string[]): Record<string, string | null> {
  return Object.fromEntries(names.map((name) => [name, dom.dataset[name] || null]));
}

function writeStrings(node: Node, names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const value: unknown = node.attrs[name];
    if (value !== null && value !== undefined && value !== '') out[`data-${name}`] = String(value);
  }
  return out;
}

const CHOICE_ATTRS = ['target', 'when', 'effects', 'once', 'locked'] as const;
const STEP_ATTRS = ['target', 'when', 'effects', 'src', 'label'] as const;

export const choiceNodeSpec: NodeSpec = {
  group: 'block',
  content: 'inline*',
  defining: true,
  attrs: stringAttrs(CHOICE_ATTRS),
  parseDOM: [
    { tag: 'div[data-choice]', getAttrs: (dom: HTMLElement) => readStrings(dom, CHOICE_ATTRS) },
  ],
  toDOM(node: Node) {
    return ['div', { class: 'story-choice', 'data-choice': '', ...writeStrings(node, CHOICE_ATTRS) }, 0];
  },
};

export const passageNodeSpec: NodeSpec = {
  group: 'block',
  content: 'inline*',
  defining: true,
  attrs: { id: { default: '' } },
  parseDOM: [
    {
      tag: 'div[data-passage]',
      getAttrs: (dom: HTMLElement): PassageNodeAttrs => ({ id: dom.dataset['passage'] ?? '' }),
    },
  ],
  toDOM(node: Node) {
    const { id } = node.attrs as PassageNodeAttrs;
    return ['div', { class: 'story-passage', 'data-passage': id }, 0];
  },
};

export function isStoryStepKind(value: unknown): value is StoryStepKind {
  return STORY_STEP_KINDS.includes(value as StoryStepKind);
}

export const storyStepNodeSpec: NodeSpec = {
  group: 'block',
  atom: true,
  selectable: true,
  attrs: { kind: { default: 'jump' }, ...stringAttrs(STEP_ATTRS) },
  parseDOM: [
    {
      tag: 'div[data-story-step]',
      getAttrs(dom: HTMLElement) {
        const kind = dom.dataset['storyStep'];
        if (!isStoryStepKind(kind)) return false;
        return { kind, ...readStrings(dom, STEP_ATTRS) };
      },
    },
  ],
  toDOM(node: Node) {
    return [
      'div',
      {
        class: 'story-step',
        'data-story-step': String(node.attrs['kind']),
        ...writeStrings(node, STEP_ATTRS),
      },
    ];
  },
};

/** The branching story node specs, keyed by node name. */
export const storyNodeSpecs: Record<string, NodeSpec> = {
  [CHOICE_NODE_NAME]: choiceNodeSpec,
  [PASSAGE_NODE_NAME]: passageNodeSpec,
  [STORY_STEP_NODE_NAME]: storyStepNodeSpec,
};
