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

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  BackmatterType,
  ChapterHeadingStyle,
  ChapterNumbering,
  FrontmatterType,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
  SeparatorStyle,
} from '../../models/publish-plan';
import { LoggerService } from '../core/logger.service';
import { LocalStorageService } from '../local/local-storage.service';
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
          nodeName: 'paragraph',
          children: ['Sample document text content.'],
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

    // Mock IndexedDB for y-indexeddb
    const mockIndexedDB = {
      open: vi.fn().mockImplementation(() => {
        const request = {
          onsuccess: null as ((event: Event) => void) | null,
          onerror: null as ((event: Event) => void) | null,
          onupgradeneeded: null as ((event: Event) => void) | null,
          result: {
            objectStoreNames: { length: 0, contains: () => false },
            close: vi.fn(),
            createObjectStore: vi.fn(),
            transaction: vi.fn().mockReturnValue({
              objectStore: vi.fn().mockReturnValue({
                get: vi.fn().mockImplementation(() => {
                  const getRequest = {
                    onsuccess: null as ((event: Event) => void) | null,
                    onerror: null as ((event: Event) => void) | null,
                    result: null,
                  };
                  setTimeout(() => {
                    if (getRequest.onsuccess) {
                      getRequest.onsuccess({
                        target: { result: null },
                      } as unknown as Event);
                    }
                  }, 0);
                  return getRequest;
                }),
              }),
            }),
          },
        };
        setTimeout(() => {
          if (request.onsuccess) {
            request.onsuccess({} as Event);
          }
        }, 0);
        return request;
      }),
    };
    vi.stubGlobal('indexedDB', mockIndexedDB);

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        PdfGeneratorService,
        { provide: LoggerService, useValue: loggerMock },
        { provide: DocumentService, useValue: documentServiceMock },
        { provide: ProjectStateService, useValue: projectStateMock },
        { provide: LocalStorageService, useValue: localStorageMock },
      ],
    });

    service = TestBed.inject(PdfGeneratorService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('escapeTypst', () => {
    const escape = (text: string): string =>
      (service as unknown as { escapeTypst(t: string): string }).escapeTypst(
        text
      );

    it('escapes comment openers so text cannot comment out markup', () => {
      expect(escape('and/or//later /* x */')).toBe(
        String.raw`and\/or\/\/later \/\* x \*\/`
      );
    });

    it('escapes labels, no-break spaces and line-start markup', () => {
      expect(escape('<label> a~b')).toBe(String.raw`\<label\> a\~b`);
      expect(escape('= Heading\n- item\n  + more')).toBe(
        '\\= Heading\n\\- item\n  \\+ more'
      );
    });
  });

  describe('inline code', () => {
    const marked = (node: unknown): string =>
      (
        service as unknown as {
          extractMarkedTypstText(n: unknown): string;
        }
      ).extractMarkedTypstText(node);

    it('emits code as a raw string so markup escapes do not show', () => {
      expect(marked({ text: 'a/b <x> `y` "z"', marks: ['code'] })).toBe(
        '#raw("a/b <x> `y` \\"z\\"");'
      );
    });

    it('keeps other marks around inline code', () => {
      expect(marked({ text: 'x*y', marks: ['code', 'bold'] })).toBe(
        '*#raw("x*y");*'
      );
    });
  });

  describe('progress$', () => {
    it('should emit initial idle state', () => {
      let progress: PdfProgress | undefined;
      service.progress$.subscribe(p => {
        progress = p;
      });

      expect(progress).toBeDefined();
      expect(progress!.phase).toBe(PdfPhase.Idle);
      expect(progress!.message).toBe('Ready');
    });
  });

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

    it('should emit complete event', async () => {
      let completedResult: PdfResult | undefined;
      service.complete$.subscribe(r => {
        completedResult = r;
      });

      await service.generatePdf(mockPlan);

      expect(completedResult).toBeDefined();
      expect(completedResult!.success).toBe(true);
    });

    it('should handle cancellation during generation', async () => {
      // Start generation
      const generatePromise = service.generatePdf(mockPlan);

      // Cancel immediately
      service.cancel();

      const result = await generatePromise;

      // May or may not be cancelled depending on timing
      expect(result).toBeDefined();
    });

    it('should load cover image when includeCover is true', async () => {
      const planWithCover = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      await service.generatePdf(planWithCover);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'cover-1'
      );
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
    async function markupWith(
      style: ChapterHeadingStyle | undefined,
      content: unknown[]
    ): Promise<string> {
      documentServiceMock.getDocumentContent.mockResolvedValue(content);
      const result = await service.generatePdf({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Roman,
          chapterHeadingStyle: style,
        },
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      });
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
      return logged!;
    }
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

  describe('table rendering', () => {
    /** Run a plan through the generator and return the Typst markup it produced. */
    async function markupFor(content: unknown[]): Promise<string> {
      documentServiceMock.getDocumentContent.mockResolvedValue(content);

      const planWithElement: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const result = await service.generatePdf(planWithElement);
      expect(result.success).toBe(true);

      // Read the markup from the per-test logger rather than the $typst.pdf
      // mock: with isolate:false the service module can hold a $typst object
      // from an earlier spec file, so the mock patched here may never be called.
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

    it('typesets quotes and dashes in the markup', async () => {
      const markup = await markupFor([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '"It\'s" -- ok' }],
        },
      ]);
      expect(markup).toContain('\u201CIt\u2019s\u201D \u2014 ok');
    });

    const cell = (text: string, type = 'table_cell', attrs = {}) => ({
      type,
      attrs: { colspan: 1, ...attrs },
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });

    it('should emit a Typst table with the right column count', async () => {
      const markup = await markupFor([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                cell('Name', 'table_header'),
                cell('Age', 'table_header'),
              ],
            },
            {
              type: 'table_row',
              content: [cell('Alice'), cell('30')],
            },
          ],
        },
      ]);

      expect(markup).toContain('#table(');
      expect(markup).toContain('columns: 2');
      expect(markup).toContain('Alice');
    });

    it('should wrap header cells in strong', async () => {
      const markup = await markupFor([
        {
          type: 'table',
          content: [
            { type: 'table_row', content: [cell('Name', 'table_header')] },
          ],
        },
      ]);

      expect(markup).toContain('[#strong[Name]]');
    });

    it('should express a merged cell as table.cell(colspan:)', async () => {
      const markup = await markupFor([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [cell('Wide', 'table_cell', { colspan: 2 })],
            },
            { type: 'table_row', content: [cell('a'), cell('b')] },
          ],
        },
      ]);

      expect(markup).toContain('table.cell(colspan: 2)[Wide]');
      expect(markup).toContain('columns: 2');
    });

    it('should pad a short row so the next row starts in column one', async () => {
      const markup = await markupFor([
        {
          type: 'table',
          content: [
            { type: 'table_row', content: [cell('a'), cell('b')] },
            { type: 'table_row', content: [cell('c')] },
          ],
        },
      ]);

      // The short row gains one empty cell to fill the second column.
      expect(markup).toContain('columns: 2');
      expect(markup).toContain('[c],\n  []');
    });

    it('should clamp an absurd colspan rather than emitting it verbatim', async () => {
      const markup = await markupFor([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [cell('x', 'table_cell', { colspan: 10_000 })],
            },
          ],
        },
      ]);

      expect(markup).toContain('table.cell(colspan: 64)');
      expect(markup).not.toContain('colspan: 10000');
    });

    it('should emit nothing for a table with no rows', async () => {
      const markup = await markupFor([{ type: 'table', content: [] }]);
      expect(markup).not.toContain('#table(');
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

  describe('frontmatter items', () => {
    it('should process title page frontmatter', async () => {
      const planWithFrontmatter: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
          ...mockPlan.items,
        ],
      };

      const result = await service.generatePdf(planWithFrontmatter);

      expect(result.success).toBe(true);
    });
  });

  describe('page columns', () => {
    async function markupFor(columns: 1 | 2 | undefined): Promise<string> {
      const styles = createDefaultPublishStyles();
      if (columns === undefined) delete styles.page.columns;
      else styles.page.columns = columns;
      const result = await service.generatePdf({
        ...mockPlan,
        styles,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
          {
            id: 'fm-2',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Copyright,
          },
          {
            id: 'toc-1',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: true,
          },
          ...mockPlan.items,
        ],
      });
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
      return logged!;
    }

    it('sets two page columns but keeps title, copyright and contents full width', async () => {
      const markup = await markupFor(2);
      expect(markup).toMatch(/numbering: [^\n]*,\n {2}columns: 2,\n\)/);
      expect(markup).toContain('#set columns(gutter: 0.25in)');
      // Title page, copyright page and contents each open a one-column page.
      expect(markup.match(/#page\(columns: 1\)\[/g)).toHaveLength(3);
      expect(markup).toMatch(
        /#page\(columns: 1\)\[\n#align\(center \+ horizon\)/
      );
      expect(markup).toMatch(
        /#page\(columns: 1\)\[\n#heading\(outlined: false\)\[Table of Contents\]\n\n#outline\(title: none, indent: auto, depth: 2\)\n\n\]/
      );
    });

    it.each([1, undefined] as const)(
      'emits no column markup when columns is %s',
      async columns => {
        const markup = await markupFor(columns);
        expect(markup).not.toContain('columns: 2');
        expect(markup).not.toContain('#page(columns: 1)');
        expect(markup).not.toContain('#set columns(');
        expect(markup).toContain('#pagebreak(weak: true)');
      }
    );
  });

  describe('separator items', () => {
    it('should process separator items', async () => {
      const planWithSeparator: PublishPlan = {
        ...mockPlan,
        items: [
          ...mockPlan.items,
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.SceneBreak,
          },
        ],
      };

      const result = await service.generatePdf(planWithSeparator);

      expect(result.success).toBe(true);
    });
  });

  describe('chapter numbering', () => {
    it('should handle numeric chapter numbering', async () => {
      const planWithNumbering = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Numeric,
        },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithNumbering);

      expect(result.success).toBe(true);
    });

    it('should handle Roman numeral chapter numbering', async () => {
      const planWithNumbering = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Roman,
        },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithNumbering);

      expect(result.success).toBe(true);
    });

    it('should handle written chapter numbering', async () => {
      const planWithNumbering = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Written,
        },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithNumbering);

      expect(result.success).toBe(true);
    });
  });

  describe('ProseMirror conversion', () => {
    it('should convert heading nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ text: 'My Heading' }],
        },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert blockquote nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'blockquote',
          content: [
            { type: 'paragraph', content: [{ text: 'A famous quote' }] },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert bullet_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'bullet_list',
          content: [{ type: 'list_item', content: [{ text: 'Item' }] }],
        },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert ordered_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'ordered_list',
          content: [{ type: 'list_item', content: [{ text: 'First' }] }],
        },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert code_block nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'code_block', content: [{ text: 'const x = 1;' }] },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert hard_break nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'hard_break' },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should convert horizontal_rule nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'horizontal_rule' },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should handle nodeName property (alternative to type)', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { nodeName: 'paragraph', children: [{ text: 'Text using nodeName' }] },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should handle object as top-level data', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ text: 'Single object' }] }],
      });

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should handle array of string nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        'Plain text node',
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it.each<{ label: string; text: string; mark: string }>([
      { label: 'bold', text: 'Bold text', mark: 'bold' },
      { label: 'italic', text: 'Italic text', mark: 'italic' },
      { label: 'code', text: 'inline code', mark: 'code' },
      { label: 'strikethrough', text: 'deleted text', mark: 'strike' },
    ])('should handle $label marks', async ({ text, mark }) => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ text, marks: [{ type: mark }] }],
        },
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should handle nested array nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        [{ type: 'paragraph', content: [{ text: 'Nested' }] }],
      ]);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });
  });

  describe('document content handling', () => {
    it('should handle null document content', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue(null);

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
    });

    it('should handle document content retrieval failure', async () => {
      documentServiceMock.getDocumentContent.mockRejectedValue(
        new Error('Content error')
      );

      const result = await service.generatePdf(mockPlan);

      expect(result.success).toBe(true);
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

      const result = await service.generatePdf(planWithMissingElement);

      expect(result.success).toBe(true);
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

      const result = await service.generatePdf(planWithTitleOverride);

      expect(result.success).toBe(true);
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

      const result = await service.generatePdf(planWithFolder);

      expect(result.success).toBe(true);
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
    it('should process copyright frontmatter', async () => {
      const planWithCopyright: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Copyright,
          },
          ...mockPlan.items,
        ],
      };

      const result = await service.generatePdf(planWithCopyright);

      expect(result.success).toBe(true);
    });

    it('should process dedication frontmatter', async () => {
      const planWithDedication: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Dedication,
            customContent: 'To my readers',
          },
          ...mockPlan.items,
        ],
      };

      const result = await service.generatePdf(planWithDedication);

      expect(result.success).toBe(true);
    });

    it('should process custom frontmatter', async () => {
      const planWithCustom: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Custom,
            customTitle: 'Acknowledgements',
            customContent: 'Thank you all',
          },
          ...mockPlan.items,
        ],
      };

      const result = await service.generatePdf(planWithCustom);

      expect(result.success).toBe(true);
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
    const blank = await service.generatePdf(mockPlan);
    expect(blank.success).toBe(false);
    expect(blank.error).toContain('No fonts could be loaded');

    respond(new Response(new Uint8Array([1])));
    await fetchFont();
    expect((await service.generatePdf(mockPlan)).success).toBe(true);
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

    const markup = (loggerMock.debug.mock.calls as unknown[][])
      .map(args => args[1])
      .find(
        (msg): msg is string =>
          typeof msg === 'string' && msg.startsWith('Compiling Typst markup:')
      );
    expect(markup).toContain('All happy families');
    expect(markup).toContain('Acknowledgments');
    expect(markup).toContain('Thanks, Ann.');
    expect(markup).not.toContain('Glossary');
    expect(result.warnings).toContain(
      '“Glossary” has no text, so it was left out'
    );
  });

  describe('additional separator styles', () => {
    it('should process page break separator', async () => {
      const planWithPageBreak: PublishPlan = {
        ...mockPlan,
        items: [
          ...mockPlan.items,
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.PageBreak,
          },
        ],
      };

      const result = await service.generatePdf(planWithPageBreak);

      expect(result.success).toBe(true);
    });

    it('should process chapter break separator', async () => {
      const planWithChapterBreak: PublishPlan = {
        ...mockPlan,
        items: [
          ...mockPlan.items,
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.ChapterBreak,
          },
        ],
      };

      const result = await service.generatePdf(planWithChapterBreak);

      expect(result.success).toBe(true);
    });
  });

  describe('metadata fields', () => {
    it('should include subtitle when available', async () => {
      const planWithSubtitle = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          subtitle: 'A Great Adventure',
        },
      };

      const result = await service.generatePdf(planWithSubtitle);

      expect(result.success).toBe(true);
    });

    it('should include description when available', async () => {
      const planWithDescription = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          description: 'An exciting story',
        },
      };

      const result = await service.generatePdf(planWithDescription);

      expect(result.success).toBe(true);
    });

    it('should include publisher and ISBN', async () => {
      const planWithPublisher = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          publisher: 'Test Publisher',
          isbn: '978-1234567890',
        },
      };

      const result = await service.generatePdf(planWithPublisher);

      expect(result.success).toBe(true);
    });
  });

  describe('cover image with blob', () => {
    it('should include cover when blob is available', async () => {
      const mockCoverBlob = new Blob(['fake image'], { type: 'image/png' });
      localStorageMock.getMedia.mockResolvedValue(mockCoverBlob);

      const planWithCover = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generatePdf(planWithCover);

      expect(result.success).toBe(true);
    });

    it('refers to the cover by an absolute path', async () => {
      // typst.ts compiles from a file in /tmp, so a relative "cover.jpg"
      // resolves to /tmp/cover.jpg and never finds the mapped image.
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
      expect(markup).toContain('#image("/cover.jpg", width: 60%)');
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
        '#page(margin: 0pt, columns: 1, header: none, footer: none)[#image("/cover.jpg", width: 100%, height: 100%, fit: "cover")]'
      );
      expect(markup).not.toContain('#image("/cover.jpg", width: 60%)');
    });
  });

  describe('ProseMirror mark and elementRef handling', () => {
    it('should render elementRef with displayText', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementRef',
              attrs: {
                elementId: 'ref-1',
                displayText: 'A Character',
              },
            },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);
      expect(result.success).toBe(true);
    });

    it('should render elementRef without displayText as empty', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementRef',
              attrs: { elementId: 'ref-2' },
            },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);
      expect(result.success).toBe(true);
    });

    it('should apply underline mark as typst function', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Underlined text',
              marks: [{ type: 'underline' }],
            },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);
      expect(result.success).toBe(true);
    });

    it('should apply multiple marks in sequence', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Multi-mark text',
              marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'code' }],
            },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);
      expect(result.success).toBe(true);
    });

    it('should skip unknown mark types', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Unknown mark text',
              marks: [{ type: 'custom-mark' }],
            },
          ],
        },
      ]);

      const result = await service.generatePdf(mockPlan);
      expect(result.success).toBe(true);
    });
  });

  describe('images', () => {
    /** Generate a PDF for the plan and return the Typst markup it compiled. */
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
        'image("/images/img-1.png", width: 80%, alt: "Map of Saltmere")'
      );
      expect(markup).toContain('#block(breakable: false');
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
      expect(markup).not.toContain('image("images/');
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
