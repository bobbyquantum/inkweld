import { CommonModule } from '@angular/common';
import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockBehavior,
  TestBed,
} from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { ProjectsService } from '@inkweld/api/projects.service';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { type HomeBlock, type HomePage } from '@models/home-page';
import { HomePageDraftService } from '@services/project/home-page-draft.service';
import { afterAll, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { DialogGatewayService } from '../../../../services/core/dialog-gateway.service';
import { ProjectStateService } from '../../../../services/project/project-state.service';
import { RecentFilesService } from '../../../../services/project/recent-files.service';
import { HomeTabComponent } from './home-tab.component';

/* Convenience aliases for mocks */
type ProjectsApiMock = DeepMockProxy<ProjectsService>;
describe('HomeTabComponent', () => {
  let component: HomeTabComponent;
  let fixture: ComponentFixture<HomeTabComponent>;
  let projectStateService: Partial<ProjectStateService>;
  let recentFilesService: Partial<RecentFilesService>;
  let dialogGateway: Partial<DialogGatewayService>;

  const mockProject = {
    id: '1',
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    description: 'Test project description',
  } as Project;

  const mockRecentFiles = [
    {
      id: 'doc1',
      name: 'Recent Document 1',
      type: ElementType.Item,
    },
    {
      id: 'doc2',
      name: 'Recent Document 2',
      type: 'IMAGE',
    },
  ];

  // Mock URL.createObjectURL which isn't available in Jest environment
  const savedCreateObjectURL = globalThis.URL.createObjectURL;
  beforeAll(() => {
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('mock-blob-url');
  });

  afterAll(() => {
    globalThis.URL.createObjectURL = savedCreateObjectURL;
  });

  let mockRouter: Partial<Router>;

  let projectsApi: ProjectsApiMock;
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard'
  );

  const setupMockServices = () => {
    // Initialize signals for ProjectStateService
    const projectSignal = signal(mockProject);
    const elementsSignal = signal<Element[]>(
      mockRecentFiles.map((file, order) => ({
        id: file.id,
        name: file.name,
        type: ElementType.Item,
        parentId: null,
        order,
        level: 0,
        expandable: false,
        version: 0,
        metadata: {},
      }))
    );
    const coverMediaIdSignal = signal<string | undefined>(undefined);
    const pinnedElementIdsSignal = signal<string[]>([]);
    const canWriteSignal = signal<boolean>(true);

    // Mock Router
    mockRouter = {
      navigate: vi.fn().mockResolvedValue(true),
    };

    // Mock services
    projectStateService = {
      project: projectSignal,
      elements: elementsSignal,
      coverMediaId: coverMediaIdSignal,
      pinnedElementIds: pinnedElementIdsSignal,
      homePage: signal<HomePage | undefined>(undefined),
      canWrite: canWriteSignal,
      openDocument: vi.fn(),
      showEditProjectDialog: vi.fn(),
      openSystemTab: vi.fn().mockReturnValue({ index: 1, wasCreated: true }),
      selectTab: vi.fn(),
      updateProject: vi.fn(),
    };

    recentFilesService = {
      getRecentFilesForProject: vi.fn().mockReturnValue(mockRecentFiles),
    };

    // Use mockDeep for API services
    projectsApi = mockDeep<ProjectsService>();

    dialogGateway = {
      openNewElementDialog: vi.fn().mockResolvedValue(undefined),
      openImportProjectDialog: vi.fn().mockResolvedValue(undefined),
      openConfirmationDialog: vi.fn().mockResolvedValue(false),
    };
  };

  beforeEach(async () => {
    setupMockServices();

    await TestBed.configureTestingModule({
      // The document block has its own spec.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      imports: [
        translocoTestProvider(),
        CommonModule,
        MatButtonModule,
        MatIconModule,
        HomeTabComponent,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: mockRouter },
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: ProjectsService, useValue: projectsApi },
        { provide: RecentFilesService, useValue: recentFilesService },
        { provide: DialogGatewayService, useValue: dialogGateway },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(HomeTabComponent);
    component = fixture.componentInstance;

    // Wait for the effect to settle before detecting changes
    await Promise.resolve();

    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
    if (originalClipboardDescriptor) {
      Object.defineProperty(
        navigator,
        'clipboard',
        originalClipboardDescriptor
      );
    }
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display project title and description', () => {
    const titleElement = fixture.nativeElement.querySelector('h2');
    const descriptionElement = fixture.nativeElement.querySelector('p');

    expect(titleElement.textContent.trim()).toBe(mockProject.title);
    expect(descriptionElement.textContent.trim()).toBe(mockProject.description);
  });

  it('should handle recent document click', () => {
    const document = mockRecentFiles[0];
    const mockElement = {
      id: 'doc1',
      name: 'Recent Document 1',
      type: ElementType.Item,
      level: 0,
      order: 0,
      expandable: false,
      version: 1,
      metadata: {},
    } as Element;

    // Setup elements to include the document for lookup
    (projectStateService.elements as any).set([mockElement]);

    component.onRecentDocumentClick(document.id);

    expect(projectStateService.openDocument).toHaveBeenCalledWith(mockElement);
  });

  it('should navigate to a folder route for recent folders', () => {
    const folderElement = {
      id: 'folder-1',
      name: 'Recent Folder',
      type: ElementType.Folder,
      level: 0,
      order: 0,
      expandable: true,
      version: 1,
      metadata: {},
    } as Element;

    (projectStateService.elements as any).set([folderElement]);

    component.onRecentDocumentClick(folderElement.id);

    expect(mockRouter.navigate).toHaveBeenCalledWith([
      '/',
      mockProject.username,
      mockProject.slug,
      'folder',
      folderElement.id,
    ]);
  });

  it('should ignore recent document clicks when the element is missing', () => {
    component.onRecentDocumentClick('missing-doc');

    expect(projectStateService.openDocument).not.toHaveBeenCalled();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('should not navigate for recent document clicks when no project is loaded', () => {
    const mockElement = {
      id: 'doc1',
      name: 'Recent Document 1',
      type: ElementType.Item,
      level: 0,
      order: 0,
      expandable: false,
      version: 1,
      metadata: {},
    } as Element;

    (projectStateService.project as any).set(undefined);
    (projectStateService.elements as any).set([mockElement]);

    component.onRecentDocumentClick(mockElement.id);

    expect(projectStateService.openDocument).toHaveBeenCalledWith(mockElement);
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('should render the cover inside the single editable header card', () => {
    const header = fixture.nativeElement.querySelector(
      '[data-testid="project-cover-edit"]'
    );

    expect(header).toBeTruthy();
    expect(header.querySelector('app-project-cover')).toBeTruthy();
    expect(header.querySelector('h2').textContent.trim()).toBe(
      mockProject.title
    );
    expect(header.getAttribute('role')).toBe('button');
  });

  it('should not offer the start shortcuts, which duplicate the sidebar', () => {
    expect(fixture.nativeElement.querySelector('.start-actions')).toBeNull();
  });

  it('should drop the header edit affordance without write access', () => {
    (projectStateService.canWrite as ReturnType<typeof signal<boolean>>).set(
      false
    );
    fixture.detectChanges();

    const header = fixture.nativeElement.querySelector(
      '[data-testid="project-cover-edit"]'
    );

    expect(header.getAttribute('role')).toBeNull();
    expect(header.getAttribute('tabindex')).toBeNull();
    expect(header.querySelector('.project-header-edit')).toBeNull();
  });

  it('should display recent files when available', () => {
    const recentFilesList =
      fixture.nativeElement.querySelector('.recent-files-list');
    const recentFileItems =
      fixture.nativeElement.querySelectorAll('.recent-file-item');

    expect(recentFilesList).toBeTruthy();
    expect(recentFileItems).toHaveLength(2);
  });

  it('leaves out recent files that are no longer in the tree', () => {
    (projectStateService.elements as WritableSignal<Element[]>).update(
      elements => elements.filter(e => e.id !== 'doc2')
    );
    fixture.detectChanges();

    const names = [
      ...fixture.nativeElement.querySelectorAll('.recent-file-name'),
    ].map((el: HTMLElement) => el.textContent?.trim());
    expect(names).toEqual(['Recent Document 1']);
  });

  it('should display different icons based on document type', () => {
    const recentFileItems = fixture.nativeElement.querySelectorAll(
      '.recent-file-item mat-icon'
    );

    // First item is a document (ITEM)
    expect(recentFileItems[0].textContent.trim()).toBe('description');

    // Second item is an image
    expect(recentFileItems[1].textContent.trim()).toBe('image');
  });

  describe('Pinning', () => {
    const mockElement: Element = {
      id: 'elem-1',
      name: 'README',
      type: ElementType.Item,
      parentId: null,
      order: 0,
      level: 0,
      expandable: false,
      version: 0,
      metadata: {},
    };

    it('should not render the Pinned section at all when nothing is pinned', () => {
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="home-pinned-section"]'
        )
      ).toBeNull();
    });

    it('should render the Pinned section once something is pinned', () => {
      (
        projectStateService.elements as ReturnType<typeof signal<Element[]>>
      ).set([mockElement]);
      (
        projectStateService.pinnedElementIds as ReturnType<
          typeof signal<string[]>
        >
      ).set(['elem-1']);
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="home-pinned-section"]'
        )
      ).toBeTruthy();
    });

    it('pinnedElements should return empty array when no pins', () => {
      expect((component as any).pinnedElements()).toEqual([]);
    });

    it('pinnedElements should resolve elements from pinnedElementIds', () => {
      (
        projectStateService.elements as ReturnType<typeof signal<Element[]>>
      ).set([mockElement]);
      (
        projectStateService.pinnedElementIds as ReturnType<
          typeof signal<string[]>
        >
      ).set(['elem-1']);
      fixture.detectChanges();

      expect((component as any).pinnedElements()).toEqual([mockElement]);
    });

    it('pinnedElements should skip ids that have no matching element', () => {
      (
        projectStateService.elements as ReturnType<typeof signal<Element[]>>
      ).set([mockElement]);
      (
        projectStateService.pinnedElementIds as ReturnType<
          typeof signal<string[]>
        >
      ).set(['missing-id', 'elem-1']);
      fixture.detectChanges();

      expect((component as any).pinnedElements()).toEqual([mockElement]);
    });

    it('onPinnedElementClick should call openDocument and navigate', () => {
      component.onPinnedElementClick(mockElement);

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
      expect(mockRouter.navigate).toHaveBeenCalledWith([
        '/',
        mockProject.username,
        mockProject.slug,
        'document',
        mockElement.id,
      ]);
    });

    it('onPinnedElementClick should navigate to folder route for folder elements', () => {
      const folderElement: Element = {
        ...mockElement,
        type: ElementType.Folder,
      };
      component.onPinnedElementClick(folderElement);

      expect(mockRouter.navigate).toHaveBeenCalledWith([
        '/',
        mockProject.username,
        mockProject.slug,
        'folder',
        folderElement.id,
      ]);
    });

    it('onPinnedElementClick should not navigate when no project loaded', () => {
      (projectStateService.project as ReturnType<typeof signal>).set(null);
      component.onPinnedElementClick(mockElement);

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockElement
      );
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });
  });

  describe('custom home page', () => {
    const element = (
      id: string,
      type: ElementType,
      level: number
    ): Element => ({
      id,
      name: `Name of ${id}`,
      type,
      parentId: null,
      order: 0,
      level,
      expandable: type === ElementType.Folder,
      version: 0,
      metadata: {},
    });

    const show = (...blocks: HomeBlock[]) => {
      (
        projectStateService.homePage as WritableSignal<HomePage | undefined>
      ).set({ blocks });
      fixture.detectChanges();
    };

    const shownBlocks = () =>
      [...fixture.nativeElement.querySelectorAll('.home-block')].map(
        (block: HTMLElement) => block.dataset['testid']
      );

    const query = (testId: string): HTMLElement | null =>
      fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);

    beforeEach(() => {
      (projectStateService.elements as WritableSignal<Element[]>).set([
        element('cast', ElementType.Folder, 0),
        element('ann', ElementType.Worldbuilding, 1),
        element('empty', ElementType.Folder, 0),
        element('start', ElementType.Item, 0),
      ]);
    });

    it('shows the chosen blocks in order, with their headings', () => {
      show(
        {
          id: 't',
          type: 'text',
          width: 'half',
          title: 'Read first',
          markdown: 'Hello **you**',
        },
        { id: 'l', type: 'links', width: 'full', elementIds: ['start'] },
        { id: 'f', type: 'folder', width: 'full', elementId: 'cast' },
        { id: 'd', type: 'document', width: 'full', elementId: 'start' }
      );

      expect(shownBlocks()).toEqual([
        'home-block-text',
        'home-block-links',
        'home-block-folder',
        'home-block-document',
      ]);
      expect(query('home-block-text')?.classList).toContain('half');
      expect(
        query('home-block-text')?.querySelector('h3')?.textContent?.trim()
      ).toBe('Read first');
      expect(
        query('home-block-text')?.querySelector('strong')?.textContent
      ).toBe('you');
      expect(query('home-block-links')?.querySelector('h3')).toBeNull();
      expect(query('home-link-Name of ann')).toBeTruthy();
    });

    it('opens a folder or document from its heading', () => {
      show({ id: 'f', type: 'folder', width: 'full', elementId: 'cast' });

      query('home-block-open')?.click();

      expect(mockRouter.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
        'folder',
        'cast',
      ]);
    });

    it('leaves out blocks with nothing to show', () => {
      show(
        { id: 'p', type: 'pinned', width: 'full' },
        { id: 't', type: 'text', width: 'full', markdown: '  ' },
        { id: 'i', type: 'image', width: 'full' },
        { id: 'l', type: 'links', width: 'full', elementIds: ['gone'] },
        { id: 'f1', type: 'folder', width: 'full', elementId: 'empty' },
        { id: 'f2', type: 'folder', width: 'full', elementId: 'start' },
        { id: 'd1', type: 'document', width: 'full', elementId: 'gone' },
        { id: 'd2', type: 'document', width: 'full', elementId: 'cast' },
        { id: 'd3', type: 'document', width: 'full' },
        { id: 'r', type: 'recent', width: 'full' }
      );

      expect(shownBlocks()).toEqual(['home-block-recent']);
    });

    it('swaps the page for the editor, and shows the draft in the preview', () => {
      query('customize-home-button')?.click();
      fixture.detectChanges();
      expect(query('home-editor')).toBeTruthy();
      expect(query('customize-home-button')).toBeNull();
      expect(shownBlocks()).toEqual([]);

      TestBed.inject(HomePageDraftService).update(() => [
        { id: 't', type: 'text', width: 'full', markdown: 'Draft' },
      ]);
      query('home-editor-preview')?.querySelector('button')?.click();
      fixture.detectChanges();
      expect(shownBlocks()).toEqual(['home-block-text']);
      expect(
        fixture.nativeElement
          .querySelector('.home-blocks')
          .hasAttribute('inert')
      ).toBe(true);
    });

    it('moves focus into the editor and back', async () => {
      document.body.append(fixture.nativeElement as HTMLElement);
      query('customize-home-button')?.click();
      await fixture.whenStable();
      expect(document.activeElement?.className).toBe('editor-title');

      query('home-editor-cancel')?.click();
      await fixture.whenStable();
      expect(document.activeElement).toBe(query('customize-home-button'));
    });

    it('offers customizing only with write access', () => {
      expect(query('customize-home-button')).toBeTruthy();
      (projectStateService.canWrite as WritableSignal<boolean>).set(false);
      fixture.detectChanges();
      expect(query('customize-home-button')).toBeNull();
    });
  });
});
