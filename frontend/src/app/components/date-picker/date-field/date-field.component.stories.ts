import {
  ChangeDetectionStrategy,
  Component,
  input,
  linkedSignal,
} from '@angular/core';
import { form } from '@angular/forms/signals';
import { type FieldSchema } from '@models/schema-types';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { DateFieldComponent } from './date-field.component';

/** The form that a worldbuilding element puts around the field. */
@Component({
  selector: 'app-story-date-field-host',
  imports: [DateFieldComponent],
  template: `<app-date-field [field]="field()" [control]="tree.date" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class StoryDateFieldHostComponent {
  readonly field = input.required<FieldSchema>();
  readonly text = input('');

  private readonly model = linkedSignal(() => ({ date: this.text() }));
  protected readonly tree = form(this.model);
}

const meta: Meta<StoryDateFieldHostComponent> = {
  title: 'Project/Date Field',
  component: StoryDateFieldHostComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 420px">${story}</div>`
    ),
    storyApp({ project: 'worldbuilding-demo' }),
  ],
  args: {
    field: {
      key: 'born',
      label: 'Born',
      type: 'date',
      description: 'A date, or words such as "before the war".',
    },
    text: '',
  },
};

export default meta;
type Story = StoryObj<StoryDateFieldHostComponent>;

/** Nothing filled in yet. */
export const Empty: Story = {};

/** A date the project's calendar can read is spelled out underneath. */
export const WithDate: Story = {
  args: { text: '1198-5-12' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('field-date-born')).toBeVisible();
  },
};

/** Any other text stays as it was written. */
export const InWords: Story = { args: { text: 'Before the war' } };

/** The picker, on the page of the date that is filled in. */
export const Picking: Story = {
  ...WithDate,
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('field-date-pick-born'));
    await expect(await screen.findByTestId('date-picker-panel')).toBeVisible();
  },
};
