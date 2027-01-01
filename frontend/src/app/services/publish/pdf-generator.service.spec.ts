import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
// Import $typst from BOTH the bare module and the snippet sub-path.
// The production code (`pdf-generator.service.ts`) imports from
// `@myriaddreamin/typst.ts/contrib/snippet`, while older specs imported
// from the bare `@myriaddreamin/typst.ts`. setup-vitest.ts mocks both
// to share the same `mockTypstGlobal` object — created once per worker on
// `globalThis`, because the setup file re-runs before every spec file and the
// service module keeps whichever object it imported first. Patching both
// surfaces is kept as a belt-and-braces guard.
// Do NOT re-mock these modules here — duplicate vi.mock creates a separate
// object that diverges from the one the service captures.
import { $typst } from '@myriaddreamin/typst.ts';
import { $typst as $typstSnippet } from '@myriaddreamin/typst.ts/contrib/snippet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  BackmatterType,
  ChapterHeadingStyle,
  ChapterNumbering,
  type ElementItem,
  type FrontmatterItem,
  FrontmatterType,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
  SeparatorStyle,
  type TableOfContentsItem,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { LocalStorageService } from '../local/local-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import { CoverSourceService } from '../project/cover-source.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { BUNDLED_TYPST_FONT_URLS } from './pdf-generator.service';
import {
  PdfGeneratorService,
  PdfPhase,
  type PdfProgress,
  type PdfResult,
} from './pdf-generator.service';
import type {
  RenderedWorldbuildingEntry,
  WorldbuildingPublishRendererService,
} from './worldbuilding-publish-renderer.service';

