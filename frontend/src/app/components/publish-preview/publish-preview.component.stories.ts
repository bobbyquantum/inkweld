import {
  createQuickExportPlan,
  PublishFormat,
  type PublishPlan,
} from '@models/publish-plan';
import { getPublishStylePreset } from '@models/publish-style-presets';
import { HtmlGeneratorService } from '@services/publish/html-generator.service';
import { PdfGeneratorService } from '@services/publish/pdf-generator.service';
import {
  componentWrapperDecorator,
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { storyBook } from '../../../testing/stories/story-book';
import { PublishPreviewComponent } from './publish-preview.component';

/** The first two chapters of the demo novel. */
const plan = (format: PublishFormat, style = 'ebook'): PublishPlan => ({
  ...createQuickExportPlan('The Night Ferry', 'Imogen Hale', [
    'doc-chapter-1',
    'doc-chapter-2',
  ]),
  format,
  styles: getPublishStylePreset(style)?.build(),
});

/** Rendering takes a moment, so wait longer than usual for the result. */
const SLOW = { timeout: 10_000 };

/** The generator with its answer replaced: failing on demand isn't possible. */
const generator = (generateHtml: HtmlGeneratorService['generateHtml']) =>
  moduleMetadata({
    providers: [
      {
        provide: HtmlGeneratorService,
        useValue: { generateHtml } satisfies Pick<
          HtmlGeneratorService,
          'generateHtml'
        >,
      },
    ],
  });

const meta: Meta<PublishPreviewComponent> = {
  title: 'Project/Publish Preview',
  component: PublishPreviewComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator(
      story => `<div style="height: 100dvh; overflow: auto">${story}</div>`
    ),
  ],
  args: {
    plan: plan(PublishFormat.HTML),
    autoLoad: true,
    outdated: false,
  },
};

export default meta;
type Story = StoryObj<PublishPreviewComponent>;

/** Before a preview was asked for. */
export const NotGenerated: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  args: { autoLoad: false },
};

/** A web page, shown at the width of a phone, a tablet or a desktop. */
export const WebPage: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('html-preview-content', {}, SLOW)
    ).toBeVisible();
  },
};

/** The pages of a PDF. */
export const Pdf: Story = {
  decorators: [
    storyApp({ project: 'novel-demo' }),
    moduleMetadata({
      providers: [
        {
          provide: PdfGeneratorService,
          useValue: {
            openPreview: () => Promise.resolve(storyBook()),
          } satisfies Pick<PdfGeneratorService, 'openPreview'>,
        },
      ],
    }),
  ],
  args: { plan: plan(PublishFormat.PDF_SIMPLE) },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Chapter 1 … 2', {}, SLOW)
    ).toBeVisible();
  },
};

/** The plan changed after an e-book was rendered. */
export const Outdated: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  args: { plan: plan(PublishFormat.EPUB), outdated: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('preview-outdated-banner', {}, SLOW)
    ).toBeVisible();
  },
};

/** The source of a Markdown export. */
export const Markdown: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  args: { plan: plan(PublishFormat.MARKDOWN) },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('markdown-preview-content', {}, SLOW)
    ).toBeVisible();
  },
};

/** While the preview renders. */
export const Generating: Story = {
  decorators: [
    storyApp({ project: 'novel-demo' }),
    generator(() => new Promise(() => undefined)),
  ],
};

/** Rendering failed. */
export const Failed: Story = {
  decorators: [
    storyApp({ project: 'novel-demo' }),
    generator(() =>
      Promise.reject(new Error('Not enough memory to render the book'))
    ),
  ],
};

/** The web page and its toolbar on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'novel-demo' })],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('html-preview-content', {}, SLOW)
    ).toBeVisible();
  },
};
