import {
  ChangeDetectionStrategy,
  Component,
  Input,
  type OnDestroy,
  type OnInit,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { type Project } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { PopoutService } from '@services/core/popout.service';
import { SettingsService } from '@services/core/settings.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';
import { BehaviorSubject } from 'rxjs';

import { overrideComponentOnce } from '../../../../../testing/override-component-once';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { DocumentTabComponent } from './document-tab.component';

// Mock DocumentElementEditorComponent (with standalone: true)
@Component({
  selector: 'app-document-element-editor',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<div>Mock Document Editor</div>',
})
class MockDocumentElementEditorComponent implements OnInit, OnDestroy {
  @Input() documentId: string = '';
  @Input() tabsDisabled: boolean = false;

  ngOnInit(): void {
    console.log('Mock document editor initialized');
  }

  ngOnDestroy(): void {
    console.log('Mock document editor destroyed');
  }
}

// Mock DocumentBreadcrumbsComponent (standalone)
@Component({
  selector: 'app-document-breadcrumbs',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockDocumentBreadcrumbsComponent {
  @Input() elementId: string = '';
}

describe('DocumentTabComponent', () => {
  overrideComponentOnce(DocumentTabComponent, {
    set: {
      imports: [
        MockDocumentElementEditorComponent,
        MockDocumentBreadcrumbsComponent,
        MatIconModule,
        TranslocoModule,
      ],
    },
  });

  let component: DocumentTabComponent;
  let fixture: ComponentFixture<DocumentTabComponent>;
  let documentService: Partial<DocumentService>;
  let projectStateService: Partial<ProjectStateService>;
  let settingsService: Partial<SettingsService>;
  let syncQueueService: Partial<SyncQueueService>;
  let route: Partial<ActivatedRoute>;

  const mockProject = { id: 'p1', username: 'user', slug: 'proj' } as Project;
  // Mock route params
  let paramsSubject: BehaviorSubject<any>;

  beforeEach(async () => {
    // Set up mocked route params using convertToParamMap
    paramsSubject = new BehaviorSubject(
      convertToParamMap({
        tabId: 'doc1',
      })
    );

    // Set up mocked services
    documentService = {
      initializeSyncStatus: vi.fn(),
      disconnect: vi.fn(),
    };

    projectStateService = {
      project: signal(mockProject),
      openTabs: signal([]),
      selectedTabIndex: signal(0),
      elements: signal([]),
      isDocumentUnavailable: vi.fn().mockResolvedValue(false),
    };

    settingsService = {
      getSetting: vi.fn().mockReturnValue(true),
      showBreadcrumbs: signal(true),
    };

    syncQueueService = {
      syncAllProjects: vi.fn().mockResolvedValue(undefined),
      queueState: signal({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      }),
    };

    route = {
      paramMap: paramsSubject.asObservable(),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        MatIconModule,
        DocumentTabComponent,
        MockDocumentElementEditorComponent,
        MockDocumentBreadcrumbsComponent,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: DocumentService, useValue: documentService },
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: SettingsService, useValue: settingsService },
        { provide: SyncQueueService, useValue: syncQueueService },
        { provide: ActivatedRoute, useValue: route },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DocumentTabComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  // afterEach(() => {

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('fullDocumentId computed signal', () => {
    const mockProjectWithInfo = {
      username: 'testuser',
      slug: 'test-project',
      title: 'Test Project',
      createdDate: new Date().toISOString(),
      updatedDate: new Date().toISOString(),
      id: '123',
    } as Project;

    it('should return empty string when no tabs are open', () => {
      (projectStateService.openTabs as any).set([]);
      (projectStateService.selectedTabIndex as any).set(0);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('');
    });

    it('should return document ID when selectedTabIndex is 0 (first tab with element)', () => {
      const mockProject = {
        username: 'testuser',
        slug: 'test-project',
        title: 'Test Project',
        createdDate: new Date().toISOString(),
        updatedDate: new Date().toISOString(),
        id: '123',
      } as Project;
      (projectStateService.openTabs as any).set([{ element: { id: 'doc1' } }]);
      (projectStateService.selectedTabIndex as any).set(0);
      (projectStateService.project as any).set(mockProject);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('testuser:test-project:doc1');
    });

    it('should return empty string when tab has no element', () => {
      (projectStateService.openTabs as any).set([{}]);
      (projectStateService.selectedTabIndex as any).set(0);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('');
    });

    it('should return empty string when element id is empty', () => {
      (projectStateService.openTabs as any).set([{ element: { id: '' } }]);
      (projectStateService.selectedTabIndex as any).set(0);
      (projectStateService.project as any).set(mockProjectWithInfo);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('');
    });

    it('should return empty string when project is undefined', () => {
      (projectStateService.openTabs as any).set([{ element: { id: 'doc1' } }]);
      (projectStateService.selectedTabIndex as any).set(0);
      (projectStateService.project as any).set(undefined);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('');
    });

    it('should return properly formatted document ID when all data is available', () => {
      (projectStateService.openTabs as any).set([{ element: { id: 'doc1' } }]);
      (projectStateService.selectedTabIndex as any).set(0);
      (projectStateService.project as any).set(mockProjectWithInfo);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('testuser:test-project:doc1');
    });

    it('should return correct document ID for second tab', () => {
      (projectStateService.openTabs as any).set([
        { element: { id: 'doc1' } },
        { element: { id: 'doc2' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(1);
      (projectStateService.project as any).set(mockProjectWithInfo);

      const fullId = (component as any).fullDocumentId();
      expect(fullId).toBe('testuser:test-project:doc2');
    });
  });

  describe('useTabsDesktop', () => {
    it('should return settings value for useTabsDesktop', () => {
      const result = (component as any).useTabsDesktop();
      expect(settingsService.getSetting).toHaveBeenCalledWith(
        'useTabsDesktop',
        true
      );
      expect(result).toBe(true);
    });
  });

  describe('bareElementId computed signal', () => {
    it('returns empty string when no tabs are open', () => {
      (projectStateService.openTabs as any).set([]);
      (projectStateService.selectedTabIndex as any).set(0);
      expect((component as any).bareElementId()).toBe('');
    });

    it('returns the element id of the selected tab', () => {
      (projectStateService.openTabs as any).set([
        { element: { id: 'first' } },
        { element: { id: 'second' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(1);
      expect((component as any).bareElementId()).toBe('second');
    });

    it('returns empty string when the selected tab has no element', () => {
      (projectStateService.openTabs as any).set([{}]);
      (projectStateService.selectedTabIndex as any).set(0);
      expect((component as any).bareElementId()).toBe('');
    });

    it('returns empty string when selectedTabIndex is out of range', () => {
      (projectStateService.openTabs as any).set([{ element: { id: 'a' } }]);
      (projectStateService.selectedTabIndex as any).set(5);
      expect((component as any).bareElementId()).toBe('');
    });
  });

  describe('scene strip', () => {
    const openScene = (metadata: Record<string, string>) => {
      (projectStateService.elements as any).set([
        { id: 'doc', type: 'ITEM', parentId: null, metadata },
      ]);
      (projectStateService.openTabs as any).set([{ element: { id: 'doc' } }]);
      (projectStateService.selectedTabIndex as any).set(0);
    };

    it('is visible only for scenes', () => {
      openScene({ role: 'scene' });
      expect((component as any).sceneStripVisible()).toBe(true);
      openScene({ role: 'note' });
      expect((component as any).sceneStripVisible()).toBe(false);
      openScene({});
      expect((component as any).sceneStripVisible()).toBe(false);
    });

    it('reserves its height in the editor offset', () => {
      openScene({ role: 'scene' });
      // Breadcrumb (29px, shown for every resolvable element) plus strip.
      expect((component as any).headerOffset()).toBe(29 + 36);
      openScene({ role: 'note' });
      expect((component as any).headerOffset()).toBe(29);
    });
  });

  describe('breadcrumbVisible computed signal', () => {
    const openElement = (id: string) => {
      (projectStateService.openTabs as any).set([{ element: { id } }]);
      (projectStateService.selectedTabIndex as any).set(0);
    };

    it('is true for a root-level document (breadcrumb shows project root)', () => {
      (projectStateService.elements as any).set([
        { id: 'root-doc', parentId: null },
      ]);
      openElement('root-doc');
      expect((component as any).breadcrumbVisible()).toBe(true);
    });

    it('is true for a nested document', () => {
      (projectStateService.elements as any).set([
        { id: 'folder', parentId: null },
        { id: 'nested-doc', parentId: 'folder' },
      ]);
      openElement('nested-doc');
      expect((component as any).breadcrumbVisible()).toBe(true);
    });

    it('is false when the element cannot be resolved', () => {
      (projectStateService.elements as any).set([]);
      openElement('missing');
      expect((component as any).breadcrumbVisible()).toBe(false);
    });

    it('is false when breadcrumbs are disabled in settings', () => {
      (settingsService.showBreadcrumbs as any).set(false);
      (projectStateService.elements as any).set([
        { id: 'root-doc', parentId: null },
      ]);
      openElement('root-doc');
      expect((component as any).breadcrumbVisible()).toBe(false);
    });
  });

  describe('documentUnavailable', () => {
    it('should default to false', () => {
      expect((component as any).documentUnavailable()).toBe(false);
    });

    it('should set documentUnavailable to true when isDocumentUnavailable returns true', async () => {
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      (projectStateService.openTabs as any).set([
        { element: { id: 'remote-doc' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(0);

      // Wait for the async check to complete
      await vi.waitFor(() => {
        expect((component as any).documentUnavailable()).toBe(true);
      });
    });

    it('should set documentUnavailable to false when isDocumentUnavailable returns false', async () => {
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      (projectStateService.openTabs as any).set([
        { element: { id: 'local-doc' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(0);

      // Wait for the async check to complete
      await vi.waitFor(() => {
        expect(projectStateService.isDocumentUnavailable).toHaveBeenCalledWith(
          'local-doc',
          'document'
        );
      });
      expect((component as any).documentUnavailable()).toBe(false);
    });

    it('should reset documentUnavailable when switching to a tab without element', async () => {
      // First set to unavailable
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      (projectStateService.openTabs as any).set([
        { element: { id: 'remote-doc' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(0);

      await vi.waitFor(() => {
        expect((component as any).documentUnavailable()).toBe(true);
      });

      // Switch to tab without element
      (projectStateService.openTabs as any).set([{}]);
      (projectStateService.selectedTabIndex as any).set(0);

      await vi.waitFor(() => {
        expect((component as any).documentUnavailable()).toBe(false);
      });
    });
  });

  describe('triggerSync', () => {
    beforeEach(() => {
      // Put component into documentUnavailable state
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      (projectStateService.openTabs as any).set([
        { element: { id: 'remote-doc' } },
      ]);
      (projectStateService.selectedTabIndex as any).set(0);
    });

    it('calls syncAllProjects with the current project and priority document ID', async () => {
      await (component as any).triggerSync();
      expect(syncQueueService.syncAllProjects).toHaveBeenCalledWith(
        [mockProject],
        'user:proj:remote-doc'
      );
    });

    it('sets syncing to true during sync and false after', async () => {
      const syncPromise = (component as any).triggerSync();
      expect((component as any).syncing()).toBe(true);
      await syncPromise;
      expect((component as any).syncing()).toBe(false);
    });

    it('sets syncError when queueState reports failed projects', async () => {
      (syncQueueService.queueState as ReturnType<typeof signal>).set({
        isActive: false,
        totalProjects: 1,
        completedProjects: 0,
        failedProjects: 1,
        currentProjectKey: null,
      });
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBe(
        'Sync failed. Check your connection and try again.'
      );
    });

    it('clears syncError and re-checks availability on success', async () => {
      (syncQueueService.queueState as ReturnType<typeof signal>).set({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      });
      // After sync, document becomes available
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBeNull();
      expect((component as any).documentUnavailable()).toBe(false);
    });

    it('sets syncError when document still unavailable after successful sync', async () => {
      (syncQueueService.queueState as ReturnType<typeof signal>).set({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      });
      // Document still unavailable after sync
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBe(
        'Document still unavailable after sync. Try again.'
      );
    });

    it('does nothing if no project is loaded', async () => {
      (projectStateService.project as any).set(null);
      await (component as any).triggerSync();
      expect(syncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });
  });
  describe('room for the tab bar', () => {
    /** Puts the window into pop-out mode, as the service decides it once. */
    function enterPopoutMode(): void {
      const popout = TestBed.inject(PopoutService) as unknown as {
        popout: { set: (v: boolean) => void };
      };
      popout.popout.set(true);
    }

    it('reserves room while the tab bar is showing', () => {
      expect((component as any).tabsHidden()).toBe(false);
    });

    it('reserves none in a pop-out, which renders no tab bar', () => {
      // Reserving the tab bar's 50px here leaves the editor short of the
      // window and puts the status bar in the wrong place.
      enterPopoutMode();

      expect((component as any).tabsHidden()).toBe(true);
    });
  });
});
