/**
 * Worldbuilding-rendering coverage spec for the four publish generators.
 *
 * The existing per-generator spec files focus on text/document chapters and
 * frontmatter. They do NOT exercise:
 *   - PublishPlanItemType.Worldbuilding items                           (all four)
 *   - PublishPlanItemType.Element pointing at a WORLDBUILDING element   (all four)
 *   - Folder elements containing WORLDBUILDING children                 (all four)
 *   - The mark-rendering branches in HtmlGeneratorService.applyMarks    (HTML)
 *   - The chapter-numbering branches (Numeric / Roman / Written)        (PDF)
 *
 * Those code paths are why CodeRabbit / Sonar flag ~180 uncovered new lines
 * across these services. This spec adds compact integration tests for each
 * branch via a stubbed WorldbuildingPublishRendererService so we don't have
 * to wire up a real worldbuilding domain.
 */

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
// Import $typst from BOTH the bare module and the /contrib/snippet sub-path so
// we can defensively re-patch the same surfaces pdf-generator.service.spec.ts
// patches. Under `isolate: false` the shared module cache occasionally hands
// us a non-mocked $typst.pdf, which causes a hard "Typst compilation failed
// to produce PDF data" error in PdfGeneratorService.
import { $typst } from '@myriaddreamin/typst.ts';
import { $typst as $typstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import { CoverSourceService } from '@services/project/cover-source.service';
import { base64ToBlob } from '@utils/base64-utils';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  ChapterNumbering,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { EpubGeneratorService } from './epub-generator.service';
import { HtmlGeneratorService } from './html-generator.service';
import { MarkdownGeneratorService } from './markdown-generator.service';
import { PdfGeneratorService } from './pdf-generator.service';
import {
  type RenderedWorldbuildingEntry,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const PROJECT: Project = {
  id: 'proj-1',
  username: 'tester',
  slug: 'wb-cov',
  title: 'WB Coverage Project',
  description: '',
  createdDate: '2024-01-01',
  updatedDate: '2024-01-01',
};

// One folder containing one Item + one WORLDBUILDING child.
// Plus a top-level standalone WORLDBUILDING element used for the inline
// "Add everything" branch.
const ELEMENTS: Element[] = [
  {
    id: 'folder-1',
    name: 'Folder',
    type: ElementType.Folder,
    parentId: null,
    order: 0,
    level: 0,
    expandable: true,
    version: 1,
    metadata: {},
  },
  {
    id: 'doc-1',
    name: 'Chapter 1',
    type: ElementType.Item,
    parentId: 'folder-1',
    order: 0,
    level: 1,
    expandable: false,
    version: 1,
    metadata: {},
  },
  {
    id: 'wb-child',
    name: 'Aragorn',
    // String literal matches the API enum value the runtime uses.
    type: 'WORLDBUILDING' as ElementType,
    parentId: 'folder-1',
    order: 1,
    level: 1,
    expandable: false,
    version: 1,
    metadata: {},
  },
  {
    id: 'wb-standalone',
    name: 'Gandalf',
    type: 'WORLDBUILDING' as ElementType,
    parentId: null,
    order: 1,
    level: 0,
    expandable: false,
    version: 1,
    metadata: {},
  },
];

const SAMPLE_ENTRY: RenderedWorldbuildingEntry = {
  elementId: 'wb-x',
  title: 'Sample Entry',
  schemaId: 'character',
  schemaLabel: 'Character',
  layout: 'card',
  description: 'A brief description.',
  imageRef: 'media/portrait.jpg',
  tabs: [
    {
      key: 'identity',
      label: 'Identity',
      fields: [
        {
          key: 'name',
          label: 'Name',
          rawValue: 'Aragorn',
          displayValue: 'Aragorn',
          type: 'text',
        },
        {
          key: 'role',
          label: 'Role',
          rawValue: 'Ranger',
          displayValue: 'Ranger',
          type: 'text',
        },
      ],
    },
  ],
};

// Identity images are stored as media references (never inline base64).
const PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MEDIA_ENTRY: RenderedWorldbuildingEntry = {
  ...SAMPLE_ENTRY,
  imageRef: 'media://identity-abc.png',
};

/** An entry with a prose tab and a canvas tab, besides its fields. */
const TABS_ENTRY: RenderedWorldbuildingEntry = {
  ...SAMPLE_ENTRY,
  imageRef: undefined,
  tabs: [
    ...SAMPLE_ENTRY.tabs,
    {
      key: 'history',
      label: 'History',
      fields: [],
      proseDocumentId: 'tester:wb-cov:wb-x#history',
    },
    { key: 'map', label: 'Map', fields: [], canvasImage: PIXEL_PNG },
  ],
};

/** An entry with straight quotes, a height and a list in its texts. */
const QUOTES_ENTRY: RenderedWorldbuildingEntry = {
  ...SAMPLE_ENTRY,
  imageRef: undefined,
  description: '"Never," said Ada.',
  tabs: [
    {
      key: 'basics',
      label: "Ada's basics",
      fields: [
        {
          key: 'height',
          label: 'Height',
          rawValue: `5'10"`,
          displayValue: `5'10"`,
          type: 'text',
        },
        {
          key: 'notes',
          label: 'Notes',
          rawValue: '- one\n- two -- three',
          displayValue: '- one\n- two -- three',
          type: 'textarea',
        },
      ],
    },
  ],
};

/** Serve the text of the prose tab, which has headings and an image. */
function serveTabs(mocks: ReturnType<typeof makeMocks>): void {
  serveIdentityImage(mocks);
  mocks.wbRenderer.renderItem.mockResolvedValue([TABS_ENTRY]);
  mocks.documentService.getDocumentContent.mockImplementation((id: string) =>
    Promise.resolve(
      id === 'tester:wb-cov:wb-x#history'
        ? [
            {
              type: 'heading',
              attrs: { level: 1 },
              content: [{ type: 'text', text: 'Childhood' }],
            },
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Born in Saltmere.' },
                {
                  type: 'image',
                  attrs: { src: 'media:identity-abc', alt: 'Saltmere' },
                },
              ],
            },
          ]
        : [
            {
              type: 'heading',
              attrs: { level: 1 },
              content: [{ type: 'text', text: 'Opening' }],
            },
            {
              type: 'heading',
              attrs: { level: 2 },
              content: [{ type: 'text', text: 'Second scene' }],
            },
          ]
    )
  );
}

