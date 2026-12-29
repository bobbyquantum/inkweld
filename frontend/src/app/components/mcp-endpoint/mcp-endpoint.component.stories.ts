import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { McpEndpointComponent } from './mcp-endpoint.component';

const meta: Meta<McpEndpointComponent> = {
  title: 'Components/MCP Endpoint',
  component: McpEndpointComponent,
  decorators: [storyApp({ mode: 'server' })],
};

export default meta;
type Story = StoryObj<McpEndpointComponent>;

/** The address to add to an MCP app. */
export const Default: Story = {};
