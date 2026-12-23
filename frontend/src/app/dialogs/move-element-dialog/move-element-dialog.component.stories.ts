import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  MoveElementDialogComponent,
  type MoveElementDialogData,
} from './move-element-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Move Element',
};

export default meta;
type Story = StoryObj;

const moveDialog = (data: MoveElementDialogData): Story =>
  dialogStory(MoveElementDialogComponent, {
    data,
    disableClose: true,
    width: '460px',
    maxWidth: '95vw',
  });

/** Dragging a chapter into another folder of the project tree. */
export const Default: Story = moveDialog({
  elementName: 'Low Water',
  fromPath: 'The Last Ferry › Manuscript',
  toPath: 'The Last Ferry › Manuscript › Part Two',
  positionLabel: 'It will be placed after "The Two O\'Clock Passenger".',
});

const LONG_PATH =
  'The Cartographer of Unremembered Coastlines › Manuscript › ' +
  'Part Three: The Drowned Archive › Interludes';

const longMove: MoveElementDialogData = {
  elementName:
    'In which the harbourmaster refuses the tide and is refused in turn',
  fromPath: LONG_PATH,
  toPath: `${LONG_PATH} › Letters the harbourmaster never sent`,
  positionLabel:
    'It will be placed inside "Letters the harbourmaster never sent".',
};

/** Long names and deep folders wrap instead of widening the dialog. */
export const LongPaths: Story = moveDialog(longMove);

/** The same long move on a phone. */
export const Phone: Story = {
  ...moveDialog(longMove),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
