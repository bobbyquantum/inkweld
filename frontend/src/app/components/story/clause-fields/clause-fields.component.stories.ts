import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import {
  conversationElement,
  editingProviders,
  novelWith,
  variable,
} from '../../../../testing/visual-novel-testing';
import { ClauseFieldsComponent } from './clause-fields.component';

/* The fields read the novel's variables, so the stories give them a novel
 * with one of each kind. Only the services around it are stand-ins. */
const NOVEL = [
  conversationElement('arrival', 'Arrival'),
  novelWith({
    chapters: ['arrival'],
    variables: [
      variable('trust', 'number', 'Trust'),
      variable('met_mara', 'flag', 'Met Mara'),
      variable('nickname', 'text', 'Nickname'),
    ],
  }),
];

const meta: Meta<ClauseFieldsComponent> = {
  title: 'Editor/Story Clause Fields',
  component: ClauseFieldsComponent,
  tags: ['autodocs'],
  decorators: [
    moduleMetadata({ providers: editingProviders(NOVEL, 'arrival') }),
  ],
  argTypes: {
    mode: { control: 'inline-radio', options: ['condition', 'effects'] },
    value: { control: 'text' },
  },
  render: args => ({
    props: args,
    template: `
      <div style="max-width: 356px">
        <app-clause-fields [mode]="mode" [value]="value"></app-clause-fields>
      </div>
    `,
  }),
};

export default meta;
type Story = StoryObj<ClauseFieldsComponent>;

/** Comparisons joined by "and" are shown as rows. */
export const Condition: Story = {
  args: {
    mode: 'condition',
    value: 'trust >= 3 and not met_mara and nickname == "Mouse"',
  },
};

/** What a choice or a step changes. */
export const Effects: Story = {
  args: { mode: 'effects', value: 'trust += 1; met_mara' },
};

/** Nothing set yet: only the button to add a row. */
export const Empty: Story = {
  args: { mode: 'condition', value: null },
};

/** A variable that was removed from the novel keeps its row. */
export const UnknownVariable: Story = {
  name: 'Unknown variable',
  args: { mode: 'condition', value: 'luck > 1' },
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('clause-variable')).toHaveValue('luck');
  },
};

/** Too rich for rows, so it is edited as text. */
export const AsText: Story = {
  name: 'As text',
  args: { mode: 'condition', value: 'trust > 3 or seen("ship")' },
};

/** Text that can't be read, with a hint of what can. */
export const Problem: Story = {
  args: { mode: 'condition', value: 'trust >=' },
};

/** Naming something new to keep track of. */
export const NewVariable: Story = {
  name: 'New variable',
  args: { mode: 'condition', value: 'trust >= 3' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.selectOptions(
      canvas.getByTestId('clause-variable'),
      '+new'
    );
    await userEvent.type(
      await canvas.findByTestId('clause-new-name'),
      'Knows the secret'
    );
  },
};
