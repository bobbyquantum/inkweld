import { GREGORIAN_SYSTEM } from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { TimelineAutoBuildDialogComponent } from './timeline-auto-build-dialog.component';
import {
  type AutoBuildCandidate,
  type AutoBuildDialogData,
} from './timeline-auto-build-dialog.models';

const meta: Meta = {
  title: 'Dialogs/Timeline Auto Build',
};

export default meta;
type Story = StoryObj;

const candidate = (
  elementName: string,
  fieldLabel: string,
  units: [string, string, string],
  alreadyOnTimeline = false
): AutoBuildCandidate => ({
  elementId: elementName.toLowerCase().replaceAll(' ', '-'),
  elementName,
  fieldKey: fieldLabel.toLowerCase(),
  fieldLabel,
  rawValue: units.join('-'),
  timePoint: { systemId: GREGORIAN_SYSTEM.id, units },
  alreadyOnTimeline,
});

const autoBuild = (candidates: AutoBuildCandidate[]): Story => {
  const data: AutoBuildDialogData = {
    candidates,
    systemName: GREGORIAN_SYSTEM.name,
  };
  return dialogStory(TimelineAutoBuildDialogComponent, { data });
};

/** Dates found in the project, one of them on the timeline already. */
export const Default: Story = autoBuild([
  candidate('Mara Voss', 'Born', ['1892', '4', '17'], true),
  candidate('Mara Voss', 'Died', ['1961', '11', '2']),
  candidate('Harrow Lighthouse', 'Founded', ['1846', '8', '30']),
  candidate('The Wreck of the Calliope', 'Date', ['1911', '1', '9']),
]);

/** No element has a date the calendar can read. */
export const Empty: Story = autoBuild([]);
