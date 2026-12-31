import { Editor, NgxEditorModule } from '@bobbyquantum/ngx-editor';
import { createHistoryPlugin } from '@components/editor-history';
import { extendedSchema } from '@components/element-ref/extended-schema';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { type Plugin, TextSelection } from 'prosemirror-state';
import { expect, screen, userEvent, waitFor } from 'storybook/test';
import { prosemirrorToYXmlFragment, ySyncPlugin } from 'y-prosemirror';
import * as Y from 'yjs';

import { storyApp } from '../../../testing/stories/story-app';
import { EditorToolbarComponent } from './editor-toolbar.component';

/** A few lines of a chapter as it was opened. */
function openedChapter(): Editor {
  const { nodes, marks, topNodeType } = extendedSchema;
  const chapter = topNodeType.create(null, [
    nodes['heading'].create({ level: 2 }, extendedSchema.text('Low Water')),
    nodes['paragraph'].create(null, [
      extendedSchema.text('The river had gone down in the night and left '),
      extendedSchema.text('the old landing', [marks['strong'].create()]),
      extendedSchema.text(' standing in the mud.'),
    ]),
  ]);
  const text = new Y.Doc().getXmlFragment('prosemirror');
  prosemirrorToYXmlFragment(chapter, text);
  const editor = new Editor({ schema: extendedSchema, history: false });
  editor.registerPlugin(createHistoryPlugin(text));
  editor.registerPlugin(ySyncPlugin(text) as Plugin);
  return editor;
}

/** The same chapter with one more word, behind which the cursor stands. */
function changedChapter(): Editor {
  const editor = openedChapter();
  const { view } = editor;
  const { doc, tr } = view.state;
  // At the end of what is bold, so that the word becomes bold, too.
  tr.setSelection(TextSelection.create(doc, 73)).insertText(' stage');
  view.dispatch(tr);
  return editor;
}

/** The toolbar above an editor. */
const above =
  (editor: () => Editor): Story['render'] =>
  args => ({
    props: { ...args, editor: editor() },
    template: `
      <app-editor-toolbar
        [editor]="editor"
        [disabled]="disabled"
        [commentPanelOpen]="commentPanelOpen"
        [autoReviewPanelOpen]="autoReviewPanelOpen" />
      <ngx-editor [editor]="editor" />
    `,
  });

const meta: Meta<EditorToolbarComponent> = {
  title: 'Project/Editor Toolbar',
  component: EditorToolbarComponent,
  parameters: { layout: 'fullscreen' },
  argTypes: { editor: { control: false } },
  args: {
    disabled: false,
    commentPanelOpen: false,
    autoReviewPanelOpen: false,
  },
  decorators: [
    moduleMetadata({ imports: [NgxEditorModule] }),
    storyApp({ mode: 'server' }),
  ],
  render: above(changedChapter),
};

export default meta;
type Story = StoryObj<EditorToolbarComponent>;

/** Wide enough for everything; bold is on because the cursor is in bold. */
export const Default: Story = {};

/** Nothing has been written yet that Undo could take back. */
export const JustOpened: Story = { render: above(openedChapter) };

/** The comments button stays lit while the comments are open. */
export const CommentsOpen: Story = {
  args: { commentPanelOpen: true },
};

/** On a phone, what doesn't fit moves into the "more" menu. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The table menu. */
export const TableMenu: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('toolbar-table'));
    const insert = await screen.findByTestId('table-insert');
    await waitFor(() => expect(insert).toBeVisible());
  },
};

/** A reader's toolbar holds only the comments button. */
export const ReadOnly: Story = {
  args: { disabled: true },
};
