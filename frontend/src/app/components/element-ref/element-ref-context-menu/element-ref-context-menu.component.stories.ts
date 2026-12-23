import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { ElementRefContextMenuComponent } from './element-ref-context-menu.component';

const meta: Meta<ElementRefContextMenuComponent> = {
  title: 'Project/Element Reference Menu',
  component: ElementRefContextMenuComponent,
  parameters: { layout: 'fullscreen' },
  args: {
    readOnly: false,
    contextData: {
      elementId: 'char-elara',
      elementType: ElementType.Worldbuilding,
      displayText: 'the silver ranger',
      originalName: 'Elara Nightwhisper',
      nodePos: 0,
      position: { x: 40, y: 40 },
    },
    action: fn(),
  },
};

export default meta;
type Story = StoryObj<ElementRefContextMenuComponent>;

/** What you can do with a reference in the text. */
export const Menu: Story = {};

/** Changing the words shown for the element. */
export const EditingText: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('context-menu-edit'));
    await expect(
      await canvas.findByTestId('context-menu-edit-input')
    ).toHaveValue('the silver ranger');
  },
};

/** A reader can only follow the reference. */
export const ReadOnly: Story = {
  args: { readOnly: true },
};
