import { inject } from '@angular/core';
import { type CanvasContents, seedCanvasEdit } from '@inkweld/canvas';
import { ElementType } from '@inkweld/index';
import {
  type CanvasObject,
  createDefaultLayer,
  LIGHT_PAGE,
} from '@models/canvas.model';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, waitFor } from 'storybook/test';

import {
  projectTab,
  storyApp,
  type StoryAppOptions,
} from '../../../../../testing/stories/story-app';
import { CanvasTabComponent } from './canvas-tab.component';

const CANVAS_ID = 'canvas-vales';

const layer = createDefaultLayer('Base map', 0);

const placed = {
  layerId: layer.id,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

/** A sketch map: a forest, a lake, the road between, two pins and a title. */
const MAP: CanvasObject[] = [
  {
    ...placed,
    id: 'forest',
    type: 'shape',
    shapeType: 'ellipse',
    x: 190,
    y: 200,
    width: 300,
    height: 220,
    fill: '#a9c99a',
    stroke: '#3f6b3a',
    strokeWidth: 3,
  },
  {
    ...placed,
    id: 'lake',
    type: 'shape',
    shapeType: 'ellipse',
    x: 525,
    y: 300,
    width: 190,
    height: 120,
    fill: '#a8cfe8',
    stroke: '#33668a',
    strokeWidth: 3,
  },
  {
    ...placed,
    id: 'road',
    type: 'path',
    x: 0,
    y: 0,
    points: [190, 200, 300, 160, 420, 190, 520, 130],
    stroke: '#7a5a3a',
    strokeWidth: 4,
    closed: false,
    tension: 0.4,
  },
  {
    ...placed,
    id: 'title',
    type: 'text',
    text: 'The Silver Vales',
    x: 40,
    y: 20,
    width: 0,
    fontSize: 36,
    fontFamily: 'Georgia, serif',
    fontStyle: 'bold',
    fill: '#333333',
    align: 'left',
  },
  {
    ...placed,
    id: 'pin-thornwood',
    type: 'pin',
    x: 190,
    y: 200,
    label: 'Thornwood Forest',
    icon: 'forest',
    color: '#2e7d32',
    linkedElementId: 'loc-thornwood',
  },
  {
    ...placed,
    id: 'pin-silverhollow',
    type: 'pin',
    x: 520,
    y: 130,
    label: 'Silverhollow',
    icon: 'home',
    color: '#c62828',
    linkedElementId: 'loc-silverhollow',
  },
];

/** Opens a canvas in the demo world with these objects on it. */
const canvasTab = (
  objects: CanvasObject[],
  options: Pick<StoryAppOptions, 'readOnly'> = {}
) =>
  storyApp({
    ...options,
    project: 'worldbuilding-demo',
    route: { params: { tabId: CANVAS_ID } },
    setup: () => {
      const state = inject(ProjectStateService);
      const elements = state.elements();
      state.elements.set([
        ...elements,
        {
          id: CANVAS_ID,
          name: 'Map of the Vales',
          type: ElementType.Canvas,
          parentId: null,
          level: 0,
          order: elements.length,
          expandable: false,
          version: 0,
          metadata: { icon: 'map' },
        },
      ]);
      state.updateElements(state.elements());
      const contents: CanvasContents = {
        layers: [layer],
        objects,
        ...LIGHT_PAGE,
      };
      state.applyCanvasEdit(CANVAS_ID, seedCanvasEdit(contents));
    },
  });

const meta: Meta<CanvasTabComponent> = {
  title: 'Project/Canvas Tab',
  component: CanvasTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<CanvasTabComponent>;

/** A map with a drawing on it and pins that open the places. */
export const WorldMap: Story = {
  decorators: [canvasTab(MAP)],
};

/** The map on a phone. */
export const Phone: Story = {
  ...WorldMap,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The picker for a colour of one's own, on the smallest phone. */
export const PhoneOwnColor: Story = {
  ...WorldMap,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    (await canvas.findByTestId('toolbar-overflow-button')).click();
    (await screen.findByTestId('overflow-stroke-color')).click();
    (await screen.findByTestId('custom-color-toggle')).click();
    const picker = await screen.findByTestId('custom-color-picker');
    await waitFor(() => expect(picker).toHaveTextContent('#333333'));
  },
};

/** A new canvas. */
export const Blank: Story = {
  decorators: [canvasTab([])],
};

/** The lists mark what an AI assistant has locked: the title and a pin. */
export const LockedObjects: Story = {
  decorators: [
    canvasTab(
      MAP.map(object => ({
        ...object,
        locked: ['title', 'pin-silverhollow'].includes(object.id),
      }))
    ),
  ],
};

/** A viewer sees the map without the drawing tools. */
export const ReadOnly: Story = {
  decorators: [canvasTab(MAP, { readOnly: true })],
};
