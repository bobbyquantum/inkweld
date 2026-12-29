import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AddMediaDialogComponent } from '@dialogs/add-media-dialog/add-media-dialog.component';
import { FileUploadComponent } from '@dialogs/file-upload/file-upload.component';
import { createNovelConfig, novelConfigMetadata } from '@inkweld/visual-novel';
import {
  type GenerationJob,
  ImageGenerationService,
} from '@services/ai/image-generation.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SetupService } from '@services/core/setup.service';
import { SystemConfigService } from '@services/core/system-config.service';
import {
  LocalStorageService,
  type MediaInfo,
} from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { MediaTagService } from '@services/media-tag/media-tag.service';
import { MediaProjectTagService } from '@services/project/media-project-tag.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { TagService } from '@services/tag/tag.service';
import { writeProseTabs } from '@utils/prose-tabs';
import { of } from 'rxjs';
import { type Mock, vi } from 'vitest';
import * as Y from 'yjs';

import { closedDialog } from '../../../../../testing/closed-dialog';
import { photoBytes, photoFile } from '../../../../../testing/photo';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../../../models/document-sync-state';
import { FileSizePipe } from '../../../../pipes/file-size.pipe';
import { DocumentService } from '../../../../services/project/document.service';
import { WorldbuildingService } from '../../../../services/worldbuilding/worldbuilding.service';
import { type MediaItem, MediaTabComponent } from './media-tab.component';

