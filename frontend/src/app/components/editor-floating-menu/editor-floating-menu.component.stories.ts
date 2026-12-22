import { Editor, NgxEditorModule } from '@bobbyquantum/ngx-editor';
import { extendedSchema } from '@components/element-ref/extended-schema';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { type Mark } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { expect, waitFor } from 'storybook/test';

import { EditorFloatingMenuComponent } from './editor-floating-menu.component';

const BEFORE = 'The river had gone down in the night and left ';
const SELECTED = 'the old landing';

/** An editor whose middle words carry these marks, for `play` to select. */
function lineEditor(marks: Mark[] = []): Editor {
  const editor = new Editor({ schema: extendedSchema });
  const { state } = editor.view;
  const line = extendedSchema.nodes['paragraph'].create(null, [
    extendedSchema.text(BEFORE),
    extendedSchema.text(SELECTED, marks),
    extendedSchema.text(' standing in the mud.'),
  ]);
  editor.view.dispatch(state.tr.replaceWith(0, state.doc.content.size, line));
  return editor;
}

const meta: Meta<EditorFloatingMenuComponent> = {
  title: 'Project/Editor Floating Menu',
  component: EditorFloatingMenuComponent,
  argTypes: { editor: { control: false } },
  decorators: [moduleMetadata({ imports: [NgxEditorModule] })],
};

export default meta;
type Story = StoryObj<EditorFloatingMenuComponent>;

/** Shows `editor` below some space, with its middle words selected. */
const selected = (createEditor: () => Editor): Story => {
  let editor: Editor;
  return {
    render: () => {
      editor = createEditor();
      return {
        props: { editor },
        template: `
          <div style="padding-top: 120px">
            <ngx-editor [editor]="editor" />
          </div>
          <app-editor-floating-menu [editor]="editor" />
        `,
      };
    },
    play: async ({ canvas }) => {
      const start = BEFORE.length + 1;
      const { view } = editor;
      view.focus();
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, start, start + SELECTED.length)
        )
      );
      await waitFor(() =>
        expect(canvas.getByTestId('editor-floating-menu')).toBeVisible()
      );
    },
  };
};

/** Floats above the selected words. */
export const Selection: Story = selected(() => lineEditor());

/** Buttons light up for the formatting the selection already has. */
export const FormattedSelection: Story = selected(() =>
  lineEditor([
    extendedSchema.marks['strong'].create(),
    extendedSchema.marks['em'].create(),
  ])
);