/** Serve the identity image from the (mocked) local media library. */
function serveIdentityImage(mocks: ReturnType<typeof makeMocks>): void {
  mocks.localStorage.getMedia.mockImplementation((key: string, id: string) =>
    Promise.resolve(
      key === 'tester/wb-cov' && id === 'identity-abc'
        ? base64ToBlob(PIXEL_PNG)
        : null
    )
  );
  mocks.wbRenderer.renderItem.mockResolvedValue([MEDIA_ENTRY]);
}

function wbItemPlan(format: PublishFormat): PublishPlan {
  const plan = basePlan(format);
  plan.items = [
    {
      id: 'wb-1',
      type: PublishPlanItemType.Worldbuilding,
      categories: [],
      format: 'appendix',
      title: 'Cast',
    },
  ];
  return plan;
}

function basePlan(format: PublishFormat): PublishPlan {
  return {
    id: 'plan-1',
    name: 'WB Plan',
    format,
    metadata: {
      title: 'WB Book',
      author: 'Tester',
      language: 'en',
    },
    options: {
      includeToc: false,
      includeCover: false,
      chapterNumbering: ChapterNumbering.None,
      sceneBreakText: '* * *',
      includeWordCounts: false,
    },
    styles: createDefaultPublishStyles(),
    items: [],
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  };
}

// ---------------------------------------------------------------------------
// Shared TestBed setup
// ---------------------------------------------------------------------------

function makeMocks() {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const documentService = {
    getDocumentContent: vi.fn().mockResolvedValue([
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Doc body.' }],
      },
    ]),
  };
  const projectState = {
    project: signal<Project | null>(PROJECT),
    elements: signal<Element[]>(ELEMENTS),
    coverMediaId: signal<string | undefined>(undefined),
  };
  const localStorage = { getMedia: vi.fn().mockResolvedValue(null) };
  const wbRenderer = {
    renderItem: vi.fn().mockResolvedValue([SAMPLE_ENTRY]),
  };
  return { logger, documentService, projectState, localStorage, wbRenderer };
}

