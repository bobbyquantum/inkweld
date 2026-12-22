import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import { AriaTabPanelComponent } from './aria-tab-panel.component';
import { type AriaTabConfig, AriaTabsComponent } from './aria-tabs.component';

const tabs: AriaTabConfig[] = [
  { key: 'manuscript', label: 'Manuscript', icon: 'menu_book' },
  { key: 'characters', label: 'Characters', icon: 'groups' },
  { key: 'timeline', label: 'Timeline', icon: 'timeline' },
];

/** The tabs with one panel each, as a host page writes them. */
const template = (actions = '') => `
  <app-aria-tabs
    [tabs]="tabs"
    [(selectedIndex)]="selectedIndex"
    [showScrollArrows]="showScrollArrows">
    ${actions}
    @for (tab of tabs; track tab.key) {
      <app-aria-tab-panel [key]="tab.key">
        <p style="padding: 16px">Everything filed under {{ tab.label }}.</p>
      </app-aria-tab-panel>
    }
  </app-aria-tabs>`;

const meta: Meta<AriaTabsComponent> = {
  title: 'Components/Aria Tabs',
  component: AriaTabsComponent,
  subcomponents: { AriaTabPanelComponent },
  tags: ['autodocs'],
  decorators: [
    moduleMetadata({
      imports: [AriaTabPanelComponent, MatButtonModule, MatIconModule],
    }),
  ],
  args: { tabs, selectedIndex: 0, showScrollArrows: true },
  render: args => ({ props: args, template: template() }),
};

export default meta;
type Story = StoryObj<AriaTabsComponent>;

/** Tabs with icons; each one shows its own panel. */
export const Default: Story = {};

/** A tab that can't be opened yet. */
export const DisabledTab: Story = {
  args: {
    tabs: [...tabs.slice(0, 2), { ...tabs[2], disabled: true }],
    selectedIndex: 1,
  },
};

/** Buttons pinned to the end of the tab bar. */
export const WithActions: Story = {
  render: args => ({
    props: args,
    template: template(`
      <button tabBarActions mat-icon-button aria-label="Add a tab">
        <mat-icon>add</mat-icon>
      </button>`),
  }),
};

/** More tabs than fit: arrows appear and the selected tab scrolls into view. */
export const Overflowing: Story = {
  args: {
    selectedIndex: 6,
    tabs: [
      'Part One: The Crossing',
      'Part Two: Low Water',
      'Part Three: The Far Landing',
      'Characters',
      'Locations',
      'Research notes',
      'Timeline',
      'Cut scenes',
      'Reader feedback',
    ].map((label, i) => ({ key: `tab-${i}`, label })),
  },
  render: args => ({
    props: args,
    template: `<div style="max-width: 560px">${template()}</div>`,
  }),
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(
        canvas.getByRole('button', { name: 'Scroll tabs left' })
      ).toBeVisible()
    );
  },
};
