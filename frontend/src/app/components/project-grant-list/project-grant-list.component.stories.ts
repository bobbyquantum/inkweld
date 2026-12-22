import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  ProjectGrantListComponent,
  type ProjectGrantRow,
} from './project-grant-list.component';

const grants: ProjectGrantRow[] = [
  {
    projectId: 'project-night-ferry',
    projectTitle: 'The Night Ferry',
    projectSlug: 'the-night-ferry',
    role: 'editor',
    selected: true,
  },
  {
    projectId: 'project-moonveil',
    projectTitle: 'The Moonveil Chronicles: A Companion to the Silver Age',
    projectSlug: 'the-moonveil-chronicles-a-companion-to-the-silver-age',
    role: 'viewer',
    selected: false,
  },
  {
    projectId: 'project-drowned-lantern',
    projectTitle: 'The Drowned Lantern',
    projectSlug: 'the-drowned-lantern',
    role: 'admin',
    selected: true,
  },
];

const meta: Meta<ProjectGrantListComponent> = {
  title: 'Components/Project Grant List',
  component: ProjectGrantListComponent,
  tags: ['autodocs'],
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 520px">${story}</div>`
    ),
  ],
  argTypes: {
    defaultRole: {
      control: 'inline-radio',
      options: ['viewer', 'editor', 'admin'],
    },
  },
  args: {
    grants,
    showSelect: false,
    showRemove: true,
    readonly: false,
    showAllProjects: true,
    accessAllProjects: false,
    defaultRole: 'viewer',
    allProjectsDisabled: false,
  },
};

export default meta;
type Story = StoryObj<ProjectGrantListComponent>;

/** In Settings: what an app that is already connected can reach. */
export const ConnectedApp: Story = {};

/** When an app asks for access: tick the projects it may use. */
export const Consent: Story = {
  args: { showSelect: true, showRemove: false },
};

/** Access to every project, at a default level. */
export const AllProjects: Story = {
  args: { accessAllProjects: true, defaultRole: 'editor', grants: [grants[0]] },
};

/** Everything is held while a change is being saved. */
export const Saving: Story = {
  args: { readonly: true, allProjectsDisabled: true, accessAllProjects: true },
};

/** An app that can't reach any project. */
export const Empty: Story = { args: { grants: [] } };

/** Long titles on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
