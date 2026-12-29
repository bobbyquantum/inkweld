import { type CanvasObject } from '@models/canvas.model';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import { CanvasObjectListComponent } from './canvas-object-list.component';

const placed = {
  layerId: 'base',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const stroke = (id: string): CanvasObject => ({
  ...placed,
  id,
  type: 'path',
  points: [0, 0, 40, 20],
  stroke: '#7a5a3a',
  strokeWidth: 4,
  closed: false,
  tension: 0.4,
});

const objects: CanvasObject[] = [
  {
    ...placed,
    id: 'vales',
    type: 'image',
    src: 'media://vales.png',
    width: 1200,
    height: 900,
    isBackground: true,
  },
  {
    ...placed,
    id: 'crest',
    type: 'image',
    src: 'media://crest.png',
    width: 80,
    height: 80,
  },
  {
    ...placed,
    id: 'lake',
    name: 'Mirror Lake',
    type: 'shape',
    shapeType: 'ellipse',
    width: 190,
    height: 120,
    fill: '#a8cfe8',
    stroke: '#33668a',
    strokeWidth: 3,
  },
  stroke('road'),
  {
    ...placed,
    id: 'title',
    type: 'text',
    text: 'The Silver Vales in the time of the last king',
    width: 0,
    fontSize: 36,
    fontFamily: 'Georgia, serif',
    fontStyle: 'bold',
    fill: '#333333',
    align: 'left',
    locked: true,
  },
];

const meta: Meta<CanvasObjectListComponent> = {
  title: 'Project/Canvas Object List',
  component: CanvasObjectListComponent,
  render: args => ({
    props: args,
    template: `<aside #panel data-testid="panel" style="width: 260px; height: 420px; overflow-y: auto">
      <app-canvas-object-list
        [objects]="objects"
        [selectedIds]="selectedIds"
        [scroller]="panel" />
    </aside>`,
  }),
  args: { objects, selectedIds: new Set(['lake']) },
};

export default meta;
type Story = StoryObj<CanvasObjectListComponent>;

/** A background, a picture, a shape with a name, a stroke and a locked text. */
export const Default: Story = {};

/** A layer with nothing on it. */
export const Empty: Story = { args: { objects: [] } };

/** A detailed map: only the rows near the visible ones are drawn. */
export const ThousandsOfStrokes: Story = {
  args: {
    objects: Array.from({ length: 4000 }, (_, i) => ({
      ...stroke(`s${i + 1}`),
      name: `Stroke ${i + 1}`,
    })),
    selectedIds: new Set(['s4000']),
  },
  play: async ({ canvas }) => {
    const drawn = () => canvas.queryAllByTestId('object-item').length;
    await waitFor(() => expect(canvas.getByText('Stroke 1')).toBeVisible());
    await expect(drawn()).toBeLessThan(200);

    const panel = canvas.getByTestId('panel');
    panel.scrollTop = panel.scrollHeight;
    await waitFor(() => expect(canvas.getByText('Stroke 4000')).toBeVisible());
    await expect(canvas.queryByText('Stroke 1')).toBeNull();
    await expect(drawn()).toBeLessThan(200);
  },
};
