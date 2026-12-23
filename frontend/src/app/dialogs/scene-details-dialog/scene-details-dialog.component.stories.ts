import { SCENE_METADATA_KEYS } from '@models/scene-metadata';
import { FANTASY_SEASONS_SYSTEM, GREGORIAN_SYSTEM } from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  SceneDetailsDialogComponent,
  type SceneDetailsDialogData,
} from './scene-details-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Scene Details',
};

export default meta;
type Story = StoryObj;

/** The dialog as `DialogGatewayService` opens it. */
const sceneDetails = (data: Partial<SceneDetailsDialogData> = {}): Story =>
  dialogStory(SceneDetailsDialogComponent, {
    data: {
      elementName: 'Low Water',
      metadata: {},
      timeSystems: [GREGORIAN_SYSTEM, FANTASY_SEASONS_SYSTEM],
      ...data,
    },
    disableClose: true,
    width: '520px',
    maxWidth: '95vw',
  });

const filled = sceneDetails({
  metadata: {
    [SCENE_METADATA_KEYS.status]: 'draft',
    [SCENE_METADATA_KEYS.synopsis]:
      'Ada takes the two o’clock ferry across at low water and finds that the only other passenger has paid for a crossing that ended eleven years ago.',
    [SCENE_METADATA_KEYS.wordTarget]: '2500',
    [SCENE_METADATA_KEYS.storyDate]: JSON.stringify({
      systemId: GREGORIAN_SYSTEM.id,
      units: ['1931', '10', '4'],
    }),
  },
});

/** A scene with its status, synopsis, target and story date set. */
export const Filled: Story = {
  ...filled,
  play: async () => {
    await expect(await screen.findByTestId('scene-details-unit-0')).toHaveValue(
      1931
    );
  },
};

/** A new scene in a project without a calendar to date it by. */
export const Empty: Story = sceneDetails({ timeSystems: [] });

/** A target of zero and half a date can't be saved. */
export const Invalid: Story = {
  ...filled,
  play: async () => {
    const target = await screen.findByTestId('scene-details-word-target');
    await userEvent.clear(target);
    await userEvent.type(target, '0');
    await userEvent.clear(screen.getByTestId('scene-details-unit-1'));
    await expect(
      screen.getByTestId('scene-details-units-invalid')
    ).toBeVisible();
    await expect(screen.getByTestId('scene-details-save')).toBeDisabled();
  },
};

/** The filled form on a phone. */
export const Phone: Story = {
  ...filled,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