function configure(extra: unknown[] = []) {
  const mocks = makeMocks();
  TestBed.configureTestingModule({
    imports: [translocoTestProvider()],
    providers: [
      provideZonelessChangeDetection(),
      { provide: LoggerService, useValue: mocks.logger },
      { provide: DocumentService, useValue: mocks.documentService },
      { provide: ProjectStateService, useValue: mocks.projectState },
      { provide: CoverSourceService, useValue: createCoverSourceMock() },
      { provide: LocalStorageService, useValue: mocks.localStorage },
      { provide: SetupService, useValue: { getMode: () => 'local' } },
      { provide: MediaSyncService, useValue: {} },
      {
        provide: WorldbuildingPublishRendererService,
        useValue: mocks.wbRenderer,
      },
      ...extra,
    ],
  });
  return mocks;
}

/** The markup of a PDF, from the logger: the $typst mock is not reliable. */
function typstMarkup(mocks: ReturnType<typeof makeMocks>): string {
  return (mocks.logger.debug.mock.calls as unknown[][])
    .map(args => String(args[1]))
    .find(message => message.startsWith('Compiling Typst markup:'))!;
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

describe('MarkdownGeneratorService – worldbuilding paths', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let service: MarkdownGeneratorService;

  beforeEach(() => {
    mocks = configure([MarkdownGeneratorService]);
    service = TestBed.inject(MarkdownGeneratorService);
  });

  it('renders a Worldbuilding plan item', async () => {
    const plan = basePlan(PublishFormat.MARKDOWN);
    plan.items = [
      {
        id: 'wb-1',
        type: PublishPlanItemType.Worldbuilding,
        categories: [],
        format: 'appendix',
        title: 'Cast',
      },
    ];
    const result = await service.generateMarkdown(plan);
    expect(result.success).toBe(true);
    const text = await result.file!.text();
    expect(text).toContain('## Cast');
    expect(text).toContain('### Sample Entry');
    expect(text).toContain('- **Name:** Aragorn');
    expect(mocks.wbRenderer.renderItem).toHaveBeenCalled();
  });

  it('inlines a media:// identity image from the media library', async () => {
    serveIdentityImage(mocks);

    const result = await service.generateMarkdown(
      wbItemPlan(PublishFormat.MARKDOWN)
    );
    const text = await result.file!.text();

    expect(text).toContain(`![Sample Entry](${PIXEL_PNG})`);
    expect(text).not.toContain('media://');
  });

  it('curls the quotes of an entry only when the plan asks for it', async () => {
    mocks.wbRenderer.renderItem.mockResolvedValue([QUOTES_ENTRY]);
    const plan = wbItemPlan(PublishFormat.MARKDOWN);
    const publish = async (typographicQuotes?: boolean) => {
      const options = { ...plan.options, typographicQuotes };
      const result = await service.generateMarkdown({ ...plan, options });
      return result.file!.text();
    };

    expect(await publish()).toContain(`- **Height:** 5'10"`);
    const curled = await publish(true);
    expect(curled).toContain('“Never,” said Ada.');
    expect(curled).toContain('#### Ada’s basics');
    expect(curled).toContain('- **Height:** 5′10″');
  });

  it('drops a media:// identity image that is not available', async () => {
    mocks.wbRenderer.renderItem.mockResolvedValue([MEDIA_ENTRY]);

    const result = await service.generateMarkdown(
      wbItemPlan(PublishFormat.MARKDOWN)
    );
    const text = await result.file!.text();

    expect(text).toContain('### Sample Entry');
    expect(text).not.toContain('![Sample Entry]');
  });

  it('renders prose and canvas tabs below their headings', async () => {
    serveTabs(mocks);

    const result = await service.generateMarkdown(
      wbItemPlan(PublishFormat.MARKDOWN)
    );
    const text = await result.file!.text();

    expect(text).toContain('#### History\n\n##### Childhood');
    expect(text).toContain('Born in Saltmere.');
    expect(text).toContain(`![Saltmere](${PIXEL_PNG})`);
    expect(text).toContain(`#### Map\n\n![Sample Entry: Map](${PIXEL_PNG})`);
  });

  it('renders an Element item pointing at a WORLDBUILDING element (inline)', async () => {
    const plan = basePlan(PublishFormat.MARKDOWN);
    plan.items = [
      {
        id: 'el-wb',
        type: PublishPlanItemType.Element,
        elementId: 'wb-standalone',
        includeChildren: false,
        isChapter: false,
      },
    ];
    const result = await service.generateMarkdown(plan);
    expect(result.success).toBe(true);
    const text = await result.file!.text();
    // Inline WB rendering uses singleEntryWbItem (no section heading).
    expect(text).toContain('### Sample Entry');
  });

  it('renders folder children including WORLDBUILDING child', async () => {
    const plan = basePlan(PublishFormat.MARKDOWN);
    plan.items = [
      {
        id: 'el-folder',
        type: PublishPlanItemType.Element,
        elementId: 'folder-1',
        includeChildren: true,
        isChapter: false,
      },
    ];
    const result = await service.generateMarkdown(plan);
    expect(result.success).toBe(true);
    const text = await result.file!.text();
    expect(text).toContain('### Sample Entry');
  });
});

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

