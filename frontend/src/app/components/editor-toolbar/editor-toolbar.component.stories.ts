import { Editor, NgxEditorModule } from '@bobbyquantum/ngx-editor';
import { extendedSchema } from '@components/element-ref/extended-schema';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { TextSelection } from 'prosemirror-state';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { EditorToolbarComponent } from './editor-toolbar.component';

/** A few lines of a chapter, with the cursor in the bold part. */
function chapterEditor(): Editor {
  const { nodes, marks, topNodeType } = extendedSchema;
  const editor = new Editor({ schema: extendedSchema, history: true });
  const { state } = editor.view;
  const chapter = topNodeType.create(null, [
    nodes['heading'].create({ level: 2 }, extendedSchema.text('Low Water')),
    nodes['paragraph'].create(null, [
      extendedSchema.text('The river had gone down in the night and left '),
      extendedSchema.text('the old landing', [marks['strong'].create()]),
      extendedSchema.text(' standing in the mud.'),
    ]),
  ]);
  const tr = state.tr.replaceWith(0, state.doc.content.size, chapter.content);
  tr.setSelection(TextSelection.create(tr.doc, 62));
  editor.view.dispatch(tr);
  return editor;
}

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
  render: args => ({
    props: { ...args, editor: chapterEditor() },
    template: `
      <app-editor-toolbar
        [editor]="editor"
        [disabled]="disabled"
        [commentPanelOpen]="commentPanelOpen"
        [autoReviewPanelOpen]="autoReviewPanelOpen" />
      <ngx-editor [editor]="editor" />
    `,
  }),
};

export default meta;
type Story = StoryObj<EditorToolbarComponent>;

/** Wide enough for everything; bold is on because the cursor is in bold. */
export const Default: Story = {};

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
