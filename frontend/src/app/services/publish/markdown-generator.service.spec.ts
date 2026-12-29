import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { photoDataUrl, photoFile } from '../../../testing/photo';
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
import { MarkdownGeneratorService } from './markdown-generator.service';
import { WorldbuildingPublishRendererService } from './worldbuilding-publish-renderer.service';

describe('MarkdownGeneratorService', () => {
  let service: MarkdownGeneratorService;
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
    format: PublishFormat.MARKDOWN,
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
        MarkdownGeneratorService,
        { provide: LoggerService, useValue: loggerMock },
        { provide: DocumentService, useValue: documentServiceMock },
        { provide: ProjectStateService, useValue: projectStateMock },
      ],
    });

    service = TestBed.inject(MarkdownGeneratorService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('generateMarkdown', () => {
    it('should generate filename from title', async () => {
      const result = await service.generateMarkdown(mockPlan);

      expect(result.filename).toContain('test-book');
      expect(result.filename).toContain('.md');
    });

    it('should return blob file', async () => {
      const result = await service.generateMarkdown(mockPlan);

      expect(result.file).toBeInstanceOf(Blob);
      expect(result.file!.type).toContain('text/markdown');
    });

    it.each([
      [
        SeparatorStyle.PageBreak,
        '<div style="page-break-after: always;"></div>',
      ],
      [SeparatorStyle.ChapterBreak, '---'],
      [SeparatorStyle.SceneBreak, '* * *'],
    ])('should render a %s separator', async (style, expected) => {
      const empty = await service.generateMarkdown(mockPlan);
      const result = await service.generateMarkdown({
        ...mockPlan,
        items: [{ id: 'sep-1', type: PublishPlanItemType.Separator, style }],
      });

      expect(result.success).toBe(true);
      // The YAML header is fenced with "---" too, so look only at the body.
      const header = (await empty.file!.text()).trim();
      const text = await result.file!.text();
      expect(text.startsWith(header)).toBe(true);
      expect(text.slice(header.length)).toContain(expected);
    });

    it('should handle errors gracefully', async () => {
      projectStateMock.elements = (() => {
        throw new Error('Test error');
      }) as unknown as ReturnType<typeof signal<Element[]>>;

      const result = await service.generateMarkdown(mockPlan);

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('stops within a folder when cancelled', async () => {
      projectStateMock.elements.set([
        {
          ...mockElements[0],
          id: 'folder',
          type: ElementType.Folder,
          expandable: true,
        },
        { ...mockElements[0], id: 'a', parentId: 'folder', level: 1 },
        { ...mockElements[0], id: 'b', parentId: 'folder', level: 1 },
      ]);
      documentServiceMock.getDocumentContent.mockImplementationOnce(() => {
        service.cancel();
        return [];
      });

      const result = await service.generateMarkdown({
        ...mockPlan,
        items: [
          {
            id: '1',
            type: PublishPlanItemType.Element,
            elementId: 'folder',
            includeChildren: true,
            isChapter: false,
          },
        ],
      });

      expect(result.success).toBe(false);
      expect(documentServiceMock.getDocumentContent).toHaveBeenCalledOnce();
    });

    it('stops before the next chapter when cancelled, and works again after', async () => {
      const chapter = (id: string) => ({
        id,
        type: PublishPlanItemType.Element as const,
        elementId: 'doc-1',
        includeChildren: false,
        isChapter: true,
      });
      const plan = { ...mockPlan, items: [chapter('1'), chapter('2')] };
      documentServiceMock.getDocumentContent.mockImplementationOnce(() => {
        service.cancel();
        return [];
      });

      const cancelled = await service.generateMarkdown(plan);
      expect(cancelled.success).toBe(false);
      expect(cancelled.file).toBeUndefined();
      expect(documentServiceMock.getDocumentContent).toHaveBeenCalledOnce();

      expect((await service.generateMarkdown(plan)).success).toBe(true);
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(result.stats!.documentCount).toBe(1);
    });

    it('sets curly quotes in documents only when asked to', async () => {
      const mocked = vi.mocked(TestBed.inject(DocumentService));
      mocked.getDocumentContent.mockResolvedValue({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '"Hi"' }] },
        ],
      });
      const textWith = async (typographicQuotes?: boolean) => {
        const result = await service.generateMarkdown({
          ...mockPlan,
          options: { ...mockPlan.options, typographicQuotes },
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
        return result.file!.text();
      };

      expect(await textWith()).toContain('"Hi"');
      expect(await textWith(true)).toContain('“Hi”');
    });

    it('should omit the Table of Contents item when includeToc is off', async () => {
      const plan: PublishPlan = {
        ...mockPlan,
        options: { ...mockPlan.options, includeToc: false },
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

      const result = await service.generateMarkdown(plan);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).not.toContain('Table of Contents');
    });

    it('should generate real TOC with element links', async () => {
      const planWithTocAndElement: PublishPlan = {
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
            elementId: 'doc-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      };

      const result = await service.generateMarkdown(planWithTocAndElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('## Table of Contents');
      // The element item 'Chapter 1' should appear as a TOC link
      expect(text).toContain('[Chapter 1]');
    });

    it('should render folder elements as bold section headers in TOC', async () => {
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

      projectStateMock.elements = signal([folderElement]);

      const planWithFolderToc: PublishPlan = {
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
            elementId: 'folder-1',
            includeChildren: true,
            isChapter: false,
          },
        ],
      };

      const result = await service.generateMarkdown(planWithFolderToc);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('## Table of Contents');
      // Folder entries should show as bold section headers, not links
      expect(text).toContain('**Part One**');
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

      const result = await service.generateMarkdown({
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

      expect(text).toContain('  - [Aria Voss](#aria-voss)');
      expect(text).toContain('### Aria Voss');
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

      const result = await service.generateMarkdown(planWithCopyright);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Copyright');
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

      const result = await service.generateMarkdown(planWithCustom);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Acknowledgements');
      expect(text).toContain('Thank you all');
    });

    it('prints typed front and back matter and leaves empty pages out', async () => {
      const result = await service.generateMarkdown({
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

      const text = await result.file!.text();
      expect(text).toContain('All happy families');
      expect(text).toMatch(/# Acknowledgments\n+Thanks, Ann\./);
      expect(text).not.toContain('Glossary');
      expect(result.warnings).toContain(
        '“Glossary” has no text, so it was left out'
      );
    });

    it('prints typed text as it was typed, whatever it looks like', async () => {
      const result = await service.generateMarkdown({
        ...mockPlan,
        items: [
          {
            id: 'fm-1',
            type: PublishPlanItemType.Frontmatter,
            contentType: FrontmatterType.Custom,
            customTitle: 'A <b>note</b>',
            customContent: '# 1 *fan*\n- to [you]\n\n1. <script>\nsnake_case',
          },
        ],
      });

      const text = await result.file!.text();
      expect(text).toContain(String.raw`## A \<b>note\</b>`);
      expect(text).toContain(
        [
          String.raw`\# 1 \*fan\*  `,
          String.raw`\- to \[you\]`,
          '',
          String.raw`1\. \<script>  `,
          String.raw`snake\_case`,
        ].join('\n')
      );
    });

    it.each([
      [ChapterNumbering.Numeric, 'Chapter 1:'],
      [ChapterNumbering.Roman, 'Chapter I:'],
      [ChapterNumbering.Written, 'Chapter One:'],
    ])('should format chapters with %s numbering', async (style, expected) => {
      const result = await service.generateMarkdown({
        ...mockPlan,
        options: { ...mockPlan.options, chapterNumbering: style },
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
      });

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain(expected);
    });

    describe('chapterHeadingStyle option', () => {
      const planWithStyle = (
        style: ChapterHeadingStyle | undefined,
        numbering = ChapterNumbering.None
      ): PublishPlan => ({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: numbering,
          chapterHeadingStyle: style,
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
      const md = async (plan: PublishPlan) => {
        const result = await service.generateMarkdown(plan);
        expect(result.success).toBe(true);
        return result.file!.text();
      };

      it('adds no heading by default', async () => {
        expect(await md(planWithStyle(undefined))).not.toMatch(
          /^# Chapter 1$/m
        );
      });

      it('adds the document name as a # heading', async () => {
        expect(
          await md(planWithStyle(ChapterHeadingStyle.DocumentName))
        ).toMatch(/^# Chapter 1$/m);
      });

      it('adds a number in the chosen format', async () => {
        expect(
          await md(
            planWithStyle(
              ChapterHeadingStyle.ChapterNumber,
              ChapterNumbering.Roman
            )
          )
        ).toMatch(/^# Chapter I$/m);
      });

      it('leaves documents that already open with a heading alone', async () => {
        documentServiceMock.getDocumentContent.mockResolvedValue([
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Own Title' }],
          },
        ]);
        const text = await md(planWithStyle(ChapterHeadingStyle.Number));
        expect(text).toContain('Own Title');
        expect(text).not.toMatch(/^# 1$/m);
      });
    });

    it('should include metadata keywords in frontmatter', async () => {
      const planWithKeywords: PublishPlan = {
        ...mockPlan,
        metadata: {
          ...mockPlan.metadata,
          keywords: ['fantasy', 'adventure'],
        },
      };

      const result = await service.generateMarkdown(planWithKeywords);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('keywords:');
      expect(text).toContain('fantasy');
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

      const result = await service.generateMarkdown(planWithMissingElement);

      expect(result.success).toBe(true);
      const empty = await service.generateMarkdown(mockPlan);
      expect((await result.file!.text()).trim()).toBe(
        (await empty.file!.text()).trim()
      );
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Content unavailable');
    });

    it('publishes the story blocks of a visual novel chapter as prose', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'choice',
          attrs: { target: 'foundry', when: 'charm >= 3' },
          content: [{ type: 'text', text: 'Where is it' }],
        },
        {
          type: 'passage',
          attrs: { id: 'foundry' },
          content: [{ type: 'text', text: 'The works' }],
        },
        { type: 'story_step', attrs: { kind: 'jump', target: '@choices' } },
      ]);

      const result = await service.generateMarkdown({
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
      });

      const text = await result.file!.text();
      expect(text).toMatch(/[-*] Where is it/);
      expect(text).toContain('### The works');
      expect(text).not.toMatch(/charm|@choices|story_step/);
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Document is empty');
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

      const result = await service.generateMarkdown(planWithTitleOverride);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // titleOverride is reflected in the TOC; the body intentionally
      // contains no auto-emitted heading.
      expect(text).toContain('Custom Title');
    });
  });

  describe('ProseMirror conversion', () => {
    it('should convert heading nodes with levels', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ text: 'H1 Heading' }],
        },
        {
          type: 'heading',
          attrs: { level: 3 },
          content: [{ text: 'H3 Heading' }],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('# H1 Heading');
      expect(text).toContain('### H3 Heading');
    });

    it('should convert tables to GFM, preserving header and alignment', async () => {
      const cell = (text: string, align?: string) => ({
        type: 'table_cell',
        attrs: align ? { align, colspan: 1 } : { colspan: 1 },
        content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
      });
      const header = (text: string, align?: string) => ({
        ...cell(text, align),
        type: 'table_header',
      });

      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [header('Name'), header('Age', 'right')],
            },
            {
              type: 'table_row',
              content: [cell('Alice'), cell('30', 'right')],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('| Name | Age |');
      expect(text).toContain('| --- | ---: |');
      expect(text).toContain('| Alice | 30 |');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('> A famous quote');
    });

    it('should convert bullet_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'bullet_list',
          content: [
            { type: 'list_item', content: [{ text: 'Item one' }] },
            { type: 'list_item', content: [{ text: 'Item two' }] },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('- Item one');
      expect(text).toContain('- Item two');
    });

    it('should convert ordered_list nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'ordered_list',
          content: [
            { type: 'list_item', content: [{ text: 'First' }] },
            { type: 'list_item', content: [{ text: 'Second' }] },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('1. First');
      expect(text).toContain('2. Second');
    });

    it('should convert code_block nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        { type: 'code_block', content: [{ text: 'const x = 1;' }] },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('```');
      expect(text).toContain('const x = 1;');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toMatch(/^---\n[\s\S]*\n---\n[\s\S]*\n---/);
    });

    it('should convert hard_break nodes', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            { text: 'Line one' },
            { type: 'hard_break' },
            { text: 'Line two' },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toMatch(/Line one.*\nLine two/);
    });

    it.each<{ label: string; text: string; mark: string; expected: string }>([
      {
        label: 'bold marks',
        text: 'Bold text',
        mark: 'bold',
        expected: '**Bold text**',
      },
      {
        label: 'italic marks',
        text: 'Italic text',
        mark: 'italic',
        expected: '*Italic text*',
      },
      {
        label: 'code marks',
        text: 'inline code',
        mark: 'code',
        expected: '`inline code`',
      },
      {
        label: 'strikethrough marks',
        text: 'deleted text',
        mark: 'strike',
        expected: '~~deleted text~~',
      },
      {
        label: 'strong marks (alias for bold)',
        text: 'Strong text',
        mark: 'strong',
        expected: '**Strong text**',
      },
      {
        label: 'em marks (alias for italic)',
        text: 'Emphasized text',
        mark: 'em',
        expected: '*Emphasized text*',
      },
      {
        label: 'underline marks as HTML',
        text: 'underlined',
        mark: 'u',
        expected: '<u>underlined</u>',
      },
      {
        label: 'superscript marks as HTML',
        text: '2',
        mark: 'sup',
        expected: '<sup>2</sup>',
      },
      {
        label: 'subscript marks as HTML',
        text: '2',
        mark: 'sub',
        expected: '<sub>2</sub>',
      },
    ])('should handle $label', async ({ text, mark, expected }) => {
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const md = await result.file!.text();
      expect(md).toContain(expected);
    });

    it('should handle link marks with href', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              text: 'Visit us',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('[Visit us](https://example.com)');
    });

    it('should handle link marks with href and title', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              text: 'Hover me',
              marks: [
                {
                  type: 'link',
                  attrs: { href: 'https://example.com', title: 'Example' },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('[Hover me](https://example.com "Example")');
    });

    it('should render image nodes as Markdown image syntax', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'image',
          attrs: { src: 'https://example.com/photo.jpg', alt: 'A sunset' },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('![A sunset](https://example.com/photo.jpg)');
    });

    describe('project images', () => {
      const plan: PublishPlan = {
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

      it('leaves out what a camera wrote in a photo', async () => {
        const photo = { orientation: 1, after: 'film' };
        vi.spyOn(
          TestBed.inject(LocalStorageService),
          'getMedia'
        ).mockResolvedValue(photoFile('IMG_1.JPG', photo));
        documentServiceMock.getDocumentContent.mockResolvedValue([
          { type: 'image', attrs: { src: 'media:img-1', alt: 'Stored' } },
          { type: 'image', attrs: { src: photoDataUrl(photo), alt: 'Pasted' } },
        ]);

        const result = await service.generateMarkdown(plan);
        const text = await result.file!.text();
        expect(text).toContain(`![Stored](${photoDataUrl()})`);
        expect(text).toContain(`![Pasted](${photoDataUrl()})`);
      });

      it('inlines a media: document image as a data URL', async () => {
        const getMedia = vi
          .spyOn(TestBed.inject(LocalStorageService), 'getMedia')
          .mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
        documentServiceMock.getDocumentContent.mockResolvedValue([
          { type: 'image', attrs: { src: 'media:img-map', alt: 'Map' } },
          { type: 'image', attrs: { src: 'media:img-map', alt: 'Again' } },
        ]);

        const result = await service.generateMarkdown(plan);

        expect(result.success).toBe(true);
        const text = await result.file!.text();
        expect(text).not.toContain('media:');
        expect(text).toContain('![Map](data:image/png;base64,cG5n)');
        expect(text).toContain('![Again](data:image/png;base64,cG5n)');
        // One load per image, however often it is used.
        expect(getMedia).toHaveBeenCalledTimes(1);
        expect(getMedia).toHaveBeenCalledWith(
          'testuser/test-project',
          'img-map'
        );
        expect(result.warnings).toEqual([]);
      });

      it('drops a media: image that cannot be loaded and warns', async () => {
        vi.spyOn(
          TestBed.inject(LocalStorageService),
          'getMedia'
        ).mockResolvedValue(null);
        documentServiceMock.getDocumentContent.mockResolvedValue([
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Before ' },
              { type: 'image', attrs: { src: 'media:gone', alt: 'Gone' } },
            ],
          },
        ]);

        const result = await service.generateMarkdown(plan);

        expect(result.success).toBe(true);
        const text = await result.file!.text();
        expect(text).toContain('Before');
        expect(text).not.toContain('media:');
        expect(text).not.toContain('![Gone]');
        expect(result.warnings).toEqual(['Image gone could not be loaded']);
      });
    });

    it('should render image nodes with title', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'image',
          attrs: {
            src: 'https://example.com/photo.jpg',
            alt: 'A sunset',
            title: 'Caption',
          },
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain(
        '![A sunset](https://example.com/photo.jpg "Caption")'
      );
    });

    it('should handle nested list with sub-items', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'bullet_list',
          content: [
            {
              type: 'list_item',
              content: [
                { type: 'paragraph', content: [{ text: 'Parent item' }] },
                {
                  type: 'bullet_list',
                  content: [
                    {
                      type: 'list_item',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ text: 'Child item' }],
                        },
                      ],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('- Parent item');
      expect(text).toContain('  - Child item');
    });

    it('should handle string marks in marks array', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ text: 'Mixed format', marks: ['bold', 'italic'] }],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain('***Mixed format***');
    });

    it('should handle ngx-editor mark format with type as object', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              text: 'Bold text',
              marks: [{ type: { name: 'bold' } }],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('**Bold text**');
    });

    it('should ignore marks with non-string non-object type', async () => {
      documentServiceMock.getDocumentContent.mockResolvedValue([
        {
          type: 'paragraph',
          content: [
            {
              text: 'Plain text',
              marks: [{ type: 42 }],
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // Mark type is invalid, so text should be plain (no markdown wrapping)
      expect(text).toContain('Plain text');
      expect(text).not.toContain('**');
      expect(text).not.toContain('*Plain text*');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      expect(text).toContain('Text using nodeName');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain('Single object');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain('Plain text node');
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

      const result = await service.generateMarkdown(planWithElement);

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain('Nested');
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

      const result = await service.generateMarkdown(planWithFolder);

      expect(result.success).toBe(true);
      const text = await result.file!.text();
      // Child element name appears in the TOC; document body contains no
      // auto-emitted heading.
      expect(text).toContain('Chapter in folder');
    });
  });

  describe('written number conversion', () => {
    it.each([
      [25, 'Chapter Twenty-Five:'],
      [60, 'Chapter 60:'], // Numbers from 60 up stay numeric.
    ])('should number chapter %i as "%s"', async (count, expected) => {
      const elements: Element[] = [];
      const items: PublishPlan['items'] = [];

      for (let i = 0; i < count; i++) {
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

      const result = await service.generateMarkdown({
        ...mockPlan,
        options: {
          ...mockPlan.options,
          chapterNumbering: ChapterNumbering.Written,
        },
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
      });

      expect(result.success).toBe(true);
      expect(await result.file!.text()).toContain(expected);
    });
  });
});