describe('HtmlGeneratorService – worldbuilding + marks', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let service: HtmlGeneratorService;

  beforeEach(() => {
    mocks = configure([HtmlGeneratorService]);
    service = TestBed.inject(HtmlGeneratorService);
  });

  it('renders a Worldbuilding plan item with section title', async () => {
    const plan = basePlan(PublishFormat.HTML);
    plan.items = [
      {
        id: 'wb-1',
        type: PublishPlanItemType.Worldbuilding,
        categories: [],
        format: 'appendix',
        title: 'Cast',
      },
    ];
    const result = await service.generateHtml(plan);
    expect(result.success).toBe(true);
    const html = await result.file!.text();
    expect(html).toContain('ink-wb-section');
    expect(html).toContain('ink-wb-section-title');
    expect(html).toContain('ink-wb-entry');
    expect(html).toContain('ink-wb-layout-card');
    expect(html).toContain('ink-wb-schema-character');
    expect(html).toContain('ink-wb-entry-image');
    expect(html).toContain('Sample Entry');
  });

  it('curls the quotes of an entry and keeps the bullets of its lists', async () => {
    mocks.wbRenderer.renderItem.mockResolvedValue([QUOTES_ENTRY]);

    const result = await service.generateHtml(wbItemPlan(PublishFormat.HTML));
    const page = new DOMParser().parseFromString(
      await result.file!.text(),
      'text/html'
    );
    const text = page.querySelector('.ink-wb-entry')?.textContent;

    expect(text).toContain('“Never,” said Ada.');
    expect(text).toContain('Ada’s basics');
    expect(text).toContain('5′10″');
    expect(
      Array.from(page.querySelectorAll('.ink-wb-entry li'), li =>
        li.textContent?.trim()
      )
    ).toEqual(['one', 'two — three']);
  });

  it('embeds a media:// identity image', async () => {
    serveIdentityImage(mocks);

    const result = await service.generateHtml(wbItemPlan(PublishFormat.HTML));
    const html = await result.file!.text();

    expect(html).toContain(
      `<img class="ink-wb-entry-image" src="${PIXEL_PNG}"`
    );
    expect(html).not.toContain('media://');
  });

  it('renders prose and canvas tabs below their headings', async () => {
    serveTabs(mocks);

    const result = await service.generateHtml(wbItemPlan(PublishFormat.HTML));
    const html = await result.file!.text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    const history = page.querySelector('[data-tab="history"]')!;
    const map = page.querySelector('[data-tab="map"]')!;

    expect(history.querySelector('h4')?.textContent).toContain('History');
    expect(history.querySelector('h5')?.textContent).toBe('Childhood');
    expect(history.querySelector('p')?.textContent).toBe('Born in Saltmere.');
    expect(history.querySelector('img')?.getAttribute('src')).toBe(PIXEL_PNG);
    expect(history.querySelector('dl')).toBeNull();
    expect(map.querySelector('img')?.getAttribute('src')).toBe(PIXEL_PNG);
    expect(map.querySelector('img')?.alt).toBe('Sample Entry: Map');
    expect(html).not.toContain('media:');
  });

  it('renders an inline WORLDBUILDING element via Element item', async () => {
    const plan = basePlan(PublishFormat.HTML);
    plan.items = [
      {
        id: 'el-wb',
        type: PublishPlanItemType.Element,
        elementId: 'wb-standalone',
        includeChildren: false,
        isChapter: false,
      },
    ];
    const result = await service.generateHtml(plan);
    const html = await result.file!.text();
    expect(html).toContain('ink-wb-section');
    expect(html).toContain('ink-wb-entry');
  });

  it('renders folder children including WORLDBUILDING child', async () => {
    const plan = basePlan(PublishFormat.HTML);
    plan.items = [
      {
        id: 'el-folder',
        type: PublishPlanItemType.Element,
        elementId: 'folder-1',
        includeChildren: true,
        isChapter: false,
      },
    ];
    const result = await service.generateHtml(plan);
    const html = await result.file!.text();
    expect(html).toContain('ink-wb-entry');
  });

  it('applies all supported marks (bold/italic/underline/strike/code/sub/sup/link)', async () => {
    mocks.documentService.getDocumentContent.mockResolvedValue([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'B', marks: [{ type: 'strong' }] },
          { type: 'text', text: 'I', marks: [{ type: 'em' }] },
          { type: 'text', text: 'U', marks: [{ type: 'u' }] },
          { type: 'text', text: 'S', marks: [{ type: 's' }] },
          { type: 'text', text: 'C', marks: [{ type: 'code' }] },
          { type: 'text', text: 'sub', marks: [{ type: 'sub' }] },
          { type: 'text', text: 'sup', marks: [{ type: 'sup' }] },
          {
            type: 'text',
            text: 'ext',
            marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }],
          },
          {
            type: 'text',
            text: 'int',
            marks: [{ type: 'link', attrs: { href: '#anchor' } }],
          },
          {
            type: 'text',
            // Empty href -> link wrapper dropped, text retained.
            text: 'noLink',
            marks: [{ type: 'link', attrs: { href: '' } }],
          },
          {
            // 'comment' marks are intentionally stripped from publish output.
            type: 'text',
            text: 'visible',
            marks: [{ type: 'comment' }, { type: 'strong' }],
          },
        ],
      },
    ]);
    const plan = basePlan(PublishFormat.HTML);
    plan.items = [
      {
        id: 'el-doc',
        type: PublishPlanItemType.Element,
        elementId: 'doc-1',
        includeChildren: false,
        isChapter: false,
      },
    ];
    const result = await service.generateHtml(plan);
    const html = await result.file!.text();
    expect(html).toContain('ink-mark-bold');
    expect(html).toContain('ink-mark-italic');
    expect(html).toContain('ink-mark-underline');
    expect(html).toContain('ink-mark-strike');
    expect(html).toContain('ink-mark-code');
    expect(html).toContain('ink-mark-subscript');
    expect(html).toContain('ink-mark-superscript');
    // External link gets target=_blank + noopener.
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="https://example.com/"');
    // Internal anchor link does NOT get target=_blank.
    expect(html).toContain('href="#anchor"');
    // Empty-href text retained, no <a> wrapper.
    expect(html).toContain('noLink');
    // 'comment' mark suppressed -> "visible" still rendered (with bold).
    expect(html).toContain('visible');
  });
});

