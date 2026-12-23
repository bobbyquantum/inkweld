import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../testing/stories/story-app';
import { IdentityPanelComponent } from './identity-panel.component';

const meta: Meta<IdentityPanelComponent> = {
  title: 'Project/Identity Panel',
  component: IdentityPanelComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 640px">${story}</div>`
    ),
  ],
  args: {
    elementId: 'char-elara',
    elementName: 'Elara Nightwhisper',
    elementIcon: 'person',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    canWrite: true,
    showImage: true,
    readOnly: false,
  },
};

export default meta;
type Story = StoryObj<IdentityPanelComponent>;

/** Name, picture, description and tags of a character. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** Without a picture the icon of the element's type stands in for it. */
export const NoImage: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    elementId: 'deity-lunara',
    elementName:
      'Lunara, Lady of the Silver Moon and Keeper of Lost Travellers',
    elementIcon: 'auto_awesome',
  },
};

/** Without the picture, as the wide editor shows it in its side bar instead. */
export const ImageHidden: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { showImage: false },
};

/** What a viewer sees. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
  args: { canWrite: false },
};

/** The panel on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};
