import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { GeneratorDiceComponent } from './generator-dice.component';

const meta: Meta<GeneratorDiceComponent> = {
  title: 'Project/Generator Dice',
  component: GeneratorDiceComponent,
  decorators: [
    moduleMetadata({ imports: [MatFormFieldModule, MatInputModule] }),
    storyApp({ project: 'novel-demo' }),
  ],
  args: { generatorId: undefined },
  render: args => ({
    props: { ...args, name: '' },
    template: `
      <mat-form-field appearance="outline" style="width: 320px">
        <mat-label>Name</mat-label>
        <input matInput [value]="name" />
        <app-generator-dice
          matSuffix
          [generatorId]="generatorId"
          (picked)="name = $event" />
      </mat-form-field>`,
  }),
};

export default meta;
type Story = StoryObj<GeneratorDiceComponent>;

/** The dice at the end of the field it fills in. */
export const Default: Story = {};

/** Eight suggestions from the field's own generator, and a way to reroll. */
export const Suggestions: Story = {
  args: { generatorId: 'gen-character-names' },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('generator-dice'));
    const item = await screen.findByTestId('generator-dice-suggestion-7');
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** A field without a generator of its own offers all of the project's. */
export const PickGenerator: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('generator-dice'));
    const generator = await screen.findByTestId(
      'generator-dice-pick-gen-character-names'
    );
    // The submenu is placed against the menu, so let that finish growing
    const menu = generator.closest<HTMLElement>('[role="menu"]');
    await waitFor(async () => {
      await expect(menu).not.toHaveClass('mat-menu-panel-animating');
      await expect(menu!.getBoundingClientRect().width).toBeGreaterThan(
        menu!.offsetWidth - 1
      );
    });
    await userEvent.click(generator);
    const item = await screen.findByTestId(
      'generator-dice-suggestion-gen-character-names-0'
    );
    await waitFor(() => expect(item).toBeVisible());
  },
};
