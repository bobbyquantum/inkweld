import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasColorDialogComponent,
  type CanvasColorDialogData,
} from './canvas-color-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Color',
};

export default meta;
type Story = StoryObj;

const colors = (data: Omit<CanvasColorDialogData, 'title'>) =>
  dialogStory(CanvasColorDialogComponent, {
    data: { title: 'Edit Colors', ...data },
    width: '420px',
  });

/** A closed shape has a fill, which can be a gradient, and an outline. */
export const Shape: Story = colors({
  showFill: true,
  showStroke: true,
  fill: '#90CAF9',
  stroke: '#0D47A1',
  allowGradientFill: true,
});

/** A shape already filled with a gradient. */
export const GradientFill: Story = colors({
  showFill: true,
  showStroke: true,
  fill: 'linear-gradient(135deg, #1A237E, #E53935)',
  stroke: '#333333',
  allowGradientFill: true,
});

/** A line drawn by hand only has a stroke. */
export const Line: Story = colors({
  showFill: false,
  showStroke: true,
  stroke: '#E53935',
});
