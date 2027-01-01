import {
  ChangeDetectionStrategy,
  Component,
  Input,
  type OnDestroy,
  type OnInit,
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { PopoutService } from '@services/core/popout.service';
import { SettingsService } from '@services/core/settings.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';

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
  let elements: WritableSignal<Element[]>;
  let isLoading: WritableSignal<boolean>;
  let settingsService: Partial<SettingsService>;
  let syncQueueService: Partial<SyncQueueService>;
  const mockProject = { id: 'p1', username: 'user', slug: 'proj' } as Project;

  /** Puts a document into the project. The page's address names `doc1`. */
  function addDocument(id: string, rest: Partial<Element> = {}): void {
    const element = { id, type: ElementType.Item, parentId: null, ...rest };
    elements.update(list => [...list, element as Element]);
  }

  beforeEach(async () => {
    elements = signal([]);
    isLoading = signal(false);

    // Set up mocked services
    documentService = {
      syncDocumentToServer: vi.fn().mockResolvedValue('digest'),
      initializeSyncStatus: vi.fn(),
      disconnect: vi.fn(),
    };

    projectStateService = {
      project: signal(mockProject),
      elements,
      isLoading,
      isDocumentUnavailable: vi.fn().mockResolvedValue(false),
    };

    settingsService = {
      getSetting: vi.fn().mockReturnValue(true),
      showBreadcrumbs: signal(true),
    };

    syncQueueService = {
      syncAllProjects: vi.fn().mockResolvedValue(undefined),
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
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap({ tabId: 'doc1' }) },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DocumentTabComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('the document on the page', () => {
    const bareId = () => (component as any).bareElementId() as string;
    const fullId = () => (component as any).fullDocumentId() as string;

    it('is the one the address names, once the project has it', () => {
      expect(bareId()).toBe('');
      expect(fullId()).toBe('');

      addDocument('doc1');
      expect(bareId()).toBe('doc1');
      expect(fullId()).toBe('user:proj:doc1');
    });

    it('waits until the project has loaded', () => {
      isLoading.set(true);
      addDocument('doc1');
      expect(bareId()).toBe('');

      isLoading.set(false);
      expect(bareId()).toBe('doc1');
    });

    it('has no full id without a project', () => {
      addDocument('doc1');
      (projectStateService.project as any).set(undefined);
      expect(fullId()).toBe('');
    });

    it('stays while the document is in the Trash or the project loads again', () => {
      addDocument('doc1');
      expect(bareId()).toBe('doc1');

      elements.set([]);
      expect(bareId()).toBe('doc1');

      isLoading.set(true);
      expect(bareId()).toBe('doc1');
    });

    it('is never an entry of another kind, whose fields would open as text', () => {
      elements.set([
        { id: 'doc1', type: ElementType.Worldbuilding } as Element,
        { id: 'doc2', type: ElementType.Item } as Element,
      ]);
      expect(bareId()).toBe('');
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

  describe('scene strip', () => {
    const openScene = (metadata: Record<string, string>) => {
      elements.set([]);
      addDocument('doc1', { metadata });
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
    const isVisible = () => (component as any).breadcrumbVisible() as boolean;

    it('is true for a root-level document (breadcrumb shows project root)', () => {
      addDocument('doc1');
      expect(isVisible()).toBe(true);
    });

    it('is true for a nested document', () => {
      addDocument('folder', { type: ElementType.Folder });
      addDocument('doc1', { parentId: 'folder' });
      expect(isVisible()).toBe(true);
    });

    it('is false when the element cannot be resolved', () => {
      expect(isVisible()).toBe(false);
    });

    it('is false when breadcrumbs are disabled in settings', () => {
      (settingsService.showBreadcrumbs as any).set(false);
      addDocument('doc1');
      expect(isVisible()).toBe(false);
    });
  });

  describe('documentUnavailable', () => {
    it('should set documentUnavailable to true when isDocumentUnavailable returns true', async () => {
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      addDocument('doc1');

      // Wait for the async check to complete
      await vi.waitFor(() => {
        expect((component as any).documentUnavailable()).toBe(true);
      });
    });

    it('should set documentUnavailable to false when isDocumentUnavailable returns false', async () => {
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      addDocument('doc1');

      // Wait for the async check to complete
      await vi.waitFor(() => {
        expect(projectStateService.isDocumentUnavailable).toHaveBeenCalledWith(
          'doc1',
          'document'
        );
      });
      expect((component as any).documentUnavailable()).toBe(false);
    });
  });

  describe('triggerSync', () => {
    beforeEach(() => {
      // Put component into documentUnavailable state
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(true);
      addDocument('doc1');
    });

    it('fetches the document first, then the rest of the project', async () => {
      await (component as any).triggerSync();
      expect(documentService.syncDocumentToServer).toHaveBeenCalledWith(
        'user:proj:doc1'
      );
      expect(syncQueueService.syncAllProjects).toHaveBeenCalledWith([
        mockProject,
      ]);
    });

    it('sets syncing to true during sync and false after', async () => {
      const syncPromise = (component as any).triggerSync();
      expect((component as any).syncing()).toBe(true);
      await syncPromise;
      expect((component as any).syncing()).toBe(false);
    });

    it('sets syncError when the document could not be fetched', async () => {
      vi.mocked(documentService.syncDocumentToServer!).mockRejectedValue(
        new Error('down')
      );
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBe(
        'Sync failed. Check your connection and try again.'
      );
    });

    it('clears syncError and re-checks availability on success', async () => {
      // After sync, document becomes available
      (
        projectStateService.isDocumentUnavailable as ReturnType<typeof vi.fn>
      ).mockResolvedValue(false);
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBeNull();
      expect((component as any).documentUnavailable()).toBe(false);
    });

    it('sets syncError when document still unavailable after successful sync', async () => {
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
