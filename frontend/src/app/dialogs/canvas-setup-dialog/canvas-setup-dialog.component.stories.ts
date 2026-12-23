import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasSetupDialogComponent,
  type CanvasSetupDialogData,
} from './canvas-setup-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Setup',
};

export default meta;
type Story = StoryObj;

const setup = (data: CanvasSetupDialogData) =>
  dialogStory(CanvasSetupDialogComponent, {
    data,
    disableClose: true,
    width: '480px',
    maxWidth: '95vw',
  });

/** Before a canvas is created: its size, page colour and ink. */
export const Create: Story = setup({ mode: 'create' });

/** A custom size asks for the width and height. */
export const CustomSize: Story = setup({ mode: 'create', size: 'custom' });

/** A canvas needs a sensible size before it can be created. */
export const SizeTooSmall: Story = {
  ...CustomSize,
  play: async () => {
    const width = await screen.findByTestId('canvas-size-width');
    await userEvent.clear(width);
    await userEvent.type(width, '4');
    await waitFor(() =>
      expect(screen.getByTestId('canvas-setup-confirm')).toBeDisabled()
    );
  },
};

/** The page settings of an existing canvas, with a dark page. */
export const EditPage: Story = setup({
  mode: 'edit',
  page: { background: '#1E1E1E', inkColor: '#F5F5F5' },
});

/** Dark ink on a dark page is hard to see, so the dialog warns. */
export const LowContrast: Story = {
  ...setup({
    mode: 'edit',
    page: { background: '#1E1E1E', inkColor: '#333333' },
  }),
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('page-low-contrast')).toBeVisible()
    );
  },
};

/** On a phone, where the sizes wrap. */
export const Phone: Story = {
  ...Create,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
