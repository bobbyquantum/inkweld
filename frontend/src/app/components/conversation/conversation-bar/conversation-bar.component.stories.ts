import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { expect, fn } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { ConversationBarComponent } from './conversation-bar.component';

/** [speaker's element id, or null when unlinked; name; line] */
type Line = [string | null, string, string];

const KITCHEN: Line[] = [
  ['cast-tomas', 'Tomas Quinn', "It's the bulb. I've done all I can."],
  ['cast-mara', 'Mara Quinn', "Iona's out there."],
  [null, 'Harbour radio', 'All vessels, be advised.'],
];

/** A view of a conversation, as the document editor hands it to the bar. */
function conversationView(lines: Line[]): EditorView {
  const { nodes } = extendedSchema;
  const speeches = lines.map(([speakerId, speakerName, line]) =>
    nodes['speech'].create(
      { speakerId, speakerName },
      nodes['dialogue'].create(null, extendedSchema.text(line))
    )
  );
  const doc = extendedSchema.topNodeType.createAndFill(null, speeches);
  return new EditorView(null, {
    state: EditorState.create({
      schema: extendedSchema,
      doc: doc ?? undefined,
    }),
  });
}

const meta: Meta<ConversationBarComponent> = {
  title: 'Project/Conversation Bar',
  component: ConversationBarComponent,
  parameters: { layout: 'fullscreen' },
  argTypes: { view: { control: false } },
  decorators: [storyApp({ project: 'script-demo' })],
  args: { disabled: false, scriptView: false, addSomeone: fn() },
};

export default meta;
type Story = StoryObj<ConversationBarComponent>;

/** Shows the bar for a conversation with these lines. */
const conversation = (lines: Line[]): Pick<Story, 'render'> => ({
  render: args => ({ props: { ...args, view: conversationView(lines) } }),
});

/** A button per speaker; the one who would answer next is highlighted. */
export const Speakers: Story = conversation(KITCHEN);

/** A new conversation, with nobody in it. */
export const NoSpeakers: Story = conversation([]);

/** A reader sees the cast and can switch the view, no more. */
export const ReadOnly: Story = {
  ...conversation(KITCHEN),
  args: { disabled: true, scriptView: true },
};

/** On a phone it is one row that scrolls, however many people speak. */
export const Phone: Story = {
  ...conversation([
    ...KITCHEN,
    [null, 'Ewan', 'I heard the boat.'],
    [null, 'Old Keeper', 'You heard the wind.'],
    [null, 'Inspector Hale', 'Which of you was up there last?'],
  ]),
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    const speakers = await canvas.findAllByTestId('conversation-speaker-chip');
    await expect(speakers).toHaveLength(6);
    const bar = canvas.getByTestId('conversation-bar');
    await expect(bar.offsetHeight).toBeLessThan(2 * speakers[0].offsetHeight);
  },
};
