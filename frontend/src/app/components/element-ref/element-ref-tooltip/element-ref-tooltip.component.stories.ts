import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../../testing/stories/story-app';
import { ElementRefTooltipComponent } from './element-ref-tooltip.component';

const position = { x: 40, y: 40 };

const meta: Meta<ElementRefTooltipComponent> = {
  title: 'Project/Element Reference Tooltip',
  component: ElementRefTooltipComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

export default meta;
type Story = StoryObj<ElementRefTooltipComponent>;

/** A character, with their picture and description. */
export const Character: Story = {
  args: {
    tooltipData: {
      elementId: 'char-elara',
      elementType: ElementType.Worldbuilding,
      displayText: 'Elara',
      originalName: 'Elara Nightwhisper',
      position,
    },
  },
};

/** A document, with how it begins and its length. */
export const Document: Story = {
  args: {
    tooltipData: {
      elementId: 'doc-moonveil-accord',
      elementType: ElementType.Item,
      displayText: 'the Accord',
      originalName: 'The Moonveil Accord',
      position,
    },
  },
};

/** The element the text refers to has been deleted. */
export const Deleted: Story = {
  args: {
    tooltipData: {
      elementId: 'char-forgotten',
      elementType: ElementType.Worldbuilding,
      displayText: 'the old gatekeeper',
      originalName: 'Osric Vane',
      position,
    },
  },
};