describe('MediaTabComponent', () => {
  let component: MediaTabComponent;
  let fixture: ComponentFixture<MediaTabComponent>;
  let projectStateService: Partial<ProjectStateService>;
  let localStorage: Partial<LocalStorageService>;
  let dialogGateway: Partial<DialogGatewayService>;
  let mediaSyncService: Partial<MediaSyncService>;
  let setupService: Partial<SetupService>;
  let mediaTagService: Partial<MediaTagService>;
  let mediaProjectTagService: Partial<MediaProjectTagService>;
  let tagService: Partial<TagService>;
  let documentService: Partial<DocumentService>;
  let imageGeneration: Pick<
    ImageGenerationService,
    'jobs' | 'savedCount' | 'getProjectJobs' | 'removeJob' | 'saveAgain'
  >;
  let worldbuildingService: {
    getIdentityData: Mock<WorldbuildingService['getIdentityData']>;
    openElementDocument: Mock<WorldbuildingService['openElementDocument']>;
  };

  const mockProject = {
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    id: '123',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
    description: 'Test description',
  };

  let project: ReturnType<typeof signal<typeof mockProject>>;

  // Created at local noon, so each item falls on the same day in any time
  // zone: the date filter compares local days, as the date picker gives them.
  const mockMediaList: MediaInfo[] = [
    {
      mediaId: 'cover-1700000000000',
      mimeType: 'image/jpeg',
      size: 102400,
      createdAt: new Date(2025, 0, 15, 12).toISOString(),
      filename: 'cover.jpg',
    },
    {
      mediaId: 'img-abc123',
      mimeType: 'image/png',
      size: 51200,
      createdAt: new Date(2025, 0, 16, 12).toISOString(),
      filename: 'character-sketch.png',
    },
    {
      mediaId: 'published-xyz789',
      mimeType: 'application/epub+zip',
      size: 1048576,
      createdAt: new Date(2025, 0, 17, 12).toISOString(),
      filename: 'my-novel.epub',
    },
  ];

  beforeEach(async () => {
    // The page remembers its filter
    globalThis.localStorage.clear();

    project = signal(mockProject);
    projectStateService = {
      canWrite: signal(true),
      project,
      getSyncState: signal(DocumentSyncState.Synced),
      elements: signal([]),
      coverMediaId: signal(undefined),
      homePage: signal(undefined),
      getCanvasContents: vi.fn(() => null),
      listCanvasIds: vi.fn(() => []),
    };

    localStorage = {
      listMedia: vi.fn().mockResolvedValue(mockMediaList),
      getMediaUrl: vi.fn().mockResolvedValue('blob:http://localhost/mock-url'),
      getMedia: vi
        .fn()
        .mockResolvedValue(new Blob(['test'], { type: 'image/jpeg' })),
      deleteMedia: vi.fn().mockResolvedValue(undefined),
      saveMedia: vi.fn().mockResolvedValue(undefined),
      revokeProjectUrls: vi.fn(),
    };

    dialogGateway = {
      openImageViewerDialog: vi.fn(),
      openConfirmationDialog: vi.fn().mockResolvedValue(true),
      openImageGenerationDialog: vi.fn().mockResolvedValue(undefined),
    };

    mediaSyncService = {
      downloadAllFromServer: vi.fn().mockResolvedValue(undefined),
      deleteFromServer: vi.fn().mockResolvedValue(undefined),
      mediaSyncVersion: signal(0),
    };

    setupService = {
      getMode: vi.fn().mockReturnValue('server'),
      getServerUrl: vi.fn().mockReturnValue(null),
    };

    mediaTagService = {
      getElementsForMedia: vi.fn().mockReturnValue([]),
      addTag: vi.fn(),
      removeTag: vi.fn(),
      removeAllForMedia: vi.fn(),
    };

    mediaProjectTagService = {
      getTagsForMedia: vi.fn().mockReturnValue([]),
      getMediaForTag: vi.fn().mockReturnValue([]),
      addTag: vi.fn(),
      removeTag: vi.fn(),
      removeAllForMedia: vi.fn(),
    };

    tagService = {
      allTags: signal([]),
    };

    documentService = {
      getDocumentContent: vi.fn().mockResolvedValue([]),
    };

    const jobs = signal<GenerationJob[]>([]);
    imageGeneration = {
      jobs,
      savedCount: signal(0),
      getProjectJobs: key => jobs().filter(job => job.projectKey === key),
      removeJob: vi.fn(),
      saveAgain: vi.fn().mockResolvedValue(undefined),
    };

    worldbuildingService = {
      getIdentityData: vi
        .fn<WorldbuildingService['getIdentityData']>()
        .mockResolvedValue({}),
      openElementDocument: vi
        .fn<WorldbuildingService['openElementDocument']>()
        .mockResolvedValue(null),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        MatButtonModule,
        MatIconModule,
        MatCardModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MatMenuModule,
        FileSizePipe,
        MediaTabComponent,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: MediaSyncService, useValue: mediaSyncService },
        { provide: SetupService, useValue: setupService },
        { provide: MediaTagService, useValue: mediaTagService },
        { provide: MediaProjectTagService, useValue: mediaProjectTagService },
        { provide: TagService, useValue: tagService },
        { provide: DocumentService, useValue: documentService },
        { provide: ImageGenerationService, useValue: imageGeneration },
        { provide: WorldbuildingService, useValue: worldbuildingService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MediaTabComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should load media on init', async () => {
    await component.loadMedia();
    await fixture.whenStable();

    expect(localStorage.listMedia).toHaveBeenCalledWith(
      'testuser/test-project'
    );
    expect(component.mediaItems()).toHaveLength(3);
    expect(component.isLoading()).toBe(false);
  });

  it('should categorize media correctly', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    const items = component.mediaItems();
    expect(items.find(i => i.mediaId === 'cover-1700000000000')?.category).toBe(
      'cover'
    );
    expect(items.find(i => i.mediaId === 'img-abc123')?.category).toBe(
      'inline'
    );
    expect(items.find(i => i.mediaId === 'published-xyz789')?.category).toBe(
      'published'
    );
  });

  it('should filter items by category', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    component.setCategory('inline');
    expect(component.filteredItems()).toHaveLength(1);
    expect(component.filteredItems()[0].mediaId).toBe('img-abc123');

    component.setCategory('all');
    expect(component.filteredItems()).toHaveLength(3);
  });

  it('should calculate total size and count', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    expect(component.totalCount()).toBe(3);
    // 102400 + 51200 + 1048576 = 1202176
    expect(component.totalSize()).toBe(1202176);
  });

  it('should open image viewer for images', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    const coverItem = component
      .mediaItems()
      .find(i => i.mediaId === 'cover-1700000000000');
    if (coverItem) {
      await component.viewImage(coverItem);
      expect(dialogGateway.openImageViewerDialog).toHaveBeenCalledWith({
        imageUrl: expect.any(String),
        fileName: 'cover.jpg',
        canEdit: true,
        canChange: false,
        mediaId: 'cover-1700000000000',
        metadata: {
          category: coverItem.categoryLabel,
          size: expect.any(String),
          date: expect.any(String),
          generationPrompt: undefined,
          generationModel: undefined,
          generationSize: undefined,
        },
      });
    }
  });

  it('opens read-only image previews and blocks mutation callbacks', async () => {
    await component.loadMedia();
    vi.spyOn(TestBed.inject(ProjectStateService), 'canWrite').mockReturnValue(
      false
    );
    vi.mocked(
      TestBed.inject(DialogGatewayService).openImageViewerDialog
    ).mockResolvedValue('delete');
    const item = component.mediaItems()[0];

    await component.viewImage(item);
    await component.tagMedia(item);
    await component.openAddMedia();

    expect(dialogGateway.openImageViewerDialog).toHaveBeenCalledWith(
      expect.objectContaining({ canEdit: false })
    );
    expect(dialogGateway.openConfirmationDialog).not.toHaveBeenCalled();
    expect(localStorage.deleteMedia).not.toHaveBeenCalled();
    expect(mediaTagService.addTag).not.toHaveBeenCalled();
  });

  it('should download media', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    // Mock URL methods
    const createObjectURLSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:test');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL');

    const item = component.mediaItems()[0];
    await component.downloadMedia(item);

    expect(localStorage.getMedia).toHaveBeenCalledWith(
      'testuser/test-project',
      item.mediaId
    );
    expect(createObjectURLSpy).toHaveBeenCalled();
    expect(revokeObjectURLSpy).toHaveBeenCalled();

    createObjectURLSpy.mockRestore();
    revokeObjectURLSpy.mockRestore();
  });

  it('should delete media after confirmation', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    const item = component.mediaItems()[1]; // inline image
    await component.deleteMedia(item);

    expect(dialogGateway.openConfirmationDialog).toHaveBeenCalledWith({
      title: 'Delete Media',
      message: `Are you sure you want to delete "${item.filename}"?`,
      details: undefined,
      confirmText: 'Delete',
    });
    expect(mediaSyncService.deleteFromServer).toHaveBeenCalledWith(
      'testuser/test-project',
      item.mediaId
    );
    expect(localStorage.deleteMedia).toHaveBeenCalledWith(
      'testuser/test-project',
      item.mediaId
    );
  });

  it('keeps the local copy when the server delete fails', async () => {
    (
      mediaSyncService.deleteFromServer as ReturnType<typeof vi.fn>
    ).mockRejectedValue(new Error('offline'));
    await component.loadMedia();
    fixture.detectChanges();

    await component.deleteMedia(component.mediaItems()[1]);

    expect(localStorage.deleteMedia).not.toHaveBeenCalled();
  });

  it('deletes only locally outside server mode', async () => {
    (setupService.getMode as ReturnType<typeof vi.fn>).mockReturnValue('local');
    await component.loadMedia();
    fixture.detectChanges();

    await component.deleteMedia(component.mediaItems()[1]);

    expect(mediaSyncService.deleteFromServer).not.toHaveBeenCalled();
    expect(localStorage.deleteMedia).toHaveBeenCalled();
  });

  it('should not delete media if confirmation cancelled', async () => {
    (
      dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
    ).mockResolvedValue(false);

    await component.loadMedia();
    fixture.detectChanges();

    const item = component.mediaItems()[1];
    await component.deleteMedia(item);

    expect(localStorage.deleteMedia).not.toHaveBeenCalled();
  });

  it('should handle error when loading media', async () => {
    (localStorage.listMedia as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Network error')
    );

    await component.loadMedia();
    await fixture.whenStable();

    expect(component.error()).toBe('Failed to load media');
    expect(component.isLoading()).toBe(false);
  });

  it('should show error when project is not available', async () => {
    (projectStateService.project as ReturnType<typeof signal>).set(null);

    await component.loadMedia();
    fixture.detectChanges();

    expect(component.error()).toBe('Project not available');
  });

  it('should return correct icon for different media types', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    const imageItem = { isImage: true, mimeType: 'image/jpeg' } as MediaItem;
    const epubItem = {
      isImage: false,
      mimeType: 'application/epub+zip',
    } as MediaItem;
    const pdfItem = {
      isImage: false,
      mimeType: 'application/pdf',
    } as MediaItem;
    const zipItem = {
      isImage: false,
      mimeType: 'application/zip',
    } as MediaItem;
    const htmlItem = {
      isImage: false,
      mimeType: 'text/html',
    } as MediaItem;
    const mdItem = {
      isImage: false,
      mimeType: 'text/markdown',
    } as MediaItem;
    const otherItem = {
      isImage: false,
      mimeType: 'text/plain',
    } as MediaItem;

    expect(component.getMediaIcon(imageItem)).toBe('image');
    expect(component.getMediaIcon(epubItem)).toBe('book');
    expect(component.getMediaIcon(pdfItem)).toBe('picture_as_pdf');
    expect(component.getMediaIcon(zipItem)).toBe('folder_zip');
    expect(component.getMediaIcon(htmlItem)).toBe('article');
    expect(component.getMediaIcon(mdItem)).toBe('article');
    expect(component.getMediaIcon(otherItem)).toBe('insert_drive_file');
  });

  it('should format dates correctly', () => {
    const dateStr = '2025-01-15T10:00:00.000Z';
    const formatted = component.formatDate(dateStr);
    // The exact format depends on locale, just check it's not empty
    expect(formatted).toBeTruthy();
    expect(formatted.length).toBeGreaterThan(0);
  });

  it('should revoke URLs on destroy', async () => {
    await component.loadMedia();
    fixture.detectChanges();

    component.ngOnDestroy();

    expect(localStorage.revokeProjectUrls).toHaveBeenCalledWith(
      'testuser/test-project'
    );
  });

  describe('loading again', () => {
    const grid = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="media-grid"]'
      );

    beforeEach(async () => {
      fixture.detectChanges();
      await vi.waitFor(() => expect(component.isLoading()).toBe(false));
      fixture.detectChanges();
    });

    it('should keep the grid, so that the page stays where it is', async () => {
      const before = grid();
      expect(before).not.toBeNull();

      const loading = component.loadMedia();
      fixture.detectChanges();
      expect(grid()).toBe(before);

      await loading;
      fixture.detectChanges();
      expect(grid()).toBe(before);
    });

    it('should not show the files of the project before', async () => {
      let answer: (files: MediaInfo[]) => void = () => {};
      vi.mocked(TestBed.inject(LocalStorageService).listMedia)
        .mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
        .mockResolvedValue(mockMediaList.slice(0, 1));
      const before = component.loadMedia();

      project.set({ ...mockProject, slug: 'other' });
      fixture.detectChanges();
      expect(component.mediaItems()).toEqual([]);
      expect(component.isLoading()).toBe(true);
      await vi.waitFor(() => expect(component.mediaItems()).toHaveLength(1));

      answer(mockMediaList);
      await before;
      expect(component.mediaItems()).toHaveLength(1);
    });

    it('should list the images that were generated meanwhile', async () => {
      vi.mocked(
        TestBed.inject(LocalStorageService).listMedia
      ).mockResolvedValue(mockMediaList.slice(0, 1));

      imageGeneration.savedCount.set(1);
      fixture.detectChanges();

      await vi.waitFor(() => expect(component.mediaItems()).toHaveLength(1));
    });
  });

  describe('images being made', () => {
    const job = (
      status: GenerationJob['status'],
      changes: Partial<GenerationJob> = {}
    ): GenerationJob => ({
      id: `job-${status}`,
      projectKey: 'testuser/test-project',
      request: {
        prompt: 'A harbour in fog',
        profileId: 'profile-1',
        worldbuildingContext: [
          { elementId: 'ada' },
        ] as GenerationJob['request']['worldbuildingContext'],
      },
      status,
      message: '',
      images: [],
      createdAt: new Date(),
      savedMediaIds: [],
      providerType: 'falai',
      ...changes,
    });

    const show = (...jobs: GenerationJob[]) => {
      imageGeneration.jobs.set(jobs);
      fixture.detectChanges();
    };

    const cards = () =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          '[data-testid="generation-job"]'
        ),
        card =>
          card.querySelector('.job-info')?.textContent?.replace(/\s+/g, ' ')
      );

    const press = (testId: string) =>
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
        ?.click();

    it('should show those that are running and those that need attention', () => {
      const image = { b64Json: 'YQ==', index: 0 };
      show(
        job('generating'),
        job('failed', { error: 'No credit left' }),
        job('completed', { images: [image], savedMediaIds: [null] }),
        job('completed', {
          id: 'stored',
          images: [image],
          savedMediaIds: ['generated-1-0'],
        }),
        job('generating', { id: 'other', projectKey: 'testuser/other' })
      );

      expect(cards()).toEqual([
        expect.stringContaining('A harbour in fog Fal.ai · Generating...'),
        expect.stringContaining('Fal.ai · Failed: No credit left'),
        expect.stringContaining("Fal.ai · Couldn't be saved."),
      ]);
    });

    it('should open the generator with what failed', () => {
      const failed = job('failed', { forCover: true });
      show(failed);

      press('generation-job-again');

      expect(
        dialogGateway.openImageGenerationDialog
      ).toHaveBeenCalledExactlyOnceWith({
        retryOf: failed,
        forCover: true,
        selectedElementIds: ['ada'],
      });
      expect(cards()).toHaveLength(1);
    });

    it('should store the images again that had no room', () => {
      show(
        job('completed', {
          images: [{ b64Json: 'YQ==', index: 0 }],
          savedMediaIds: [null],
        })
      );

      press('generation-job-again');

      expect(imageGeneration.saveAgain).toHaveBeenCalledExactlyOnceWith(
        'job-completed'
      );
      expect(dialogGateway.openImageGenerationDialog).not.toHaveBeenCalled();
    });

    it('should take a card away', () => {
      show(job('failed'));

      press('generation-job-dismiss');

      expect(imageGeneration.removeJob).toHaveBeenCalledExactlyOnceWith(
        'job-failed'
      );
    });
  });

  describe('search and filters', () => {
    it('should filter by search query', async () => {
      await component.loadMedia();
      fixture.detectChanges();

      component.searchQuery.set('character');
      const filtered = component.filteredItems();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].mediaId).toBe('img-abc123');
    });

    it('should clear search', async () => {
      await component.loadMedia();
      component.searchQuery.set('test');
      component.clearSearch();
      expect(component.searchQuery()).toBe('');
    });

    it('should filter by date range', async () => {
      await component.loadMedia();
      fixture.detectChanges();

      component.onFilterChange({
        category: 'all',
        elementIds: [],
        tagIds: [],
        dateFrom: new Date(2025, 0, 16),
        dateTo: null,
      });

      const filtered = component.filteredItems();
      expect(filtered).toHaveLength(2); // only items from 1/16 and 1/17
    });

    it('should filter by dateTo', async () => {
      await component.loadMedia();
      fixture.detectChanges();

      component.onFilterChange({
        category: 'all',
        elementIds: [],
        tagIds: [],
        dateFrom: null,
        dateTo: new Date(2025, 0, 15),
      });

      const filtered = component.filteredItems();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].mediaId).toBe('cover-1700000000000');
    });

    it('offers to clear the filters when nothing matches them', async () => {
      fixture.detectChanges();
      await component.loadMedia();
      component.onFilterChange({
        category: 'all',
        elementIds: [],
        tagIds: [],
        dateFrom: new Date(2030, 0, 1),
        dateTo: null,
      });
      fixture.detectChanges();

      const clear = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLButtonElement>('mat-card-content button');
      expect(clear?.textContent).toContain('Clear');
      clear?.click();
      expect(component.filteredItems()).toHaveLength(3);
    });

    it('should clear all filters', async () => {
      await component.loadMedia();
      component.onFilterChange({
        category: 'cover',
        elementIds: ['e1'],
        tagIds: ['t1'],
        dateFrom: new Date(),
        dateTo: new Date(),
      });

      component.clearAllFilters();

      const filters = component.filterState();
      expect(filters.category).toBe('all');
      expect(filters.elementIds).toEqual([]);
      expect(filters.tagIds).toEqual([]);
      expect(filters.dateFrom).toBeNull();
      expect(filters.dateTo).toBeNull();
    });
  });

  describe('element tag management', () => {
    it('should get tagged elements for media', () => {
      (
        mediaTagService.getElementsForMedia as ReturnType<typeof vi.fn>
      ).mockReturnValue(['el-1', 'el-2']);
      const result = component.getTaggedElements('media-1');
      expect(result).toEqual(['el-1', 'el-2']);
    });

    it('should remove a media tag', () => {
      component.removeMediaTag('media-1', 'el-1');
      expect(mediaTagService.removeTag).toHaveBeenCalledWith('media-1', 'el-1');
    });

    it('should add a media project tag', () => {
      component.addMediaProjectTag('media-1', 'tag-1');
      expect(mediaProjectTagService.addTag).toHaveBeenCalledWith(
        'media-1',
        'tag-1'
      );
    });

    it.each([
      ['offers a cross on each tag to writers', true, 2],
      ['offers no cross to somebody who can only read', false, 0],
    ])('%s', async (_, canWrite, crosses) => {
      const project = TestBed.inject(ProjectStateService);
      vi.spyOn(project, 'canWrite').mockReturnValue(canWrite);
      vi.mocked(mediaTagService.getElementsForMedia!).mockImplementation(id =>
        id === 'img-abc123' ? ['el-1'] : []
      );
      vi.mocked(mediaProjectTagService.getTagsForMedia!).mockImplementation(
        id => (id === 'img-abc123' ? ['tag-1'] : [])
      );
      vi.spyOn(TestBed.inject(TagService), 'allTags').mockReturnValue([
        { id: 'tag-1', name: 'Mood board', icon: 'mood', color: '#123456' },
      ]);

      fixture.detectChanges();
      await component.loadMedia();
      fixture.detectChanges();

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('mat-chip')).toHaveLength(2);
      expect(root.querySelectorAll('[matChipRemove]')).toHaveLength(crosses);

      component.removeMediaProjectTag('img-abc123', 'tag-1');
      expect(mediaProjectTagService.removeTag).toHaveBeenCalledTimes(
        crosses / 2
      );
    });

    it('should remove a media project tag', () => {
      component.removeMediaProjectTag('media-1', 'tag-1');
      expect(mediaProjectTagService.removeTag).toHaveBeenCalledWith(
        'media-1',
        'tag-1'
      );
    });

    it('should get project tags for media', () => {
      const mockTags = [
        { id: 'tag-1', name: 'Hero', icon: 'star', color: '#f00' },
      ];
      (tagService.allTags as ReturnType<typeof signal>).set(mockTags);
      (
        mediaProjectTagService.getTagsForMedia as ReturnType<typeof vi.fn>
      ).mockReturnValue(['tag-1']);
      const result = component.getProjectTags('media-1');
      expect(result).toEqual(mockTags);
    });

    it('should get available project tags (excluding already assigned)', () => {
      const mockTags = [
        { id: 'tag-1', name: 'Hero', icon: 'star', color: '#f00' },
        { id: 'tag-2', name: 'Villain', icon: 'skull', color: '#000' },
      ];
      (tagService.allTags as ReturnType<typeof signal>).set(mockTags);
      (
        mediaProjectTagService.getTagsForMedia as ReturnType<typeof vi.fn>
      ).mockReturnValue(['tag-1']);
      const result = component.getAvailableProjectTags('media-1');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('tag-2');
    });
  });

  describe('element filter toggling', () => {
    it('should toggle element filter on', () => {
      component.toggleElementFilter('el-1');
      expect(component.filterState().elementIds).toContain('el-1');
    });

    it('should toggle element filter off', () => {
      component.onFilterChange({
        ...component.filterState(),
        elementIds: ['el-1', 'el-2'],
      });
      component.toggleElementFilter('el-1');
      expect(component.filterState().elementIds).toEqual(['el-2']);
    });

    it('should toggle tag filter on', () => {
      component.toggleTagFilter('tag-1');
      expect(component.filterState().tagIds).toContain('tag-1');
    });

    it('should toggle tag filter off', () => {
      component.onFilterChange({
        ...component.filterState(),
        tagIds: ['tag-1'],
      });
      component.toggleTagFilter('tag-1');
      expect(component.filterState().tagIds).toEqual([]);
    });
  });

  describe('misc helpers', () => {
    it('should truncate long prompts', () => {
      const long = 'a'.repeat(100);
      expect(component.truncatePrompt(long, 50)).toBe('a'.repeat(50) + '...');
    });

    it('should not truncate short prompts', () => {
      expect(component.truncatePrompt('short')).toBe('short');
    });

    it('should get element name from project state', () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'el-1', name: 'My Character', type: 0, sortIndex: 0 },
      ] as never[]);
      expect(component.getElementName('el-1')).toBe('My Character');
      expect(component.getElementName('unknown')).toBe('Unknown');
    });

    it('should get element icon', () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'el-1',
          name: 'Char',
          type: 0,
          sortIndex: 0,
          schemaId: 'character-v1',
        },
      ] as never[]);
      expect(component.getElementIcon('el-1')).toBeTruthy();
    });
  });

  describe('openAddMedia', () => {
    function mockDialogs() {
      const dialog = TestBed.inject(MatDialog);
      return vi
        .spyOn(dialog, 'open')
        .mockReturnValue({ afterClosed: () => of(undefined) } as never);
    }

    function mockAiStatus(status: 'enabled' | 'disabled' | 'hidden') {
      vi.spyOn(
        TestBed.inject(SystemConfigService),
        'getAiImageGenerationStatus'
      ).mockReturnValue({ status });
    }

    it('should go straight to upload when AI generation is hidden', async () => {
      mockAiStatus('hidden');
      const open = mockDialogs();

      await component.openAddMedia();

      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toBe(FileUploadComponent);
    });

    const upload = async (file: File): Promise<Blob> => {
      mockAiStatus('hidden');
      vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
        afterClosed: () => of(file),
      } as never);
      await component.openAddMedia();
      const { saveMedia } = TestBed.inject(LocalStorageService);
      return vi.mocked(saveMedia).mock.calls[0][2];
    };

    it('should store a photo without what the camera wrote in it', async () => {
      const photo = photoFile('IMG_1.JPG', { orientation: 1, after: 'film' });

      const stored = await upload(photo);
      expect([...new Uint8Array(await stored.arrayBuffer())]).toEqual(
        photoBytes()
      );
    });

    it('should store any other file as it is', async () => {
      const film = new File(['film'], 'harbour.mp4', { type: 'video/mp4' });

      expect(await upload(film)).toBe(film);
    });

    it('should offer the upload/generate chooser when AI generation is available', async () => {
      mockAiStatus('enabled');
      const open = mockDialogs();

      await component.openAddMedia();

      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toBe(AddMediaDialogComponent);
      expect(open.mock.calls[0][1]).toMatchObject({
        data: { canGenerate: true },
      });
    });

    it('should not store the images of the generator a second time', async () => {
      mockAiStatus('enabled');
      vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue(
        closedDialog('generate') as MatDialogRef<unknown>
      );
      vi.mocked(
        TestBed.inject(DialogGatewayService).openImageGenerationDialog
      ).mockResolvedValue({
        saved: true,
        imageData: 'data:image/png;base64,abc123',
        mediaId: 'generated-1-0',
      });

      await component.openAddMedia();

      expect(dialogGateway.openImageGenerationDialog).toHaveBeenCalledOnce();
      expect(localStorage.saveMedia).not.toHaveBeenCalled();
    });
  });

  describe('viewImage result handling', () => {
    it('should handle delete result from image viewer', async () => {
      await component.loadMedia();
      fixture.detectChanges();

      const item = component.mediaItems()[0];
      (
        dialogGateway.openImageViewerDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue('delete');
      (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);

      await component.viewImage(item);

      expect(dialogGateway.openConfirmationDialog).toHaveBeenCalled();
      expect(localStorage.deleteMedia).toHaveBeenCalled();
    });
  });

  describe('findMediaUsages (via deleteMedia confirmation details)', () => {
    const TARGET_MEDIA_ID = 'img-abc123';
    const TARGET_MEDIA_URL = `media:${TARGET_MEDIA_ID}`;

    async function getUsagesFor(
      mediaId: string
    ): Promise<string[] | undefined> {
      await component.loadMedia();
      fixture.detectChanges();

      const item = component.mediaItems().find(m => m.mediaId === mediaId)!;
      await component.deleteMedia(item);

      const call = (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mock.calls.at(-1)?.[0] as { details?: string[] };
      return call?.details;
    }

    it('should detect cover image usage', async () => {
      (projectStateService.coverMediaId as ReturnType<typeof signal>).set(
        TARGET_MEDIA_ID
      );

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Used as the project cover image');
    });

    it('detects an image on the project home page', async () => {
      (projectStateService.homePage as ReturnType<typeof signal>).set({
        blocks: [
          {
            id: 'a',
            type: 'image',
            width: 'full',
            image: `media://${TARGET_MEDIA_ID}.png`,
          },
        ],
      });

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Shown on the project home page');
    });

    it('should detect canvas image usage', async () => {
      const canvasConfig = JSON.stringify({
        objects: [{ type: 'image', src: TARGET_MEDIA_URL }],
      });
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'canvas-1',
          name: 'Scene Board',
          type: 'CANVAS',
          sortIndex: 0,
          metadata: { canvasConfig },
        },
      ] as never[]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Placed on canvas "Scene Board"');
    });

    it("reads a canvas's current contents rather than its old metadata", async () => {
      const contents = (src: string) => ({
        layers: [{ id: 'l1' }],
        objects: [{ type: 'image', src }],
      });
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'canvas-1', name: 'New', type: 'CANVAS' },
        {
          id: 'canvas-2',
          name: 'Removed',
          type: 'CANVAS',
          metadata: {
            canvasConfig: JSON.stringify(contents(TARGET_MEDIA_URL)),
          },
        },
        { id: 'wb-1', name: 'Saltmere', type: 'WORLDBUILDING' },
      ] as never[]);
      vi.mocked(projectStateService.listCanvasIds!).mockReturnValue([
        'canvas-1',
        'canvas-2',
        'wb-1#map',
      ]);
      vi.mocked(projectStateService.getCanvasContents!).mockImplementation(
        id =>
          contents(
            id === 'canvas-2' ? 'media:other' : `media://${TARGET_MEDIA_ID}.png`
          ) as never
      );

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toEqual([
        'Placed on canvas "New"',
        'Placed on a canvas of element "Saltmere"',
      ]);
    });

    it('should not report canvas usage when image src does not match', async () => {
      const canvasConfig = JSON.stringify({
        objects: [{ type: 'image', src: 'media:other-image' }],
      });
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'canvas-1',
          name: 'Scene Board',
          type: 'CANVAS',
          sortIndex: 0,
          metadata: { canvasConfig },
        },
      ] as never[]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages ?? []).not.toContain('Placed on canvas "Scene Board"');
    });

    it('should silently skip canvas elements with malformed config', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'canvas-1',
          name: 'Bad Canvas',
          type: 'CANVAS',
          sortIndex: 0,
          metadata: { canvasConfig: 'not-json' },
        },
      ] as never[]);

      // Should not throw; usages list should not include the canvas
      const usages = await getUsagesFor(TARGET_MEDIA_ID);
      expect(usages ?? []).not.toContain('Placed on canvas "Bad Canvas"');
    });

    it('should detect an image on the canvas of a worldbuilding tab', async () => {
      const withImage = JSON.stringify({
        objects: [{ type: 'image', src: `media://${TARGET_MEDIA_ID}.png` }],
      });
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'wb-1',
          name: 'Saltmere',
          type: 'WORLDBUILDING',
          sortIndex: 0,
          metadata: {
            'canvasConfig#map': withImage,
            'canvasConfig#old%20map': withImage,
          },
        },
        {
          id: 'wb-2',
          name: 'Elsewhere',
          type: 'WORLDBUILDING',
          sortIndex: 1,
          metadata: { 'canvasConfig#map': '{"objects":[]}' },
        },
      ] as never[]);

      expect(await getUsagesFor(TARGET_MEDIA_ID)).toEqual([
        'Placed on a canvas of element "Saltmere"',
      ]);
    });

    it('should detect an image in a prose tab', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'wb-1', name: 'Elara', type: 'WORLDBUILDING', sortIndex: 0 },
        { id: 'wb-2', name: 'Other', type: 'WORLDBUILDING', sortIndex: 1 },
      ] as never[]);
      const image = (src: string) =>
        `<paragraph>Here: <image src="${src}"/></paragraph>`;
      worldbuildingService.openElementDocument.mockImplementation(id => {
        const ydoc = new Y.Doc();
        writeProseTabs(ydoc, {
          history: image(id === 'wb-1' ? TARGET_MEDIA_URL : 'media:other'),
        });
        return Promise.resolve({
          ydoc,
          provider: null,
          onProvider: () => () => {},
        });
      });

      expect(await getUsagesFor(TARGET_MEDIA_ID)).toEqual([
        'Embedded in the text of element "Elara"',
      ]);
    });

    it('should detect pictures of a visual novel', async () => {
      const reference = `media://${TARGET_MEDIA_ID}.png`;
      const novel = (id: string, name: string, config: object) => ({
        id,
        name,
        type: 'VISUAL_NOVEL',
        sortIndex: 0,
        metadata: novelConfigMetadata({ ...createNovelConfig(), ...config }),
      });
      const mara = { key: 'id:mara', color: '', side: 'auto' };
      const smile = { name: 'smile', image: reference };
      (projectStateService.elements as ReturnType<typeof signal>).set([
        novel('n1', 'Cover', { cover: reference }),
        novel('n2', 'Portrait', {
          cast: [{ ...mara, portrait: reference, expressions: [] }],
        }),
        novel('n3', 'Expression', {
          cast: [{ ...mara, portrait: '', expressions: [smile] }],
        }),
        novel('n4', 'Other', { cover: 'media://other.png' }),
      ] as never[]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toEqual(
        ['Cover', 'Portrait', 'Expression'].map(
          name => `Used in the visual novel "${name}"`
        )
      );
    });

    it('should detect the backdrop of a chapter', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-1', name: 'Arrival', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockResolvedValue([
        {
          type: 'story_step',
          attrs: { kind: 'background', src: `media://${TARGET_MEDIA_ID}.png` },
        },
      ]);

      expect(await getUsagesFor(TARGET_MEDIA_ID)).toEqual([
        'Embedded in document "Arrival"',
      ]);
    });

    it('skips broken objects on a canvas and still finds the image', async () => {
      const canvasConfig = JSON.stringify({
        objects: [
          null,
          { type: 'image' },
          { type: 'image', src: 7 },
          { type: 'image', src: TARGET_MEDIA_URL },
        ],
      });
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'canvas-1',
          name: 'Scene Board',
          type: 'CANVAS',
          sortIndex: 0,
          metadata: { canvasConfig },
        },
      ] as never[]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toEqual(['Placed on canvas "Scene Board"']);
    });

    it('should detect a worldbuilding identity image', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'wb-1', name: 'Elara', type: 'WORLDBUILDING', sortIndex: 0 },
        { id: 'wb-2', name: 'Other', type: 'WORLDBUILDING', sortIndex: 1 },
      ] as never[]);
      worldbuildingService.getIdentityData.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'wb-1'
            ? { image: `media://${TARGET_MEDIA_ID}.png` }
            : { image: 'media://img-other.png' }
        )
      );

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(worldbuildingService.getIdentityData).toHaveBeenCalledWith(
        'wb-1',
        'testuser',
        'test-project'
      );
      expect(usages).toEqual(['Image of element "Elara"']);
    });

    it('should detect a worldbuilding background image', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'wb-1', name: 'Elara', type: 'WORLDBUILDING', sortIndex: 0 },
      ] as never[]);
      worldbuildingService.getIdentityData.mockResolvedValue({
        image: 'data:image/png;base64,abc',
        appearance: {
          content: {
            type: 'image',
            mode: 'manual',
            dark: `media://${TARGET_MEDIA_ID}.jpg`,
          },
        },
      });

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toEqual(['Background of element "Elara"']);
    });

    it('should skip worldbuilding elements that cannot be read', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'wb-1', name: 'Elara', type: 'WORLDBUILDING', sortIndex: 0 },
      ] as never[]);
      worldbuildingService.getIdentityData.mockRejectedValue(new Error('x'));

      expect(await getUsagesFor(TARGET_MEDIA_ID)).toBeUndefined();
    });

    it('should detect document embedded image usage', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-1', name: 'Chapter 1', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockResolvedValue([
        {
          type: 'image',
          attrs: { src: TARGET_MEDIA_URL },
        },
      ]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Embedded in document "Chapter 1"');
    });

    it('should detect document embedded image nested in content', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-2', name: 'Chapter 2', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockResolvedValue([
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: TARGET_MEDIA_URL } }],
        },
      ]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Embedded in document "Chapter 2"');
    });

    it('should not report document usage when image src does not match', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-3', name: 'Chapter 3', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockResolvedValue([
        { type: 'image', attrs: { src: 'media:different-image' } },
      ]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages ?? []).not.toContain('Embedded in document "Chapter 3"');
    });

    it('should silently skip documents that throw on read', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-err', name: 'Broken Doc', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('read error'));

      // Should not throw; usage not reported
      const usages = await getUsagesFor(TARGET_MEDIA_ID);
      expect(usages ?? []).not.toContain('Embedded in document "Broken Doc"');
    });

    it('should detect element tag usage', async () => {
      (
        mediaTagService.getElementsForMedia as ReturnType<typeof vi.fn>
      ).mockReturnValue(['el-tagged']);
      (projectStateService.elements as ReturnType<typeof signal>).set([
        {
          id: 'el-tagged',
          name: 'My Character',
          type: 'WORLDBUILDING',
          sortIndex: 0,
        },
      ] as never[]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);

      expect(usages).toContain('Tagged on element "My Character"');
    });

    it('should not match an image node with no src attribute', async () => {
      (projectStateService.elements as ReturnType<typeof signal>).set([
        { id: 'doc-nosrc', name: 'No-src Doc', type: 'ITEM', sortIndex: 0 },
      ] as never[]);
      (
        documentService.getDocumentContent as ReturnType<typeof vi.fn>
      ).mockResolvedValue([
        // image node present but src is absent — covers the `src &&` false branch
        { type: 'image', attrs: {} },
      ]);

      const usages = await getUsagesFor(TARGET_MEDIA_ID);
      expect(usages ?? []).not.toContain('Embedded in document "No-src Doc"');
    });

    it('should return no usages when media is not referenced anywhere', async () => {
      const usages = await getUsagesFor(TARGET_MEDIA_ID);
      expect(usages).toBeUndefined(); // no usages → details is undefined
    });

    it('should return early with empty usages when project is missing', async () => {
      (projectStateService.project as ReturnType<typeof signal>).set(null);

      await component.loadMedia();
      // deleteMedia checks for project; call it with a synthetic item
      const item: MediaItem = {
        mediaId: TARGET_MEDIA_ID,
        filename: 'test.jpg',
        mimeType: 'image/jpeg',
        size: 1000,
        createdAt: '',
        isImage: true,
        url: '',
        category: 'inline',
        categoryLabel: 'Inline Image',
      };
      await component.deleteMedia(item);

      // With no project, confirmation is still shown but with no usages/details
      const call = (
        dialogGateway.openConfirmationDialog as ReturnType<typeof vi.fn>
      ).mock.calls.at(-1)?.[0] as { details?: string[] };
      expect(call?.details).toBeUndefined();
    });
  });
});
