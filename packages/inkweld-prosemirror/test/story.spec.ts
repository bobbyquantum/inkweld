/** Branching story nodes: schema, DOM and XML round-trips, and Markdown. */
import { type MarkSpec, type Node, type NodeSpec, Schema } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { xmlToMarkdown } from '../src/markdown';
import {
  CHOICE_NODE_NAME,
  createExtendedSchemaSpec,
  isStoryStepKind,
  PASSAGE_NODE_NAME,
  STORY_NODE_NAMES,
  STORY_STEP_NODE_NAME,
} from '../src/schema';
import { applyXmlToYjsFragment, serializeYjsFragmentToXml } from '../src/xml';

const baseNodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', 0] },
  text: { group: 'inline' },
};
const baseMarks: Record<string, MarkSpec> = {
  link: { attrs: { href: {} }, toDOM: () => ['a', 0] },
};
const schema = new Schema(createExtendedSchemaSpec({ baseNodes, baseMarks }));

/** What the DOM attributes written for `node` parse back to. */
function reparse(node: Node): unknown {
  const [, attrs] = node.type.spec.toDOM!(node) as unknown as [string, Record<string, string>];
  const dataset: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (!key.startsWith('data-')) continue;
    dataset[key.slice(5).replaceAll(/-(\w)/g, (_, c: string) => c.toUpperCase())] = value;
  }
  return node.type.spec.parseDOM![0].getAttrs!({ dataset } as unknown as HTMLElement & string);
}

describe('story schema', () => {
  it('is composed into the extended schema as top-level blocks', () => {
    for (const name of STORY_NODE_NAMES) {
      expect(schema.nodes[name].isInGroup('block')).toBe(true);
    }
    expect(schema.nodes[STORY_STEP_NODE_NAME].isAtom).toBe(true);
  });

  it('keeps choice, passage and step attributes through the DOM', () => {
    const choice = schema.nodes[CHOICE_NODE_NAME].create(
      { target: 'foundry', when: 'charm >= 3', effects: 'trust += 1', once: 'true' },
      schema.text('Where is it?'),
    );
    expect(reparse(choice)).toEqual({
      target: 'foundry',
      when: 'charm >= 3',
      effects: 'trust += 1',
      once: 'true',
      locked: null,
    });
    expect(reparse(schema.nodes[PASSAGE_NODE_NAME].create({ id: 'foundry' }))).toEqual({
      id: 'foundry',
    });
    const step = schema.nodes[STORY_STEP_NODE_NAME].create({ kind: 'set', effects: 'met = true' });
    expect(reparse(step)).toMatchObject({ kind: 'set', effects: 'met = true', target: null });
  });

  it('does not parse an unknown step kind', () => {
    const { getAttrs } = schema.nodes[STORY_STEP_NODE_NAME].spec.parseDOM![0];
    const dom = { dataset: { storyStep: 'explode' } } as unknown as HTMLElement & string;
    expect(getAttrs!(dom)).toBe(false);
    expect(isStoryStepKind('else')).toBe(true);
  });

  it('gives a passage pasted without an id an empty one', () => {
    const { getAttrs } = schema.nodes[PASSAGE_NODE_NAME].spec.parseDOM![0];
    expect(getAttrs!({ dataset: {} } as unknown as HTMLElement & string)).toEqual({ id: '' });
  });
});

describe('story XML', () => {
  it('round-trips, including conditions with < and an empty choice', () => {
    const xml =
      '<choice target="foundry" when="charm &lt; 3">Where?</choice><choice></choice>' +
      '<passage id="foundry">The foundry</passage><story_step kind="jump" target="@choices"/>';
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('test');
    applyXmlToYjsFragment(Y, doc, fragment, xml);
    expect(serializeYjsFragmentToXml(Y, fragment)).toBe(xml);
  });
});

describe('story Markdown', () => {
  it('shows choices as a list, passages as headings and leaves steps out', () => {
    const md = xmlToMarkdown(
      '<choice>Where?</choice><story_step kind="endif"/><passage id="a">The foundry</passage>',
    );
    expect(md.trim()).toBe('- Where?\n\n### The foundry');
  });
});