describe('PdfGeneratorService', () => {
  let service: PdfGeneratorService;
  let loggerMock: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let documentServiceMock: {
    getDocumentContent: ReturnType<typeof vi.fn>;
  };
  let projectStateMock: {
    project: ReturnType<typeof signal<Project | null>>;
    elements: ReturnType<typeof signal<Element[]>>;
    coverMediaId: ReturnType<typeof signal<string | undefined>>;
  };
  let localStorageMock: {
    getMedia: ReturnType<typeof vi.fn>;
  };

  const mockProject: Project = {
    id: 'proj-1',
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    description: '',
    createdDate: '2024-01-01',
    updatedDate: '2024-01-01',
  };

  const mockElements: Element[] = [
    {
      id: 'doc-1',
      name: 'Chapter 1',
      type: ElementType.Item,
    } as Element,
    {
      id: 'doc-2',
      name: 'Chapter 2',
      type: ElementType.Item,
    } as Element,
  ];

  const mockPlan: PublishPlan = {
    id: 'plan-1',
    name: 'Test Plan',
    format: PublishFormat.PDF_SIMPLE,
    metadata: {
      title: 'Test Book',
      author: 'Test Author',
      language: 'en',
    },
    options: {
      includeToc: true,
      includeCover: false,
      chapterNumbering: ChapterNumbering.None,
      sceneBreakText: '* * *',
      includeWordCounts: false,
    },
    styles: createDefaultPublishStyles(),
    items: [
      {
        id: 'item-1',
        type: PublishPlanItemType.Element,
        elementId: 'doc-1',
        includeChildren: false,
        isChapter: true,
      },
    ],
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  };

  beforeEach(() => {
    loggerMock = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    documentServiceMock = {
      getDocumentContent: vi.fn().mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Sample document text content.' }],
        },
      ]),
    };

    projectStateMock = {
      project: signal(mockProject),
      elements: signal(mockElements),
      coverMediaId: signal<string | undefined>('cover-1'),
    };

    localStorageMock = {
      getMedia: vi.fn().mockResolvedValue(null),
    };

    // Replace $typst methods with fresh mocks each test.
    // With isolate: false the global vi.mock from setup-vitest.ts may not
    // have applied, so vi.mocked() could return the real (non-mock) function.
    // Assigning vi.fn() directly is resilient regardless. We patch BOTH
    // the bare-module export and the /contrib/snippet export — the service
    // imports from the latter, so if for any reason the two refs diverge
    // we still cover the surface the production code actually calls.
    const setupCompiler = vi.fn().mockReturnValue(undefined);
    const setupRenderer = vi.fn().mockReturnValue(undefined);
    const pdfFn = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
    const mapShadowFn = vi.fn().mockResolvedValue(undefined);
    const svgFn = vi.fn().mockResolvedValue('<svg></svg>');
    for (const target of [$typst, $typstSnippet] as any[]) {
      target.setCompilerInitOptions = setupCompiler;
      target.setRendererInitOptions = setupRenderer;
      target.pdf = pdfFn;
      target.mapShadow = mapShadowFn;
      target.svg = svgFn;
    }

    // Stub fetch so WASM/data-URL fetches in the service succeed
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve({
          ok: true,
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        })
      )
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        PdfGeneratorService,
        { provide: LoggerService, useValue: loggerMock },
        { provide: DocumentService, useValue: documentServiceMock },
        { provide: ProjectStateService, useValue: projectStateMock },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        { provide: LocalStorageService, useValue: localStorageMock },
        { provide: SetupService, useValue: { getMode: () => 'local' } },
        { provide: MediaSyncService, useValue: {} },
      ],
    });

    service = TestBed.inject(PdfGeneratorService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Generate a PDF for the plan and return the Typst markup it compiled. */
  /** What a plan prints, without the rules that come before it. */
  async function printed(plan: PublishPlan): Promise<string> {
    const rules = await compiledMarkup({ ...plan, items: [] });
    return (await compiledMarkup(plan)).slice(rules.length).trim();
  }

  const chapter = (changes: Partial<ElementItem> = {}): ElementItem => ({
    id: 'item-1',
    type: PublishPlanItemType.Element,
    elementId: 'doc-1',
    includeChildren: false,
    isChapter: true,
    ...changes,
  });

  async function compiledMarkup(plan: PublishPlan): Promise<string> {
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
    const prefix = 'Compiling Typst markup:\n';
    const logged = (loggerMock.debug.mock.calls as unknown[][])
      .map(args => args[1])
      .filter(
        (msg): msg is string =>
          typeof msg === 'string' && msg.startsWith(prefix)
      )
      .at(-1);
    expect(logged).toBeDefined();
    return logged!.slice(prefix.length);
  }

  describe('cancel', () => {
    it('should update progress to idle with cancelled message', () => {
      service.cancel();

      let progress: PdfProgress | undefined;
      service.progress$.subscribe(p => {
        progress = p;
      });

      expect(progress!.phase).toBe(PdfPhase.Idle);
      expect(progress!.message).toBe('Generation cancelled');
    });
  });

  describe('generatePdf', () => {
    it('should generate PDF successfully', async () => {
      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
      expect(result.file).toBeDefined();
      expect(result.filename).toBeDefined();
      expect(result.filename).toContain('.pdf');
    });

    it('should update progress through phases', async () => {
      const phases: PdfPhase[] = [];
      service.progress$.subscribe(p => {
        if (!phases.includes(p.phase)) {
          phases.push(p.phase);
        }
      });

      await service.generatePdf(mockPlan);

      expect(phases).toContain(PdfPhase.Initializing);
      expect(phases).toContain(PdfPhase.ProcessingContent);
      expect(phases).toContain(PdfPhase.GeneratingPdf);
      expect(phases).toContain(PdfPhase.Complete);
    });

    it('should include stats in successful result', async () => {
      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
      expect(result.stats).toBeDefined();
      expect(result.stats!.fileSize).toBeGreaterThan(0);
      expect(result.stats!.generationTimeMs).toBeGreaterThanOrEqual(0);
    });

    it('should handle cancellation during generation', async () => {
      // Start generation
      const generatePromise = service.generatePdf(mockPlan);

      // Cancel immediately
      service.cancel();

      const result = await generatePromise;

      expect(result.success).toBe(false);
      expect(result.error).toBe('Generation cancelled');
      expect(result.file).toBeUndefined();
    });

    it('should load cover image when includeCover is true', async () => {
      const planWithCover = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const { warnings } = await service.generatePdf(planWithCover);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'cover-1'
      );
      expect(warnings).toEqual([
        "The cover image isn't on this device, so it was left out",
      ]);
    });

    it('should not load cover when includeCover is false', async () => {
      await service.generatePdf(mockPlan);

      expect(localStorageMock.getMedia).not.toHaveBeenCalled();
    });

    it('should handle empty plan items', async () => {
      const emptyPlan = { ...mockPlan, items: [] };

      const result = await service.generatePdf(emptyPlan);

      expect(result.success).toBe(true);
      expect(result.stats!.documentCount).toBe(0);
    });

    it('should generate filename from title', async () => {
      const result = await service.generatePdf(mockPlan);

      expect(result.filename).toContain('test-book');
    });

    it('should handle errors gracefully', async () => {
      // Make project state throw
      projectStateMock.elements = (() => {
        throw new Error('Test error');
      }) as unknown as ReturnType<typeof signal<Element[]>>;

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Test error');
      expect(loggerMock.error).toHaveBeenCalled();
    });

    it('should set error phase on failure', async () => {
      projectStateMock.elements = (() => {
        throw new Error('Test error');
      }) as unknown as ReturnType<typeof signal<Element[]>>;

      await service.generatePdf(mockPlan);

      let progress: PdfProgress | undefined;
      service.progress$.subscribe(p => {
        progress = p;
      });

      expect(progress!.phase).toBe(PdfPhase.Error);
    });
  });

  describe('chapterHeadingStyle option', () => {
    const markupWith = (
      style: ChapterHeadingStyle | undefined,
      content: unknown[]
    ): Promise<string> => {
      documentServiceMock.getDocumentContent.mockResolvedValue(content);
      return compiledMarkup({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Roman,
          chapterHeadingStyle: style,
        },
        items: [chapter()],
      });
    };
    const para = [
      { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] },
    ];

    it('adds no heading by default', async () => {
      expect(await markupWith(undefined, para)).not.toContain(
        '#chapter-title['
      );
    });

    it('adds a numbered chapter heading', async () => {
      expect(
        await markupWith(ChapterHeadingStyle.ChapterNumberAndName, para)
      ).toContain('#chapter-title[Chapter I: Chapter 1]');
    });

    it('skips documents that already open with a heading', async () => {
      const markup = await markupWith(ChapterHeadingStyle.Number, [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Own' }],
        },
        ...para,
      ]);
      expect(markup).not.toContain('#chapter-title[');
    });
  });

  describe('complete$', () => {
    it('should emit result when generation completes', async () => {
      const results: PdfResult[] = [];
      service.complete$.subscribe(r => results.push(r));

      await service.generatePdf(mockPlan);

      expect(results.length).toBeGreaterThan(0);
      expect(results[results.length - 1].success).toBe(true);
    });

    it('should emit result on error', async () => {
      projectStateMock.elements = (() => {
        throw new Error('Test error');
      }) as unknown as ReturnType<typeof signal<Element[]>>;

      const results: PdfResult[] = [];
      service.complete$.subscribe(r => results.push(r));

      await service.generatePdf(mockPlan);

      expect(results.length).toBeGreaterThan(0);
      expect(results[results.length - 1].success).toBe(false);
    });
  });

  describe('cover image handling', () => {
    it('should handle cover image loading error gracefully', async () => {
      localStorageMock.getMedia.mockRejectedValue(new Error('Storage error'));

      const planWithCover = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithCover);

      expect(result.success).toBe(true);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'PdfGenerator',
        'Failed to load cover image',
        expect.any(Error)
      );
    });

    it('should skip cover loading when no project', async () => {
      projectStateMock.project = signal(null);

      const planWithCover = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithCover);

      expect(result.success).toBe(true);
      expect(localStorageMock.getMedia).not.toHaveBeenCalled();
    });
  });

  describe('the pages of a book', () => {
    const frontmatter = (contentType: FrontmatterType): FrontmatterItem => ({
      id: contentType,
      type: PublishPlanItemType.Frontmatter,
      contentType,
    });
    const contents = (depth: number): TableOfContentsItem => ({
      id: 'toc',
      type: PublishPlanItemType.TableOfContents,
      title: 'Contents',
      depth,
      includePageNumbers: true,
    });

    it('tells the file what the book is and in which language', async () => {
      const markup = await compiledMarkup({
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          title: 'The "Inn"',
          language: 'pt-br',
          keywords: ['sea'],
        },
      });

      expect(markup).toContain(
        String.raw`#set document(title: "The “Inn”", author: "Test Author", keywords: ("sea",))`
      );
      expect(markup).toContain(
        '#set text(lang: "pt")\n#set text(region: "BR")'
      );
    });

    it.each([1, 2] as const)(
      'sets the pages of its text in %s columns, and those before it in one',
      async columns => {
        const styles = createDefaultPublishStyles();
        styles.page.columns = columns;
        const plan = {
          ...mockPlan,
          styles,
          items: [
            frontmatter(FrontmatterType.TitlePage),
            frontmatter(FrontmatterType.Copyright),
          ],
        };

        expect((await compiledMarkup(plan)).includes('columns: 2')).toBe(
          columns === 2
        );
        expect((await printed(plan)).match(/#front-page\[/g)).toHaveLength(2);
      }
    );

    it.each([
      [3, '#contents([Table of Contents], depth: 3)'],
      [2.7, '#contents([Table of Contents], depth: 2)'],
      [0, '#contents([Table of Contents])'],
      [Number.NaN, '#contents([Table of Contents])'],
    ])(
      'lists the levels that a contents page of depth %s asks for',
      (depth, expected) =>
        expect(
          printed({ ...mockPlan, items: [contents(depth)] })
        ).resolves.toBe(expected)
    );

    it('prints each line of the copyright page on a line of its own', async () => {
      const metadata = {
        ...mockPlan.metadata,
        subtitle: 'A Great Adventure',
        copyright: '© Ann Author',
        publisher: 'The Sea Press',
        isbn: '978-3',
      };

      const page = await printed({
        ...mockPlan,
        metadata,
        items: [frontmatter(FrontmatterType.Copyright)],
      });

      expect(page).toContain(
        String.raw`#strong[Test Book] \
#emph[A Great Adventure]`
      );
      expect(page).toContain(
        String.raw`© Ann Author \
All rights reserved. \
Published by The Sea Press \
ISBN: 978\-3`
      );
    });
  });

  describe('separator items', () => {
    it.each([
      [SeparatorStyle.SceneBreak, String.raw`#scene-break([\* \* \*])`],
      [SeparatorStyle.PageBreak, '#pagebreak(weak: true)'],
      [SeparatorStyle.ChapterBreak, '#pagebreak(weak: true)'],
    ])('should end with a %s separator', async (style, expected) => {
      const markup = await compiledMarkup({
        ...mockPlan,
        items: [
          ...mockPlan.items,
          { id: 'sep-1', type: PublishPlanItemType.Separator, style },
        ],
      });

      expect(markup.trimEnd().endsWith(expected)).toBe(true);
    });
  });

  describe('chapter numbering', () => {
    it.each([
      [ChapterNumbering.Numeric, 'Chapter 1'],
      [ChapterNumbering.Roman, 'Chapter I'],
      [ChapterNumbering.Written, 'Chapter One'],
    ])('should number chapters with %s numbering', async (style, expected) => {
      const markup = await compiledMarkup({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: style,
          chapterHeadingStyle: ChapterHeadingStyle.ChapterNumber,
        },
      });

      expect(markup).toContain(`#chapter-title[${expected}]`);
    });
  });

  describe('document content handling', () => {
    it('prints a chapter as it stands in the editor', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '"' },
            {
              type: 'elementRef',
              attrs: { elementId: 'doc-2', displayText: 'Ada' },
            },
            { type: 'text', text: ' was--"' },
            { type: 'hard_break' },
            { type: 'text', text: '12. March' },
          ],
        },
        { type: 'paragraph' },
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                {
                  type: 'table_cell',
                  attrs: { align: 'center' },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: "It's" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]);

      const markup = await compiledMarkup(mockPlan);

      expect(markup).toContain(String.raw`“Ada was—” \ 12\. March`);
      expect(markup).toContain('#empty-lines(1)');
      expect(markup).toContain('table.cell(align: center)[It’s]');
    });

    it('leaves quotes and dashes as typed when the plan says so', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: `"It's" -- ok` }],
        },
      ]);

      const options = { ...mockPlan.options, typographicQuotes: false };
      expect(await compiledMarkup({ ...mockPlan, options })).toContain(
        String.raw`"It's" \-- ok`
      );
    });

    describe('the title of a document', () => {
      const text = (content: string) => ({ type: 'text', text: content });
      const body = { type: 'paragraph', content: [text('Body.')] };
      const heading = (level: number, ...content: unknown[]) => ({
        type: 'heading',
        attrs: { level },
        content,
      });
      const print = (
        content: unknown,
        isChapter = true,
        style?: ChapterHeadingStyle
      ): Promise<string> => {
        documentServiceMock.getDocumentContent.mockResolvedValue(content);
        return printed({
          ...mockPlan,
          options: { ...mockPlan.options, chapterHeadingStyle: style },
          items: [{ ...chapter(), isChapter }],
        });
      };

      it('is the heading that it begins with', async () => {
        const content = [
          { type: 'paragraph' },
          heading(
            2,
            text('The '),
            text('inn'),
            { type: 'hard_break' },
            text('#1')
          ),
          body,
          heading(3, text('Below')),
        ];

        const markup = await print(
          content,
          true,
          ChapterHeadingStyle.DocumentName
        );

        // In the contents in one line, and one level below its place there.
        expect(markup).toContain(String.raw`#chapter-start[The inn \#1]`);
        expect(markup).toContain(
          String.raw`#doc-heading-2(level: 1)[The inn \ \#1]`
        );
        expect(markup).toContain('#doc-heading-3(level: 2)[Below]');
        expect(markup).not.toContain('#chapter-title[');
      });

      it.each([
        [
          'a chapter without a title',
          [body],
          true,
          '#chapter-start[Chapter 1]\n\nBody.',
        ],
        [
          'a scene without a title',
          [body],
          false,
          '#entry[Chapter 1]\n\nBody.',
        ],
        [
          'a chapter without a text',
          [{ type: 'paragraph' }],
          true,
          '#chapter-title[Chapter 1]',
        ],
        ['a scene without a text', null, false, ''],
      ])(
        'is the name of %s, in the contents at least',
        async (_what, content, isChapter, expected) => {
          expect(await print(content, isChapter)).toBe(expected);
        }
      );
    });

    it('tells the writer which chapter has no text, and which could not be read', async () => {
      documentServiceMock.getDocumentContent
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('Content error'));

      const result = await service.generatePdf({
        ...mockPlan,
        items: [
          chapter({ titleOverride: 'Part One' }),
          chapter({ titleOverride: 'Part Two' }),
        ],
      });

      expect(result.success).toBe(true);
      expect(result.warnings).toEqual([
        'No text was found for “Part One”',
        "“Part Two” couldn't be read, so its text is missing",
      ]);
    });

    it('should handle element that is not found', async () => {
      const planWithMissingElement: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'non-existent-id',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const markup = await compiledMarkup(planWithMissingElement);
      expect(markup).toBe(await compiledMarkup({ ...mockPlan, items: [] }));
    });

    it('should handle title override for elements', async () => {
      const planWithTitleOverride: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
            titleOverride: 'Custom Chapter Title',
          },
        ],
      };

      const markup = await compiledMarkup({
        ...planWithTitleOverride,
        options: {
          ...mockPlan.options,
          chapterHeadingStyle: ChapterHeadingStyle.DocumentName,
        },
      });
      expect(markup).toContain('#chapter-title[Custom Chapter Title]');
    });
  });

  describe('folder with children', () => {
    it('should process folder with includeChildren', async () => {
      const folderElement: Element = {
        id: 'folder-1',
        name: 'Part One',
        type: ElementType.Folder,
        parentId: null,
        order: 0,
        level: 0,
        expandable: true,
        version: 1,
        metadata: {},
      };

      const childElement: Element = {
        id: 'child-1',
        name: 'Chapter in folder',
        type: ElementType.Item,
        parentId: 'folder-1',
        order: 0,
        level: 1,
        expandable: false,
        version: 1,
        metadata: {},
      };

      projectStateMock.elements = signal([folderElement, childElement]);

      const planWithFolder: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'folder-1',
            includeChildren: true,
            isChapter: false,
          },
        ],
      };

      expect(await compiledMarkup(planWithFolder)).toContain(
        'Sample document text content.'
      );
      expect(documentServiceMock.getDocumentContent).toHaveBeenCalledWith(
        'testuser:test-project:child-1'
      );
    });
  });

  describe('worldbuilding section titles', () => {
    async function twoColumnMarkup(plan: PublishPlan): Promise<string> {
      const styles = createDefaultPublishStyles();
      styles.page.columns = 2;
      const result = await service.generatePdf({ ...plan, styles });
      expect(result.success).toBe(true);
      const prefix = 'Compiling Typst markup:\n';
      const logged = (loggerMock.debug.mock.calls as unknown[][])
        .map(args => args[1])
        .filter(
          (msg): msg is string =>
            typeof msg === 'string' && msg.startsWith(prefix)
        )
        .at(-1);
      expect(logged).toBeDefined();
      return logged!.slice(prefix.length);
    }

    function mockEntries(title: string): void {
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        { elementId: 'pc-1', title, layout: 'card', tabs: [] },
      ]);
    }

    it('keeps a folder title after a chapter in the flow, in source order', async () => {
      const chapter: Element = {
        id: 'doc-1',
        name: 'Chapter 1 - Saltmere',
        type: ElementType.Item,
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };
      const folder: Element = {
        id: 'party',
        name: 'Party',
        type: ElementType.Folder,
        parentId: null,
        order: 1,
        level: 0,
        expandable: true,
        version: 1,
        metadata: {},
      };
      const pc: Element = {
        id: 'pc-1',
        name: 'Pip Cobble',
        type: ElementType.Worldbuilding,
        parentId: 'party',
        order: 0,
        level: 1,
        expandable: false,
        version: 1,
        metadata: {},
      };
      projectStateMock.elements = signal([chapter, folder, pc]);
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'The tide was out.' }],
        },
      ]);
      mockEntries('Pip Cobble');

      const markup = await twoColumnMarkup({
        ...mockPlan,
        items: [
          ...mockPlan.items,
          {
            id: 'item-2',
            type: PublishPlanItemType.Element,
            elementId: 'party',
            includeChildren: true,
            isChapter: false,
          },
        ],
      });

      const body = markup.indexOf('The tide was out.');
      const title = markup.indexOf('#wb-section-title[Party]');
      const entry = markup.indexOf('[Pip Cobble]');
      expect(body).toBeGreaterThan(-1);
      expect(title).toBeGreaterThan(body);
      expect(entry).toBeGreaterThan(title);
      expect(markup).not.toContain('#wb-section-title(float: true)[Party]');
    });

    it('floats a titled worldbuilding section that opens its own page', async () => {
      mockEntries('Wren');

      const markup = await twoColumnMarkup({
        ...mockPlan,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            title: 'NPCs',
            categories: [],
            format: 'inline',
          },
        ],
      });

      expect(markup).toContain(
        '#pagebreak(weak: true)\n#wb-section-title(float: true)[NPCs]'
      );
    });
  });

  describe('additional frontmatter types', () => {
    it.each<[string, Partial<FrontmatterItem>, string[]]>([
      [
        'title page',
        { contentType: FrontmatterType.TitlePage },
        ['[Test Book]', '[A Great Adventure]', '[Test Author]'],
      ],
      [
        'copyright page',
        { contentType: FrontmatterType.Copyright },
        ['All rights reserved.', 'Published by Test Publisher', 'ISBN: 978'],
      ],
      [
        'dedication',
        {
          contentType: FrontmatterType.Dedication,
          customContent: 'To my readers',
        },
        ['#align(center)[#emph[To my readers]]'],
      ],
      [
        'dedication with a title, which the contents do not name',
        {
          contentType: FrontmatterType.Dedication,
          customTitle: 'For #1',
          customContent: 'To my readers',
        },
        [String.raw`#frontmatter-title([For \#1], listed: false)`],
      ],
      [
        'custom page',
        {
          contentType: FrontmatterType.Custom,
          customTitle: 'Acknowledgements',
          customContent: 'Thank you all',
        },
        ['#frontmatter-title[Acknowledgements]\n\nThank you all'],
      ],
    ])('should render the %s', async (_label, item, expected) => {
      const markup = await compiledMarkup({
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          subtitle: 'A Great Adventure',
          publisher: 'Test Publisher',
          isbn: '978-1234567890',
        },
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            ...item,
          } as FrontmatterItem,
        ],
      });

      for (const text of expected) expect(markup).toContain(text);
    });
  });

  it('fails instead of publishing blank pages when no font arrives', async () => {
    const fetchFont = (): Promise<Response> =>
      service['fetchFont']('https://cdn.example/font.ttf');
    const respond = (response: Response): void => {
      vi.mocked(fetch).mockResolvedValueOnce(response);
    };

    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await (await fetchFont()).arrayBuffer()).byteLength).toBe(0);
    respond(
      new Response('<html>', { headers: { 'content-type': 'text/html' } })
    );
    expect((await (await fetchFont()).arrayBuffer()).byteLength).toBe(0);
    respond(
      new Response(
        new ReadableStream({
          pull: controller => controller.error(new TypeError('reset')),
        })
      )
    );
    expect((await (await fetchFont()).arrayBuffer()).byteLength).toBe(0);
    const blank = await service.generatePdf(mockPlan);
    expect(blank.success).toBe(false);
    expect(blank.error).toContain('No fonts could be loaded');

    respond(new Response(new Uint8Array([1])));
    await fetchFont();
    expect((await service.generatePdf(mockPlan)).success).toBe(true);
  });

  describe('on a slow connection', () => {
    /** Serve a font in pieces, and give up on it like a browser would. */
    const serve = (send: (add: (byte: number | null) => void) => void) =>
      vi.mocked(fetch).mockImplementationOnce((_, init) =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start: controller => {
                init?.signal?.addEventListener('abort', () =>
                  controller.error(new DOMException('Aborted', 'AbortError'))
                );
                send(byte =>
                  byte === null
                    ? controller.close()
                    : controller.enqueue(new Uint8Array([byte]))
                );
              },
            })
          )
        )
      );
    const fetchFont = async (): Promise<number> => {
      const response = await service['fetchFont']('https://cdn.example/a.ttf');
      return (await response.arrayBuffer()).byteLength;
    };

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('waits for fonts as long as any of them makes progress', async () => {
      serve(add => {
        for (const second of [8, 16, 24]) {
          setTimeout(() => add(second), second * 1000);
        }
        setTimeout(() => add(null), 25_000);
      });
      // This one gets its turn when the first is done
      serve(add => {
        setTimeout(() => add(1), 30_000);
        setTimeout(() => add(null), 31_000);
      });
      const sizes = Promise.all([fetchFont(), fetchFont()]);
      await vi.advanceTimersByTimeAsync(40_000);

      expect(await sizes).toEqual([3, 1]);
    });

    it('goes on without a font once nothing arrives any more', async () => {
      serve(add => add(1));
      const size = fetchFont();
      await vi.advanceTimersByTimeAsync(12_000);

      expect(await size).toBe(0);
    });
  });

  it.each([
    ['Dvo\u0159\u00e1k', 1],
    ['Garc\u00eda \u0153uvre T\u014dky\u014d', 0],
  ])(
    'warns about letters that need a missing font (%s)',
    async (customContent, warnings) => {
      vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await service['fetchFont']('https://cdn.example/font.ttf');
      vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array([1])));
      await service['fetchFont']('assets/fonts/a.ttf');

      const result = await service.generatePdf({
        ...mockPlan,
        items: [
          ...mockPlan.items,
          {
            id: 'bm-1',
            type: PublishPlanItemType.Backmatter,
            contentType: BackmatterType.Acknowledgments,
            customContent,
          },
        ],
      });

      expect(result.success).toBe(true);
      expect(
        result.warnings.filter(text => text.includes('fonts could not'))
      ).toHaveLength(warnings);
    }
  );

  it('prints typed front and back matter and leaves empty pages out', async () => {
    const result = await service.generatePdf({
      ...mockPlan,
      items: [
        {
          id: 'fm-1',
          type: PublishPlanItemType.Frontmatter,
          contentType: FrontmatterType.Epigraph,
          customContent: 'All happy families',
        },
        ...mockPlan.items,
        {
          id: 'bm-1',
          type: PublishPlanItemType.Backmatter,
          contentType: BackmatterType.Acknowledgments,
          customContent: 'Thanks, Ann.',
        },
        {
          id: 'bm-2',
          type: PublishPlanItemType.Backmatter,
          contentType: BackmatterType.Glossary,
        },
      ],
    });

    const markup = (loggerMock.debug.mock.calls as unknown[][])
      .map(args => args[1])
      .find(
        (msg): msg is string =>
          typeof msg === 'string' && msg.startsWith('Compiling Typst markup:')
      );
    expect(markup).toContain('All happy families');
    expect(markup).toContain(
      '#backmatter-title[Acknowledgments]\n\nThanks, Ann.'
    );
    expect(markup).not.toContain('Glossary');
    expect(result.warnings).toContain(
      '“Glossary” has no text, so it was left out'
    );
  });

  describe('cover image with blob', () => {
    const planWithCover = (): PublishPlan => ({
      ...mockPlan,
      options: { ...mockPlan.options, includeCover: true },
    });

    it('refers to the cover by an absolute path', async () => {
      // typst.ts compiles from a file in /tmp, so a relative "cover"
      // resolves to /tmp/cover and never finds the mapped image.
      localStorageMock.getMedia.mockResolvedValue(
        new Blob(['fake image'], { type: 'image/png' })
      );

      await service.generatePdf({
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
          ...mockPlan.items,
        ],
      });

      const prefix = 'Compiling Typst markup:\n';
      const markup = (loggerMock.debug.mock.calls as unknown[][])
        .map(args => args[1])
        .filter(
          (msg): msg is string =>
            typeof msg === 'string' && msg.startsWith(prefix)
        )
        .at(-1);
      expect(markup).toContain('#image("/cover", width: 60%)');
    });

    it.each([
      ['a PDF', () => service.generatePdf(planWithCover()), 'pdf' as const],
      [
        'the preview',
        () => service.renderSvgPreview(planWithCover()),
        'svg' as const,
      ],
    ])('hands the cover to Typst as it is for %s', async (_, run, output) => {
      // The project window stores a PNG. Under a path ending in ".jpg" Typst
      // reads it as a JPEG, and makes nothing at all.
      const png = new Uint8Array([137, 80, 78, 71]);
      localStorageMock.getMedia.mockResolvedValue(new Blob([png]));

      await run();

      const mapShadow = vi.mocked($typstSnippet.mapShadow);
      expect(mapShadow.mock.calls).toEqual([['/cover', png]]);
      expect(mapShadow).toHaveBeenCalledBefore(
        vi.mocked($typstSnippet[output])
      );
    });

    it('sets the cover edge to edge on the first page when asked, with no title page needed', async () => {
      localStorageMock.getMedia.mockResolvedValue(
        new Blob(['fake image'], { type: 'image/png' })
      );

      await service.generatePdf({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          includeCover: true,
          coverFullBleed: true,
        },
        items: [...mockPlan.items],
      });

      const prefix = 'Compiling Typst markup:\n';
      const markup = (loggerMock.debug.mock.calls as unknown[][])
        .map(args => args[1])
        .filter(
          (msg): msg is string =>
            typeof msg === 'string' && msg.startsWith(prefix)
        )
        .at(-1);
      expect(markup).toContain(
        '#page(margin: 0pt, columns: 1, header: none, footer: none)[#image("/cover", width: 100%, height: 100%, fit: "cover")]'
      );
      expect(markup).not.toContain('#image("/cover", width: 60%)');
    });
  });

  describe('images', () => {
    const pngBlob = () =>
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    it('embeds a document image as its own centred block', async () => {
      localStorageMock.getMedia.mockResolvedValue(pngBlob());
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'image',
              attrs: { src: 'media:map-1', alt: 'Map of Saltmere' },
            },
          ],
        },
      ]);

      const markup = await compiledMarkup(mockPlan);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'map-1'
      );
      expect(markup).toContain(
        '#doc-picture("/images/img-1.png", most: 80%, alt: "Map of Saltmere")'
      );
    });

    it('leaves out an image that cannot be loaded', async () => {
      localStorageMock.getMedia.mockResolvedValue(null);
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Before ' },
            { type: 'image', attrs: { src: 'media:gone' } },
          ],
        },
      ]);

      const markup = await compiledMarkup(mockPlan);

      expect(markup).toContain('Before');
      expect(markup).not.toContain('/images/');
    });

    it('lays worldbuilding fields out on the schema grid', async () => {
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        {
          elementId: 'pc-1',
          title: 'Wren',
          layout: 'card',
          tabs: [
            {
              key: 'abilities',
              label: 'Abilities',
              fields: [
                {
                  key: 'str',
                  label: 'STR',
                  rawValue: 8,
                  displayValue: '8',
                  type: 'number',
                  span: 2,
                },
                {
                  key: 'notes',
                  label: 'Notes',
                  rawValue: 'x',
                  displayValue: 'Quick hands',
                  type: 'textarea',
                },
                {
                  key: 'odd',
                  label: 'Odd',
                  rawValue: 1,
                  displayValue: '1',
                  type: 'number',
                  span: 40,
                },
              ],
            },
          ],
        },
      ]);
      const plan: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            categories: [],
            format: 'inline',
            title: '',
          },
        ],
      };

      const markup = await compiledMarkup(plan);

      expect(markup).toContain(
        '#wb-fields(grid.cell(colspan: 2)[#wb-cell([STR], [8])], grid.cell(colspan: 10)[], grid.cell(colspan: 12)[#wb-cell([Notes], [Quick hands])], grid.cell(colspan: 12)[#wb-cell([Odd], [1])])'
      );
    });

    it('sets long-text lines as paragraphs, bullets and stat-block entries', async () => {
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        {
          elementId: 'm-1',
          title: 'Drowned Acolyte',
          layout: 'card',
          tabs: [
            {
              key: 'traits',
              label: 'Traits',
              fields: [
                {
                  key: 'traits',
                  label: 'Traits',
                  rawValue: '',
                  displayValue:
                    'Amphibious. Breathes air and water.\n- wet\nplain line',
                  type: 'textarea',
                },
              ],
            },
          ],
        },
      ]);
      const plan: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            categories: [],
            format: 'inline',
            title: '',
          },
        ],
      };

      const markup = await compiledMarkup(plan);

      expect(markup).toContain(
        '[#strong[#emph[Amphibious.]] Breathes air and water.\n\n- wet\n\nplain line]'
      );
    });

    it('fills an entry that has a colour background', async () => {
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        {
          elementId: 'n-1',
          title: 'Tinted',
          layout: 'card',
          appearance: {
            content: { type: 'color', mode: 'manual', light: '#f4ecd8' },
          },
          tabs: [],
        } as unknown as RenderedWorldbuildingEntry,
      ]);
      const plan: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            categories: [],
            format: 'inline',
            title: '',
          },
        ],
      };

      const markup = await compiledMarkup(plan);

      expect(markup).toContain(', fill: rgb("#f4ecd8"))');
    });

    it('gives every field the full width on a two-column page', async () => {
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        {
          elementId: 'pc-1',
          title: 'Wren',
          layout: 'card',
          tabs: [
            {
              key: 'abilities',
              label: 'Abilities',
              fields: [
                {
                  key: 'str',
                  label: 'STR',
                  rawValue: 8,
                  displayValue: '8',
                  type: 'number',
                  span: 2,
                },
              ],
            },
          ],
        },
      ]);
      const styles = createDefaultPublishStyles();
      styles.page.columns = 2;
      const plan: PublishPlan = {
        ...mockPlan,
        styles,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            categories: [],
            format: 'inline',
            title: '',
          },
        ],
      };

      const markup = await compiledMarkup(plan);

      expect(markup).toContain('grid.cell(colspan: 12)[#wb-cell([STR], [8])]');
    });

    it('shows a worldbuilding image beside the description', async () => {
      localStorageMock.getMedia.mockResolvedValue(pngBlob());
      const renderer = (
        service as unknown as {
          worldbuildingRenderer: WorldbuildingPublishRendererService;
        }
      ).worldbuildingRenderer;
      vi.spyOn(renderer, 'renderItem').mockResolvedValue([
        {
          elementId: 'npc-1',
          title: 'Mother Brine',
          layout: 'card',
          description: 'Kindly old salt-wife.',
          imageRef: 'media://brine.png',
          tabs: [],
        },
      ]);
      const plan: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'wb-1',
            type: PublishPlanItemType.Worldbuilding,
            categories: [],
            format: 'inline',
            title: 'Characters',
          },
        ],
      };

      const markup = await compiledMarkup(plan);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'brine'
      );
      expect(markup).toContain(
        '#grid(columns: (34%, 1fr), column-gutter: 10pt, align: (top, horizon), image("/images/img-1.png", width: 100%), [#emph[Kindly old salt-wife.]])'
      );
    });
  });
});

