import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element } from '@inkweld/index';
import { createDefaultPublishStyles } from '@models/publish-style';
import { BehaviorSubject, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { novelWith } from '../../../testing/visual-novel-testing';
import {
  ChapterNumbering,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
} from '../../models/publish-plan';
import { ProjectStateService } from '../project/project-state.service';
import {
  type ExportedNovel,
  NovelExportService,
} from '../visual-novel/novel-export.service';
import {
  EpubGeneratorService,
  EpubPhase,
  type EpubProgress,
  type EpubResult,
} from './epub-generator.service';
import {
  HtmlGeneratorService,
  HtmlPhase,
  type HtmlProgress,
  type HtmlResult,
} from './html-generator.service';
import {
  HtmlSiteGeneratorService,
  HtmlSitePhase,
  type HtmlSiteProgress,
  type HtmlSiteResult,
} from './html-site-generator.service';
import {
  MarkdownGeneratorService,
  MarkdownPhase,
  type MarkdownProgress,
  type MarkdownResult,
} from './markdown-generator.service';
import {
  PdfGeneratorService,
  PdfPhase,
  type PdfProgress,
  type PdfResult,
} from './pdf-generator.service';
import {
  ProjectSyncService,
  SyncPhase,
  type SyncProgress,
} from './project-sync.service';
import { PublishingPhase, PublishService } from './publish.service';
import { PublishPlanService } from './publish-plan.service';
import { PublishedFilesService } from './published-files.service';

describe('PublishService', () => {
  let service: PublishService;
  let publishPlanServiceMock: {
    getPlan: ReturnType<typeof vi.fn>;
  };
  let projectSyncServiceMock: {
    progress$: BehaviorSubject<SyncProgress>;
    syncDocuments: Mock<(ids: string[]) => Promise<unknown>>;
    verifyLocalAvailability: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let epubGeneratorMock: {
    progress$: BehaviorSubject<EpubProgress>;
    complete$: Subject<EpubResult>;
    generateEpub: Mock<() => Promise<unknown>>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let pdfGeneratorMock: {
    progress$: BehaviorSubject<PdfProgress>;
    complete$: Subject<PdfResult>;
    generatePdf: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let htmlGeneratorMock: {
    progress$: BehaviorSubject<HtmlProgress>;
    complete$: Subject<HtmlResult>;
    generateHtml: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let htmlSiteGeneratorMock: {
    progress$: BehaviorSubject<HtmlSiteProgress>;
    generateSite: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let markdownGeneratorMock: {
    progress$: BehaviorSubject<MarkdownProgress>;
    complete$: Subject<MarkdownResult>;
    generateMarkdown: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };

  const mockPlan: PublishPlan = {
    id: 'plan-1',
    name: 'Test Plan',
    format: PublishFormat.EPUB,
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
    publishPlanServiceMock = {
      getPlan: vi.fn().mockReturnValue(mockPlan),
    };

    // Create progress subjects that emit completion immediately
    const syncProgressSubject = new BehaviorSubject<SyncProgress>({
      phase: SyncPhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
      failedItems: [],
      warnings: [],
    });

    projectSyncServiceMock = {
      progress$: syncProgressSubject,
      syncDocuments: vi.fn().mockImplementation(() => {
        // Emit completion after a short delay
        setTimeout(() => {
          syncProgressSubject.next({
            phase: SyncPhase.Complete,
            overallProgress: 100,
            message: 'Sync complete',
            totalItems: 1,
            completedItems: 1,
            failedItems: [],
            warnings: [],
          });
        }, 10);
        return Promise.resolve({
          success: true,
          syncedDocuments: ['doc-1'],
          failedDocuments: [],
          syncedAssets: [],
          failedAssets: [],
          warnings: [],
        });
      }),
      verifyLocalAvailability: vi.fn().mockResolvedValue({
        allAvailable: true,
        available: ['doc-1'],
        missing: [],
      }),
      cancel: vi.fn(),
    };

    const epubProgressSubject = new BehaviorSubject<EpubProgress>({
      phase: EpubPhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
    });

    epubGeneratorMock = {
      progress$: epubProgressSubject,
      complete$: new Subject<EpubResult>(),
      generateEpub: vi.fn().mockImplementation(() => {
        // Emit completion
        setTimeout(() => {
          epubProgressSubject.next({
            phase: EpubPhase.Complete,
            overallProgress: 100,
            message: 'Complete',
            totalItems: 1,
            completedItems: 1,
          });
        }, 10);
        return Promise.resolve({
          success: true,
          file: new Blob(['epub'], { type: 'application/epub+zip' }),
          filename: 'test-book.epub',
          stats: {
            wordCount: 1000,
            chapterCount: 1,
            documentCount: 1,
            fileSize: 100,
            generationTimeMs: 50,
          },
          warnings: [],
        } as EpubResult);
      }),
      cancel: vi.fn(),
    };

    const pdfProgressSubject = new BehaviorSubject<PdfProgress>({
      phase: PdfPhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
    });

    pdfGeneratorMock = {
      progress$: pdfProgressSubject,
      complete$: new Subject<PdfResult>(),
      generatePdf: vi.fn().mockImplementation(() => {
        setTimeout(() => {
          pdfProgressSubject.next({
            phase: PdfPhase.Complete,
            overallProgress: 100,
            message: 'Complete',
            totalItems: 1,
            completedItems: 1,
          });
        }, 10);
        return Promise.resolve({
          success: true,
          file: new Blob(['pdf'], { type: 'application/pdf' }),
          filename: 'test-book.pdf',
          stats: {
            wordCount: 1000,
            chapterCount: 1,
            documentCount: 1,
            fileSize: 100,
            generationTimeMs: 50,
          },
          warnings: [],
        } as PdfResult);
      }),
      cancel: vi.fn(),
    };

    const htmlProgressSubject = new BehaviorSubject<HtmlProgress>({
      phase: HtmlPhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
    });

    const siteProgressSubject = new BehaviorSubject<HtmlSiteProgress>({
      phase: HtmlSitePhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
    });
    htmlSiteGeneratorMock = {
      progress$: siteProgressSubject,
      cancel: vi.fn(),
      generateSite: vi.fn().mockImplementation(() => {
        setTimeout(() => {
          siteProgressSubject.next({
            phase: HtmlSitePhase.Complete,
            overallProgress: 100,
            message: 'Complete',
            totalItems: 1,
            completedItems: 1,
          });
        }, 10);
        const result: HtmlSiteResult = {
          success: true,
          file: new Blob(['zip'], { type: 'application/zip' }),
          filename: 'test-book-site.zip',
          warnings: [],
          pageCount: 2,
        };
        return Promise.resolve(result);
      }),
    };

    htmlGeneratorMock = {
      progress$: htmlProgressSubject,
      complete$: new Subject<HtmlResult>(),
      cancel: vi.fn(),
      generateHtml: vi.fn().mockImplementation(() => {
        setTimeout(() => {
          htmlProgressSubject.next({
            phase: HtmlPhase.Complete,
            overallProgress: 100,
            message: 'Complete',
            totalItems: 1,
            completedItems: 1,
          });
        }, 10);
        return Promise.resolve({
          success: true,
          file: new Blob(['html'], { type: 'text/html' }),
          filename: 'test-book.html',
          stats: {
            wordCount: 1000,
            chapterCount: 1,
            documentCount: 1,
            fileSize: 100,
            generationTimeMs: 50,
          },
          warnings: [],
        } as HtmlResult);
      }),
    };

    const markdownProgressSubject = new BehaviorSubject<MarkdownProgress>({
      phase: MarkdownPhase.Idle,
      overallProgress: 0,
      message: 'Ready',
      totalItems: 0,
      completedItems: 0,
    });

    markdownGeneratorMock = {
      progress$: markdownProgressSubject,
      complete$: new Subject<MarkdownResult>(),
      cancel: vi.fn(),
      generateMarkdown: vi.fn().mockImplementation(() => {
        setTimeout(() => {
          markdownProgressSubject.next({
            phase: MarkdownPhase.Complete,
            overallProgress: 100,
            message: 'Complete',
            totalItems: 1,
            completedItems: 1,
          });
        }, 10);
        return Promise.resolve({
          success: true,
          file: new Blob(['markdown'], { type: 'text/markdown' }),
          filename: 'test-book.md',
          stats: {
            wordCount: 1000,
            chapterCount: 1,
            documentCount: 1,
            fileSize: 100,
            generationTimeMs: 50,
          },
          warnings: [],
        } as MarkdownResult);
      }),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        PublishService,
        { provide: PublishPlanService, useValue: publishPlanServiceMock },
        { provide: ProjectSyncService, useValue: projectSyncServiceMock },
        { provide: EpubGeneratorService, useValue: epubGeneratorMock },
        { provide: PdfGeneratorService, useValue: pdfGeneratorMock },
        { provide: HtmlGeneratorService, useValue: htmlGeneratorMock },
        { provide: HtmlSiteGeneratorService, useValue: htmlSiteGeneratorMock },
        { provide: MarkdownGeneratorService, useValue: markdownGeneratorMock },
      ],
    });

    service = TestBed.inject(PublishService);
  });

  describe('publish', () => {
    it('should fail if plan not found', async () => {
      publishPlanServiceMock.getPlan.mockReturnValue(null);

      const result = await service.publish('non-existent-plan');

      expect(result.success).toBe(false);
      expect(result.error).toContain('not found');
    });

    it('should skip sync when skipSync option is true', async () => {
      await service.publish('plan-1', { skipSync: true });

      expect(projectSyncServiceMock.syncDocuments).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('should set phase to cancelled when cancellable', async () => {
      let endSync!: () => void;
      projectSyncServiceMock.syncDocuments.mockReturnValueOnce(
        new Promise<void>(resolve => (endSync = resolve))
      );
      const publishPromise = service.publish('plan-1');
      await vi.waitFor(() =>
        expect(projectSyncServiceMock.syncDocuments).toHaveBeenCalled()
      );

      service.cancel();
      endSync();

      const result = await publishPromise;

      expect(result.cancelled).toBe(true);
      expect(service.currentProgress.phase).toBe(PublishingPhase.CANCELLED);
      expect(epubGeneratorMock.generateEpub).not.toHaveBeenCalled();
    });

    it('stops only the generator of the running publish', async () => {
      publishPlanServiceMock.getPlan.mockReturnValueOnce({
        ...mockPlan,
        format: PublishFormat.HTML,
      });
      await service.publish('plan-1', { skipSync: true, skipDownload: true });
      let endGeneration!: (result: unknown) => void;
      epubGeneratorMock.generateEpub.mockReturnValueOnce(
        new Promise(resolve => (endGeneration = resolve))
      );
      const second = service.publish('plan-1', { skipSync: true });

      service.cancel();
      endGeneration({ success: false, error: 'cancelled', warnings: [] });

      expect((await second).cancelled).toBe(true);
      expect(epubGeneratorMock.cancel).toHaveBeenCalledOnce();
      // The preview uses the same HTML generator and may be busy with it.
      expect(htmlGeneratorMock.cancel).not.toHaveBeenCalled();
    });
  });

  describe('a visual novel', () => {
    const novelPlan: PublishPlan = {
      ...mockPlan,
      format: PublishFormat.VISUAL_NOVEL,
      novelId: 'novel',
      items: [],
    };
    const page = new File(['<html>'], 'low-water.html', { type: 'text/html' });
    const exported = {
      file: page,
      warnings: ['No fog.'],
      novel: {
        story: {
          title: 'Low Water',
          author: 'Mira',
          chapters: [{ id: 'c1' }, { id: 'c2' }],
        },
        graph: { nodes: [{ words: 30 }, { words: 12 }] },
      },
    } as unknown as ExportedNovel;
    const book = { title: 'Low Water', author: 'Mira', itemCount: 2 };
    let make: Mock<NovelExportService['make']>;
    let saveFile: Mock<PublishedFilesService['savePublishedFile']>;

    beforeEach(() => {
      const projectState = TestBed.inject(ProjectStateService);
      projectState.project.set({
        id: 'harbour',
        username: 'mira',
        slug: 'harbour',
        title: 'Harbour',
        createdDate: '2026-01-01T00:00:00.000Z',
        updatedDate: '2026-01-01T00:00:00.000Z',
      });
      projectState.elements.set([novelWith({ chapters: ['c1', 'c2'] })]);
      TestBed.tick();
      make = vi.fn().mockResolvedValue(exported);
      TestBed.inject(NovelExportService).make = make;
      saveFile = vi.fn().mockResolvedValue({ id: 'file-1' });
      TestBed.inject(PublishedFilesService).savePublishedFile = saveFile;
      publishPlanServiceMock.getPlan.mockReturnValue(novelPlan);
    });

    it('fetches its chapters, makes the page and stores it', async () => {
      const result = await service.publish('plan-1', { skipDownload: true });

      expect(result.error).toBeUndefined();
      expect(projectSyncServiceMock.syncDocuments.mock.calls[0][0]).toEqual([
        'c1',
        'c2',
      ]);
      expect(make.mock.calls[0][0].element.id).toBe('novel');
      expect(result.result?.warnings).toContain('No fog.');
      expect(result.stats).toMatchObject({
        wordCount: 42,
        chapterCount: 2,
        fileSize: page.size,
      });
      expect(saveFile.mock.calls[0][2]).toMatchObject({
        filename: 'low-water.html',
        format: 'VISUAL_NOVEL',
        mimeType: 'text/html',
        planId: 'plan-1',
        metadata: book,
      });
    });

    it.each([
      ['was deleted', { ...novelPlan, novelId: 'gone' }, ['c1']],
      ['has no chapters', novelPlan, []],
    ])('says so when the novel %s', async (_why, plan, chapters) => {
      publishPlanServiceMock.getPlan.mockReturnValue(plan);
      TestBed.inject(ProjectStateService).elements.set([
        novelWith({ chapters }),
      ]);
      const result = await service.publish('plan-1', { skipDownload: true });
      expect(result.success).toBe(false);
      expect(result.error).toContain('at least one chapter');
      expect(make).not.toHaveBeenCalled();
    });

    it('reports that the page could not be made', async () => {
      make.mockRejectedValue(new Error('disk full'));
      const result = await service.publish('plan-1', { skipDownload: true });
      expect(result.error).toContain('disk full');
      expect(saveFile).not.toHaveBeenCalled();
    });
  });

  describe('when another project is opened during a run', () => {
    let projectState: ProjectStateService;
    let saveFile: Mock<PublishedFilesService['savePublishedFile']>;

    const open = (slug: string, elementIds = ['doc-1']): void => {
      projectState.project.set({
        id: slug,
        username: 'anna',
        slug,
        title: slug,
        createdDate: '2026-01-01T00:00:00.000Z',
        updatedDate: '2026-01-01T00:00:00.000Z',
      });
      projectState.elements.set(elementIds.map(id => ({ id }) as Element));
      TestBed.tick();
    };

    beforeEach(() => {
      projectState = TestBed.inject(ProjectStateService);
      saveFile = vi.fn().mockResolvedValue(undefined);
      TestBed.inject(PublishedFilesService).savePublishedFile = saveFile;
      open('novel');
    });

    it('stops before the book is made while the chapters are loading', async () => {
      let endSync!: () => void;
      projectSyncServiceMock.syncDocuments.mockReturnValue(
        new Promise<void>(resolve => (endSync = resolve))
      );

      const pending = service.publish('plan-1');
      open('diary');
      expect(projectSyncServiceMock.cancel).toHaveBeenCalled();
      endSync();
      const result = await pending;

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        'The project was closed before "Test Plan" was finished'
      );
      expect(service.currentProgress.phase).toBe(PublishingPhase.ERROR);
      expect(epubGeneratorMock.generateEpub).not.toHaveBeenCalled();
    });

    it.each([
      [PublishFormat.EPUB, () => epubGeneratorMock, 'generateEpub'],
      [PublishFormat.PDF_SIMPLE, () => pdfGeneratorMock, 'generatePdf'],
      [PublishFormat.HTML, () => htmlGeneratorMock, 'generateHtml'],
      [PublishFormat.HTML_SITE, () => htmlSiteGeneratorMock, 'generateSite'],
      [PublishFormat.MARKDOWN, () => markdownGeneratorMock, 'generateMarkdown'],
    ])(
      'stops the %s generator and stores nothing in either project',
      async (format, mock, method) => {
        publishPlanServiceMock.getPlan.mockReturnValue({ ...mockPlan, format });
        const generator = mock() as unknown as Record<string, Mock>;
        let endGeneration!: (result: unknown) => void;
        generator[method].mockReturnValue(
          new Promise(resolve => (endGeneration = resolve))
        );

        const pending = service.publish('plan-1', { skipSync: true });
        await vi.waitFor(() => expect(generator[method]).toHaveBeenCalled());
        open('diary');
        expect(generator['cancel']).toHaveBeenCalled();
        // Too late to stop: the book was finished with chapters missing.
        endGeneration({ success: true, file: new Blob(['x']), warnings: [] });
        const result = await pending;

        expect(result.success).toBe(false);
        expect(result.error).toContain('was closed before');
        expect(saveFile).not.toHaveBeenCalled();
      }
    );

    it('makes no book without chapters while the project is opened again', async () => {
      const pending = service.publish('plan-1');
      open('novel', []);
      const result = await pending;

      expect(result.error).toContain('was closed before');
      expect(epubGeneratorMock.generateEpub).not.toHaveBeenCalled();
    });

    it('finishes when the project is only left', async () => {
      const pending = service.publish('plan-1', { skipDownload: true });
      projectState.disconnectSync();
      TestBed.tick();
      const result = await pending;

      expect(result.success).toBe(true);
      expect(saveFile.mock.calls.map(([key]) => key)).toEqual(['anna/novel']);
    });

    it('ends only once the stopped generator has', async () => {
      let endGeneration!: (result: unknown) => void;
      epubGeneratorMock.generateEpub.mockReturnValueOnce(
        new Promise(resolve => (endGeneration = resolve))
      );
      let ended = false;
      const stopped = service.publish('plan-1', { skipSync: true });
      void stopped.then(() => (ended = true));
      open('diary');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(ended).toBe(false);
      expect(service.isActive).toBe(true);

      endGeneration({ success: false, error: 'cancelled', warnings: [] });
      await stopped;
      expect(service.isActive).toBe(false);
    });

    it('ends only once the stopped sync has', async () => {
      let endSync!: () => void;
      projectSyncServiceMock.syncDocuments.mockReturnValueOnce(
        new Promise<void>(resolve => (endSync = resolve))
      );
      let ended = false;
      const stopped = service.publish('plan-1');
      void stopped.then(() => (ended = true));
      open('diary');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(ended).toBe(false);

      endSync();
      expect((await stopped).success).toBe(false);
    });

    it.each([
      ['another project was open for a moment', 'diary', ['doc-1']],
      ['it was left and opened again', 'novel', []],
    ])('stays stopped when %s', async (_name, slug, elementIds) => {
      let endGeneration!: (result: unknown) => void;
      epubGeneratorMock.generateEpub.mockReturnValueOnce(
        new Promise(resolve => (endGeneration = resolve))
      );
      const stopped = service.publish('plan-1', { skipSync: true });
      open(slug, elementIds);
      open('novel');
      endGeneration({ success: true, file: new Blob(['x']), warnings: [] });

      expect((await stopped).error).toContain('was closed before');
      expect(saveFile).not.toHaveBeenCalled();
    });

    it('notices a switch right before the end', async () => {
      let endGeneration!: (result: unknown) => void;
      epubGeneratorMock.generateEpub.mockReturnValueOnce(
        new Promise(resolve => (endGeneration = resolve))
      );
      const stopped = service.publish('plan-1', { skipSync: true });
      // No tick: the effect has not run yet.
      projectState.project.update(p => ({ ...p!, slug: 'diary' }));
      endGeneration({ success: true, file: new Blob(['x']), warnings: [] });

      expect((await stopped).error).toContain('was closed before');
      expect(saveFile).not.toHaveBeenCalled();
    });

    it('can publish the project opened next', async () => {
      const stopped = service.publish('plan-1');
      open('diary');
      await stopped;

      const result = await service.publish('plan-1', { skipDownload: true });

      expect(result.success).toBe(true);
      expect(saveFile.mock.calls.map(([key]) => key)).toEqual(['anna/diary']);
    });
  });

  describe('reset', () => {
    it('should reset progress to idle when not publishing', async () => {
      await service.publish('plan-1', { skipSync: true });
      expect(service.currentProgress.phase).toBe(PublishingPhase.COMPLETE);

      service.reset();

      expect(service.currentProgress.phase).toBe(PublishingPhase.IDLE);
      expect(service.currentProgress.overallProgress).toBe(0);
      expect(service.currentProgress.message).toBe('Ready to publish');
    });
  });

  describe('quickPublish', () => {
    let quickPlanServiceMock: {
      getOrCreateQuickExportPlan: ReturnType<typeof vi.fn>;
      getPlan: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
      quickPlanServiceMock = {
        getOrCreateQuickExportPlan: vi.fn().mockReturnValue(mockPlan),
        getPlan: vi.fn().mockReturnValue(mockPlan),
      };

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [translocoTestProvider()],
        providers: [
          provideZonelessChangeDetection(),
          PublishService,
          { provide: PublishPlanService, useValue: quickPlanServiceMock },
          { provide: ProjectSyncService, useValue: projectSyncServiceMock },
          { provide: EpubGeneratorService, useValue: epubGeneratorMock },
          { provide: PdfGeneratorService, useValue: pdfGeneratorMock },
          { provide: HtmlGeneratorService, useValue: htmlGeneratorMock },
          {
            provide: HtmlSiteGeneratorService,
            useValue: htmlSiteGeneratorMock,
          },
          {
            provide: MarkdownGeneratorService,
            useValue: markdownGeneratorMock,
          },
        ],
      });

      service = TestBed.inject(PublishService);
    });

    it('should create quick export plan and publish', async () => {
      const result = await service.quickPublish('My Book', 'Author Name', [
        'doc-1',
        'doc-2',
      ]);

      expect(
        quickPlanServiceMock.getOrCreateQuickExportPlan
      ).toHaveBeenCalledWith('My Book', 'Author Name', ['doc-1', 'doc-2']);
      expect(result.success).toBe(true);
    });

    it('should fail if already publishing', async () => {
      // Start a publish
      const firstPublish = service.quickPublish('Book 1', 'Author', ['doc-1']);

      // Try to start another
      const secondResult = await service.quickPublish('Book 2', 'Author', [
        'doc-2',
      ]);

      expect(secondResult.success).toBe(false);
      expect(secondResult.error).toContain('already in progress');

      await firstPublish;
    });

    it('should handle errors in quick publish', async () => {
      quickPlanServiceMock.getOrCreateQuickExportPlan.mockImplementation(() => {
        throw new Error('Failed to create plan');
      });

      const result = await service.quickPublish('Book', 'Author', ['doc-1']);

      expect(result.success).toBe(false);
      expect(result.error).toContain('Failed to create plan');
    });
  });

  describe('publish with different formats', () => {
    it('should generate PDF when format is PDF_SIMPLE', async () => {
      const pdfPlan = { ...mockPlan, format: PublishFormat.PDF_SIMPLE };
      publishPlanServiceMock.getPlan.mockReturnValue(pdfPlan);

      const result = await service.publish('plan-1', { skipSync: true });

      expect(pdfGeneratorMock.generatePdf).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it('should generate HTML when format is HTML', async () => {
      const htmlPlan = { ...mockPlan, format: PublishFormat.HTML };
      publishPlanServiceMock.getPlan.mockReturnValue(htmlPlan);

      const result = await service.publish('plan-1', { skipSync: true });

      expect(htmlGeneratorMock.generateHtml).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it('should generate a website ZIP when format is HTML_SITE', async () => {
      const sitePlan = { ...mockPlan, format: PublishFormat.HTML_SITE };
      publishPlanServiceMock.getPlan.mockReturnValue(sitePlan);

      const result = await service.publish('plan-1', { skipSync: true });

      expect(htmlSiteGeneratorMock.generateSite).toHaveBeenCalledWith(sitePlan);
      expect(htmlGeneratorMock.generateHtml).not.toHaveBeenCalled();
      expect(result.success).toBe(true);
      expect(result.result?.mimeType).toBe('application/zip');
      expect(result.result?.filename).toBe('test-book-site.zip');
    });

    it('should cancel website generation cooperatively and resolve once it settles', async () => {
      let finish!: (value: HtmlSiteResult) => void;
      htmlSiteGeneratorMock.generateSite.mockReturnValue(
        new Promise<HtmlSiteResult>(r => (finish = r))
      );
      publishPlanServiceMock.getPlan.mockReturnValue({
        ...mockPlan,
        format: PublishFormat.HTML_SITE,
      });

      const pending = service.publish('plan-1', { skipSync: true });
      await new Promise(r => setTimeout(r, 20));
      let settled = false;
      void pending.then(() => (settled = true));

      service.cancel();
      await new Promise(r => setTimeout(r, 0));
      expect(htmlSiteGeneratorMock.cancel).toHaveBeenCalled();
      expect(settled).toBe(false);

      finish({ success: false, cancelled: true, warnings: [] });
      const result = await pending;
      expect(result.success).toBe(false);
      expect(result.cancelled).toBe(true);
    });

    it('should report failure when website generation fails', async () => {
      htmlSiteGeneratorMock.generateSite.mockResolvedValue({
        success: false,
        warnings: [],
        error: 'boom',
      });
      publishPlanServiceMock.getPlan.mockReturnValue({
        ...mockPlan,
        format: PublishFormat.HTML_SITE,
      });

      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.success).toBe(false);
      expect(result.error).toBe('boom');
    });

    it('should generate Markdown when format is MARKDOWN', async () => {
      const mdPlan = { ...mockPlan, format: PublishFormat.MARKDOWN };
      publishPlanServiceMock.getPlan.mockReturnValue(mdPlan);

      const result = await service.publish('plan-1', { skipSync: true });

      expect(markdownGeneratorMock.generateMarkdown).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });
  });

  describe('publish error handling', () => {
    it('should handle EPUB generation failure', async () => {
      epubGeneratorMock.generateEpub.mockResolvedValue({
        success: false,
        error: 'Failed to generate EPUB',
      });

      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.success).toBe(false);
      expect(result.error).toContain('EPUB');
    });

    it('should handle PDF generation failure', async () => {
      const pdfPlan = { ...mockPlan, format: PublishFormat.PDF_SIMPLE };
      publishPlanServiceMock.getPlan.mockReturnValue(pdfPlan);
      pdfGeneratorMock.generatePdf.mockResolvedValue({
        success: false,
        error: 'PDF error',
      });

      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.success).toBe(false);
    });

    it('should handle thrown exception during generation', async () => {
      epubGeneratorMock.generateEpub.mockRejectedValue(
        new Error('Network failure')
      );

      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Network failure');
    });

    it('should fail if already publishing', async () => {
      // Start first publish
      const firstPublish = service.publish('plan-1');

      // Try to start second while first is running
      const secondResult = await service.publish('plan-1');

      expect(secondResult.success).toBe(false);
      expect(secondResult.error).toContain('already in progress');

      await firstPublish;
    });
  });

  describe('sync phase', () => {
    it('should sync documents before generating', async () => {
      const result = await service.publish('plan-1');

      expect(projectSyncServiceMock.syncDocuments).toHaveBeenCalledWith([
        'doc-1',
      ]);
      expect(result.success).toBe(true);
    });

    it('should handle sync failure', async () => {
      projectSyncServiceMock.syncDocuments.mockImplementation(() => {
        window.setTimeout(() => {
          projectSyncServiceMock.progress$.next({
            phase: SyncPhase.Error,
            overallProgress: 0,
            message: 'Sync failed',
            detail: 'Network error',
            totalItems: 1,
            completedItems: 0,
            failedItems: ['doc-1'],
            warnings: [],
          });
        }, 10);
        return Promise.reject(new Error('Sync failed'));
      });

      const result = await service.publish('plan-1');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Network error');
      expect(epubGeneratorMock.generateEpub).not.toHaveBeenCalled();
    });
  });

  it('publishes a second time after the first has completed', async () => {
    // The generators replay their last progress, so the second run starts
    // out seeing the first one's "complete".
    const first = await service.publish('plan-1', { skipDownload: true });
    const second = await service.publish('plan-1', { skipDownload: true });
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(epubGeneratorMock.generateEpub).toHaveBeenCalledTimes(2);
  });

  it('reports what syncing and generating left out, each reason once', async () => {
    projectSyncServiceMock.syncDocuments.mockImplementation(() => {
      projectSyncServiceMock.progress$.next({
        phase: SyncPhase.Complete,
        overallProgress: 100,
        message: 'Sync complete',
        totalItems: 1,
        completedItems: 1,
        failedItems: [],
        warnings: ['"Notes" has no content', 'Shared'],
      });
      return Promise.resolve({ success: true });
    });
    epubGeneratorMock.generateEpub.mockImplementation(() => {
      const result = {
        success: true,
        file: new Blob(['epub']),
        filename: 'a.epub',
        warnings: ['Shared', 'No glossary'],
      };
      epubGeneratorMock.progress$.next({
        phase: EpubPhase.Complete,
        overallProgress: 100,
        message: 'Complete',
        totalItems: 1,
        completedItems: 1,
      });
      return Promise.resolve(result);
    });

    const result = await service.publish('plan-1', { skipDownload: true });

    expect(result.warnings).toEqual([
      '"Notes" has no content',
      'Shared',
      'No glossary',
    ]);
  });

  describe('progress updates', () => {
    it('should update progress during sync', async () => {
      const progressUpdates: PublishingPhase[] = [];
      service.progress$.subscribe(p => progressUpdates.push(p.phase));

      await service.publish('plan-1');

      expect([...new Set(progressUpdates)]).toEqual([
        PublishingPhase.IDLE,
        PublishingPhase.INITIALIZING,
        PublishingPhase.SYNCING,
        PublishingPhase.GENERATING,
        PublishingPhase.FINALIZING,
        PublishingPhase.COMPLETE,
      ]);
    });

    it('should include duration in result', async () => {
      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.duration).toBeDefined();
      expect(result.duration).toBeGreaterThanOrEqual(0);
    });

    it('should include stats in successful result', async () => {
      const result = await service.publish('plan-1', { skipSync: true });

      expect(result.stats).toBeDefined();
      expect(result.stats?.wordCount).toBe(1000);
      expect(result.stats?.chapterCount).toBe(1);
    });
  });
});
