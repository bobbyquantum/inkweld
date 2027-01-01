import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { createTypstMock } from '../../../testing/typst.mock';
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
import {
  PdfGeneratorService,
  PdfPhase,
  type PdfProgress,
  type PdfResult,
} from './pdf-generator.service';
import { TypstService } from './typst.service';
import {
  type TypesetBook,
  TypesettingError,
  type TypesettingFailure,
  type TypstBook,
  type TypstFormat,
} from './typst-typesetter';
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
    getDocumentContent: Mock<DocumentService['getDocumentContent']>;
  };
  let projectStateMock: {
    project: ReturnType<typeof signal<Project | null>>;
    elements: ReturnType<typeof signal<Element[]>>;
    coverMediaId: ReturnType<typeof signal<string | undefined>>;
  };
  let localStorageMock: {
    getMedia: ReturnType<typeof vi.fn>;
  };
  let typst: ReturnType<typeof createTypstMock>;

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

    typst = createTypstMock();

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
        { provide: TypstService, useValue: typst },
      ],
    });

    service = TestBed.inject(PdfGeneratorService);
  });

  /** What a plan prints, without the rules that come before it. */
  async function printed(plan: PublishPlan): Promise<string> {
    await compiledMarkup(plan);
    return typst.book().text.trim();
  }

  const chapter = (changes: Partial<ElementItem> = {}): ElementItem => ({
    id: 'item-1',
    type: PublishPlanItemType.Element,
    elementId: 'doc-1',
    includeChildren: false,
    isChapter: true,
    ...changes,
  });

  /** Makes a PDF of the plan, and gives the markup that it is made from. */
  async function compiledMarkup(plan: PublishPlan): Promise<string> {
    const result = await service.generatePdf(plan);
    expect(result.success).toBe(true);
    const { rules, text } = typst.book();
    return rules + text;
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
      const phases: PdfPhase[] = [];
      service.progress$.subscribe(({ phase }) => phases.push(phase));
      // Start generation
      const generatePromise = service.generatePdf(mockPlan);

      // Cancel immediately
      service.cancel();

      const result = await generatePromise;

      expect(result.success).toBe(false);
      expect(result.error).toBe('Generation cancelled');
      expect(result.file).toBeUndefined();
      expect(typst.typeset).not.toHaveBeenCalled();
      // What was under way reports nothing any more.
      expect(phases.at(-1)).toBe(PdfPhase.Idle);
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
      documentServiceMock.getDocumentContent.mockImplementation((id: string) =>
        id.endsWith('doc-1')
          ? Promise.resolve(null)
          : Promise.reject(new Error('Content error'))
      );

      const result = await service.generatePdf({
        ...mockPlan,
        items: [
          chapter({ titleOverride: 'Part One' }),
          chapter({ titleOverride: 'Part Two', elementId: 'doc-2' }),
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
    function twoColumnMarkup(plan: PublishPlan): Promise<string> {
      const styles = createDefaultPublishStyles();
      styles.page.columns = 2;
      return compiledMarkup({ ...plan, styles });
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

  describe('the typesetting', () => {
    it('gets the rules of the book, its text and its language apart', async () => {
      await service.generatePdf({
        ...mockPlan,
        metadata: { ...mockPlan.metadata, language: 'cs' },
      });

      const { rules, text, language } = typst.book();
      expect(rules).toContain('#set text(font: fonts("');
      expect(rules).not.toContain('Sample document');
      expect(text).toContain('Sample document text content.');
      expect(language).toBe('cs');
      expect(typst.typeset.mock.lastCall![1]).toBe('pdf');
    });

    it.each([
      [
        ['Lato', 'Carlito'],
        [],
        "Some fonts couldn't be loaded, so letters may look different or be " +
          'shown as boxes: Lato, Carlito. Check your connection and publish again.',
      ],
      [
        [],
        ['⎺', '𒀀'],
        'No font has these characters, so boxes stand in their place: ⎺ 𒀀',
      ],
      [
        [],
        Array.from('⎺⎻⎼⎽⎾⎿⏀⏁⏂⏃⏄'),
        'No font has these characters, so boxes stand in their place: ' +
          '⎺ ⎻ ⎼ ⎽ ⎾ ⎿ ⏀ ⏁ ⏂ ⏃ …',
      ],
    ])(
      'warns about fonts and signs that are missing (%s %s)',
      async (missingFonts, missingSigns, warning) => {
        const content = new Uint8Array([1]);
        typst.typeset.mockResolvedValueOnce({
          content,
          missingFonts,
          missingSigns,
        });

        const { success, warnings } = await service.generatePdf(mockPlan);

        expect(success).toBe(true);
        expect(warnings).toEqual([warning]);
      }
    );

    it.each<[TypesettingFailure, string]>([
      ['engine', "makes PDFs couldn't be loaded"],
      ['fonts', 'No font could be loaded'],
      ['pages', 'This book has 2100 pages, more than one PDF can hold'],
      ['size', 'This book is too large for one PDF'],
      ['markup', "couldn't be laid out: unknown variable"],
    ])('says why there is no file (%s)', async (failure, reason) => {
      typst.typeset.mockRejectedValueOnce(
        new TypesettingError(failure, 'unknown variable', 2100)
      );

      const result = await service.generatePdf(mockPlan);

      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining(reason) as string,
      });
      expect(result.file).toBeUndefined();
    });

    it('is stopped by "Cancel"', async () => {
      const phases: PdfPhase[] = [];
      service.progress$.subscribe(({ phase }) => phases.push(phase));
      typst.typeset.mockImplementationOnce(untilStopped);
      const file = service.generatePdf(mockPlan);
      await vi.waitFor(() => expect(typst.typeset).toHaveBeenCalled());

      service.cancel();

      expect(await file).toMatchObject({
        success: false,
        error: 'Generation cancelled',
      });
      expect(phases.at(-1)).toBe(PdfPhase.Idle);
      expect(await service.generatePdf(mockPlan)).toMatchObject({
        success: true,
      });
    });
  });

  describe('the preview', () => {
    const preview = (signal = new AbortController().signal) =>
      service.openPreview(mockPlan, signal);

    it('shows the same book, and leaves the progress alone', async () => {
      const file = await service.generatePdf(mockPlan);
      const book = typst.book();
      const progress = vi.fn();
      service.progress$.subscribe(progress);

      expect((await preview()).sizes).toHaveLength(1);

      expect(file.success).toBe(true);
      expect(typst.book()).toEqual(book);
      expect(progress).toHaveBeenCalledOnce();
    });

    it('can be opened while a file is made', async () => {
      typst.typeset.mockImplementationOnce(untilStopped);
      const file = service.generatePdf(mockPlan);
      await vi.waitFor(() => expect(typst.typeset).toHaveBeenCalled());
      const [, , signal] = typst.typeset.mock.lastCall!;

      await preview();

      expect(signal.aborted).toBe(false);
      service.cancel();
      expect((await file).success).toBe(false);
    });

    it('says why there is none', async () => {
      typst.typeset.mockRejectedValueOnce(
        new TypesettingError('engine', 'offline')
      );

      await expect(preview()).rejects.toThrow("couldn't be loaded");
    });

    it('ends with the reason of whoever stops it', async () => {
      const controller = new AbortController();
      typst.typeset.mockImplementationOnce(untilStopped);
      const book = preview(controller.signal);
      await vi.waitFor(() => expect(typst.typeset).toHaveBeenCalled());
      const reason = new Error('Closed');

      controller.abort(reason);

      await expect(book).rejects.toBe(reason);
    });
  });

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

    const markup = typst.book().text;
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

      const markup = typst.book().text;
      expect(markup).toContain('#image("/cover", width: 60%)');
    });

    it.each([
      ['a PDF', () => service.generatePdf(planWithCover())],
      [
        'the preview',
        () =>
          service.openPreview(planWithCover(), new AbortController().signal),
      ],
    ])('hands the cover to Typst as it is for %s', async (_, run) => {
      // The project window stores a PNG. Under a path ending in ".jpg" Typst
      // reads it as a JPEG, and makes nothing at all.
      const png = new Uint8Array([137, 80, 78, 71]);
      localStorageMock.getMedia.mockResolvedValue(new Blob([png]));

      await run();

      expect(typst.book().pictures).toEqual(new Map([['/cover', png]]));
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

      const markup = typst.book().text;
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

    describe('a word that may be too wide for its field', () => {
      const keeper = 'Lighthouse keeper';
      const station = 'Lighthousekeepersstation';

      /** What the markup says about the only field of a sheet. */
      async function cellOf(
        label: string,
        displayValue: string,
        span: number,
        columns: 1 | 2
      ): Promise<string | undefined> {
        const renderer = (
          service as unknown as {
            worldbuildingRenderer: WorldbuildingPublishRendererService;
          }
        ).worldbuildingRenderer;
        const field = { key: 'x', label, displayValue, type: 'text', span };
        vi.spyOn(renderer, 'renderItem').mockResolvedValue([
          {
            elementId: 'pc-1',
            title: 'Mara',
            layout: 'card',
            tabs: [
              {
                key: 'work',
                label: 'Work',
                fields: [{ ...field, rawValue: displayValue }],
              },
            ],
          },
        ]);
        const styles = createDefaultPublishStyles();
        styles.page.columns = columns;
        const markup = await compiledMarkup({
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
        });
        return /\[#wb-cell\(.*\)\]/.exec(markup)?.[0];
      }

      it.each([
        ['its value in a quarter of the page', 'Job', keeper, 3, 1],
        ['its label', 'Responsibilities', 'None', 3, 1],
        ['seven letters, as they can be wide ones', 'Job', 'WARDENS', 3, 1],
        ['one that has only a column of the page', 'Job', station, 12, 2],
      ] as const)(
        'is split: %s',
        async (_case, label, value, span, columns) => {
          expect(await cellOf(label, value, span, columns)).toBe(
            `[#wb-cell([${label}], [${value}], split: true)]`
          );
        }
      );

      it.each([
        ['words that are short enough', 'Job', 'Runs the inn', 3, 1],
        ['the same word in half of the page', 'Job', keeper, 6, 1],
        ['a long word with the whole page', 'Job', station, 12, 1],
      ] as const)(
        'is not looked for, which takes time: %s',
        async (_case, label, value, span, columns) => {
          expect(await cellOf(label, value, span, columns)).toBe(
            `[#wb-cell([${label}], [${value}])]`
          );
        }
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

/** A book that takes until somebody stops it. */
function untilStopped(
  _book: TypstBook,
  _format: TypstFormat,
  signal: AbortSignal
): Promise<TypesetBook> {
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  });
}
