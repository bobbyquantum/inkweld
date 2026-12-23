import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ElementTreeMenuComponent } from './element-tree-menu.component';

const openMenu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Browse' }));
};

const meta: Meta<ElementTreeMenuComponent> = {
  title: 'Project/Element Tree Menu',
  component: ElementTreeMenuComponent,
  decorators: [
    moduleMetadata({
      imports: [MatButtonModule, MatIconModule, MatMenuModule],
    }),
  ],
  args: { parentId: null, currentBranchId: null },
  render: args => ({
    props: args,
    template: `
      <button mat-stroked-button [matMenuTriggerFor]="browse.menu">
        <mat-icon>folder_open</mat-icon>
        Browse
      </button>
      <app-element-tree-menu
        #browse="appElementTreeMenu"
        [parentId]="parentId"
        [currentBranchId]="currentBranchId" />`,
  }),
};

export default meta;
type Story = StoryObj<ElementTreeMenuComponent>;

/** The top of the project, with the folder that is open now in bold. */
export const TopLevel: Story = {
  args: { currentBranchId: 'folder-manuscript' },
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async () => {
    await openMenu();
    await expect(
      await screen.findByRole('menuitem', { name: /Manuscript/ })
    ).toHaveClass('current-branch');
  },
};

/** Folders open to the side, as deep as the project goes. */
export const Submenu: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async () => {
    await openMenu();
    const folder = await screen.findByRole('menuitem', { name: /Characters/ });
    // The submenu is placed against the menu, so let that finish growing
    const menu = folder.closest<HTMLElement>('[role="menu"]');
    await waitFor(async () => {
      await expect(menu).not.toHaveClass('mat-menu-panel-animating');
      await expect(menu!.getBoundingClientRect().width).toBeGreaterThan(
        menu!.offsetWidth - 1
      );
    });
    await userEvent.click(folder);
    const item = await screen.findByRole('menuitem', { name: /Tomas Reyne/ });
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** A folder with nothing in it. */
export const EmptyFolder: Story = {
  args: { parentId: 'folder-not-filled-yet' },
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async () => {
    await openMenu();
    const item = await screen.findByRole('menuitem');
    await waitFor(() => expect(item).toBeVisible());
  },
};