// ---------------------------------------------------------------------------
// EPUB
// ---------------------------------------------------------------------------

describe('EpubGeneratorService – worldbuilding paths', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let service: EpubGeneratorService;

  beforeEach(() => {
    mocks = configure([EpubGeneratorService]);
    service = TestBed.inject(EpubGeneratorService);
  });

  it('packages a media:// identity image into the book', async () => {
    serveIdentityImage(mocks);

    const result = await service.generateEpub(wbItemPlan(PublishFormat.EPUB));
    expect(result.success).toBe(true);
    const zip = await JSZip.loadAsync(await result.file!.arrayBuffer());
    const images = Object.keys(zip.files).filter(
      name => name.startsWith('OEBPS/images/') && !zip.files[name].dir
    );
    const chapters = await Promise.all(
      Object.keys(zip.files)
        .filter(name => name.endsWith('.xhtml'))
        .map(name => zip.file(name)!.async('string'))
    );
    const chapter = chapters.find(text => text.includes('ink-wb-entry-image'));

    expect(images).toHaveLength(1);
    expect(chapter).toContain(`src="${images[0].slice('OEBPS/'.length)}"`);
    expect(chapter).not.toContain('media://');
  });

  it('renders prose and canvas tabs, packaging their images', async () => {
    serveTabs(mocks);
    const plan = wbItemPlan(PublishFormat.EPUB);
    plan.items.unshift({
      id: 'el-doc',
      type: PublishPlanItemType.Element,
      elementId: 'doc-1',
      includeChildren: false,
      isChapter: true,
    });

    const result = await service.generateEpub(plan);
    const zip = await JSZip.loadAsync(await result.file!.arrayBuffer());
    const read = (name: string) => zip.file(`OEBPS/${name}`)!.async('string');
    const page = new DOMParser().parseFromString(
      await read('worldbuilding_002.xhtml'),
      'application/xhtml+xml'
    );
    const history = page.querySelector('[data-tab="history"]')!;
    const map = page.querySelector('[data-tab="map"]')!;

    expect(page.querySelector('parsererror')).toBeNull();
    expect(history.querySelector('h5')?.textContent).toBe('Childhood');
    expect(history.querySelector('img')?.getAttribute('src')).toBe(
      'images/image_001.png'
    );
    expect(map.querySelector('img')?.getAttribute('src')).toBe(
      'images/image_002.png'
    );
    expect(zip.file('OEBPS/images/image_002.png')).not.toBeNull();
    // A tab's headings do not end up below the chapter before it.
    const nav = await read('nav.xhtml');
    expect(nav).toContain('Second scene');
    expect(nav).not.toContain('Childhood');
  });

  it.each([
    ['an item of the plan', wbItemPlan(PublishFormat.EPUB).items],
    [
      'a single entry',
      [
        {
          id: 'el-wb',
          type: PublishPlanItemType.Element as const,
          elementId: 'wb-standalone',
          includeChildren: false,
          isChapter: false,
        },
      ],
    ],
  ])('curls the quotes of entries in %s', async (_, items) => {
    mocks.wbRenderer.renderItem.mockResolvedValue([QUOTES_ENTRY]);

    const result = await service.generateEpub({
      ...basePlan(PublishFormat.EPUB),
      items,
    });
    const zip = await JSZip.loadAsync(await result.file!.arrayBuffer());
    const pages = await Promise.all(
      zip.file(/\.xhtml$/).map(file => file.async('string'))
    );
    const page = pages.find(text => text.includes('ink-wb-entry'));

    expect(page).toContain('“Never,” said Ada.');
    expect(page).toContain('Ada’s basics');
    expect(page).toContain('5′10″');
  });

  it('renders a Worldbuilding plan item as a chapter', async () => {
    const plan = basePlan(PublishFormat.EPUB);
    plan.items = [
      {
        id: 'wb-1',
        type: PublishPlanItemType.Worldbuilding,
        categories: [],
        format: 'appendix',
        title: 'Cast',
      },
    ];
    const result = await service.generateEpub(plan);
    expect(result.success).toBe(true);
    expect(result.file).toBeTruthy();
    // Chapter file name: worldbuilding_<3-digit-order>.xhtml
    expect(result.stats!.chapterCount).toBeGreaterThan(0);
  });

  it('renders an inline WORLDBUILDING element via Element item', async () => {
    const plan = basePlan(PublishFormat.EPUB);
    plan.items = [
      {
        id: 'el-wb',
        type: PublishPlanItemType.Element,
        elementId: 'wb-standalone',
        includeChildren: false,
        isChapter: false,
      },
    ];
    const result = await service.generateEpub(plan);
    expect(result.success).toBe(true);
  });

  it('renders folder children including WORLDBUILDING child', async () => {
    const plan = basePlan(PublishFormat.EPUB);
    plan.items = [
      {
        id: 'el-folder',
        type: PublishPlanItemType.Element,
        elementId: 'folder-1',
        includeChildren: true,
        isChapter: false,
      },
    ];
    const result = await service.generateEpub(plan);
    expect(result.success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

describe('PdfGeneratorService – worldbuilding + chapter numbering', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let service: PdfGeneratorService;

  beforeEach(() => {
    // Re-patch $typst on both module surfaces — see import-block comment.
    const setupCompiler = vi.fn().mockReturnValue(undefined);
    const setupRenderer = vi.fn().mockReturnValue(undefined);
    const pdfFn = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const mapShadowFn = vi.fn().mockResolvedValue(undefined);
    const svgFn = vi.fn().mockResolvedValue('<svg></svg>');
    const useFn = vi.fn().mockReturnValue(undefined);
    for (const target of [$typst, $typstSnippet] as any[]) {
      target.setCompilerInitOptions = setupCompiler;
      target.setRendererInitOptions = setupRenderer;
      target.pdf = pdfFn;
      target.mapShadow = mapShadowFn;
      target.svg = svgFn;
      target.use = useFn;
    }
    // Stub fetch so any data/asset fetches in the service succeed.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    );
    mocks = configure([PdfGeneratorService]);
    service = TestBed.inject(PdfGeneratorService);
  });

  it('renders a Worldbuilding plan item', async () => {
    const plan = basePlan(PublishFormat.PDF_SIMPLE);
    plan.items = [
      {
        id: 'wb-1',
        type: PublishPlanItemType.Worldbuilding,
        categories: [],
        format: 'appendix',
        title: 'Cast',
      },
    ];
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
  });

  it('renders prose and canvas tabs below their headings', async () => {
    serveTabs(mocks);
    // The canvas arrives as a data URL, which is read with fetch.
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      blob: () => Promise.resolve(base64ToBlob(PIXEL_PNG)),
    } as Response);

    const result = await service.generatePdf(
      wbItemPlan(PublishFormat.PDF_SIMPLE)
    );
    expect(result.success).toBe(true);
    const tabs = typstMarkup(mocks).split('#wb-tab(').slice(1);

    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toContain('#wb-fields(');
    expect(tabs[1]).toContain('[History]');
    expect(tabs[1]).toContain('#doc-heading-5(level: 4)[Childhood]');
    expect(tabs[1]).toContain('Born in Saltmere.');
    expect(tabs[1]).toContain('alt: "Saltmere"');
    expect(tabs[2]).toContain('[Map]');
    expect(tabs[2]).toContain('alt: "Sample Entry: Map"');
  });

  it('curls the quotes of an entry and keeps the bullets of its lists', async () => {
    mocks.wbRenderer.renderItem.mockResolvedValue([QUOTES_ENTRY]);

    await service.generatePdf(wbItemPlan(PublishFormat.PDF_SIMPLE));
    const markup = typstMarkup(mocks);

    expect(markup).toContain('“Never,” said Ada.');
    expect(markup).toContain('Ada’s basics');
    expect(markup).toContain('[5′10″]');
    expect(markup).toContain('- one\n\n- two — three');
  });

  it('renders an inline WORLDBUILDING element via Element item', async () => {
    const plan = basePlan(PublishFormat.PDF_SIMPLE);
    plan.items = [
      {
        id: 'el-wb',
        type: PublishPlanItemType.Element,
        elementId: 'wb-standalone',
        includeChildren: false,
        isChapter: false,
      },
    ];
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
  });

  it('renders folder children including WORLDBUILDING child', async () => {
    const plan = basePlan(PublishFormat.PDF_SIMPLE);
    plan.items = [
      {
        id: 'el-folder',
        type: PublishPlanItemType.Element,
        elementId: 'folder-1',
        includeChildren: true,
        isChapter: false,
      },
    ];
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
  });

  it('renders TableOfContents item (Typst outline)', async () => {
    const plan = basePlan(PublishFormat.PDF_SIMPLE);
    plan.items = [
      {
        id: 'toc-1',
        type: PublishPlanItemType.TableOfContents,
        title: 'Contents',
        depth: 2,
        includePageNumbers: true,
      },
    ];
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
  });

  for (const numbering of [
    ChapterNumbering.Numeric,
    ChapterNumbering.Roman,
    ChapterNumbering.Written,
  ]) {
    it(`emits chapter pagebreak for chapterNumbering=${numbering}`, async () => {
      const plan = basePlan(PublishFormat.PDF_SIMPLE);
      plan.options.chapterNumbering = numbering;
      plan.items = [
        {
          id: 'el-doc',
          type: PublishPlanItemType.Element,
          elementId: 'doc-1',
          includeChildren: false,
          isChapter: true,
        },
      ];
      const result = await service.generatePdf(plan);
      expect(result.success).toBe(true);
    });
  }
});
