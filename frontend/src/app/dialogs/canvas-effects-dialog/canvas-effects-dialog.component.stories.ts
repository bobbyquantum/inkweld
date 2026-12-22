import type { CanvasImage, CanvasShape, CanvasText } from '@inkweld/canvas';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasEffectsDialogComponent,
  type CanvasEffectsDialogData,
} from './canvas-effects-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Effects',
};

export default meta;
type Story = StoryObj;

const effects = (object: CanvasEffectsDialogData['object']) =>
  dialogStory(CanvasEffectsDialogComponent, {
    data: { object },
    width: '480px',
  });

/** What every object on a canvas has. */
const placed = {
  id: 'object-1',
  layerId: 'layer-1',
  x: 120,
  y: 80,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const river: CanvasShape = {
  ...placed,
  type: 'shape',
  shapeType: 'ellipse',
  width: 240,
  height: 120,
  stroke: '#0D47A1',
  strokeWidth: 2,
};

const portrait: CanvasImage = {
  ...placed,
  type: 'image',
  src: 'media://elara.jpg',
  width: 320,
  height: 480,
  fit: 'cover',
  cornerRadius: 24,
  blendMode: 'multiply',
  shadow: { color: '#1A237E', blur: 18, offsetX: 4, offsetY: 8, opacity: 0.5 },
};

const title: CanvasText = {
  ...placed,
  type: 'text',
  text: 'The Lantern Ferry',
  fontSize: 72,
  fontFamily: 'Cinzel',
  fontStyle: 'bold',
  fill: '#FFF8E1',
  width: 600,
  align: 'center',
  stroke: '#3E2723',
  strokeWidth: 3,
};

/** A plain shape with nothing set. */
export const NoEffects: Story = effects(river);

/** A picture with a shadow, blending, fit and rounded corners. */
export const Image: Story = effects(portrait);

/** Text can be outlined. */
export const TextOutline: Story = effects(title);

/** An opacity over 100% can't be applied. */
export const Invalid: Story = {
  ...effects(portrait),
  play: async () => {
    const opacity = await screen.findByTestId('canvas-effects-shadow-opacity');
    await userEvent.clear(opacity);
    await userEvent.type(opacity, '140');
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByTestId('canvas-effects-apply')).toBeDisabled()
    );
  },
};

/** On a phone, where the four shadow fields share less room. */
export const Phone: Story = {
  ...effects(portrait),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
