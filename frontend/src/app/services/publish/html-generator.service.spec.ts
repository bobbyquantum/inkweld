import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
import { CoverSourceService } from '@services/project/cover-source.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../testing/cover-source.mock';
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
import {
  escapeStyleElementText,
  HtmlGeneratorService,
  HtmlPhase,
  type HtmlProgress,
  safeWorldbuildingLayout,
  sanitizeCssColor,
} from './html-generator.service';
import { WorldbuildingPublishRendererService } from './worldbuilding-publish-renderer.service';

describe('HtmlGeneratorService', () => {
  let service: HtmlGeneratorService;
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
    getMedia: ReturnType<
      typeof vi.fn<(key: string, id: string) => Promise<Blob | null>>
    >;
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
      parentId: null,
      order: 0,
      level: 0,
      expandable: false,
      version: 1,
      metadata: {},
    },
  ];

  const mockPlan: PublishPlan = {
    id: 'plan-1',
    name: 'Test Plan',
    format: PublishFormat.HTML,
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
    items: [],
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
      getMedia: vi
        .fn<(key: string, id: string) => Promise<Blob | null>>()
        .mockResolvedValue(null),
    };

    // Mock IndexedDB
    const mockIndexedDB = {
      open: vi.fn().mockImplementation(() => {
        const request = {
          onsuccess: null as ((event: Event) => void) | null,
          onerror: null as ((event: Event) => void) | null,
          result: {
            objectStoreNames: { length: 0, contains: () => false },
            close: vi.fn(),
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
        HtmlGeneratorService,
        { provide: LoggerService, useValue: loggerMock },
        { provide: DocumentService, useValue: documentServiceMock },
        { provide: ProjectStateService, useValue: projectStateMock },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        { provide: LocalStorageService, useValue: localStorageMock },
      ],
    });

    service = TestBed.inject(HtmlGeneratorService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('progress$', () => {
    it('should emit initial idle state', () => {
      let progress: HtmlProgress | undefined;
      service.progress$.subscribe(p => (progress = p));

      expect(progress).toBeDefined();
      expect(progress!.phase).toBe(HtmlPhase.Idle);
      expect(progress!.overallProgress).toBe(0);
    });
  });

  describe('complete$', () => {
    it('should be an observable', () => {
      expect(service.complete$).toBeDefined();
      expect(typeof service.complete$.subscribe).toBe('function');
    });
  });

  describe('generateHtml', () => {
    it('escapes the plan language in the html element', async () => {
      const plan: PublishPlan = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          language: 'en"><script>alert(1)</script><x a="',
        },
      };
      const result = await service.generateHtml(plan);
      const text = await result.file!.text();
      expect(text).not.toContain('<script>alert(1)');
      expect(text).toContain('<html lang="en&quot;&gt;');
    });

    it('should generate HTML with empty plan', async () => {
      const result = await service.generateHtml(mockPlan);

      expect(result).toBeDefined();
      expect(result.success).toBe(true);
      expect(result.warnings).toBeDefined();
    });

    it('should generate filename from title', async () => {
      const result = await service.generateHtml(mockPlan);

      expect(result.filename).toContain('test-book');
      expect(result.filename).toContain('.html');
    });

    it('should include stats in result', async () => {
      const result = await service.generateHtml(mockPlan);

      expect(result.stats).toBeDefined();
      expect(result.stats!.wordCount).toBeGreaterThanOrEqual(0);
      expect(result.stats!.generationTimeMs).toBeGreaterThanOrEqual(0);
    });

    it('should return blob file', async () => {
      const result = await service.generateHtml(mockPlan);

      expect(result.file).toBeInstanceOf(Blob);
      expect(result.file!.type).toContain('text/html');
    });

    it('should handle plan with frontmatter', async () => {
      const planWithFrontmatter: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'front-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
        ],
      };

      const result = await service.generateHtml(planWithFrontmatter);

      expect(result.success).toBe(true);
    });

    it('should handle plan with separator', async () => {
      const planWithSeparator: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.PageBreak,
          },
        ],
      };

      const result = await service.generateHtml(planWithSeparator);

      expect(result.success).toBe(true);
    });

    it('should handle errors gracefully', async () => {
      projectStateMock.elements = (() => {
        throw new Error('Test error');
      }) as unknown as ReturnType<typeof signal<Element[]>>;

      const result = await service.generateHtml(mockPlan);

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should process element with document content', async () => {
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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      expect(result.stats!.documentCount).toBe(1);
    });

    it('should handle Table of Contents item', async () => {
      const planWithToc: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'toc-1',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
        ],
      };

      const result = await service.generateHtml(planWithToc);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Contents');
    });

    it('should list the worldbuilding entries of a folder in the contents', async () => {
      const base = {
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };
      projectStateMock.elements = signal<Element[]>([
        { ...base, id: 'f', name: 'Cast', type: ElementType.Folder },
        {
          ...base,
          id: 'wb-1',
          name: 'Aria Voss',
          type: ElementType.Worldbuilding,
          parentId: 'f',
          order: 1,
          level: 1,
        },
      ]);
      vi.spyOn(
        TestBed.inject(WorldbuildingPublishRendererService),
        'renderItem'
      ).mockResolvedValue([
        { elementId: 'wb-1', title: 'Aria Voss', layout: 'card', tabs: [] },
      ] as never);

      const result = await service.generateHtml({
        ...mockPlan,
        items: [
          {
            id: 'toc-1',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'f',
            includeChildren: true,
            isChapter: false,
          },
        ],
      });
      const text = await result.file!.text();

      const anchor = /<a href="#([^"]+)">Aria Voss<\/a>/.exec(text)?.[1];
      expect(anchor).toBeTruthy();
      expect(text).toContain(`id="${anchor}"`);
    });

    it('should handle chapter break separator', async () => {
      const planWithChapterBreak: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.ChapterBreak,
          },
        ],
      };

      const result = await service.generateHtml(planWithChapterBreak);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('chapter-break');
    });

    it('should handle scene break separator', async () => {
      const planWithSceneBreak: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'sep-1',
            type: PublishPlanItemType.Separator,
            style: SeparatorStyle.SceneBreak,
          },
        ],
      };

      const result = await service.generateHtml(planWithSceneBreak);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('scene-break');
    });

    it('should handle copyright frontmatter', async () => {
      const planWithCopyright: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Copyright,
          },
        ],
      };

      const result = await service.generateHtml(planWithCopyright);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('copyright');
    });

    it('should handle dedication frontmatter', async () => {
      const planWithDedication: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Dedication,
            customContent: 'To my readers',
          },
        ],
      };

      const result = await service.generateHtml(planWithDedication);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('dedication');
      expect(text).toContain('To my readers');
    });

    it('should handle custom frontmatter', async () => {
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
        ],
      };

      const result = await service.generateHtml(planWithCustom);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Acknowledgements');
      expect(text).toContain('Thank you all');
    });

    it('should format chapters with numeric numbering', async () => {
      const planWithNumbering: PublishPlan = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Numeric,
        },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const result = await service.generateHtml(planWithNumbering);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Chapter 1:');
    });

    describe('page columns', () => {
      const columnsPlan = (columns?: 1 | 2): PublishPlan => {
        const styles = createDefaultPublishStyles();
        if (columns === undefined) delete styles.page.columns;
        else styles.page.columns = columns;
        return {
          ...mockPlan,
          styles,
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
      };

      it('wraps the content in the column container for two columns', async () => {
        const result = await service.generateHtml(columnsPlan(2));
        expect(result.success).toBe(true);
        const text = await result.file!.text();
        expect(text).toContain('<div class="ink-columns">');
        expect(text).toContain('column-count: 2');
        expect(text).toContain('@media (max-width: 700px)');
      });

      it.each([1, undefined] as const)(
        'leaves the output single-column when columns is %s',
        async columns => {
          const result = await service.generateHtml(columnsPlan(columns));
          const text = await result.file!.text();
          expect(text).not.toContain('ink-columns');
          expect(text).not.toContain('column-count');
        }
      );
    });

    describe('chapterHeadingStyle option', () => {
      const planWithStyle = (
        style: ChapterHeadingStyle | undefined,
        extra: Partial<PublishPlan['options']> = {}
      ): PublishPlan => ({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterHeadingStyle: style,
          ...extra,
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
      });
      const html = async (plan: PublishPlan) => {
        const result = await service.generateHtml(plan);
        expect(result.success).toBe(true);
        return result.file!.text();
      };

      it('adds no heading by default', async () => {
        expect(await html(planWithStyle(undefined))).not.toContain(
          'ink-chapter-title">'
        );
      });

      it('adds the document name', async () => {
        expect(
          await html(planWithStyle(ChapterHeadingStyle.DocumentName))
        ).toContain('<h1 class="ink-chapter-title">Chapter 1</h1>');
      });

      it('adds a number in the chosen format', async () => {
        const text = await html(
          planWithStyle(ChapterHeadingStyle.ChapterNumberAndName, {
            chapterNumbering: ChapterNumbering.Roman,
          })
        );
        expect(text).toContain(
          '<h1 class="ink-chapter-title">Chapter I: Chapter 1</h1>'
        );
      });

      it('leaves documents that already open with a heading alone', async () => {
        documentServiceMock.getDocumentContent.mockResolvedValue([
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Own Title' }],
          },
        ]);
        const text = await html(planWithStyle(ChapterHeadingStyle.Number));
        expect(text).toContain('Own Title');
        expect(text).not.toContain('ink-chapter-title">');
      });
    });

    it('should format chapters with Roman numeral numbering', async () => {
      const planWithNumbering: PublishPlan = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Roman,
        },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const result = await service.generateHtml(planWithNumbering);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Chapter I:');
    });

    it('should format chapters with written numbering', async () => {
      const planWithNumbering: PublishPlan = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Written,
        },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const result = await service.generateHtml(planWithNumbering);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Chapter One:');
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

      const result = await service.generateHtml(planWithMissingElement);

      expect(result.success).toBe(true);
    });

    it('should handle document content retrieval failure', async () => {
      documentServiceMock.getDocumentContent.mockRejectedValue(
        new Error('Content error')
      );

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Content unavailable');
    });

    it('should handle null document content', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue(null);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Document is empty');
    });

    it('should include cover when enabled and available', async () => {
      const mockCoverBlob = new Blob(['fake image'], { type: 'image/png' });
      localStorageMock.getMedia.mockResolvedValue(mockCoverBlob);

      const planWithCover: PublishPlan = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
        ],
      };

      const result = await service.generateHtml(planWithCover);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('cover-image');
    });

    it('sets the cover full width on the first page when asked, with no title page needed', async () => {
      localStorageMock.getMedia.mockResolvedValue(
        new Blob(['fake image'], { type: 'image/png' })
      );

      const result = await service.generateHtml({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          includeCover: true,
          coverFullBleed: true,
        },
        styles: createDefaultPublishStyles(),
        items: [],
      });

      const text = await result.file!.text();
      expect(text).toContain('<section class="cover-page">');
      expect(text).toContain('class="cover-image-full"');
    });

    it('should include subtitle when available', async () => {
      const planWithSubtitle: PublishPlan = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          subtitle: 'A Great Adventure',
        },
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.TitlePage,
          },
        ],
      };

      const result = await service.generateHtml(planWithSubtitle);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('A Great Adventure');
    });

    it('should include publisher and ISBN in copyright', async () => {
      const planWithPublisher: PublishPlan = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          publisher: 'Test Publisher',
          isbn: '978-1234567890',
        },
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Copyright,
          },
        ],
      };

      const result = await service.generateHtml(planWithPublisher);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Test Publisher');
      expect(text).toContain('978-1234567890');
    });

    it('should include description meta tag', async () => {
      const planWithDescription: PublishPlan = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          description: 'An exciting story',
        },
      };

      const result = await service.generateHtml(planWithDescription);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('An exciting story');
    });

    it('should handle title override for elements', async () => {
      const planWithTitleOverride: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
            titleOverride: 'Custom Title',
          },
        ],
      };

      const result = await service.generateHtml(planWithTitleOverride);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // titleOverride is reflected in the TOC; the body intentionally
      // contains no auto-emitted heading.
      expect(text).toContain('Custom Title');
    });
  });

  describe('typographic quotes', () => {
    const planFor = (options = {}): PublishPlan => ({
      ...mockPlan,
      options: { ...mockPlan.options, ...options },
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

    beforeEach(() => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '"It\'s here" -- ok' }],
        },
      ]);
    });

    it('curls quotes by default', async () => {
      const result = await service.generateHtml(planFor());
      const text = await result.file!.text();
      expect(text).toContain('\u201CIt\u2019s here\u201D \u2014 ok');
    });

    it('keeps straight quotes when switched off', async () => {
      const result = await service.generateHtml(
        planFor({ typographicQuotes: false })
      );
      const text = await result.file!.text();
      expect(text).not.toContain('\u201C');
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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<h2 class="ink-doc-heading-2" id="my-heading">');
    });

    it('should convert tables, including header cells and column alignment', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                {
                  type: 'table_header',
                  attrs: { colspan: 1 },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Name' }],
                    },
                  ],
                },
                {
                  type: 'table_header',
                  attrs: { colspan: 1, align: 'right' },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Age' }],
                    },
                  ],
                },
              ],
            },
            {
              type: 'table_row',
              content: [
                {
                  type: 'table_cell',
                  attrs: { colspan: 1 },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Alice' }],
                    },
                  ],
                },
                {
                  type: 'table_cell',
                  attrs: { colspan: 1, align: 'center' },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: '30' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<table class="ink-doc-table">');
      expect(text).toContain('<tr class="ink-doc-table-row">');
      expect(text).toContain('<th class="ink-doc-table-header">');
      expect(text).toContain('ink-doc-table-header ink-doc-align-right');
      expect(text).toContain('ink-doc-table-cell ink-doc-align-center');
      expect(text).toContain('Alice');
    });

    it('should not emit an alignment class for an unrecognised align value', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                {
                  type: 'table_cell',
                  // Only left/center/right map to a class; anything else is
                  // ignored so document JSON cannot inject arbitrary CSS.
                  attrs: { colspan: 1, align: 'justify; color: red' },
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'x' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<td class="ink-doc-table-cell">');
      expect(text).not.toContain('color: red');
    });

    it('should convert blockquote nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ text: 'A quote' }] }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<blockquote class="ink-doc-blockquote">');
    });

    it('should convert bullet_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'bullet_list',
          content: [{ type: 'list_item', content: [{ text: 'Item' }] }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<ul class="ink-doc-bullet-list">');
      expect(text).toContain('<li class="ink-doc-list-item">');
    });

    it('should convert ordered_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'ordered_list',
          content: [{ type: 'list_item', content: [{ text: 'First' }] }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<ol class="ink-doc-ordered-list">');
    });

    it('should convert hard_break nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'hard_break' },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<br />');
    });

    it('should convert horizontal_rule nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'horizontal_rule' },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('<hr />');
    });

    it('should handle nodeName property (alternative to type)', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { nodeName: 'paragraph', children: [{ text: 'Text using nodeName' }] },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain(
        '<p class="ink-doc-paragraph">Text using nodeName</p>'
      );
    });

    it('should handle object as top-level data', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ text: 'Single object' }] }],
      });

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });

    it('should handle array of string nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        'Plain text node',
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Plain text node');
    });

    it('should handle nested array nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        [{ type: 'paragraph', content: [{ text: 'Nested' }] }],
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });

    it('should escape HTML special characters', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ text: '<script>alert("xss")</script>' }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('&lt;script&gt;');
      expect(text).not.toContain('<script>');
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
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          {
            id: 'item-1',
            type: PublishPlanItemType.Element,
            elementId: 'folder-1',
            includeChildren: true,
            isChapter: false,
          },
        ],
      };

      const result = await service.generateHtml(planWithFolder);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // Child element name appears in the TOC; document body contains no
      // auto-emitted heading.
      expect(text).toContain('Chapter in folder');
    });
  });

  describe('cover image handling', () => {
    it('should handle cover loading when no project is set', async () => {
      projectStateMock.project = signal(null);

      const planWithCover: PublishPlan = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generateHtml(planWithCover);

      expect(result.success).toBe(true);
      expect(localStorageMock.getMedia).not.toHaveBeenCalled();
    });

    it('should handle cover loading error gracefully', async () => {
      localStorageMock.getMedia.mockRejectedValue(new Error('Storage error'));

      const planWithCover: PublishPlan = {
        ...mockPlan,
        options: { ...mockPlan.options, includeCover: true },
        styles: createDefaultPublishStyles(),
      };

      const result = await service.generateHtml(planWithCover);

      expect(result.success).toBe(true);
      expect(loggerMock.warn).toHaveBeenCalled();
    });
  });

  describe('written number conversion', () => {
    it('should convert numbers 20-59 correctly', async () => {
      const elements: Element[] = [];
      const items: (typeof mockPlan.items)[0][] = [];

      for (let i = 0; i < 25; i++) {
        elements.push({
          id: `doc-${i}`,
          name: `Chapter ${i + 1}`,
          type: ElementType.Item,
          parentId: null,
          order: i,
          level: 0,
          expandable: false,
          version: 1,
          metadata: {},
        });

        items.push({
          id: `item-${i}`,
          type: PublishPlanItemType.Element,
          elementId: `doc-${i}`,
          includeChildren: false,
          isChapter: true,
        });
      }

      projectStateMock.elements = signal(elements);

      const planWithManyChapters: PublishPlan = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Written,
        },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          ...items,
        ],
      };

      const result = await service.generateHtml(planWithManyChapters);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Chapter Twenty-Five:');
    });

    it('should fall back to numeric for numbers >= 60', async () => {
      const elements: Element[] = [];
      const items: (typeof mockPlan.items)[0][] = [];

      for (let i = 0; i < 60; i++) {
        elements.push({
          id: `doc-${i}`,
          name: `Chapter ${i + 1}`,
          type: ElementType.Item,
          parentId: null,
          order: i,
          level: 0,
          expandable: false,
          version: 1,
          metadata: {},
        });

        items.push({
          id: `item-${i}`,
          type: PublishPlanItemType.Element,
          elementId: `doc-${i}`,
          includeChildren: false,
          isChapter: true,
        });
      }

      projectStateMock.elements = signal(elements);

      const planWithManyChapters: PublishPlan = {
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Written,
        },
        styles: createDefaultPublishStyles(),
        items: [
          {
            id: 'toc',
            type: PublishPlanItemType.TableOfContents,
            title: 'Contents',
            depth: 2,
            includePageNumbers: false,
          },
          ...items,
        ],
      };

      const result = await service.generateHtml(planWithManyChapters);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Chapter 60:');
    });
  });

  describe('text formatting marks', () => {
    it.each<{ label: string; text: string; mark: string; expected: string }>([
      {
        label: 'bold',
        text: 'Bold text',
        mark: 'bold',
        expected: '<strong class="ink-mark-bold">Bold text</strong>',
      },
      {
        label: 'italic',
        text: 'Italic text',
        mark: 'italic',
        expected: '<em class="ink-mark-italic">Italic text</em>',
      },
      {
        label: 'code',
        text: 'const x = 1',
        mark: 'code',
        expected: '<code class="ink-mark-code">const x = 1</code>',
      },
      {
        label: 'strikethrough',
        text: 'Deleted',
        mark: 'strike',
        expected: '<s class="ink-mark-strike">Deleted</s>',
      },
    ])('should render $label text', async ({ text, mark, expected }) => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ text, marks: [{ type: mark }] }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const html = await result.file!.text();
      expect(html).toContain(expected);
    });

    it('should render combined marks (bold + italic)', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              text: 'Bold and italic',
              marks: [{ type: 'bold' }, { type: 'italic' }],
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // Note: marks are applied in order: bold wraps first, then italic wraps the result
      expect(text).toContain(
        '<em class="ink-mark-italic"><strong class="ink-mark-bold">Bold and italic</strong></em>'
      );
    });

    it('should handle text with string marks', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ text: 'String mark', marks: ['bold'] }],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain(
        '<strong class="ink-mark-bold">String mark</strong>'
      );
    });
  });

  describe('edge cases', () => {
    it('should handle unknown plan item types', async () => {
      const planWithUnknown: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: 'unknown' as PublishPlanItemType,
          } as unknown as (typeof mockPlan.items)[0],
        ],
      };

      const result = await service.generateHtml(planWithUnknown);

      expect(result.success).toBe(true);
    });

    it('should handle unknown separator styles', async () => {
      const planWithUnknownSeparator: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Separator,
            style: 'unknown' as SeparatorStyle,
          },
        ],
      };

      const result = await service.generateHtml(planWithUnknownSeparator);

      expect(result.success).toBe(true);
    });

    it('should handle unknown frontmatter types', async () => {
      const planWithUnknownFrontmatter: PublishPlan = {
        ...mockPlan,
        items: [
          {
            id: 'item-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: 'unknown' as FrontmatterType,
          },
        ],
      };

      const result = await service.generateHtml(planWithUnknownFrontmatter);

      expect(result.success).toBe(true);
    });

    it('should handle prosemirror data returning empty string', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue('');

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });

    it('should render elementRef nodes with display text', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementRef',
              attrs: { displayText: 'Chapter One', elementId: 'el-1' },
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });

    it('should render elementRef nodes without display text as empty', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementRef',
              attrs: { elementId: 'el-1' },
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });

    it('should render elementRef nodes without attrs', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              type: 'elementRef',
            },
          ],
        },
      ]);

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

      const result = await service.generateHtml(planWithElement);

      expect(result.success).toBe(true);
    });
  });

  describe('rich content rendering', () => {
    const docPlan = (): PublishPlan => ({
      ...mockPlan,
      items: [
        {
          id: 'item-1',
          type: PublishPlanItemType.Element,
          elementId: 'doc-1',
          includeChildren: false,
        },
      ],
    });

    const render = async (content: unknown[]): Promise<string> => {
      documentServiceMock.getDocumentContent.mockResolvedValue(content);
      const result = await service.generateHtml(docPlan());
      expect(result.success).toBe(true);
      return result.file!.text();
    };

    it('should embed media images as data URLs in single-page output', async () => {
      localStorageMock.getMedia.mockImplementation((_key: string, id: string) =>
        Promise.resolve(
          id === 'img-1' ? new Blob(['png'], { type: 'image/png' }) : null
        )
      );
      const text = await render([
        {
          type: 'paragraph',
          content: [
            {
              type: 'image',
              attrs: { src: 'media:img-1', alt: 'A map', width: '320' },
            },
          ],
        },
      ]);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'img-1'
      );
      expect(text).toContain(
        '<img class="ink-doc-image" src="data:image/png;base64,cG5n" alt="A map" width="320" loading="lazy" />'
      );
    });

    it('shrinks a large image to a JPEG before embedding it', async () => {
      // A fake decoder and canvas: the real ones are not in the test DOM.
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn().mockResolvedValue({ width: 3200, height: 1600, close: vi.fn() })
      );
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          constructor(
            readonly width: number,
            readonly height: number
          ) {}
          getContext() {
            return { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
          }
          convertToBlob() {
            return Promise.resolve(new Blob(['jpg'], { type: 'image/jpeg' }));
          }
        }
      );
      const big = new Blob([new Uint8Array(600 * 1024)], { type: 'image/png' });
      localStorageMock.getMedia.mockResolvedValue(big);

      const text = await render([
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: 'media:big', alt: 'Art' } }],
        },
      ]);

      expect(text).toContain('src="data:image/jpeg;base64,anBn" alt="Art"');
    });

    it('shrinks a large data URL image, such as a generated identity image', async () => {
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn().mockResolvedValue({ width: 2048, height: 2048, close: vi.fn() })
      );
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          getContext() {
            return { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
          }
          convertToBlob() {
            return Promise.resolve(new Blob(['jpg'], { type: 'image/jpeg' }));
          }
        }
      );
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          blob: () =>
            Promise.resolve(
              new Blob([new Uint8Array(600 * 1024)], { type: 'image/png' })
            ),
        })
      );
      const dataUrl = 'data:image/png;base64,' + 'A'.repeat(800 * 1024);

      const href = await service.resolveImageHref(dataUrl);

      expect(href).toBe('data:image/jpeg;base64,anBn');
    });

    it('passes a small data URL image through unchanged', async () => {
      const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
      expect(await service.resolveImageHref(dataUrl)).toBe(dataUrl);
    });

    it('should accept media:// references with an extension', async () => {
      localStorageMock.getMedia.mockImplementation((_key: string, id: string) =>
        Promise.resolve(
          id === 'img-elara' ? new Blob(['jpg'], { type: 'image/jpeg' }) : null
        )
      );
      const text = await render([
        {
          type: 'paragraph',
          content: [
            {
              type: 'image',
              attrs: { src: 'media://img-elara.jpg', alt: 'Elara' },
            },
          ],
        },
      ]);

      expect(localStorageMock.getMedia).toHaveBeenCalledWith(
        'testuser/test-project',
        'img-elara'
      );
      expect(text).toContain('src="data:image/jpeg;base64,anBn" alt="Elara"');
    });

    it('should render a placeholder and warn when a media image is missing', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            { type: 'image', attrs: { src: 'media:gone', alt: 'Lost' } },
          ],
        },
      ]);

      const result = await service.generateHtml(docPlan());
      const text = await result.file!.text();

      expect(text).toContain(
        '<span class="ink-doc-image-missing" role="img" aria-label="Image unavailable: Lost">[Image unavailable: Lost]</span>'
      );
      expect(text).not.toContain('<img');
      expect(result.warnings).toContain('Image gone could not be loaded');
    });

    it('should pass through http(s) and data image sources but drop unsafe ones', async () => {
      const text = await render([
        {
          type: 'paragraph',
          content: [
            { type: 'image', attrs: { src: 'https://example.com/a.png' } },
            {
              type: 'image',
              attrs: { src: 'data:image/gif;base64,R0lGOD', alt: 'inline' },
            },
            { type: 'image', attrs: { src: 'javascript:alert(1)', alt: 'x' } },
          ],
        },
      ]);

      expect(text).toContain('src="https://example.com/a.png"');
      expect(text).toContain('src="data:image/gif;base64,R0lGOD"');
      expect(text).not.toContain('javascript:');
      expect(text).toContain('[Image unavailable: x]');
    });

    it('should apply text colour and highlight marks with validated colours only', async () => {
      const text = await render([
        {
          type: 'paragraph',
          content: [
            {
              text: 'red',
              marks: [{ type: 'text_color', attrs: { color: '#ff0000' } }],
            },
            {
              text: 'lit',
              marks: [
                {
                  type: 'text_background_color',
                  attrs: { backgroundColor: 'rgb(255, 255, 0)' },
                },
              ],
            },
            {
              text: 'bad',
              marks: [
                {
                  type: 'text_color',
                  attrs: { color: 'red; background: url(x)' },
                },
              ],
            },
          ],
        },
      ]);

      expect(text).toContain(
        '<span class="ink-mark-color" style="color: #ff0000;">red</span>'
      );
      expect(text).toContain(
        '<span class="ink-mark-highlight" style="background-color: rgb(255, 255, 0);">lit</span>'
      );
      expect(text).toContain('>bad<');
      expect(text).not.toContain('url(x)');
    });

    it('should emit alignment and capped indent classes on blocks', async () => {
      const text = await render([
        {
          type: 'paragraph',
          attrs: { align: 'center', indent: 2 },
          content: [{ text: 'centered' }],
        },
        {
          type: 'heading',
          attrs: { level: 2, align: 'right', indent: 40 },
          content: [{ text: 'Far' }],
        },
        {
          type: 'blockquote',
          attrs: { indent: 1 },
          content: [{ type: 'paragraph', content: [{ text: 'q' }] }],
        },
      ]);

      expect(text).toContain(
        '<p class="ink-doc-paragraph ink-doc-align-center ink-doc-indent-2">'
      );
      expect(text).toContain(
        '<h2 class="ink-doc-heading-2 ink-doc-align-right ink-doc-indent-8" id="far">'
      );
      expect(text).toContain(
        '<blockquote class="ink-doc-blockquote ink-doc-indent-1">'
      );
    });

    it('should honour ordered list start numbers and wrap code blocks in <code>', async () => {
      const text = await render([
        {
          type: 'ordered_list',
          attrs: { order: 4 },
          content: [
            {
              type: 'list_item',
              content: [{ type: 'paragraph', content: [{ text: 'four' }] }],
            },
          ],
        },
        {
          type: 'ordered_list',
          attrs: { order: 1 },
          content: [
            {
              type: 'list_item',
              content: [{ type: 'paragraph', content: [{ text: 'one' }] }],
            },
          ],
        },
        { type: 'code_block', content: [{ text: 'const a = 1 < 2;' }] },
      ]);

      expect(text).toContain('<ol class="ink-doc-ordered-list" start="4">');
      expect(text).toContain('<ol class="ink-doc-ordered-list"><li');
      expect(text).toContain(
        '<pre class="ink-doc-code-block"><code>const a = 1 &lt; 2;</code></pre>'
      );
    });

    it('should give headings unique slug ids', async () => {
      const text = await render([
        { type: 'heading', attrs: { level: 2 }, content: [{ text: 'Setup' }] },
        { type: 'heading', attrs: { level: 3 }, content: [{ text: 'Setup' }] },
        { type: 'heading', attrs: { level: 2 }, content: [] },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ text: 'Café & Crème!' }],
        },
      ]);

      expect(text).toContain('id="setup">Setup</h2>');
      expect(text).toContain('id="setup-2">Setup</h3>');
      expect(text).toContain('id="section"></h2>');
      expect(text).toContain('id="cafe-creme">');
    });

    it('should expose rendered headings and reset them per scope', async () => {
      await render([
        { type: 'heading', attrs: { level: 2 }, content: [{ text: 'One' }] },
        { type: 'heading', attrs: { level: 3 }, content: [{ text: 'Two' }] },
      ]);

      expect(service.takeRenderedHeadings()).toEqual([
        { level: 2, id: 'one', text: 'One' },
        { level: 3, id: 'two', text: 'Two' },
      ]);
      expect(service.takeRenderedHeadings()).toEqual([]);
    });
  });

  describe('back matter', () => {
    const backmatterPlan = (
      contentType: BackmatterType,
      extra: { customTitle?: string; customContent?: string } = {}
    ): PublishPlan => ({
      ...mockPlan,
      items: [
        {
          id: 'bm-1',
          type: PublishPlanItemType.Backmatter,
          contentType,
          ...extra,
        },
      ],
    });

    it('should render an about-the-author section from metadata', async () => {
      const result = await service.generateHtml(
        backmatterPlan(BackmatterType.AboutAuthor)
      );
      const text = await result.file!.text();

      expect(text).toContain(
        '<section class="ink-backmatter ink-backmatter-about-author">'
      );
      expect(text).toContain(
        '<h2 class="ink-backmatter-title">About the Author</h2>'
      );
      expect(text).toContain('<p>Test Author</p>');
    });

    it('should render custom back matter with escaped content', async () => {
      const result = await service.generateHtml(
        backmatterPlan(BackmatterType.Custom, {
          customTitle: 'Notes <1>',
          customContent: 'Thanks & praise',
        })
      );
      const text = await result.file!.text();

      expect(text).toContain(
        '<h2 class="ink-backmatter-title">Notes &lt;1&gt;</h2>'
      );
      expect(text).toContain('<p>Thanks &amp; praise</p>');
    });

    it('should skip an empty glossary with a warning', async () => {
      const result = await service.generateHtml(
        backmatterPlan(BackmatterType.Glossary)
      );
      const text = await result.file!.text();

      expect(text).not.toContain('<section class="ink-backmatter');
      expect(result.warnings).toContain(
        '“Glossary” has no text, so it was left out'
      );
    });
  });

  describe('sanitizeCssColor', () => {
    it('should accept hex, functional, and named colours', () => {
      expect(sanitizeCssColor('#abc')).toBe('#abc');
      expect(sanitizeCssColor('#AABBCCDD')).toBe('#AABBCCDD');
      expect(sanitizeCssColor('rgba(1, 2, 3, 0.5)')).toBe('rgba(1, 2, 3, 0.5)');
      expect(sanitizeCssColor('hsl(120 50% 50%)')).toBe('hsl(120 50% 50%)');
      expect(sanitizeCssColor(' Tomato ')).toBe('tomato');
    });

    it('should reject anything that could carry extra CSS', () => {
      expect(sanitizeCssColor('red; color: blue')).toBeNull();
      expect(sanitizeCssColor('url(evil)')).toBeNull();
      expect(sanitizeCssColor('expression(1)')).toBeNull();
      expect(sanitizeCssColor(42)).toBeNull();
      expect(sanitizeCssColor(null)).toBeNull();
    });
  });
});

describe('untrusted publish plan values', () => {
  it('falls back to the card layout for unknown layouts', () => {
    expect(safeWorldbuildingLayout('compact')).toBe('compact');
    expect(safeWorldbuildingLayout('card" onfocus="x')).toBe('card');
    expect(safeWorldbuildingLayout(undefined)).toBe('card');
  });

  it('keeps CSS from closing the style element', () => {
    const css = escapeStyleElementText('a{color:red}</style><script>');
    expect(css).not.toContain('<');
    expect(css).toBe(String.raw`a{color:red}\3c /style>\3c script>`);
  });
});