describe('BUNDLED_TYPST_FONT_URLS', () => {
  // Bundled families that ship as TTF in /assets/fonts/ (downloaded by
  // frontend/scripts/fetch-publish-fonts.mjs during `bun install`). MUST
  // match BUNDLED_FAMILIES in publish-style.spec.ts and the @font-face
  // declarations in src/themes/_bundled-fonts.scss. The Typst WASM
  // compiler requires TTF/OTF — woff/woff2 are silently rejected by
  // ttf-parser, so the URL list intentionally targets `.ttf` files
  // alongside the woff2 variants used for browser CSS.
  const BUNDLED_FAMILY_SLUGS = [
    'eb-garamond',
    'source-serif-4',
    'source-sans-3',
    'lato',
    'source-code-pro',
    'courier-prime',
  ] as const;

  it('contains exactly 24 URLs (6 families × 4 variants)', () => {
    expect(BUNDLED_TYPST_FONT_URLS).toHaveLength(24);
  });

  it('every URL targets assets/fonts/ as a TTF file', () => {
    for (const url of BUNDLED_TYPST_FONT_URLS) {
      expect(url).toMatch(/^assets\/fonts\/[a-z0-9-]+\.ttf$/);
    }
  });

  it('exposes 4 variants (regular + bold × normal + italic) per bundled family', () => {
    for (const slug of BUNDLED_FAMILY_SLUGS) {
      const variants = BUNDLED_TYPST_FONT_URLS.filter(u =>
        u.includes(`/${slug}-latin-`)
      );
      expect(
        variants,
        `Family ${slug} should have 4 variants in BUNDLED_TYPST_FONT_URLS`
      ).toHaveLength(4);
      expect(variants).toContain(`assets/fonts/${slug}-latin-400-normal.ttf`);
      expect(variants).toContain(`assets/fonts/${slug}-latin-400-italic.ttf`);
      expect(variants).toContain(`assets/fonts/${slug}-latin-700-normal.ttf`);
      expect(variants).toContain(`assets/fonts/${slug}-latin-700-italic.ttf`);
    }
  });
});
