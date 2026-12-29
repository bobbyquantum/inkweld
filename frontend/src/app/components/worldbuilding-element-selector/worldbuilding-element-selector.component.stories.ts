import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { WorldbuildingElementSelectorComponent } from './worldbuilding-element-selector.component';

const meta: Meta<WorldbuildingElementSelectorComponent> = {
  title: 'Components/Worldbuilding Element Selector',
  component: WorldbuildingElementSelectorComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 640px">${story}</div>`
    ),
  ],
  args: { maxElements: 4, preSelectedIds: [] },
};

export default meta;
type Story = StoryObj<WorldbuildingElementSelectorComponent>;

/** Nothing chosen yet. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** What to include for each element; those without a picture can't add one. */
export const Selected: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { preSelectedIds: ['char-elara', 'loc-thornwood', 'deity-lunara'] },
};

/** No model here can use pictures, so none can be sent along. */
export const WithoutReferences: Story = {
  ...Selected,
  args: { ...Selected.args, canUseReferences: false },
};

/** At the limit nothing more can be added. */
export const Full: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { maxElements: 2, preSelectedIds: ['char-elara', 'loc-thornwood'] },
};

/** The choices on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { preSelectedIds: ['char-elara', 'loc-thornwood', 'deity-lunara'] },
};
