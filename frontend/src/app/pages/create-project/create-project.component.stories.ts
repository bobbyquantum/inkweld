import { ProjectTemplateService } from '@services/project/project-template.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import { provideStoryApp, storyApp } from '../../../testing/stories/story-app';
import { CreateProjectComponent } from './create-project.component';

/** Go to the second step and fill in the title. */
async function nameProject(
  canvasElement: HTMLElement,
  title: string
): Promise<void> {
  const canvas = within(canvasElement);
  await canvas.findByTestId('template-grid');
  await userEvent.click(canvas.getByTestId('next-button'));
  await userEvent.type(await canvas.findByTestId('project-title-input'), title);
}

const meta: Meta<CreateProjectComponent> = {
  title: 'Pages/Create Project',
  component: CreateProjectComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<CreateProjectComponent>;

/** Step one: what kind of project, and whether to start from an example. */
export const ChooseTemplate: Story = { decorators: [storyApp()] };

/** Step one on a phone. */
export const ChooseTemplatePhone: Story = {
  ...ChooseTemplate,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Step two: the address is made from the title. */
export const Details: Story = {
  decorators: [storyApp()],
  play: async ({ canvasElement }) => {
    await nameProject(canvasElement, 'The Salt Road');
    await expect(
      await within(canvasElement).findByTestId('project-url-preview')
    ).toHaveTextContent('/ada/the-salt-road');
  },
};

/** An address that is too short, with a capital in it. */
export const InvalidSlug: Story = {
  decorators: [storyApp()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await nameProject(canvasElement, 'The Salt Road');
    const slug = canvas.getByTestId('project-slug-input');
    await userEvent.clear(slug);
    await userEvent.type(slug, 'S');
    await userEvent.tab();
    await expect(canvas.getByTestId('create-project-button')).toBeDisabled();
  },
};

/** The server is creating the project. */
export const Saving: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      api: {
        'POST /api/v1/projects': API_PENDING,
        'GET /api/v1/announcements/unread-count': { count: 0 },
      },
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await nameProject(canvasElement, 'The Salt Road');
    await userEvent.click(canvas.getByTestId('create-project-button'));
    await expect(await canvas.findByRole('progressbar')).toBeVisible();
  },
};

/** The template list is a static file, so its slow load is held here. */
export const Loading: Story = {
  decorators: [
    applicationConfig({
      providers: [
        ...provideStoryApp(),
        {
          provide: ProjectTemplateService,
          useValue: {
            getCatalog: () => new Promise<never>(() => undefined),
          } satisfies Pick<ProjectTemplateService, 'getCatalog'>,
        },
      ],
    }),
  ],
};
