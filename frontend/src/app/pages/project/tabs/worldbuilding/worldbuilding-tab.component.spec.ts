import { provideZonelessChangeDetection, signal } from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { SyncQueueService } from '@services/sync/sync-queue.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type Element,
  ElementType,
  type Project,
} from '../../../../../api-client';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { WorldbuildingTabComponent } from './worldbuilding-tab.component';

describe('WorldbuildingTabComponent', () => {
  let component: WorldbuildingTabComponent;
  let fixture: ComponentFixture<WorldbuildingTabComponent>;
  let mockProjectState: {
    project: ReturnType<typeof signal<Project | null>>;
    elements: ReturnType<typeof signal<Element[]>>;
    canWrite: ReturnType<typeof signal<boolean>>;
    isDocumentUnavailable: ReturnType<typeof vi.fn>;
  };
  let mockSyncQueueService: {
    syncAllProjects: ReturnType<typeof vi.fn>;
    queueState: ReturnType<typeof signal<any>>;
  };
  let paramMapSubject: BehaviorSubject<any>;

  const mockProject: Project = {
    id: 'test-project-id',
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    description: '',
    createdDate: '2024-01-01',
    updatedDate: '2024-01-01',
  };

  const mockElement: Element = {
    id: 'element-123',
    name: 'Test Character',
    type: ElementType.Worldbuilding,
    schemaId: 'character-v1',
    parentId: null,
    order: 0,
    level: 0,
    expandable: false,
    version: 1,
    metadata: {},
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  beforeEach(async () => {
    paramMapSubject = new BehaviorSubject(
      convertToParamMap({ tabId: 'element-123' })
    );

    mockProjectState = {
      project: signal<Project | null>(null),
      elements: signal<Element[]>([]),
      canWrite: signal<boolean>(true),
      isDocumentUnavailable: vi.fn().mockResolvedValue(false),
    };

    mockSyncQueueService = {
      syncAllProjects: vi.fn().mockResolvedValue(undefined),
      queueState: signal({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      }),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), WorldbuildingTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: SyncQueueService, useValue: mockSyncQueueService },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMapSubject.asObservable(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(WorldbuildingTabComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('ngOnInit', () => {
    it('should subscribe to route params and set element ID', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});

      fixture.detectChanges();

      expect(component['elementId']()).toBe('element-123');
      expect(consoleLogSpy).toHaveBeenCalledWith(
        '[DEBUG][WorldbuildingTab] Element ID from route params: element-123'
      );

      consoleLogSpy.mockRestore();
    });

    it('should set element type when element is found in project state', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      mockProjectState.elements.set([mockElement]);

      fixture.detectChanges();

      expect(component['elementType']()).toBe(ElementType.Worldbuilding);
      expect(consoleLogSpy).toHaveBeenCalledWith(
        '[DEBUG][WorldbuildingTab] Element type: WORLDBUILDING'
      );

      consoleLogSpy.mockRestore();
    });

    it('should warn when element is not found in project state', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      mockProjectState.elements.set([]);

      fixture.detectChanges();

      expect(component['elementType']()).toBeNull();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        '[WorldbuildingTab] Element not found yet: element-123, waiting for elements to load...'
      );

      consoleWarnSpy.mockRestore();
    });

    it('should handle empty tabId param', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      paramMapSubject.next(convertToParamMap({}));

      fixture.detectChanges();

      expect(component['elementId']()).toBe('');

      consoleLogSpy.mockRestore();
    });

    it('should update when route params change', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      fixture.detectChanges();

      expect(component['elementId']()).toBe('element-123');

      // Change route params
      paramMapSubject.next(convertToParamMap({ tabId: 'element-456' }));

      expect(component['elementId']()).toBe('element-456');
      expect(consoleLogSpy).toHaveBeenCalledWith(
        '[DEBUG][WorldbuildingTab] Element ID from route params: element-456'
      );

      consoleLogSpy.mockRestore();
    });
  });

  describe('project changes effect', () => {
    it('should update username and slug when project is set', () => {
      fixture.detectChanges();

      expect(component['username']()).toBeUndefined();
      expect(component['slug']()).toBeUndefined();

      mockProjectState.project.set(mockProject);
      fixture.detectChanges(); // Trigger effect

      expect(component['username']()).toBe('testuser');
      expect(component['slug']()).toBe('test-project');
    });

    it('should not update when project is null', () => {
      fixture.detectChanges();

      mockProjectState.project.set(null);

      expect(component['username']()).toBeUndefined();
      expect(component['slug']()).toBeUndefined();
    });
  });

  describe('elements changes effect', () => {
    it('should update element type when elements are loaded', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      fixture.detectChanges();

      expect(component['elementType']()).toBeNull();

      // Elements load
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges(); // Trigger effect

      expect(component['elementType']()).toBe(ElementType.Worldbuilding);
      expect(consoleLogSpy).toHaveBeenCalledWith(
        '[DEBUG][WorldbuildingTab] Element type loaded: WORLDBUILDING'
      );

      consoleLogSpy.mockRestore();
    });

    it('should not update element type if already set', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges();

      const callCount = consoleLogSpy.mock.calls.filter(call =>
        call[0]?.includes('Element type loaded')
      ).length;

      // Trigger elements change again
      mockProjectState.elements.set([mockElement]);

      const newCallCount = consoleLogSpy.mock.calls.filter(call =>
        call[0]?.includes('Element type loaded')
      ).length;

      expect(newCallCount).toBe(callCount);

      consoleLogSpy.mockRestore();
    });

    it('should not update if element ID does not match', () => {
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      const differentElement: Element = {
        ...mockElement,
        id: 'different-id',
      };

      fixture.detectChanges();
      mockProjectState.elements.set([differentElement]);

      expect(component['elementType']()).toBeNull();

      consoleLogSpy.mockRestore();
    });

    it('should handle empty elements array', () => {
      fixture.detectChanges();

      mockProjectState.elements.set([]);

      expect(component['elementType']()).toBeNull();
    });
  });

  describe('ngOnDestroy', () => {
    it('should unsubscribe from route params', () => {
      fixture.detectChanges();

      const subscription = component['paramSubscription'];
      expect(subscription).not.toBeNull();

      const unsubscribeSpy = vi.spyOn(subscription!, 'unsubscribe');

      component.ngOnDestroy();

      expect(unsubscribeSpy).toHaveBeenCalled();
      expect(component['paramSubscription']).toBeNull();
    });

    it('should handle null subscription gracefully', () => {
      fixture.detectChanges();
      component['paramSubscription'] = null;

      expect(() => component.ngOnDestroy()).not.toThrow();
    });
  });

  describe('breadcrumbVisible', () => {
    it('is true for a root-level element (breadcrumb shows project root)', () => {
      mockProjectState.elements.set([{ ...mockElement, parentId: null }]);
      fixture.detectChanges();
      expect(component['breadcrumbVisible']()).toBe(true);
    });

    it('is true for a nested element', () => {
      mockProjectState.elements.set([{ ...mockElement, parentId: 'folder' }]);
      fixture.detectChanges();
      expect(component['breadcrumbVisible']()).toBe(true);
    });

    it('is false when the element cannot be resolved', () => {
      mockProjectState.elements.set([]);
      fixture.detectChanges();
      expect(component['breadcrumbVisible']()).toBe(false);
    });
  });

  describe('findElement', () => {
    it('should find element by ID', () => {
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges();

      const found = component['findElement']('element-123');

      expect(found).toEqual(mockElement);
    });

    it('should return null when element not found', () => {
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges();

      const found = component['findElement']('non-existent-id');

      expect(found).toBeNull();
    });

    it('should return null for empty elements array', () => {
      mockProjectState.elements.set([]);
      fixture.detectChanges();

      const found = component['findElement']('element-123');

      expect(found).toBeNull();
    });

    it('should find element in array with multiple elements', () => {
      const elements: Element[] = [
        { ...mockElement, id: 'element-1' },
        { ...mockElement, id: 'element-2' },
        { ...mockElement, id: 'element-3' },
      ];

      mockProjectState.elements.set(elements);
      fixture.detectChanges();

      const found = component['findElement']('element-2');

      expect(found?.id).toBe('element-2');
    });
  });

  describe('template rendering', () => {
    it('should show worldbuilding editor when elementId and elementType are set', async () => {
      mockProjectState.project.set(mockProject);
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges();

      // Trigger the defer block
      const deferBlocks = await fixture.getDeferBlocks();
      await deferBlocks[0].render(DeferBlockState.Complete);

      const compiled = fixture.nativeElement;
      const editor = compiled.querySelector('app-worldbuilding-editor');

      expect(editor).toBeTruthy();
    });

    it('should show error message when elementId is not set', () => {
      paramMapSubject.next(convertToParamMap({}));
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const errorMessage = compiled.querySelector('.error-message');

      expect(errorMessage).toBeTruthy();
      expect(errorMessage.textContent).toContain(
        'Unable to load worldbuilding element'
      );
      expect(errorMessage.textContent).toContain('Not provided');
    });

    it('should show error message when elementType is not set', () => {
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const errorMessage = compiled.querySelector('.error-message');

      expect(errorMessage).toBeTruthy();
      expect(errorMessage.textContent).toContain('element-123');
    });
  });

  describe('documentUnavailable', () => {
    it('should default to false', () => {
      fixture.detectChanges();
      expect(component['documentUnavailable']()).toBe(false);
    });

    it('should show warning when document is unavailable', async () => {
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
      mockProjectState.project.set(mockProject);
      fixture.detectChanges();

      await vi.waitFor(() => {
        fixture.detectChanges();
        const compiled = fixture.nativeElement;
        const warning = compiled.querySelector(
          '[data-testid="unsynchronized-document-warning"]'
        );
        expect(warning).toBeTruthy();
      });

      expect(mockProjectState.isDocumentUnavailable).toHaveBeenCalledWith(
        'element-123',
        'worldbuilding'
      );
    });

    it('should not show warning when document is available', async () => {
      mockProjectState.isDocumentUnavailable.mockResolvedValue(false);
      mockProjectState.project.set(mockProject);
      mockProjectState.elements.set([mockElement]);
      fixture.detectChanges();

      await vi.waitFor(() => {
        fixture.detectChanges();
        const compiled = fixture.nativeElement;
        const warning = compiled.querySelector(
          '[data-testid="unsynchronized-document-warning"]'
        );
        expect(warning).toBeFalsy();
      });
    });
  });

  describe('while content may be missing', () => {
    const query = (selector: string): HTMLElement | null => {
      fixture.detectChanges();
      return fixture.nativeElement.querySelector(selector);
    };
    const editor = () => query('app-worldbuilding-editor');
    const warning = () =>
      query('[data-testid="unsynchronized-document-warning"]');

    beforeEach(() => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      mockProjectState.project.set(mockProject);
      mockProjectState.elements.set([mockElement]);
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('shows no form before it is known what the element holds', async () => {
      vi.useFakeTimers();
      mockProjectState.isDocumentUnavailable.mockReturnValue(
        new Promise(resolve => setTimeout(() => resolve(false), 9000))
      );

      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(8000);
      expect(editor()).toBeNull();
      expect(warning()).toBeNull();

      await vi.advanceTimersByTimeAsync(2000);
      vi.useRealTimers();
      await vi.waitFor(() => expect(editor()).not.toBeNull());
    });

    it.each([
      [
        'its content has arrived',
        () =>
          TestBed.inject(WorldbuildingService)['contentArrivalsSignal'].update(
            count => count + 1
          ),
      ],
      [
        'a cloud sync has ended',
        () => TestBed.inject(CloudSyncEngineService).lastSyncAt.set('now'),
      ],
    ])('looks again once %s', async (_when, arrive) => {
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
      await vi.waitFor(() => expect(warning()).not.toBeNull());

      mockProjectState.isDocumentUnavailable.mockResolvedValue(false);
      arrive();

      await vi.waitFor(() => expect(editor()).not.toBeNull());
      expect(warning()).toBeNull();
    });

    it.each([true, false])(
      'offers an empty sheet if nobody can be asked (Cloud Sync: %s)',
      async isCloudMode => {
        Object.assign(component, { isCloudMode: () => isCloudMode });
        mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
        const openAsEmpty = vi
          .spyOn(TestBed.inject(WorldbuildingService), 'openAsEmpty')
          .mockResolvedValue();
        await vi.waitFor(() => expect(warning()).not.toBeNull());

        query('[data-testid="open-empty-sheet-button"]')?.click();

        expect(openAsEmpty.mock.calls).toEqual(
          isCloudMode ? [['element-123', 'testuser', 'test-project']] : []
        );
      }
    );

    it('says when this browser cannot read it, until it can', async () => {
      const isUnreadable = signal(true);
      const notice = () => query('[data-testid="unreadable-entry"]');
      vi.spyOn(
        TestBed.inject(WorldbuildingService),
        'isUnreadable'
      ).mockImplementation(() => isUnreadable());
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
      await vi.waitFor(() => expect(notice()).not.toBeNull());
      expect(warning()).toBeNull();
      expect(editor()).toBeNull();

      mockProjectState.isDocumentUnavailable.mockResolvedValue(false);
      isUnreadable.set(false);

      await vi.waitFor(() => expect(editor()).not.toBeNull());
      expect(notice()).toBeNull();
    });

    it('waits for the server before it says that', async () => {
      vi.spyOn(
        TestBed.inject(WorldbuildingService),
        'isUnreadable'
      ).mockReturnValue(true);
      mockProjectState.isDocumentUnavailable.mockReturnValue(
        new Promise(() => {})
      );
      fixture.detectChanges();
      await fixture.whenStable();

      expect(query('[data-testid="unreadable-entry"]')).toBeNull();
    });

    it('leaves an open form alone', async () => {
      await vi.waitFor(() => expect(editor()).not.toBeNull());
      const open = editor();
      mockProjectState.isDocumentUnavailable.mockClear();
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);

      TestBed.inject(CloudSyncEngineService).lastSyncAt.set('now');
      fixture.detectChanges();
      await fixture.whenStable();

      expect(mockProjectState.isDocumentUnavailable).not.toHaveBeenCalled();
      expect(editor()).toBe(open);
    });
  });

  describe('triggerSync', () => {
    beforeEach(() => {
      mockProjectState.project.set(mockProject);
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
      fixture.detectChanges();
    });

    it('calls syncAllProjects with the current project and priority document ID', async () => {
      await (component as any).triggerSync();
      expect(mockSyncQueueService.syncAllProjects).toHaveBeenCalledWith(
        [mockProject],
        'testuser:test-project:element-123'
      );
    });

    it('sets syncing to true during sync and false after', async () => {
      const syncPromise = (component as any).triggerSync();
      expect((component as any).syncing()).toBe(true);
      await syncPromise;
      expect((component as any).syncing()).toBe(false);
    });

    it('sets syncError when queueState reports failed projects', async () => {
      mockSyncQueueService.queueState.set({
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

    it('clears syncError on successful sync where document becomes available', async () => {
      mockSyncQueueService.queueState.set({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      });
      mockProjectState.isDocumentUnavailable.mockResolvedValue(false);
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBeNull();
      expect((component as any).documentUnavailable()).toBe(false);
    });

    it('sets syncError when document still unavailable after successful sync', async () => {
      mockSyncQueueService.queueState.set({
        isActive: false,
        totalProjects: 1,
        completedProjects: 1,
        failedProjects: 0,
        currentProjectKey: null,
      });
      mockProjectState.isDocumentUnavailable.mockResolvedValue(true);
      await (component as any).triggerSync();
      expect((component as any).syncError()).toBe(
        'Document still unavailable after sync. Try again.'
      );
    });

    it('does nothing if no project is loaded', async () => {
      mockProjectState.project.set(null);
      await (component as any).triggerSync();
      expect(mockSyncQueueService.syncAllProjects).not.toHaveBeenCalled();
    });
  });

  it('does not take the user off an open tab when the project changes', () => {
    mockProjectState.project.set(mockProject);
    mockProjectState.elements.set([mockElement]);
    fixture.detectChanges();
    const setLocation = vi.spyOn(component['presence'], 'setActiveLocation');
    const setSelection = vi.spyOn(component['presence'], 'setSelection');

    mockProjectState.elements.set([{ ...mockElement, name: 'Renamed' }]);
    fixture.detectChanges();

    expect(setLocation).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
  });

  it('says where the user is again when a prose or canvas tab closes', async () => {
    mockProjectState.project.set(mockProject);
    mockProjectState.elements.set([mockElement]);
    fixture.detectChanges();
    const [editor] = await fixture.getDeferBlocks();
    await editor.render(DeferBlockState.Complete);
    const setLocation = vi.spyOn(component['presence'], 'setActiveLocation');

    fixture.debugElement
      .query(By.css('app-worldbuilding-editor'))
      .triggerEventHandler('contentTabClosed');

    expect(setLocation).toHaveBeenCalledWith({
      kind: 'worldbuilding',
      schemaId: 'character-v1',
    });
  });
});
