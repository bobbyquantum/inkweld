import { inject } from '@angular/core';
import {
  type CanvasContents,
  seedCanvasEdit,
  tabCanvasId,
} from '@inkweld/canvas';
import { type Element, ElementType } from '@inkweld/index';
import { createDefaultLayer, LIGHT_PAGE } from '@models/canvas.model';
import { type ElementTypeSchema } from '@models/schema-types';
import { ProjectStateService } from '@services/project/project-state.service';
import { ElementSyncProviderFactory } from '@services/sync/element-sync-provider.factory';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { writeProseTabs } from '@utils/prose-tabs';
import { expect, userEvent, waitFor } from 'storybook/test';

import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { WorldbuildingEditorComponent } from './worldbuilding-editor.component';

const HARBOUR = 'loc-harbour';

/** A template whose tabs hold fields, a text and a canvas. */
const HARBOUR_SCHEMA: ElementTypeSchema = {
  id: 'harbour-v1',
  name: 'Harbour',
  icon: 'anchor',
  description: 'A port, its story and its chart.',
  version: 1,
  tabs: [
    {
      key: 'basic',
      label: 'Basic Info',
      icon: 'info',
      fields: [{ key: 'berths', label: 'Berths', type: 'number' }],
    },
    {
      key: 'history',
      label: 'History',
      icon: 'history_edu',
      type: 'prose',
      fields: [],
    },
    { key: 'chart', label: 'Chart', icon: 'map', type: 'canvas', fields: [] },
  ],
};

/** Opens a harbour with a text and a chart in its tabs. */
const harbour = (options: Pick<StoryAppOptions, 'readOnly'> = {}) =>
  storyApp({
    ...options,
    project: 'worldbuilding-demo',
    setup: async () => {
      const worldbuilding = inject(WorldbuildingService);
      const state = inject(ProjectStateService);
      const elements = state.elements();
      const element: Element = {
        id: HARBOUR,
        name: 'Saltmere Harbour',
        type: ElementType.Worldbuilding,
        schemaId: HARBOUR_SCHEMA.id,
        parentId: null,
        level: 0,
        order: elements.length,
        expandable: false,
        version: 0,
        metadata: {},
      };
      state.elements.set([...elements, element]);
      state.updateElements(state.elements());
      worldbuilding.saveSchemaToLibrary(HARBOUR_SCHEMA);
      // The app does this for a new element; a viewer can't.
      await worldbuilding.initializeWorldbuildingElement(
        element,
        STORY_USER.username,
        STORY_PROJECT_SLUG
      );

      const layer = createDefaultLayer('Chart', 0);
      const chart = {
        layers: [layer],
        objects: [
          {
            id: 'lighthouse',
            layerId: layer.id,
            type: 'pin',
            x: 200,
            y: 160,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            label: 'Lighthouse',
            icon: 'light',
            color: '#c62828',
          },
        ],
        ...LIGHT_PAGE,
      } satisfies CanvasContents;
      state.applyCanvasEdit(
        tabCanvasId(HARBOUR, 'chart'),
        seedCanvasEdit(chart)
      );

      const open = await worldbuilding.openElementDocument(
        HARBOUR,
        STORY_USER.username,
        STORY_PROJECT_SLUG
      );
      if (!open) throw new Error('The harbour has no document');
      writeProseTabs(open.ydoc, {
        history:
          '<heading level="2">The first pier</heading>' +
          '<paragraph>The first pier was built from wrecks.</paragraph>',
      });
    },
  });

const meta: Meta<WorldbuildingEditorComponent> = {
  title: 'Project/Worldbuilding Editor',
  component: WorldbuildingEditorComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
  args: {
    elementId: 'char-elara',
    elementType: ElementType.Worldbuilding,
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
  },
};

export default meta;
type Story = StoryObj<WorldbuildingEditorComponent>;

/** A character from the demo world, with its fields filled in. */
export const Character: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A place, which has other tabs and fields, and backgrounds of its own. */
export const Location: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { elementId: 'loc-thornwood' },
};

/** A character that was just created: nothing filled in. */
export const Empty: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        const elements = inject(ProjectStateService).elements();
        const elara = elements.find(element => element.id === 'char-elara');
        if (!elara) throw new Error('The demo project has no char-elara');
        inject(ElementSyncProviderFactory)
          .getProvider()
          .updateElements([
            ...elements,
            { ...elara, id: 'char-new', name: 'Rhosyn Vale' },
          ]);
      },
    }),
  ],
  args: { elementId: 'char-new' },
};

/** A viewer reads the same character without being able to change it. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
};

/** On a phone the sections stack in an accordion. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A tab that holds a text, in the editor that documents use. */
export const ProseTab: Story = {
  decorators: [harbour()],
  args: { elementId: HARBOUR },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('nav-history'));
    const text = await canvas.findByText(/first pier was built/);
    await waitFor(() => expect(text).toBeVisible());
  },
};

/** A tab that holds a canvas, with its drawing tools. */
export const CanvasTab: Story = {
  decorators: [harbour()],
  args: { elementId: HARBOUR },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('nav-chart'));
    await expect(await canvas.findByTestId('canvas-tab-editor')).toBeVisible();
    await expect(await canvas.findByTestId('canvas-sidebar')).toHaveTextContent(
      'Chart'
    );
  },
};

/** A viewer reads the text without a toolbar to change it. */
export const ProseTabReadOnly: Story = {
  ...ProseTab,
  decorators: [harbour({ readOnly: true })],
};

/** On a phone the text opens in its accordion panel. */
export const ProseTabPhone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [harbour()],
  args: { elementId: HARBOUR },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText('History'));
    const text = await canvas.findByText(/first pier was built/);
    await waitFor(() => expect(text).toBeVisible());
  },
};
