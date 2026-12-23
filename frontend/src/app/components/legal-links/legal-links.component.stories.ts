import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { LegalLinksComponent } from './legal-links.component';

const withPolicies = (features: {
  hasPrivacyPolicy: boolean;
  hasTerms: boolean;
}) => storyApp({ mode: 'server', user: null, features });

const meta: Meta<LegalLinksComponent> = {
  title: 'Components/Legal Links',
  component: LegalLinksComponent,
};

export default meta;
type Story = StoryObj<LegalLinksComponent>;

/** A server with both documents. With neither, nothing is shown. */
export const BothDocuments: Story = {
  decorators: [withPolicies({ hasPrivacyPolicy: true, hasTerms: true })],
};

/** A server with only a privacy policy. */
export const PrivacyPolicyOnly: Story = {
  decorators: [withPolicies({ hasPrivacyPolicy: true, hasTerms: false })],
};
