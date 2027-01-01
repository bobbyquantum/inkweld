import { CdkDrag } from '@angular/cdk/drag-drop';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import { CommonModule } from '@angular/common';
import {
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  NavigationEnd,
  NavigationStart,
  provideRouter,
  Router,
  RouterModule,
  withRouterConfig,
} from '@angular/router';
import { ElementType } from '@inkweld/index';
import { type Element, type Project } from '@inkweld/index';
import { of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { touchEvent } from '../../../../testing/touch-event';
import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../../models/document-sync-state';
import { DialogGatewayService } from '../../../services/core/dialog-gateway.service';
import { PopoutService } from '../../../services/core/popout.service';
import { DocumentService } from '../../../services/project/document.service';
import {
  type AppTab,
  ProjectStateService,
} from '../../../services/project/project-state.service';
import { WorldbuildingService } from '../../../services/worldbuilding/worldbuilding.service';
import { TabInterfaceComponent } from './tab-interface.component';

@Component({ selector: 'app-page-stub', template: '' })
class PageStubComponent {}

describe('TabInterfaceComponent', () => {
  let component: TabInterfaceComponent;
  let fixture: ComponentFixture<TabInterfaceComponent>;
  let projectStateService: Partial<ProjectStateService>;
  let documentService: Partial<DocumentService>;
  let dialogGatewayService: Partial<DialogGatewayService>;
  let worldbuildingService: Partial<WorldbuildingService>;
  let router: Partial<Router>;
  let activatedRoute: Partial<ActivatedRoute>;
  let dialog: Partial<MatDialog>;
  // Router events (NavigationStart, NavigationEnd, etc.) for the
  // pending-navigation guard tests.
  let routerEvents: Subject<NavigationEnd | NavigationStart>;

  // Mock data
  const mockProject = {
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
  } as Project;

  const mockDocuments: Element[] = [
    {
      id: 'doc1',
      name: 'Document 1',
      type: ElementType.Item,
      level: 0,
      order: 0,
      version: 1,
      expandable: false,
      metadata: {},
      parentId: null,
    },
    {
      id: 'doc2',
      name: 'Document 2',
      type: ElementType.Folder,
      level: 0,
      order: 1,
      version: 1,
      expandable: true,
      metadata: {},
      parentId: null,
    },
  ];

  const mockTabs: AppTab[] = [
    {
      id: 'doc1',
      name: 'Document 1',
      type: 'document',
      element: mockDocuments[0],
    },
    {
      id: 'doc2',
      name: 'Document 2',
      type: 'folder',
      element: mockDocuments[1],
    },
  ];

  const setupMockServices = () => {
    // Initialize signals
    const projectSignal = signal(mockProject);
    const openDocumentsSignal = signal<Element[]>([...mockDocuments]);
    const openTabsSignal = signal<AppTab[]>([...mockTabs]);
    const selectedTabIndexSignal = signal<number>(0);
    const isLoadingSignal = signal<boolean>(false);
    const elementsSignal = signal<Element[]>([...mockDocuments]);

    // Mock project state service
    projectStateService = {
      project: projectSignal,
      openDocuments: openDocumentsSignal,
      openTabs: openTabsSignal,
      selectedTabIndex: selectedTabIndexSignal,
      isLoading: isLoadingSignal,
      elements: elementsSignal,
      canWrite: signal(true),
      isOwner: signal(false),
      openDocument: vi.fn(),
      closeDocument: vi.fn(),
      closeTab: vi.fn(),
      renameNode: vi.fn(),
      openSystemTab: vi.fn(),
      openHomeTab: vi.fn(),
      reorderTabs: vi.fn(),
      selectTab: vi.fn((index: number) => selectedTabIndexSignal.set(index)),
      togglePin: vi.fn(),
    };

    // Mock document service
    documentService = {
      initializeSyncStatus: vi.fn(),
      disconnect: vi.fn(),
      getSyncStatusSignal: vi
        .fn()
        .mockReturnValue(() => DocumentSyncState.Synced), // Default mock
    };

    // Mock dialog gateway service
    dialogGatewayService = {
      openRenameDialog: vi.fn().mockResolvedValue('New Name'),
    };

    // Mock router
    routerEvents = new Subject<NavigationEnd | NavigationStart>();
    router = {
      navigate: vi.fn().mockResolvedValue(true),
      events: routerEvents.asObservable(),
      url: '/testuser/test-project',
    };

    // Mock activated route with childRoutes for tab ID extraction
    activatedRoute = {
      root: {
        firstChild: {
          firstChild: {
            outlet: 'primary',
            snapshot: {
              paramMap: convertToParamMap({ tabId: null }),
            },
          },
        },
      },
      paramMap: of(convertToParamMap({})),
    } as unknown as ActivatedRoute;

    // Mock worldbuilding service
    worldbuildingService = {
      getSchemaById: vi.fn().mockReturnValue(null),
    };

    // Mock dialog
    dialog = {
      open: vi.fn().mockReturnValue({
        afterClosed: () => of(true),
      }),
    };
  };

  beforeEach(async () => {
    setupMockServices();

    await TestBed.configureTestingModule({
      declarations: [],
      imports: [
        translocoTestProvider(),
        TabInterfaceComponent,
        MatTabsModule,
        MatIconModule,
        MatButtonModule,
        RouterModule,
        MatMenuModule,
        CommonModule,
        CdkContextMenuTrigger,
        CdkMenu,
        CdkMenuItem,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: DocumentService, useValue: documentService },
        { provide: DialogGatewayService, useValue: dialogGatewayService },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: activatedRoute },
        { provide: MatDialog, useValue: dialog },
        { provide: WorldbuildingService, useValue: worldbuildingService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TabInterfaceComponent);
    component = fixture.componentInstance;

    // Override the initialSyncDone to avoid the effect that might update the index
    (component as any).initialSyncDone = true;

    fixture.detectChanges();
  });

  it('names each tab close button after its tab', () => {
    const closeButtons = Array.from(
      (
        fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>('.close-tab-button')
    );

    expect(closeButtons.length).toBeGreaterThan(0);
    const labels = closeButtons.map(b => b.getAttribute('aria-label'));
    expect(labels).toContain('Close Document 1');
  });

  it('should change tab when onTabChange is called', () => {
    const selectTabSpy = vi.spyOn(projectStateService as any, 'selectTab');
    component.onTabChange(1);
    expect(selectTabSpy).toHaveBeenCalledWith(1);
  });

  it('should close a tab when closeTab is called', () => {
    component.closeTab(1);
    expect(projectStateService.closeTab).toHaveBeenCalledWith(1); // Direct index, no offset
  });

  it('should navigate to previous tab when current tab is closed', () => {
    // Set current tab to 1 (second tab)
    (projectStateService.selectedTabIndex as any).set(1);
    fixture.detectChanges();

    // Mock tab change method
    vi.spyOn(component, 'onTabChange');

    // Close the current tab
    component.closeTab(1);

    // Should navigate to tab 0
    expect(component.onTabChange).toHaveBeenCalledWith(0);
    expect(projectStateService.closeTab).toHaveBeenCalledWith(1); // Direct index
  });

  it('should not close the last remaining tab', () => {
    // Set up with only one tab
    (projectStateService.openTabs as any).set([mockTabs[0]]);
    fixture.detectChanges();

    component.closeTab(0);
    expect(projectStateService.closeTab).not.toHaveBeenCalled();
  });

  it('should handle click event when closing a tab', () => {
    const mockEvent = new MouseEvent('click');
    vi.spyOn(mockEvent, 'preventDefault');
    vi.spyOn(mockEvent, 'stopPropagation');

    component.closeTab(1, mockEvent);

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(mockEvent.stopPropagation).toHaveBeenCalled();
  });

  it('should open a document', () => {
    const document = mockDocuments[0];
    component.openDocument(document);

    expect(documentService.initializeSyncStatus).toHaveBeenCalledWith(
      `${mockProject.username}:${mockProject.slug}:${document.id}`
    );
    expect(projectStateService.openDocument).toHaveBeenCalledWith(document);
  });

  it('should rename a tab element', async () => {
    const tab = mockTabs[0];
    const newName = 'New Document Name';
    (dialogGatewayService.openRenameDialog as Mock).mockResolvedValue(newName);

    await component.onRenameTabElement(tab);

    expect(dialogGatewayService.openRenameDialog).toHaveBeenCalledWith({
      currentName: tab.name,
      title: 'Rename Document',
    });
    expect(projectStateService.renameNode).toHaveBeenCalledWith(
      tab.element,
      newName
    );
  });

  it('should emit importRequested when onImportRequested is called', () => {
    vi.spyOn(component.importRequested, 'emit');
    component.onImportRequested();
    expect(component.importRequested.emit).toHaveBeenCalled();
  });

  it('should open a system tab', () => {
    component.openSystemTab('media');
    expect(projectStateService.openSystemTab).toHaveBeenCalledWith('media');
  });

  it('should update selected tab from URL', () => {
    const mockRoute = {
      root: {
        firstChild: {
          firstChild: {
            outlet: 'primary',
            snapshot: {
              paramMap: {
                has: () => true,
                get: () => 'doc2',
              },
            },
          },
        },
      },
    };

    (component as any)['route'] = mockRoute as any;

    // Mock selectTab method
    const selectTabSpy = vi.spyOn(projectStateService as any, 'selectTab');

    component.updateSelectedTabFromUrl();

    expect(selectTabSpy).toHaveBeenCalledWith(1);
  });

  it('should open publish-plan tab by ID when URL matches /publish-plan/:id', () => {
    const planId = 'plan-abc-123';
    const publishPlanTab: AppTab = {
      id: `publish-plan-${planId}`,
      name: 'My Plan',
      type: 'publishPlan',
      publishPlan: { id: planId, name: 'My Plan' } as any,
    };

    (projectStateService.openTabs as any).set([
      { id: 'home', name: 'Home', type: 'system', systemType: 'home' },
      publishPlanTab,
    ]);

    (router as any).url = `/testuser/test-project/publish-plan/${planId}`;

    const selectTabSpy = vi.spyOn(projectStateService as any, 'selectTab');
    component.updateSelectedTabFromUrl();

    expect(selectTabSpy).toHaveBeenCalledWith(1);
  });

  it('should use publish-plan- prefix (not publishPlan-) when extracting plan ID from tab.id', () => {
    const planId = 'plan-xyz';
    // Tab has no publishPlan object, falls back to tab.id.replaceAll('publish-plan-', '')
    const publishPlanTab: AppTab = {
      id: `publish-plan-${planId}`,
      name: 'My Plan',
      type: 'publishPlan',
      publishPlan: undefined,
    };

    (projectStateService.openTabs as any).set([
      { id: 'home', name: 'Home', type: 'system', systemType: 'home' },
      publishPlanTab,
    ]);

    (router as any).url = `/testuser/test-project/publish-plan/${planId}`;

    const selectTabSpy = vi.spyOn(projectStateService as any, 'selectTab');
    component.updateSelectedTabFromUrl();

    expect(selectTabSpy).toHaveBeenCalledWith(1);
  });

  it('should navigate to publish-plan/:id URL using tab.id slice when publishPlan object is absent', () => {
    const planId = 'plan-fallback-id';
    const publishPlanTab: AppTab = {
      id: `publish-plan-${planId}`,
      name: 'Fallback Plan',
      type: 'publishPlan',
      publishPlan: undefined,
    };

    (projectStateService.openTabs as any).set([
      { id: 'home', name: 'Home', type: 'system', systemType: 'home' },
      publishPlanTab,
    ]);

    // Trigger the selected-tab effect by selecting the publishPlan tab
    (projectStateService.selectedTabIndex as any).set(1);
    fixture.detectChanges();

    expect(router.navigate).toHaveBeenCalledWith([
      '/',
      'testuser',
      'test-project',
      'publish-plan',
      planId,
    ]);
  });

  it('should open home tab when URL has no tabId and no home tab exists', () => {
    const mockRoute = {
      root: {
        firstChild: {
          firstChild: {
            outlet: 'primary',
            snapshot: {
              paramMap: {
                has: () => false,
                get: () => null,
              },
            },
          },
        },
      },
    };

    (component as any)['route'] = mockRoute as any;

    // Set up with no home tab
    (projectStateService.openTabs as any).set([mockTabs[0]]); // Just a regular doc

    component.updateSelectedTabFromUrl();

    // Should call openHomeTab since there's no home tab
    expect(projectStateService.openHomeTab).toHaveBeenCalled();
  });

  it('should handle router navigation events', () => {
    vi.spyOn(component, 'updateSelectedTabFromUrl');

    // Set initialSyncDone to true to allow the navigation event handler to run
    component['initialSyncDone'] = true;

    // Create a navigation end event
    const navigationEndEvent = new NavigationEnd(1, 'test', 'test');
    routerEvents.next(navigationEndEvent);

    expect(component.updateSelectedTabFromUrl).toHaveBeenCalled();
  });

  it('does not navigate from stale state while a navigation is pending', async () => {
    // Effects already flushed once during beforeEach (which may have
    // triggered a navigation) — start from a clean slate.
    (router.navigate as any).mockClear();

    // A navigation to /publish-plans started (lazy chunk still loading).
    routerEvents.next(
      new NavigationStart(1, '/testuser/test-project/publish-plans')
    );

    // While it is in flight, loadProject finishes: isLoading flips false and
    // restore-tabs re-selects a tab.
    (projectStateService.isLoading as any).set(false);
    (projectStateService.selectedTabIndex as any).set(0);
    fixture.detectChanges();
    await Promise.resolve();

    // The navigation effect must NOT have issued a competing navigation
    // (it would cancel the in-flight one and strand the app on Home).
    expect(router.navigate).not.toHaveBeenCalled();

    // The pending navigation commits.
    routerEvents.next(
      new NavigationEnd(
        1,
        '/testuser/test-project/publish-plans',
        '/testuser/test-project/publish-plans'
      )
    );

    // Once committed, the effects may act again: a later selection change
    // must navigate normally.
    (router.navigate as any).mockClear();
    (projectStateService.selectedTabIndex as any).set(1);
    fixture.detectChanges();
    await new Promise(res => setTimeout(res, 0));
    expect(router.navigate).toHaveBeenCalled();
  });

  describe('a page whose code cannot be loaded', () => {
    const loadPage = vi.fn();

    /** The component with a real router, on the first of the two tabs. */
    async function openFirstTab(): Promise<Router> {
      TestBed.resetTestingModule();
      setupMockServices();
      loadPage.mockReset();
      TestBed.configureTestingModule({
        imports: [translocoTestProvider(), TabInterfaceComponent],
        providers: [
          provideZonelessChangeDetection(),
          { provide: ProjectStateService, useValue: projectStateService },
          { provide: DocumentService, useValue: documentService },
          { provide: DialogGatewayService, useValue: dialogGatewayService },
          { provide: WorldbuildingService, useValue: worldbuildingService },
          provideRouter(
            [
              {
                path: ':username/:slug/document/:tabId',
                component: PageStubComponent,
              },
              {
                path: ':username/:slug/folder/:tabId',
                loadComponent: loadPage,
              },
            ],
            withRouterConfig({ resolveNavigationPromiseOnError: true })
          ),
        ],
      });
      const realRouter = TestBed.inject(Router);
      await realRouter.navigateByUrl('/testuser/test-project/document/doc1');
      fixture = TestBed.createComponent(TabInterfaceComponent);
      await fixture.whenStable();
      return realRouter;
    }

    /** Long enough for hundreds of navigations, if one led to the next. */
    const aWhile = () => new Promise(resolve => setTimeout(resolve, 50));

    it('is asked for once, and the tab of the address is selected again', async () => {
      const realRouter = await openFirstTab();
      loadPage.mockRejectedValue(new TypeError('Failed to fetch'));

      projectStateService.selectTab!(1);
      await aWhile();

      expect(loadPage).toHaveBeenCalledOnce();
      expect(realRouter.url).toBe('/testuser/test-project/document/doc1');
      expect(projectStateService.selectedTabIndex!()).toBe(0);
    });

    it('opens with the next click once it can be loaded', async () => {
      const realRouter = await openFirstTab();
      loadPage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      loadPage.mockResolvedValue(PageStubComponent);

      projectStateService.selectTab!(1);
      await aWhile();
      projectStateService.selectTab!(1);
      await aWhile();

      expect(loadPage).toHaveBeenCalledTimes(2);
      expect(realRouter.url).toBe('/testuser/test-project/folder/doc2');
      expect(projectStateService.selectedTabIndex!()).toBe(1);
    });
  });

  it('should clean up subscriptions on destroy', () => {
    const mockSubscription = {
      unsubscribe: vi.fn(),
    };
    component['routerSubscription'] = mockSubscription as any;

    const destroyNextSpy = vi.spyOn(component['destroy$'] as any, 'next');
    const destroyCompleteSpy = vi.spyOn(
      component['destroy$'] as any,
      'complete'
    );

    component.ngOnDestroy();

    expect(mockSubscription.unsubscribe).toHaveBeenCalled();
    expect(destroyNextSpy).toHaveBeenCalled();
    expect(destroyCompleteSpy).toHaveBeenCalled();
  });

  describe('scrollToActiveTab', () => {
    it('should scroll left when active tab is out of view on the left', () => {
      const scrollBySpy = vi.fn();
      const mockTabButtons = [
        { getBoundingClientRect: () => ({ left: 50, right: 150 }) },
        { getBoundingClientRect: () => ({ left: 160, right: 260 }) },
      ];
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => mockTabButtons,
        },
      } as unknown as typeof component.tabNavBar;

      (projectStateService.selectedTabIndex as any).set(0);

      component.scrollToActiveTab();

      // Tab left (50) < container left (100), should scroll left
      expect(scrollBySpy).toHaveBeenCalledWith({
        left: expect.any(Number),
        behavior: 'smooth',
      });
      expect(scrollBySpy.mock.calls[0][0].left).toBeLessThan(0);
    });

    it('should scroll right when active tab is out of view on the right', () => {
      const scrollBySpy = vi.fn();
      const mockTabButtons = [
        { getBoundingClientRect: () => ({ left: 110, right: 200 }) },
        { getBoundingClientRect: () => ({ left: 350, right: 450 }) },
      ];
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => mockTabButtons,
        },
      } as unknown as typeof component.tabNavBar;

      (projectStateService.selectedTabIndex as any).set(1);

      component.scrollToActiveTab();

      // Tab right (450) > container right (400), should scroll right
      expect(scrollBySpy).toHaveBeenCalledWith({
        left: expect.any(Number),
        behavior: 'smooth',
      });
      expect(scrollBySpy.mock.calls[0][0].left).toBeGreaterThan(0);
    });

    it('leaves room for scroll arrows that are still to appear', () => {
      const scrollBySpy = vi.fn();
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          scrollWidth: 600,
          clientWidth: 300,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => [
            { getBoundingClientRect: () => ({ left: 110, right: 200 }) },
            { getBoundingClientRect: () => ({ left: 290, right: 390 }) },
          ],
        },
      } as unknown as typeof component.tabNavBar;
      component.canScrollLeft.set(false);
      component.canScrollRight.set(true);
      (projectStateService.selectedTabIndex as any).set(1);

      component.scrollToActiveTab();

      // The 32px left arrow would push the tab's end (390) past the edge (400)
      expect(scrollBySpy.mock.calls[0][0].left).toBe(390 + 32 - 400 + 8);
    });

    it('should not scroll when active tab is already visible', () => {
      const scrollBySpy = vi.fn();
      const mockTabButtons = [
        { getBoundingClientRect: () => ({ left: 150, right: 250 }) },
        { getBoundingClientRect: () => ({ left: 260, right: 360 }) },
      ];
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => mockTabButtons,
        },
      } as unknown as typeof component.tabNavBar;

      (projectStateService.selectedTabIndex as any).set(0);

      component.scrollToActiveTab();

      // Tab is within view, should not scroll
      expect(scrollBySpy).not.toHaveBeenCalled();
    });

    it('should handle missing tabNavBar gracefully', () => {
      // @ts-expect-error Testing undefined case
      component.tabNavBar = undefined;

      expect(() => component.scrollToActiveTab()).not.toThrow();
    });

    it('should handle missing active tab button gracefully', () => {
      const scrollBySpy = vi.fn();
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => [], // No tab buttons
        },
      } as unknown as typeof component.tabNavBar;

      component.scrollToActiveTab();

      expect(scrollBySpy).not.toHaveBeenCalled();
    });

    it('should handle out of bounds tab index gracefully', () => {
      const scrollBySpy = vi.fn();
      component.tabNavBar = {
        nativeElement: {
          scrollBy: scrollBySpy,
          getBoundingClientRect: () => ({ left: 100, right: 400 }),
          querySelectorAll: () => [
            { getBoundingClientRect: () => ({ left: 50, right: 150 }) },
          ],
        },
      } as unknown as typeof component.tabNavBar;

      (projectStateService.selectedTabIndex as any).set(5); // Out of bounds

      component.scrollToActiveTab();

      expect(scrollBySpy).not.toHaveBeenCalled();
    });
  });

  describe('tab labels', () => {
    it('shows system tabs by their translated label and keeps the name as identity', () => {
      (projectStateService.openTabs as any).set([
        {
          id: 'system-trash',
          name: 'Trash',
          type: 'system',
          systemType: 'trash',
        },
        {
          id: 'system-publish-plans',
          name: 'not-a-label',
          type: 'system',
          systemType: 'publish-plans',
        },
        { id: 'doc-1', name: 'Chapter One', type: 'document' },
      ]);
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const labels = [...host.querySelectorAll('.tab-name')].map(e =>
        e.textContent?.trim()
      );
      expect(labels).toEqual(['Trash', 'Publishing', 'Chapter One']);
      const publishing = host.querySelector('[data-testid="tab-not-a-label"]')!;
      expect(
        publishing
          .querySelector('.close-tab-button')!
          .getAttribute('aria-label')
      ).toBe('Close Publishing');
    });

    it('has a label key only for system tabs', () => {
      expect(
        component.systemTabLabelKey({
          id: 'system-media',
          name: 'Media',
          type: 'system',
          systemType: 'media',
        })
      ).toBe('project.tabs.system.media');
      expect(
        component.systemTabLabelKey({ id: 'd', name: 'D', type: 'document' })
      ).toBeNull();
    });
  });

  describe('getTabIcon', () => {
    it('should return home icon for home system tab', () => {
      const tab: AppTab = {
        id: 'home',
        name: 'Home',
        type: 'system',
        systemType: 'home',
      };
      expect(component.getTabIcon(tab)).toBe('home');
    });

    it('should return article as fallback for unknown system tab type', () => {
      const tab: AppTab = {
        id: 's',
        name: 'X',
        type: 'system',
        systemType: 'relationships-list',
      };
      expect(component.getTabIcon(tab)).toBe('article');
    });

    it('should return folder icon for folder tab', () => {
      const tab: AppTab = {
        id: 'f1',
        name: 'Folder',
        type: 'folder',
        element: mockDocuments[1],
      };
      expect(component.getTabIcon(tab)).toBe('folder');
    });

    it('should return category for worldbuilding tab with no schema', () => {
      const tab: AppTab = {
        id: 'wb1',
        name: 'WB',
        type: 'worldbuilding',
        element: mockDocuments[0],
      };
      expect(component.getTabIcon(tab)).toBe('category');
    });

    it('should return insert_drive_file for document tab', () => {
      const tab: AppTab = {
        id: 'doc1',
        name: 'Doc',
        type: 'document',
        element: mockDocuments[0],
      };
      expect(component.getTabIcon(tab)).toBe('insert_drive_file');
    });

    it('should return article for system tab with undefined systemType', () => {
      const tab: AppTab = {
        id: 's',
        name: 'X',
        type: 'system',
        systemType: undefined,
      };
      expect(component.getTabIcon(tab)).toBe('article');
    });

    it('should return schema icon for worldbuilding tab with schema', () => {
      (worldbuildingService.getSchemaById as Mock).mockReturnValue({
        icon: 'person',
      });
      const tab: AppTab = {
        id: 'wb2',
        name: 'Character',
        type: 'worldbuilding',
        element: { ...mockDocuments[0], schemaId: 'schema-1' },
      };
      expect(component.getTabIcon(tab)).toBe('person');
    });

    it('should return metadata icon for worldbuilding tab without schema', () => {
      (worldbuildingService.getSchemaById as Mock).mockReturnValue(null);
      const tab: AppTab = {
        id: 'wb3',
        name: 'Place',
        type: 'worldbuilding',
        element: { ...mockDocuments[0], metadata: { icon: 'place' } },
      };
      expect(component.getTabIcon(tab)).toBe('place');
    });
  });

  describe('context menu', () => {
    it('should set contextTabIndex and contextTab on onTabContextMenu', () => {
      component.onTabContextMenu(1, mockTabs[1]);
      expect(component.contextTabIndex).toBe(1);
      expect(component.contextTab).toBe(mockTabs[1]);
    });

    it('should clear context state on onContextMenuClose', () => {
      component.onTabContextMenu(1, mockTabs[1]);
      component.onContextMenuClose();
      expect(component.contextTabIndex).toBeNull();
      expect(component.contextTab).toBeNull();
    });

    it('opens for a finger that rests on a tab, until it drags the tab', () => {
      const openMenu = () =>
        document.querySelector('[data-testid="tab-context-menu"]');
      vi.useFakeTimers();
      try {
        const tab = fixture.debugElement.query(By.directive(CdkDrag));
        (tab.nativeElement as HTMLElement).dispatchEvent(
          touchEvent('touchstart', [{ clientX: 20, clientY: 30 }])
        );
        vi.advanceTimersByTime(500);
        fixture.detectChanges();
        expect(openMenu()).toBeTruthy();
        expect(component.contextTab).toBe(mockTabs[0]);

        const drag = tab.injector.get(CdkDrag);
        drag.started.emit({ source: drag, event: new MouseEvent('mousemove') });

        expect(openMenu()).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('hasTabsToRight returns false when contextTabIndex is null', () => {
      component.contextTabIndex = null;
      expect(component.hasTabsToRight()).toBe(false);
    });

    it('hasTabsToRight returns true when there are tabs to the right', () => {
      component.contextTabIndex = 0;
      expect(component.hasTabsToRight()).toBe(true);
    });

    it('hasTabsToRight returns false when context tab is the last one', () => {
      component.contextTabIndex = mockTabs.length - 1;
      expect(component.hasTabsToRight()).toBe(false);
    });

    it('hasOtherTabs returns false when only 2 tabs exist', () => {
      (projectStateService.openTabs as any).set([mockTabs[0], mockTabs[1]]);
      expect(component.hasOtherTabs()).toBe(false);
    });

    it('hasOtherTabs returns true when more than 2 tabs exist', () => {
      (projectStateService.openTabs as any).set([
        mockTabs[0],
        mockTabs[1],
        {
          id: 'system-media',
          name: 'Media',
          type: 'system',
          systemType: 'media',
        },
      ]);
      expect(component.hasOtherTabs()).toBe(true); // 2 mock tabs + 1 system tab
    });

    it('closeTabsToRight does nothing when contextTabIndex is null', () => {
      component.contextTabIndex = null;
      component.closeTabsToRight();
      expect(projectStateService.closeTab).not.toHaveBeenCalled();
    });

    it('closeOtherTabs does nothing when contextTabIndex is null', () => {
      component.contextTabIndex = null;
      component.closeOtherTabs();
      expect(projectStateService.closeTab).not.toHaveBeenCalled();
    });

    it('onTogglePinContextTab does nothing when contextTab is null', () => {
      component.contextTab = null;
      component.onTogglePinContextTab();
      expect(projectStateService.togglePin).not.toHaveBeenCalled();
    });

    it('onTogglePinContextTab does nothing when contextTab is a system tab', () => {
      component.contextTab = {
        id: 'home',
        name: 'Home',
        type: 'system',
        systemType: 'home',
      };
      component.onTogglePinContextTab();
      expect(projectStateService.togglePin).not.toHaveBeenCalled();
    });

    it('onTogglePinContextTab calls togglePin for element tabs', () => {
      component.contextTab = mockTabs[0]; // has element with id from mockDocuments[0]
      component.onTogglePinContextTab();
      expect(projectStateService.togglePin).toHaveBeenCalledWith(
        mockDocuments[0].id
      );
    });
  });

  describe('closeAllTabs', () => {
    it('should close all non-home tabs and navigate to home', () => {
      const tabs: AppTab[] = [
        { id: 'home', name: 'Home', type: 'system', systemType: 'home' },
        {
          id: 'doc1',
          name: 'Doc 1',
          type: 'document',
          element: mockDocuments[0],
        },
        {
          id: 'doc2',
          name: 'Doc 2',
          type: 'document',
          element: mockDocuments[1],
        },
      ];
      (projectStateService.openTabs as any).set(tabs);
      const onTabChangeSpy = vi.spyOn(component, 'onTabChange');

      component.closeAllTabs();

      expect(projectStateService.closeTab).toHaveBeenCalledTimes(2);
      expect(onTabChangeSpy).toHaveBeenCalledWith(0);
    });
  });

  describe('isProjectRoute', () => {
    it('should return false for reserved paths', () => {
      expect((component as any).isProjectRoute('/admin/dashboard')).toBe(false);
      expect((component as any).isProjectRoute('/setup')).toBe(false);
      expect((component as any).isProjectRoute('/api/something')).toBe(false);
    });

    it('should return true for project routes', () => {
      expect((component as any).isProjectRoute('/username/project')).toBe(true);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Route Parsing & Tab Creation (extracted methods)
  // ─────────────────────────────────────────────────────────────────────────

  describe('the username in the address', () => {
    const home: AppTab = {
      id: 'home',
      name: 'Home',
      type: 'system',
      systemType: 'home',
    };

    /** The project of a writer is open, at `url`. */
    function open(username: string, url: string): void {
      projectStateService.loadProject = vi.fn();
      (projectStateService.project as any).set({
        ...mockProject,
        username,
      });
      (projectStateService.openTabs as any).set([home, ...mockTabs]);
      (projectStateService.selectedTabIndex as any).set(1);
      (router as any).url = url;
      fixture.detectChanges();
      vi.mocked(projectStateService.selectTab!).mockClear();
    }

    /** Back, or a link, has led to `url`. */
    function arriveAt(url: string): void {
      (router as any).url = url;
      routerEvents.next(new NavigationEnd(2, url, url));
    }

    it.each([
      ['Anna Lee', '/Anna%20Lee'],
      ['müller', '/m%C3%BCller'],
      ['小明', '/%E5%B0%8F%E6%98%8E'],
    ])('keeps the project of %j open', (username, start) => {
      open(username, `${start}/test-project/document/doc1`);

      arriveAt(`${start}/test-project/settings`);

      expect(projectStateService.loadProject).not.toHaveBeenCalled();
      expect(projectStateService.openSystemTab).toHaveBeenCalledWith(
        'settings'
      );
    });

    it('selects the first tab of a project whose address is encoded', () => {
      (component as any).initialSyncDone = false;
      (projectStateService.isLoading as any).set(true);
      open('Anna Lee', '/Anna%20Lee/test-project/activity');

      (projectStateService.isLoading as any).set(false);
      fixture.detectChanges();

      expect(projectStateService.openSystemTab).toHaveBeenCalledWith(
        'activity'
      );
    });

    it('goes back to Home for a writer who is called like a page of the app', () => {
      open('admin', '/admin/test-project/document/doc1');

      arriveAt('/admin/test-project');

      expect(projectStateService.selectTab).toHaveBeenCalledWith(0);
    });

    it('loads the project of another address, by its own name', () => {
      open('testuser', '/testuser/test-project');

      arriveAt('/Anna%20Lee/my-novel');

      expect(projectStateService.loadProject).toHaveBeenCalledExactlyOnceWith(
        'Anna Lee',
        'my-novel'
      );
    });

    it('loads nothing for a page of the app', () => {
      open('testuser', '/testuser/test-project');

      arriveAt('/admin/users');
      arriveAt('/');

      expect(projectStateService.loadProject).not.toHaveBeenCalled();
      expect(projectStateService.selectTab).not.toHaveBeenCalled();
    });
  });

  describe('initial tab after a project loads', () => {
    const homeTab: AppTab = {
      id: 'home',
      name: 'Home',
      type: 'system',
      systemType: 'home',
    };

    function syncInitialTab(): void {
      (
        component as unknown as { syncInitialTab(p: Project): void }
      ).syncInitialTab(mockProject);
    }

    beforeEach(() => {
      (projectStateService.openTabs as any).set([homeTab, ...mockTabs]);
      vi.mocked(router.navigate!).mockClear();
      vi.mocked(projectStateService.selectTab!).mockClear();
    });

    it('opens the restored active tab when entering at the project root', () => {
      (router as any).url = '/testuser/test-project';
      (projectStateService.selectedTabIndex as any).set(1);

      syncInitialTab();

      expect(router.navigate).toHaveBeenCalledWith(
        ['/', 'testuser', 'test-project', 'document', 'doc1'],
        { replaceUrl: true }
      );
      expect(projectStateService.selectTab).not.toHaveBeenCalled();
    });

    it('stays on Home when Home was the active tab', () => {
      (router as any).url = '/testuser/test-project';
      (projectStateService.selectedTabIndex as any).set(0);

      syncInitialTab();

      expect(router.navigate).not.toHaveBeenCalled();
      expect(projectStateService.selectTab).toHaveBeenCalledWith(0);
    });

    it('follows a deep link instead of the restored tab', () => {
      (router as any).url = '/testuser/test-project/media';
      (projectStateService.selectedTabIndex as any).set(1);

      syncInitialTab();

      expect(router.navigate).not.toHaveBeenCalled();
      expect(projectStateService.openSystemTab).toHaveBeenCalledWith('media');
    });
  });

  describe('route parsing and tab creation', () => {
    it.each<string>([
      'templates-list',
      'relationships-list',
      'tags-list',
      'settings',
    ])('should detect %s system route and open tab', systemType => {
      (router as any).url = `/testuser/test-project/${systemType}`;

      component.updateSelectedTabFromUrl();

      expect(projectStateService.openSystemTab).toHaveBeenCalledWith(
        systemType
      );
    });

    it("keeps a tab's query string when its URL is already open", () => {
      const settings: AppTab = {
        id: 'system-settings',
        name: 'Settings',
        type: 'system',
        systemType: 'settings',
      };
      const project = projectStateService.project!()!;
      const navigateToTab = (tab: AppTab) =>
        (
          component as unknown as {
            navigateToTab: (tab: AppTab, project: Project) => void;
          }
        ).navigateToTab(tab, project);
      vi.mocked(router.navigate!).mockClear();

      // A timeline's link to its Settings section
      (router as any).url =
        '/testuser/test-project/settings?section=time-systems';
      navigateToTab(settings);
      expect(router.navigate).not.toHaveBeenCalled();

      (router as any).url = '/testuser/test-project';
      navigateToTab(settings);
      expect(router.navigate).toHaveBeenCalledWith([
        '/',
        'testuser',
        'test-project',
        'settings',
      ]);
    });

    it('opens the system tab a public link names, not Home', () => {
      (router as any).url = '/public/testuser/test-project/activity';

      component.updateSelectedTabFromUrl();

      expect(projectStateService.openSystemTab).toHaveBeenCalledWith(
        'activity'
      );
    });

    it('reads a public publish-plan URL', () => {
      const planId = 'plan-public-1';
      (router as any).url =
        `/public/testuser/test-project/publish-plan/${planId}`;
      (projectStateService as any).getPublishPlan = vi.fn(() => ({
        id: planId,
        name: 'Public plan',
      }));
      (projectStateService as any).openPublishPlan = vi.fn();

      component.updateSelectedTabFromUrl();

      expect((projectStateService as any).getPublishPlan).toHaveBeenCalledWith(
        planId
      );
      expect((projectStateService as any).openPublishPlan).toHaveBeenCalled();
    });

    it('should find existing system tab by systemType', () => {
      // Set up an already-open media tab
      const mediaTabs: AppTab[] = [
        ...mockTabs,
        {
          id: 'system-media',
          name: 'Media',
          type: 'system',
          systemType: 'media',
        },
      ];
      (projectStateService.openTabs as any).set(mediaTabs);
      (router as any).url = '/testuser/test-project/media';

      component.updateSelectedTabFromUrl();

      expect(projectStateService.selectTab).toHaveBeenCalledWith(2);
      expect(projectStateService.openSystemTab).not.toHaveBeenCalled();
    });

    it('should parse publish-plan URL and find plan tab', () => {
      const planId = 'plan-new-123';
      (router as any).url = `/testuser/test-project/publish-plan/${planId}`;
      (projectStateService as any).getPublishPlan = vi.fn(() => ({
        id: planId,
        name: 'My Plan',
      }));
      (projectStateService as any).openPublishPlan = vi.fn();

      component.updateSelectedTabFromUrl();

      expect((projectStateService as any).getPublishPlan).toHaveBeenCalledWith(
        planId
      );
      expect((projectStateService as any).openPublishPlan).toHaveBeenCalled();
    });

    it('should handle publish-plan URL with query params', () => {
      const planId = 'plan-456';
      (router as any).url =
        `/testuser/test-project/publish-plan/${planId}?tab=content`;
      (projectStateService as any).getPublishPlan = vi.fn(() => ({
        id: planId,
        name: 'Plan',
      }));
      (projectStateService as any).openPublishPlan = vi.fn();

      component.updateSelectedTabFromUrl();

      expect((projectStateService as any).getPublishPlan).toHaveBeenCalledWith(
        planId
      );
    });

    it('should return -1 when publish plan is not found', () => {
      const planId = 'nonexistent-plan';
      (router as any).url = `/testuser/test-project/publish-plan/${planId}`;
      (projectStateService as any).getPublishPlan = vi.fn(() => null);
      (projectStateService as any).openPublishPlan = vi.fn();

      component.updateSelectedTabFromUrl();

      // selectTab should not be called when tab is not found
      expect(
        (projectStateService as any).openPublishPlan
      ).not.toHaveBeenCalled();
    });

    it('should create document tab when document exists in elements but not in tabs', () => {
      (component as any)['route'] = {
        root: {
          firstChild: {
            firstChild: {
              outlet: 'primary',
              snapshot: {
                paramMap: {
                  has: () => true,
                  get: () => 'doc1',
                },
              },
            },
          },
        },
      } as any;

      // Remove doc1 from open tabs
      (projectStateService.openTabs as any).set([mockTabs[1]]);

      component.updateSelectedTabFromUrl();

      expect(projectStateService.openDocument).toHaveBeenCalledWith(
        mockDocuments[0]
      );
    });

    it('should not create tab for unknown document ID', () => {
      (component as any)['route'] = {
        root: {
          firstChild: {
            firstChild: {
              outlet: 'primary',
              snapshot: {
                paramMap: {
                  has: () => true,
                  get: () => 'nonexistent-id',
                },
              },
            },
          },
        },
      } as any;

      (projectStateService.openTabs as any).set([mockTabs[1]]);
      const selectSpy = vi.spyOn(projectStateService as any, 'selectTab');
      selectSpy.mockClear();

      component.updateSelectedTabFromUrl();

      expect(projectStateService.openDocument).not.toHaveBeenCalled();
      expect(selectSpy).not.toHaveBeenCalled();
    });

    it('should select home tab when URL has no tabId and home tab exists', () => {
      (component as any)['route'] = {
        root: {
          firstChild: {
            firstChild: {
              outlet: 'primary',
              snapshot: {
                paramMap: {
                  has: () => false,
                  get: () => null,
                },
              },
            },
          },
        },
      } as any;

      const homeTabs: AppTab[] = [
        {
          id: 'home',
          name: 'Home',
          type: 'system',
          systemType: 'home',
        },
        ...mockTabs,
      ];
      (projectStateService.openTabs as any).set(homeTabs);
      (router as any).url = '/testuser/test-project';

      const selectSpy = vi.spyOn(projectStateService as any, 'selectTab');
      selectSpy.mockClear();

      component.updateSelectedTabFromUrl();

      expect(selectSpy).toHaveBeenCalledWith(0);
      expect(projectStateService.openHomeTab).not.toHaveBeenCalled();
    });

    it('should handle null project gracefully in parseRouteInfo', () => {
      (projectStateService.project as any).set(null);
      (component as any)['route'] = {
        root: {
          firstChild: {
            firstChild: {
              outlet: 'primary',
              snapshot: {
                paramMap: {
                  has: () => false,
                  get: () => null,
                },
              },
            },
          },
        },
      } as any;

      component.updateSelectedTabFromUrl();

      expect(projectStateService.openHomeTab).toHaveBeenCalled();
    });
  });
  describe('opening a document in its own window', () => {
    let popoutService: PopoutService;

    beforeEach(() => {
      popoutService = TestBed.inject(PopoutService);
      vi.spyOn(popoutService, 'openDocument').mockReturnValue(true);
    });

    it('offers the action for a document tab', () => {
      component.contextTab = mockTabs[0];

      expect(component.canPopOutContextTab()).toBe(true);
    });

    it('does not offer it for a folder tab', () => {
      component.contextTab = mockTabs[1];

      expect(component.canPopOutContextTab()).toBe(false);
    });

    it('does not offer it for a system tab', () => {
      component.contextTab = {
        id: 'home',
        name: 'Home',
        type: 'system',
        systemType: 'home',
      };

      expect(component.canPopOutContextTab()).toBe(false);
    });

    it('does not offer it with no tab under the cursor', () => {
      component.contextTab = null;

      expect(component.canPopOutContextTab()).toBe(false);
    });

    it('opens the document the context menu was raised on', () => {
      component.contextTab = mockTabs[0];

      component.onPopOutContextTab();

      expect(popoutService.openDocument).toHaveBeenCalledWith(
        'testuser',
        'test-project',
        'doc1'
      );
    });

    it('leaves the tab open in this window', () => {
      component.contextTab = mockTabs[0];

      component.onPopOutContextTab();

      expect(projectStateService.closeTab).not.toHaveBeenCalled();
    });

    it('tells the user when the browser blocks the window', () => {
      vi.mocked(popoutService.openDocument).mockReturnValue(false);
      const snackBar = (
        component as unknown as { snackBar: { open: (m: string) => void } }
      ).snackBar;
      const open = vi.spyOn(snackBar, 'open');
      component.contextTab = mockTabs[0];

      component.onPopOutContextTab();

      expect(open).toHaveBeenCalled();
    });

    it('does nothing when the tab has no element', () => {
      component.contextTab = { id: 'x', name: 'X', type: 'document' };

      component.onPopOutContextTab();

      expect(popoutService.openDocument).not.toHaveBeenCalled();
    });
  });
});
