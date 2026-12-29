import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { detectMapping } from '@utils/comfy-workflow';
import { expect, userEvent, within } from 'storybook/test';

import { TEXT_TO_IMAGE_WORKFLOW } from '../../../../../testing/comfy-workflows';
import { apiError } from '../../../../../testing/stories/story-api';
import { storyApp } from '../../../../../testing/stories/story-app';
import { ComfyWorkflowEditorComponent } from './comfy-workflow-editor.component';

const INSPECT = 'POST /api/v1/admin/image-profiles/comfyui/inspect';

const app = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: { [INSPECT]: answer },
  });

const meta: Meta<ComfyWorkflowEditorComponent> = {
  title: 'Admin/ComfyUI Workflow Editor',
  component: ComfyWorkflowEditorComponent,
  args: {
    workflow: TEXT_TO_IMAGE_WORKFLOW,
    nodes: detectMapping(TEXT_TO_IMAGE_WORKFLOW),
  },
};

export default meta;
type Story = StoryObj<ComfyWorkflowEditorComponent>;

/** Before anything is uploaded. */
export const Empty: Story = {
  args: { workflow: null, nodes: {} },
  decorators: [app({ choices: [], unknownNodes: [] })],
};

/** A workflow whose inputs were found, with a file ComfyUI lacks. */
export const Connected: Story = {
  decorators: [
    app({
      choices: [
        {
          node: '459:451',
          input: 'unet_name',
          options: ['qwen_image_2.1_int8_convrot.safetensors'],
        },
      ],
      unknownNodes: [],
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId('workflow-file-missing')
    ).toBeVisible();
  },
};

/** No prompt connected, nodes that aren't installed. */
export const Incomplete: Story = {
  args: { nodes: {} },
  decorators: [
    app({ choices: [], unknownNodes: ['QwenImage21Cache', 'ManualSigmas'] }),
  ],
};

/** The prompt goes to the prompt enhancer, which the template has off. */
export const PromptUnused: Story = {
  args: { nodes: { prompt: [['459:471', 'prompt']] } },
  decorators: [app({ choices: [], unknownNodes: [] })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId('workflow-unused-prompt')
    ).toBeVisible();
  },
};

/** ComfyUI is switched off: the files keep their names from the workflow. */
export const ServerUnavailable: Story = {
  decorators: [app(apiError(503, 'ComfyUI is not available'))],
};

/** The normal workflow file instead of the API export. */
export const WrongFile: Story = {
  ...Empty,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.upload(
      canvas.getByTestId('workflow-file-input'),
      new File(['{"nodes": [], "links": []}'], 'workflow.json', {
        type: 'application/json',
      })
    );
    await expect(await canvas.findByTestId('workflow-error')).toBeVisible();
  },
};
