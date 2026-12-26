import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { type Node as PMNode } from 'prosemirror-model';
import { expect } from 'storybook/test';

import {
  conversationElement,
  editingProviders,
  novelWith,
  storyBlocks,
  variable,
} from '../../../../testing/visual-novel-testing';
import { StoryBlockEditorComponent } from './story-block-editor.component';

/* The editor is a popover over a document, so each story gives it a block, a
 * document with that block in it and a place to point at. Only the services
 * around the story editor are stand-ins. */
const ARRIVAL = conversationElement('arrival', 'Arrival');
const ELEMENTS = [
  ARRIVAL,
  conversationElement('departure', 'Departure'),
  novelWith({
    chapters: ['arrival', 'departure'],
    variables: [
      variable('trust', 'number', 'Trust'),
      variable('met_mara', 'flag', 'Met Mara'),
    ],
  }),
];
const PASSAGES = new Map([['departure', [{ id: 'deck', title: 'On deck' }]]]);

const { choice, doc, passage, step } = storyBlocks;

/** The inputs for editing `node`, below a point near the top left. */
const editing = (node: PMNode) => ({
  anchor: new DOMRect(24, 8, 80, 24),
  node,
  doc: doc(node, passage('ship', 'Ask about the ship')),
});

const meta: Meta<StoryBlockEditorComponent> = {
  title: 'Editor/Story Block Editor',
  component: StoryBlockEditorComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    moduleMetadata({
      providers: editingProviders(ELEMENTS, ARRIVAL.id, PASSAGES),
    }),
  ],
  render: args => ({
    props: args,
    template: `
      <div style="height: 560px">
        <app-story-block-editor [anchor]="anchor" [node]="node" [doc]="doc" />
      </div>
    `,
  }),
};

export default meta;
type Story = StoryObj<StoryBlockEditorComponent>;

/** A choice with a condition and changes. The first field has the focus. */
export const Choice: Story = {
  args: editing(
    choice('Ask her about the ship', {
      target: 'ship',
      when: 'trust >= 3',
      effects: 'trust += 1; met_mara',
    })
  ),
  play: async ({ canvas }) => {
    const target = canvas.getByTestId('story-target');
    await expect(target).toHaveValue('ship');
    await expect(target).toHaveFocus();
  },
};

/** A choice leading to a passage that was deleted. */
export const BrokenTarget: Story = {
  name: 'Broken target',
  args: editing(choice('Go below', { target: 'chapter:departure#hold' })),
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('story-target')).toHaveValue(
      'chapter:departure#hold'
    );
  },
};

/** A new "Go to", which has nowhere to go yet. */
export const Jump: Story = {
  args: editing(step('jump')),
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('story-target')).toHaveDisplayValue(
      /Choose where to go/
    );
  },
};

/** An ending, which can have a name. */
export const Ending: Story = {
  args: editing(step('jump', { target: '@end', label: 'Home at last' })),
};

export const Passage: Story = {
  args: editing(passage('dock', 'At the dock')),
};

export const Backdrop: Story = {
  args: editing(step('background', { src: 'media://harbour.png' })),
};

/** A conversation outside a visual novel has no state to test. */
export const WithoutNovel: Story = {
  name: 'Without a novel',
  args: editing(step('if')),
  decorators: [
    moduleMetadata({ providers: editingProviders([ARRIVAL], ARRIVAL.id) }),
  ],
};
