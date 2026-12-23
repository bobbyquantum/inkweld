import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  type UnitEditorData,
  UnitEditorDialogComponent,
} from './unit-editor-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Unit Editor',
};

export default meta;
type Story = StoryObj;

/** The dialog as the time system page opens it. */
const unitEditor = (data: UnitEditorData): Story =>
  dialogStory(UnitEditorDialogComponent, { data });

const moon: UnitEditorData = {
  index: 1,
  seed: {
    name: 'Moon',
    subdivision: 13,
    allowZero: false,
    inputMode: 'dropdown',
    aliases: { '1': 'Thaw', '2': 'Seedmoon', '13': 'The Dark Days' },
    subdivisionOverrides: { '13': 5 },
  },
  parentUnitName: 'Year',
  childUnitName: 'Day',
};

/** Moons of a year: some have names, and the last one is shorter. */
export const Default: Story = unitEditor(moon);

/** The largest unit isn't counted in anything else. */
export const TopUnit: Story = unitEditor({
  index: 0,
  seed: {
    name: 'Year',
    subdivision: null,
    allowZero: true,
    inputMode: 'numeric',
    aliases: {},
    subdivisionOverrides: {},
  },
  childUnitName: 'Moon',
});

/** The same value listed twice. */
export const DuplicateValue: Story = {
  ...unitEditor(moon),
  play: async () => {
    const value = await screen.findByDisplayValue('2');
    await userEvent.clear(value);
    await userEvent.type(value, '1');
    await expect(
      await screen.findByTestId('unit-editor-duplicate-warning')
    ).toBeInTheDocument();
  },
};

/** The dialog on a phone. */
export const Phone: Story = {
  ...unitEditor(moon),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
