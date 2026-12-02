import {
  type CdkDrag,
  type CdkDragDrop,
  type CdkDragMove,
  type CdkDragSortEvent,
  type CdkDropList,
} from '@angular/cdk/drag-drop';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MatSnackBar,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { ElementType } from '@inkweld/index';
import { ProjectsService } from '@inkweld/index';
import { type TrashEntry } from '@models/trash';
import { SettingsService } from '@services/core/settings.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { projectServiceMock } from '../../../testing/project-api.mock';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ProjectElement } from '../../models/project-element';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { QuickOpenService } from '../../services/core/quick-open.service';
import { ProjectTreeComponent } from './project-tree.component';

describe('ProjectTreeComponent', () => {
  let component: ProjectTreeComponent;
  let fixture: ComponentFixture<ProjectTreeComponent>;
  let projectStateService: MockedObject<ProjectStateService>;
  let settingsService: MockedObject<SettingsService>;
  let folderClickOpens: ReturnType<typeof signal<boolean>>;
  let quickOpenService: MockedObject<QuickOpenService>;
  let elementsSignal: WritableSignal<ProjectElement[]>;
  let visibleElementsSignal: WritableSignal<ProjectElement[]>;
  let loadingSignal: WritableSignal<boolean>;
  let savingSignal: WritableSignal<boolean>;
  let errorSignal: WritableSignal<string | undefined>;
  let selectedTabIndexSignal: WritableSignal<number>;
  let openTabsSignal: WritableSignal<
    { systemType?: string; type?: string; element?: { id: string } }[]
  >;
  let dialogGatewayService: MockedObject<DialogGatewayService>;
  let projectKeySignal: WritableSignal<string | null>;
  let canWriteSignal: WritableSignal<boolean>;

  const mockDto: ProjectElement = {
    id: '1',
    name: 'Test Element',
    type: ElementType.Folder,
    order: 0,
    level: 1,
    expandable: false,
    version: 0,
    metadata: {},
    visible: true,
    parentId: null,
  };

  const setupTestBed = async () => {
    Object.defineProperty(window, 'location', {
      value: {
        pathname: '/testuser/testproject',
      },
      writable: true,
    });

    elementsSignal = signal<ProjectElement[]>([mockDto]);
    visibleElementsSignal = signal<ProjectElement[]>([mockDto]);
    loadingSignal = signal(false);
    savingSignal = signal(false);
    errorSignal = signal<string | undefined>(undefined);
    selectedTabIndexSignal = signal(0);
    canWriteSignal = signal(true);
    openTabsSignal = signal<{ systemType?: string }[]>([
      { systemType: 'home' },
    ]);

    folderClickOpens = signal(false);
    settingsService = {
      getSetting: vi.fn().mockReturnValue(false),
      setSetting: vi.fn(),
      folderClickOpens,
    } as unknown as MockedObject<SettingsService>;

    projectKeySignal = signal<string | null>('testuser/testproject');
    projectStateService = {
      elements: elementsSignal,
      visibleElements: visibleElementsSignal,
      isLoading: loadingSignal,
      isSaving: savingSignal,
      error: errorSignal,
      openTabs: openTabsSignal,
      selectedTabIndex: selectedTabIndexSignal,
      project: signal({
        title: 'Test Project',
        username: 'testuser',
        slug: 'testproject',
      }),
      canWrite: canWriteSignal,
      projectKey: projectKeySignal,
      isOwner: signal(true),
      pinnedElementIds: signal<string[]>([]),
      isPinned: vi.fn().mockReturnValue(false),
      togglePin: vi.fn(),
      saveProjectElements: vi.fn().mockResolvedValue(undefined),
      showEditProjectDialog: vi.fn(),
      openDocument: vi.fn(),
      updateProject: vi.fn(),
      renameNode: vi.fn(),
      setDocumentRole: vi.fn(),
      setDocumentFormat: vi.fn(),
      showNewElementDialog: vi.fn(),
      toggleExpanded: vi.fn(),
      moveElement: vi.fn().mockResolvedValue(undefined),
      renameElement: vi.fn().mockResolvedValue(undefined),
      moveToTrash: vi.fn((id: string) =>
        Promise.resolve({ status: 'moved', entry: { id } })
      ),
      restoreFromTrash: vi.fn().mockResolvedValue({ status: 'restored' }),
      closeTabByElementId: vi.fn(),
      getValidDropLevels: vi
        .fn()
        .mockReturnValue({ levels: [1], defaultLevel: 1 }),
      getDropInsertIndex: vi.fn().mockReturnValue(1),
      isValidDrop: vi.fn().mockReturnValue(true),
      setExpanded: vi.fn(),
      getTreeScrollTop: vi.fn().mockReturnValue(0),
      setTreeScrollTop: vi.fn(),
      selectTab: vi.fn(),
      openSystemTab: vi.fn(),
    } as unknown as MockedObject<ProjectStateService>;

    dialogGatewayService = {
      openConfirmationDialog: vi.fn().mockResolvedValue(true),
      openMoveElementDialog: vi.fn().mockResolvedValue({ dontAskAgain: false }),
      openRenameDialog: vi.fn().mockResolvedValue('New Name'),
      openEditProjectDialog: vi.fn().mockResolvedValue(null),
      openNewElementDialog: vi.fn().mockResolvedValue(null),
    } as unknown as MockedObject<DialogGatewayService>;

    quickOpenService = {
      open: vi.fn(),
    } as unknown as MockedObject<QuickOpenService>;

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ProjectTreeComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([{ path: '**', children: [] }]),
        { provide: SettingsService, useValue: settingsService },
        { provide: ProjectStateService, useValue: projectStateService },
        { provide: ProjectsService, useValue: projectServiceMock },
        provideHttpClient(withXhr()),
        { provide: DialogGatewayService, useValue: dialogGatewayService },
        { provide: QuickOpenService, useValue: quickOpenService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectTreeComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await setupTestBed();
  });

  afterEach(() => {
    fixture?.destroy();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should initialize with elements from service', () => {
    expect(component.treeElements()).toHaveLength(1);
    expect(component.treeElements()[0].type).toBe('FOLDER');
    expect(component.treeElements()[0].level).toBe(1);
  });

  describe('dense layout', () => {
    it('should not apply the dense class by default', () => {
      expect(component.dense()).toBe(false);
      expect(
        fixture.nativeElement.querySelector('.project-tree-container.dense')
      ).toBeNull();
    });

    it('should apply the dense class when the dense input is set', () => {
      fixture.componentRef.setInput('dense', true);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('.project-tree-container.dense')
      ).not.toBeNull();
    });
  });

  describe('Scroll position', () => {
    const recreate = async () => {
      fixture.destroy();
      fixture = TestBed.createComponent(ProjectTreeComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      await fixture.whenStable();
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('restores the saved scroll position once rows have rendered', async () => {
      projectStateService.getTreeScrollTop.mockReturnValue(120);
      const setScrollTop = vi.spyOn(Element.prototype, 'scrollTop', 'set');

      await recreate();

      expect(setScrollTop).toHaveBeenCalledWith(120);
    });

    it('waits for the first rows before restoring', async () => {
      projectStateService.getTreeScrollTop.mockReturnValue(120);
      visibleElementsSignal.set([]);
      const setScrollTop = vi.spyOn(Element.prototype, 'scrollTop', 'set');

      await recreate();
      expect(setScrollTop).not.toHaveBeenCalled();

      visibleElementsSignal.set([mockDto]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(setScrollTop).toHaveBeenCalledWith(120);
    });

    it('does not scroll when nothing was saved', async () => {
      const setScrollTop = vi.spyOn(Element.prototype, 'scrollTop', 'set');

      await recreate();

      expect(setScrollTop).not.toHaveBeenCalled();
    });

    it('records the scroll position as the tree scrolls', () => {
      const tree = fixture.nativeElement.querySelector(
        '.aria-tree'
      ) as HTMLElement;
      vi.spyOn(tree, 'scrollTop', 'get').mockReturnValue(64);

      tree.dispatchEvent(new Event('scroll'));

      expect(projectStateService.setTreeScrollTop).toHaveBeenCalledWith(64);
    });
  });

  describe('State Management', () => {
    it('should handle loading, saving and error states', () => {
      loadingSignal.set(true);
      expect(component.isLoading()).toBe(true);

      savingSignal.set(true);
      expect(component.isSaving()).toBe(true);

      const errorMessage = 'Test error';
      errorSignal.set(errorMessage);
      expect(component.error()).toBe(errorMessage);

      errorSignal.set(undefined);
      expect(component.error()).toBeUndefined();
    });
  });

  describe('Drag and Drop', () => {
    let mockDrag: CdkDrag<ProjectElement>;
    let _mockDropList: CdkDropList<ProjectElement[]>;
    let node: ProjectElement;

    const createTestNode = (
      id: string,
      level: number,
      order: number = 0
    ): ProjectElement => ({
      id,
      name: `Test Node ${id}`,
      type: ElementType.Folder,
      level,
      expandable: false,
      version: 0,
      metadata: {},
      parentId: null,
      visible: true,
      order,
    });

    beforeEach(() => {
      node = mockDto;
      mockDrag = { data: node } as CdkDrag<ProjectElement>;
      _mockDropList = {
        data: [node],
        getSortedItems: () => [mockDrag],
      } as CdkDropList<ProjectElement[]>;
    });

    const createTestDragEvent = (
      invalid = false
    ): CdkDragDrop<ProjectElement[], ProjectElement[], ProjectElement> => ({
      previousIndex: 0,
      currentIndex: 1,
      item: {
        data: invalid
          ? { ...mockDto, id: undefined, order: undefined }
          : mockDto,
      } as CdkDrag<ProjectElement>,
      container: {
        data: [mockDto],
        getSortedItems: () => [{ data: mockDto } as CdkDrag<ProjectElement>],
      } as CdkDropList<ProjectElement[]>,
      previousContainer: {
        data: [mockDto],
        getSortedItems: () => [{ data: mockDto } as CdkDrag<ProjectElement>],
      } as CdkDropList<ProjectElement[]>,
      isPointerOverContainer: true,
      distance: { x: 0, y: 0 },
      event: new MouseEvent('mouseup'),
      dropPoint: { x: 0, y: 0 },
    });

    describe('Drop Handling', () => {
      it('should move immediately without prompting when confirmElementMoves is disabled', async () => {
        settingsService.getSetting.mockReturnValue(false); // confirmElementMoves disabled

        // Set up the dragged node for the test
        component.draggedNode = mockDto;
        const event = createTestDragEvent();
        await component.drop(event);
        expect(projectStateService.isValidDrop).toHaveBeenCalled();
        expect(projectStateService.getDropInsertIndex).toHaveBeenCalled();
        expect(projectStateService.moveElement).toHaveBeenCalled();
        expect(
          dialogGatewayService.openMoveElementDialog
        ).not.toHaveBeenCalled();
      });

      it('should default to prompting (getSetting default true)', async () => {
        // No stored setting: the component must request the prompt default.
        settingsService.getSetting.mockImplementation(
          (_key, fallback) => fallback
        );
        component.draggedNode = mockDto;

        await component.drop(createTestDragEvent());

        expect(settingsService.getSetting).toHaveBeenCalledWith(
          'confirmElementMoves',
          true
        );
        expect(dialogGatewayService.openMoveElementDialog).toHaveBeenCalled();
        expect(projectStateService.moveElement).toHaveBeenCalled();
      });

      it('should show the move dialog when confirmElementMoves is enabled', async () => {
        settingsService.getSetting.mockReturnValue(true); // confirmElementMoves enabled
        // Set up the dragged node for the test
        component.draggedNode = mockDto;
        dialogGatewayService.openMoveElementDialog.mockResolvedValue({
          dontAskAgain: false,
        });

        const event = createTestDragEvent();
        await component.drop(event);
        expect(projectStateService.isValidDrop).toHaveBeenCalled();
        expect(dialogGatewayService.openMoveElementDialog).toHaveBeenCalled();
        expect(projectStateService.moveElement).toHaveBeenCalled();
      });

      it('should not move element when the move dialog is cancelled', async () => {
        settingsService.getSetting.mockReturnValue(true); // confirmElementMoves enabled
        // Set up the dragged node for the test
        dialogGatewayService.openMoveElementDialog.mockResolvedValue(undefined);
        component.draggedNode = mockDto;

        const event = createTestDragEvent();
        await component.drop(event);
        expect(projectStateService.isValidDrop).toHaveBeenCalled();
        expect(dialogGatewayService.openMoveElementDialog).toHaveBeenCalled();
        expect(projectStateService.moveElement).not.toHaveBeenCalled();
      });

      it('should remember "don\'t ask again" from the move dialog', async () => {
        settingsService.getSetting.mockReturnValue(true);
        dialogGatewayService.openMoveElementDialog.mockResolvedValue({
          dontAskAgain: true,
        });
        component.draggedNode = mockDto;

        await component.drop(createTestDragEvent());

        expect(settingsService.setSetting).toHaveBeenCalledWith(
          'confirmElementMoves',
          false
        );
        expect(projectStateService.moveElement).toHaveBeenCalled();
      });

      it('should describe the move in the dialog payload', async () => {
        settingsService.getSetting.mockReturnValue(true);
        const folder: ProjectElement = {
          ...mockDto,
          id: 'folder-parent',
          name: 'Part One',
          expandable: true,
          level: 0,
        };
        elementsSignal.set([folder, mockDto]);
        visibleElementsSignal.set([folder, mockDto]);
        fixture.detectChanges();
        component.draggedNode = mockDto;
        component.currentDropLevel = 1;
        component.targetParentFolderId.set('folder-parent');
        component['nodeAboveDropPosition'] = folder;
        // nodeAbove comes from the drop container; make it the folder.
        projectStateService.getDropInsertIndex.mockReturnValue(1);

        const event = createTestDragEvent();
        event.item = { data: mockDto } as CdkDrag<ProjectElement>;
        event.container = {
          data: [folder, mockDto],
          getSortedItems: () => [
            { data: folder } as CdkDrag<ProjectElement>,
            { data: mockDto } as CdkDrag<ProjectElement>,
          ],
        } as CdkDropList<ProjectElement[]>;

        await component.drop(event);

        expect(dialogGatewayService.openMoveElementDialog).toHaveBeenCalledWith(
          expect.objectContaining({
            elementName: 'Test Element',
            toPath: expect.stringContaining('Part One'),
            fromPath: expect.stringContaining('Test Project'),
          })
        );
      });

      it('should ignore a drop whose pointer was not over the tree', async () => {
        // A folder released over the publish list is refused there, but CDK
        // still reports the drop on the tree (its active container) with the
        // pointer outside it. That is not a reorder and must not prompt.
        const event = createTestDragEvent();
        event.isPointerOverContainer = false;
        component.draggedNode = mockDto;

        await component.drop(event);

        expect(projectStateService.isValidDrop).not.toHaveBeenCalled();
        expect(projectStateService.moveElement).not.toHaveBeenCalled();
        expect(
          dialogGatewayService.openMoveElementDialog
        ).not.toHaveBeenCalled();
      });

      it('should not proceed when drop is invalid', async () => {
        projectStateService.isValidDrop.mockReturnValue(false);
        const event = createTestDragEvent();

        // Set up the dragged node for the test
        component.draggedNode = mockDto;
        await component.drop(event);
        expect(projectStateService.isValidDrop).toHaveBeenCalled();
        expect(projectStateService.getDropInsertIndex).not.toHaveBeenCalled();
        expect(projectStateService.moveElement).not.toHaveBeenCalled();
        expect(
          dialogGatewayService.openMoveElementDialog
        ).not.toHaveBeenCalled();
      });

      describe('into a folder', () => {
        const folder = (expanded: boolean): ProjectElement => ({
          ...mockDto,
          id: 'folder-1',
          name: 'Folder',
          type: ElementType.Folder,
          level: 0,
          expandable: true,
          expanded,
        });

        /**
         * Drags a document to just below `target` and drops it at
         * `dropLevel`, with the events in the CDK's order: the drag ends
         * (`cdkDragEnded`) before the tree hears of the drop.
         */
        const dropBelow = async (target: ProjectElement, dropLevel: number) => {
          const dragged: ProjectElement = {
            ...mockDto,
            id: 'doc-1',
            name: 'Doc',
            type: ElementType.Item,
            level: 0,
          };
          visibleElementsSignal.set([dragged, target]);
          fixture.detectChanges();

          component.dragStarted(dragged);
          component.currentDropLevel = dropLevel;
          component['nodeAboveDropPosition'] = target;
          component['updateParentFolderHighlight']();

          // currentIndex 1: the dragged row now sits below the target.
          const event = createTestDragEvent();
          event.item = { data: dragged } as CdkDrag<ProjectElement>;
          event.container = {
            data: [dragged, target],
            getSortedItems: () => [
              { data: target } as CdkDrag<ProjectElement>,
              { data: dragged } as CdkDrag<ProjectElement>,
            ],
          } as CdkDropList<ProjectElement[]>;

          component.dragEnded();
          await component.drop(event);
        };

        it('should expand a closed folder once the move is confirmed', async () => {
          settingsService.getSetting.mockReturnValue(true);
          dialogGatewayService.openMoveElementDialog.mockResolvedValue({
            dontAskAgain: false,
          });

          await dropBelow(folder(false), 1);

          expect(projectStateService.moveElement).toHaveBeenCalledWith(
            'doc-1',
            expect.any(Number),
            1
          );
          expect(projectStateService.setExpanded).toHaveBeenCalledWith(
            'folder-1',
            true
          );
        });

        it('should expand a closed folder when moves are not confirmed', async () => {
          settingsService.getSetting.mockReturnValue(false);

          await dropBelow(folder(false), 1);

          expect(projectStateService.setExpanded).toHaveBeenCalledWith(
            'folder-1',
            true
          );
        });

        it('should leave a closed folder closed when the move is cancelled', async () => {
          settingsService.getSetting.mockReturnValue(true);
          dialogGatewayService.openMoveElementDialog.mockResolvedValue(
            undefined
          );

          await dropBelow(folder(false), 1);

          expect(projectStateService.moveElement).not.toHaveBeenCalled();
          expect(projectStateService.setExpanded).not.toHaveBeenCalled();
        });

        it('should leave a closed folder closed when the drop lands beside it', async () => {
          settingsService.getSetting.mockReturnValue(false);

          await dropBelow(folder(false), 0);

          expect(projectStateService.moveElement).toHaveBeenCalled();
          expect(projectStateService.setExpanded).not.toHaveBeenCalled();
        });

        it('should not expand a folder that is already open', async () => {
          settingsService.getSetting.mockReturnValue(false);

          await dropBelow(folder(true), 1);

          expect(projectStateService.moveElement).toHaveBeenCalled();
          expect(projectStateService.setExpanded).not.toHaveBeenCalled();
        });
      });
    });

    it('should handle drag start', () => {
      component.dragStarted(node);
      expect(component.draggedNode).toBe(node);
      expect(component.currentDropLevel).toBe(node.level);
      expect(component.validLevelsArray).toEqual([node.level]);
      // Should reset nodeAboveDropPosition
      expect(component['nodeAboveDropPosition']).toBeNull();
    });

    it('should handle drag end', () => {
      component.draggedNode = node;
      component.targetParentFolderId.set('some-folder-id');
      component['nodeAboveDropPosition'] = node;

      component.dragEnded();

      expect(component.draggedNode).toBeNull();
      expect(component.targetParentFolderId()).toBeNull();
      expect(component['nodeAboveDropPosition']).toBeNull();
    });

    it('should handle sorted event', () => {
      // Set up the dragged node for the test
      component.draggedNode = node;

      const [nodeAbove, nodeBelow] = [
        createTestNode('2', 1, 0),
        createTestNode('3', 2, 1),
      ];

      // Create mock drop list with multiple items so filtering works properly
      const mockDropListWithItems = {
        data: [nodeAbove, node, nodeBelow],
        getSortedItems: () => [
          { data: nodeAbove } as CdkDrag<ProjectElement>,
          { data: node } as CdkDrag<ProjectElement>,
          { data: nodeBelow } as CdkDrag<ProjectElement>,
        ],
      } as CdkDropList<ProjectElement[]>;

      const mockSortEvent = {
        previousIndex: 0,
        currentIndex: 1,
        container: mockDropListWithItems,
        item: {
          data: node,
        } as CdkDrag<ProjectElement>,
      } as unknown as CdkDragSortEvent<ProjectElement[]>;

      // Mock the service to return valid levels based on the nodes
      projectStateService.getValidDropLevels.mockReturnValue({
        levels: [nodeAbove.level, nodeBelow.level],
        defaultLevel: nodeAbove.level,
      });

      component.sorted(mockSortEvent);
      expect(component.validLevelsArray).toEqual([
        nodeAbove.level,
        nodeBelow.level,
      ]);
      // Should store nodeAbove for parent folder calculation
      expect(component['nodeAboveDropPosition']).toBe(nodeAbove);
    });

    describe('Parent Folder Highlighting', () => {
      it('should find parent folder when dropping inside a folder', () => {
        const folder: ProjectElement = {
          ...mockDto,
          id: 'folder-1',
          name: 'Parent Folder',
          expandable: true,
          level: 0,
        };
        const childItem: ProjectElement = {
          ...mockDto,
          id: 'child-1',
          name: 'Child Item',
          expandable: false,
          level: 1,
        };

        visibleElementsSignal.set([folder, childItem]);
        fixture.detectChanges();

        // Simulate dropping inside the folder (level 1, after the folder)
        component['nodeAboveDropPosition'] = folder;
        component.currentDropLevel = 1;
        component['updateParentFolderHighlight']();

        expect(component.targetParentFolderId()).toBe('folder-1');
      });

      it('should return null when dropping at root level', () => {
        const folder: ProjectElement = {
          ...mockDto,
          id: 'folder-1',
          name: 'Folder',
          expandable: true,
          level: 0,
        };

        visibleElementsSignal.set([folder]);
        fixture.detectChanges();

        component['nodeAboveDropPosition'] = folder;
        component.currentDropLevel = 0;
        component['updateParentFolderHighlight']();

        expect(component.targetParentFolderId()).toBeNull();
      });

      it('should return null when nodeAbove is null', () => {
        component['nodeAboveDropPosition'] = null;
        component.currentDropLevel = 1;
        component['updateParentFolderHighlight']();

        expect(component.targetParentFolderId()).toBeNull();
      });

      it('should find ancestor folder when dropping at nested level', () => {
        const rootFolder: ProjectElement = {
          ...mockDto,
          id: 'root-folder',
          name: 'Root Folder',
          expandable: true,
          level: 0,
        };
        const nestedItem: ProjectElement = {
          ...mockDto,
          id: 'nested-item',
          name: 'Nested Item',
          expandable: false,
          level: 1,
        };

        visibleElementsSignal.set([rootFolder, nestedItem]);
        fixture.detectChanges();

        // Dropping after nestedItem at level 1 should find rootFolder
        component['nodeAboveDropPosition'] = nestedItem;
        component.currentDropLevel = 1;
        component['updateParentFolderHighlight']();

        expect(component.targetParentFolderId()).toBe('root-folder');
      });
    });

    it('should handle drag move with valid container dimensions', () => {
      const mockMoveEvent = {
        pointerPosition: { x: 100, y: 0 },
      } as CdkDragMove<ProjectElement>;

      // Mock the getBoundingClientRect to return valid dimensions
      vi.spyOn(
        component.treeContainer.nativeElement,
        'getBoundingClientRect'
      ).mockReturnValue({ left: 50, width: 300 } as DOMRect);

      // Mock the querySelector to return a placeholder element
      const mockPlaceholder = document.createElement('div');
      vi.spyOn(
        component.treeContainer.nativeElement,
        'querySelector'
      ).mockReturnValue(mockPlaceholder);

      // Set up valid levels
      component.validLevelsArray = [0, 1, 2];
      component.levelWidth = 24;

      component.dragMove(mockMoveEvent);

      // The relative position is 100 - 50 = 50px
      // With a level width of 24px, this should be level 2 (50 / 24 = 2.08 -> floor = 2)
      // The closest valid level to 2 is 2
      expect(component.currentDropLevel).toBe(2);
      expect(mockPlaceholder.style.marginLeft).toBe('48px');
    });
  });

  describe('delete', () => {
    let undo: Subject<void>;
    let snackBar: MatSnackBar;

    let dismissed: Subject<void>;
    let dismiss: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      undo = new Subject<void>();
      dismissed = new Subject<void>();
      dismiss = vi.fn(() => dismissed.next());
      snackBar = TestBed.inject(MatSnackBar);
      vi.spyOn(snackBar, 'open').mockReturnValue({
        onAction: () => undo.asObservable(),
        afterDismissed: () => dismissed.asObservable(),
        dismiss,
      } as unknown as MatSnackBarRef<TextOnlySnackBar>);
    });

    it('says nothing when another project was opened during the move', async () => {
      projectStateService.moveToTrash.mockImplementation(() => {
        projectKeySignal.set('testuser/other');
        return Promise.resolve({
          status: 'moved',
          entry: { id: mockDto.id } as TrashEntry,
        });
      });

      await component.onDelete(mockDto);

      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('does not undo in another project and dismisses the Undo there', async () => {
      await component.onDelete(mockDto);

      projectKeySignal.set('testuser/other');
      TestBed.tick();
      expect(dismiss).toHaveBeenCalled();

      undo.next();
      await Promise.resolve();
      expect(projectStateService.restoreFromTrash).not.toHaveBeenCalled();
    });

    it('keeps the Undo while the same project stays open', async () => {
      await component.onDelete(mockDto);

      projectKeySignal.set('testuser/testproject');
      TestBed.tick();

      expect(dismiss).not.toHaveBeenCalled();
    });

    it('moves the element to the Trash without asking', async () => {
      await component.onDelete(mockDto);

      expect(projectStateService.moveToTrash).toHaveBeenCalledWith(mockDto.id);
      expect(
        dialogGatewayService.openConfirmationDialog
      ).not.toHaveBeenCalled();
      expect(snackBar.open).toHaveBeenCalledWith(
        `“${mockDto.name}” moved to Trash`,
        'Undo',
        expect.objectContaining({ duration: expect.any(Number) as number })
      );
    });

    it('restores the element when Undo is clicked', async () => {
      await component.onDelete(mockDto);
      expect(projectStateService.restoreFromTrash).not.toHaveBeenCalled();

      undo.next();

      expect(projectStateService.restoreFromTrash).toHaveBeenCalledWith(
        mockDto.id
      );
    });

    it('says so when Undo could not be stored', async () => {
      projectStateService.restoreFromTrash.mockResolvedValue({
        status: 'failed',
      });
      await component.onDelete(mockDto);

      undo.next();
      await vi.waitFor(() => {
        expect(snackBar.open).toHaveBeenCalledTimes(2);
      });

      expect(vi.mocked(snackBar.open).mock.calls[1][0]).toContain(
        'still there'
      );
    });

    it('says nothing more when Undo worked', async () => {
      await component.onDelete(mockDto);

      undo.next();
      await Promise.resolve();
      await Promise.resolve();

      expect(snackBar.open).toHaveBeenCalledTimes(1);
    });

    it('shows nothing when the element is no longer in the tree', async () => {
      projectStateService.moveToTrash.mockResolvedValue({ status: 'nothing' });

      await component.onDelete(mockDto);

      expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('says so, without Undo, when the move could not be stored', async () => {
      projectStateService.moveToTrash.mockResolvedValue({ status: 'failed' });

      await component.onDelete(mockDto);

      expect(snackBar.open).toHaveBeenCalledTimes(1);
      const [message, action] = vi.mocked(snackBar.open).mock.calls[0];
      expect(message).toBe(
        `Couldn’t move “${mockDto.name}” to the Trash. Nothing was deleted; try again.`
      );
      expect(action).toBe('Close');
    });
  });

  it('should handle drag move with invalid container dimensions', () => {
    const mockMoveEvent = {
      pointerPosition: { x: 100, y: 0 },
    } as CdkDragMove<ProjectElement>;

    vi.spyOn(
      component.treeContainer.nativeElement,
      'getBoundingClientRect'
    ).mockReturnValue({ left: NaN, width: NaN } as DOMRect);

    component.dragMove(mockMoveEvent);
    expect(component.currentDropLevel).toBe(0);
  });

  it('should handle undefined error state', () => {
    errorSignal.set(undefined);
    fixture.detectChanges();
    expect(component.error()).toBeUndefined();
  });

  it('should toggle expanded state of a node', () => {
    const node = { ...mockDto, id: 'test-id' };
    component.toggleExpanded(node);
    expect(projectStateService.toggleExpanded).toHaveBeenCalledWith('test-id');
  });

  describe('Touch and Click Toggle Handling', () => {
    let node: ProjectElement;
    let mockTouchEvent: TouchEvent;
    let mockClickEvent: MouseEvent;

    beforeEach(() => {
      node = { ...mockDto, id: 'test-touch-id' };
      mockTouchEvent = {
        cancelable: true,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      } as unknown as TouchEvent;
      mockClickEvent = {
        stopPropagation: vi.fn(),
      } as unknown as MouseEvent;
    });

    afterEach(() => {
      // Clean up any pending timeouts
      component.ngOnDestroy();
    });

    it('should handle touch toggle and prevent click event', () => {
      // Handle touch event
      component.toggleExpandedTouch(node, mockTouchEvent);

      expect(mockTouchEvent.preventDefault).toHaveBeenCalled();
      expect(mockTouchEvent.stopPropagation).toHaveBeenCalled();
      expect(projectStateService.toggleExpanded).toHaveBeenCalledWith(
        'test-touch-id'
      );

      // Try to handle click event immediately after - should be ignored
      component.toggleExpandedClick(node, mockClickEvent);

      expect(mockClickEvent.stopPropagation).toHaveBeenCalled();
      // toggleExpanded should still only have been called once (from touch)
      expect(projectStateService.toggleExpanded).toHaveBeenCalledTimes(1);
    });

    it('should handle click toggle when no recent touch event', () => {
      // Handle click event without prior touch
      component.toggleExpandedClick(node, mockClickEvent);

      expect(mockClickEvent.stopPropagation).toHaveBeenCalled();
      expect(projectStateService.toggleExpanded).toHaveBeenCalledWith(
        'test-touch-id'
      );
    });

    it('only toggles a folder row by default', () => {
      vi.spyOn(component, 'onOpenDocument');
      component.onFolderRowClick(node, mockClickEvent);
      component.onFolderRowTouch(
        { ...node, id: 'other-folder' },
        mockTouchEvent
      );
      expect(projectStateService.toggleExpanded).toHaveBeenCalledTimes(2);
      expect(component.onOpenDocument).not.toHaveBeenCalled();
    });

    it('expands and opens a folder row when the preference is on', () => {
      folderClickOpens.set(true);
      const open = vi
        .spyOn(component, 'onOpenDocument')
        .mockImplementation(() => undefined);

      component.onFolderRowClick({ ...node, expanded: false }, mockClickEvent);
      expect(projectStateService.setExpanded).toHaveBeenCalledWith(
        'test-touch-id',
        true
      );
      expect(open).toHaveBeenCalledTimes(1);

      // An expanded folder is opened but never collapsed by the click.
      component.onFolderRowClick(
        { ...node, id: 'open-folder', expanded: true },
        mockClickEvent
      );
      expect(projectStateService.setExpanded).toHaveBeenCalledTimes(1);
      expect(projectStateService.toggleExpanded).not.toHaveBeenCalled();
      expect(open).toHaveBeenCalledTimes(2);
    });

    it('opens a folder once for a touch and its follow-up click', () => {
      folderClickOpens.set(true);
      const open = vi
        .spyOn(component, 'onOpenDocument')
        .mockImplementation(() => undefined);

      component.onFolderRowTouch(node, mockTouchEvent);
      component.onFolderRowClick(node, mockClickEvent);

      expect(mockTouchEvent.preventDefault).toHaveBeenCalled();
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'test-touch-id' })
      );
    });

    it('should clear touch flag after timeout', () => {
      vi.useFakeTimers();
      // Handle touch event
      component.toggleExpandedTouch(node, mockTouchEvent);

      // Fast-forward time past the timeout
      vi.advanceTimersByTime(300);

      // Now click should work normally
      component.toggleExpandedClick(node, mockClickEvent);

      expect(projectStateService.toggleExpanded).toHaveBeenCalledTimes(2);
      vi.useRealTimers();
    });

    it('should clear existing timeout when new touch event occurs', () => {
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

      // First touch event
      component.toggleExpandedTouch(node, mockTouchEvent);

      // Second touch event before timeout
      component.toggleExpandedTouch(node, mockTouchEvent);

      expect(clearTimeoutSpy).toHaveBeenCalled();
      expect(projectStateService.toggleExpanded).toHaveBeenCalledTimes(2);
    });

    it('should handle touch events for different nodes independently', () => {
      const node2 = { ...mockDto, id: 'test-touch-id-2' };

      // Touch first node
      component.toggleExpandedTouch(node, mockTouchEvent);

      // Click second node should work normally
      component.toggleExpandedClick(node2, mockClickEvent);

      expect(projectStateService.toggleExpanded).toHaveBeenCalledWith(
        'test-touch-id'
      );
      expect(projectStateService.toggleExpanded).toHaveBeenCalledWith(
        'test-touch-id-2'
      );
      expect(projectStateService.toggleExpanded).toHaveBeenCalledTimes(2);
    });
  });

  it('should edit project', () => {
    component.editProject();
    expect(projectStateService.showEditProjectDialog).toHaveBeenCalled();
  });

  it('should open new element dialog when Create button is clicked', () => {
    component.onCreateNewElement();
    expect(projectStateService.showNewElementDialog).toHaveBeenCalled();
  });

  describe('Create button placement', () => {
    const scene: ProjectElement = {
      ...mockDto,
      id: 'scene-1',
      name: 'Scene',
      parentId: 'folder-1',
      level: 1,
    };
    const folder: ProjectElement = {
      ...mockDto,
      id: 'folder-1',
      name: 'Manuscript',
      type: ElementType.Folder,
      parentId: null,
      level: 0,
      expandable: true,
    };

    it('creates after the selected element, in its parent folder', () => {
      elementsSignal.set([folder, scene]);
      component.selectedItem = scene;

      component.onCreateNewElement();

      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith(
        folder,
        scene
      );
    });

    it('creates after a selected root element with no parent', () => {
      elementsSignal.set([folder, scene]);
      component.selectedItem = folder;

      component.onCreateNewElement();

      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith(
        undefined,
        folder
      );
    });

    it('falls back to the root when nothing is selected', () => {
      component.selectedItem = null;

      component.onCreateNewElement();

      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith();
    });
  });

  it('should render the create footer button when user can write', () => {
    fixture.detectChanges();
    const createButton = fixture.nativeElement.querySelector(
      '[data-testid="create-new-element"]'
    );
    expect(createButton).toBeTruthy();
    expect(createButton?.classList.contains('create-footer')).toBe(true);
  });

  it('should open new element dialog when create footer is clicked', () => {
    fixture.detectChanges();
    const createButton = fixture.nativeElement.querySelector(
      '[data-testid="create-new-element"]'
    );
    createButton?.click();
    expect(projectStateService.showNewElementDialog).toHaveBeenCalled();
  });

  it('should not render the create footer when user cannot write', () => {
    canWriteSignal.set(false);
    fixture.detectChanges();
    const createButton = fixture.nativeElement.querySelector(
      '[data-testid="create-new-element"]'
    );
    expect(createButton).toBeFalsy();
  });

  describe('root context menu (empty tree space)', () => {
    const rightClick = (selector: string) =>
      (fixture.nativeElement as HTMLElement)
        .querySelector(selector)
        ?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
          })
        );
    const openMenu = (testId: string) =>
      document.querySelector(`[data-testid="${testId}"]`);

    afterEach(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    it('opens on a right-click below the nodes', () => {
      rightClick('[data-testid="project-tree-scroll"]');
      fixture.detectChanges();

      expect(openMenu('root-context-menu')).toBeTruthy();
      expect(openMenu('context-menu')).toBeNull();
    });

    it('leaves a right-click on a node to the node menu', () => {
      rightClick('[role="treeitem"]');
      fixture.detectChanges();

      expect(openMenu('context-menu')).toBeTruthy();
      expect(openMenu('root-context-menu')).toBeNull();
    });

    it('creates a new element at the root', () => {
      component.selectedItem = component.treeElements()[0];

      component.onCreateNewElementAtRoot();

      expect(projectStateService.showNewElementDialog).toHaveBeenCalledWith();
    });

    it('offers only search when the user cannot write', () => {
      canWriteSignal.set(false);
      fixture.detectChanges();
      rightClick('[data-testid="project-tree-scroll"]');
      fixture.detectChanges();

      expect(openMenu('root-context-menu-new-element')).toBeNull();
      expect(openMenu('root-context-menu-search')).toBeTruthy();
    });
  });

  describe('Home Navigation', () => {
    it('should navigate to home when goHome is called', () => {
      component.goHome();
      expect(projectStateService.openSystemTab).toHaveBeenCalledWith('home');
    });

    it('should return true for isHomeSelected when current tab has systemType home', () => {
      openTabsSignal.set([{ systemType: 'media' }, { systemType: 'home' }]);
      selectedTabIndexSignal.set(1);
      expect(component.isHomeSelected()).toBe(true);
    });

    it('should return false for isHomeSelected when current tab has different systemType', () => {
      openTabsSignal.set([{ systemType: 'home' }, { systemType: 'media' }]);
      selectedTabIndexSignal.set(1);
      expect(component.isHomeSelected()).toBe(false);
    });

    it('should return false for isHomeSelected when current tab has no systemType', () => {
      openTabsSignal.set([{ systemType: 'home' }, {}]);
      selectedTabIndexSignal.set(1);
      expect(component.isHomeSelected()).toBe(false);
    });
  });

  describe('Selected Item from Tab', () => {
    it('should set selectedItem when switching to a document tab with matching element', async () => {
      // Switch to a document tab whose element.id matches a visible element
      openTabsSignal.set([
        { systemType: 'home' },
        { type: 'document', element: { id: '1' } },
      ]);
      selectedTabIndexSignal.set(1);
      await fixture.whenStable();

      expect(component.selectedItem).toEqual(
        expect.objectContaining({ id: '1' })
      );
    });

    it('should set selectedItem to null when element is not found in visible elements', async () => {
      openTabsSignal.set([
        { systemType: 'home' },
        { type: 'document', element: { id: 'nonexistent' } },
      ]);
      selectedTabIndexSignal.set(1);
      await fixture.whenStable();

      expect(component.selectedItem).toBeNull();
    });
  });

  describe('Rename Handling', () => {
    it('should handle successful rename', async () => {
      const node = mockDto;
      dialogGatewayService.openRenameDialog.mockResolvedValue('New Name');

      await component.onRename(node);

      expect(dialogGatewayService.openRenameDialog).toHaveBeenCalledWith({
        currentName: node.name,
        title: 'Rename Item',
      });
    });

    it('should handle cancelled rename', async () => {
      const node = mockDto;
      dialogGatewayService.openRenameDialog.mockResolvedValue(null);

      await component.onRename(node);

      expect(dialogGatewayService.openRenameDialog).toHaveBeenCalled();
      // No further action should be taken when rename is cancelled
    });

    it('should use correct title for folder nodes', async () => {
      const folderNode = { ...mockDto, expandable: true };
      await component.onRename(folderNode);

      expect(dialogGatewayService.openRenameDialog).toHaveBeenCalledWith({
        currentName: folderNode.name,
        title: 'Rename Folder',
      });
    });

    it('reads the live role for a stale context-menu node', async () => {
      elementsSignal.set([
        { ...mockDto, type: ElementType.Item, metadata: { role: 'note' } },
      ]);
      const staleNode = {
        ...mockDto,
        type: ElementType.Item,
        metadata: { role: 'scene' },
      };
      await component.onRename(staleNode);
      expect(dialogGatewayService.openRenameDialog).toHaveBeenLastCalledWith({
        currentName: staleNode.name,
        title: 'Rename Note',
      });
    });

    it('uses role-aware titles for scenes and notes', async () => {
      const sceneNode = {
        ...mockDto,
        type: ElementType.Item,
        metadata: { role: 'scene' },
      };
      elementsSignal.set([sceneNode]);
      await component.onRename(sceneNode);
      expect(dialogGatewayService.openRenameDialog).toHaveBeenLastCalledWith({
        currentName: sceneNode.name,
        title: 'Rename Scene',
      });

      const noteNode = {
        ...mockDto,
        type: ElementType.Item,
        metadata: { role: 'note' },
      };
      elementsSignal.set([noteNode]);
      await component.onRename(noteNode);
      expect(dialogGatewayService.openRenameDialog).toHaveBeenLastCalledWith({
        currentName: noteNode.name,
        title: 'Rename Note',
      });
    });
  });

  describe('Scene / note conversion', () => {
    const doc: ProjectElement = {
      ...mockDto,
      id: 'doc-1',
      type: ElementType.Item,
      metadata: {},
    };

    it('only offers conversion for prose documents', () => {
      expect(component.isProseDocument(doc)).toBe(true);
      expect(
        component.isProseDocument({ ...doc, type: ElementType.Canvas })
      ).toBe(false);
      expect(component.isProseDocument(mockDto)).toBe(false);
    });

    it('detects scenes from metadata', () => {
      expect(component.isSceneNode(doc)).toBe(false);
      expect(
        component.isSceneNode({ ...doc, metadata: { role: 'scene' } })
      ).toBe(true);
    });

    it('prefers the live element over a stale context-menu node', () => {
      elementsSignal.set([{ ...doc, metadata: { role: 'scene' } }]);
      // The CDK menu hands us the node captured on first open.
      expect(component.isSceneNode({ ...doc, metadata: {} })).toBe(true);
      elementsSignal.set([{ ...doc, metadata: { role: 'note' } }]);
      expect(
        component.isSceneNode({ ...doc, metadata: { role: 'scene' } })
      ).toBe(false);
    });

    it('converts via project state', () => {
      component.onConvertRole(doc, 'scene');
      expect(projectStateService.setDocumentRole).toHaveBeenCalledWith(
        'doc-1',
        'scene'
      );
      component.onConvertRole({ ...doc, metadata: { role: 'scene' } }, 'note');
      expect(projectStateService.setDocumentRole).toHaveBeenLastCalledWith(
        'doc-1',
        'note'
      );
    });

    it('ignores non-prose elements', () => {
      component.onConvertRole({ ...doc, type: ElementType.Canvas }, 'scene');
      expect(projectStateService.setDocumentRole).not.toHaveBeenCalled();
    });

    it('detects conversations from the live element', () => {
      expect(component.isConversationNode(doc)).toBe(false);
      elementsSignal.set([{ ...doc, metadata: { format: 'conversation' } }]);
      expect(component.isConversationNode({ ...doc, metadata: {} })).toBe(true);
    });

    it('switches format via project state, for prose documents only', () => {
      component.onSwitchFormat(doc, 'conversation');
      expect(projectStateService.setDocumentFormat).toHaveBeenCalledWith(
        'doc-1',
        'conversation'
      );
      component.onSwitchFormat({ ...doc, type: ElementType.Canvas }, 'prose');
      expect(projectStateService.setDocumentFormat).toHaveBeenCalledTimes(1);
    });
  });

  describe('Context Menu', () => {
    let regularNode: ProjectElement;
    let fileNode: ProjectElement;

    const createFileNode = (): ProjectElement => ({
      id: '2',
      name: 'Test File',
      type: ElementType.Item,
      order: 0,
      level: 1,
      expandable: false,
      version: 0,
      metadata: {},
      visible: true,
      parentId: null,
    });

    beforeEach(() => {
      regularNode = { ...mockDto };
      fileNode = createFileNode();
      elementsSignal.update(elements => [...elements, fileNode]);
      fixture.detectChanges();
    });

    describe('Basic Menu Operations', () => {
      it('should open and close context menu', () => {
        component.onContextMenuOpen(regularNode);
        expect(component.contextItem).toBe(regularNode);

        component.onContextMenuClose();
        expect(component.contextItem).toBeNull();
      });

      it('should open document through context menu', () => {
        const node = fileNode;
        expect(node.type).toBe('ITEM');

        component.onOpenDocument(node);
        expect(projectStateService.openDocument).toHaveBeenCalledWith({
          ...node,
          expandable: false,
          expanded: undefined,
          level: node.level,
          visible: undefined,
        });
      });

      it('should pass parentId when opening document with a parent', () => {
        const childNode: ProjectElement = {
          ...fileNode,
          parentId: 'parent-folder-id',
        };

        component.onOpenDocument(childNode);
        expect(projectStateService.openDocument).toHaveBeenCalledWith(
          expect.objectContaining({ parentId: 'parent-folder-id' })
        );
      });
    });
  });

  describe('connectedDropLists', () => {
    it('should return publish-plan-items when a publish plan tab is selected', () => {
      openTabsSignal.set([{ systemType: 'home' }, { type: 'publishPlan' }]);
      selectedTabIndexSignal.set(1);
      fixture.detectChanges();

      expect(component.connectedDropLists()).toEqual(['publish-plan-items']);
    });

    it('should return empty array when no publish plan tab is selected', () => {
      openTabsSignal.set([{ systemType: 'home' }]);
      selectedTabIndexSignal.set(0);
      fixture.detectChanges();

      expect(component.connectedDropLists()).toEqual([]);
    });

    it('should return empty array when a non-publish-plan tab is selected', () => {
      openTabsSignal.set([{ systemType: 'home' }, { type: 'document' }]);
      selectedTabIndexSignal.set(1);
      fixture.detectChanges();

      expect(component.connectedDropLists()).toEqual([]);
    });
  });

  describe('Pinning', () => {
    it('onTogglePin should delegate to projectStateService.togglePin', () => {
      component.onTogglePin(mockDto);
      expect(projectStateService.togglePin).toHaveBeenCalledWith(mockDto.id);
    });

    it('onOpenPinnedElement should call onOpenDocument for a pinned element', () => {
      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));

      component.onOpenPinnedElement({
        id: '1',
        name: 'Test Element',
        type: ElementType.Folder,
        parentId: null,
        order: 0,
        level: 1,
        expandable: false,
        version: 0,
        metadata: {},
      });

      expect(emitted).toHaveLength(1);
    });

    it('pinnedElements should resolve elements from pinnedElementIds signal', () => {
      (
        projectStateService.pinnedElementIds as ReturnType<
          typeof signal<string[]>
        >
      ).set(['1']);
      fixture.detectChanges();

      expect(component.pinnedElements()).toEqual([mockDto]);
    });

    it('pinnedElements should return empty array when no matching elements', () => {
      (
        projectStateService.pinnedElementIds as ReturnType<
          typeof signal<string[]>
        >
      ).set(['nonexistent']);
      fixture.detectChanges();

      expect(component.pinnedElements()).toEqual([]);
    });
  });

  describe('Touch context menu suppression', () => {
    it('onContextMenuOpen with PointerEvent touch should suppress next touchend open', () => {
      const touchPointerEvent = new PointerEvent('pointerdown', {
        pointerType: 'touch',
      });
      component.onContextMenuOpen(mockDto, touchPointerEvent);

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto);

      // Should be suppressed
      expect(emitted).toHaveLength(0);
    });

    it('onContextMenuOpen without event should not suppress open', () => {
      component.onContextMenuOpen(mockDto);

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto);

      expect(emitted).toHaveLength(1);
    });

    it('onContextMenuClose should clear suppress flag', () => {
      const touchPointerEvent = new PointerEvent('pointerdown', {
        pointerType: 'touch',
      });
      component.onContextMenuOpen(mockDto, touchPointerEvent);
      component.onContextMenuClose();

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto);

      // Suppress was cleared, so open should proceed
      expect(emitted).toHaveLength(1);
    });
  });

  describe('Drag and scroll open suppression', () => {
    // JSDOM may lack Touch. Stub it as a real global so `new Touch(...)` works.
    // beforeEach re-stubs because the global afterEach in setup-vitest.ts calls
    // vi.unstubAllGlobals(). With isolate:false, stubs must be re-created per-test.
    beforeEach(() => {
      vi.stubGlobal(
        'Touch',
        class {
          identifier: number;
          target: EventTarget;
          clientX: number;
          clientY: number;
          constructor(init: {
            identifier: number;
            target: EventTarget;
            clientX?: number;
            clientY?: number;
          }) {
            this.identifier = init.identifier;
            this.target = init.target;
            this.clientX = init.clientX ?? 0;
            this.clientY = init.clientY ?? 0;
          }
        }
      );
    });

    it('should suppress open when a drag is in progress (draggedNode set)', () => {
      // Simulate drag started
      component.dragStarted(mockDto);

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto);

      expect(emitted).toHaveLength(0);
    });

    it('should open on click where the browser has no TouchEvent (desktop Firefox)', () => {
      vi.stubGlobal('TouchEvent', undefined);
      try {
        const emitted: unknown[] = [];
        component.documentOpened.subscribe(e => emitted.push(e));
        component.onNodeDown(mockDto, new MouseEvent('mousedown'));
        component.onOpenDocument(mockDto);

        expect(emitted).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('should suppress open after scroll swipe (touch moved > 10px)', () => {
      // Simulate touch start at (0,0)
      const touchStart = new TouchEvent('touchstart', {
        touches: [
          new Touch({
            identifier: 0,
            target: document.body,
            clientX: 0,
            clientY: 0,
          }),
        ],
      });
      component.onNodeDown(mockDto, touchStart);

      // Simulate touchend at (0, 20) — moved 20px vertically (scroll swipe)
      const touchEnd = new TouchEvent('touchend', {
        changedTouches: [
          new Touch({
            identifier: 0,
            target: document.body,
            clientX: 0,
            clientY: 20,
          }),
        ],
      });

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto, touchEnd);

      expect(emitted).toHaveLength(0);
    });

    it('should open document on genuine tap (touch moved < 10px)', () => {
      // Simulate touch start at (0,0)
      const touchStart = new TouchEvent('touchstart', {
        touches: [
          new Touch({
            identifier: 0,
            target: document.body,
            clientX: 0,
            clientY: 0,
          }),
        ],
      });
      component.onNodeDown(mockDto, touchStart);

      // Simulate touchend at (0, 5) — moved 5px (minor jitter, still a tap)
      const touchEnd = new TouchEvent('touchend', {
        changedTouches: [
          new Touch({
            identifier: 0,
            target: document.body,
            clientX: 0,
            clientY: 5,
          }),
        ],
      });

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto, touchEnd);

      expect(emitted).toHaveLength(1);
    });

    it('dragEnded should clear touch tracking state', () => {
      const touchStart = new TouchEvent('touchstart', {
        touches: [
          new Touch({
            identifier: 0,
            target: document.body,
            clientX: 10,
            clientY: 20,
          }),
        ],
      });
      component.onNodeDown(mockDto, touchStart);

      // After drag ends, touch coords should be cleared so next tap works
      component.dragEnded();

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto);

      expect(emitted).toHaveLength(1);
    });

    /** A one-finger touch at (clientX, clientY), as a row's handlers get it. */
    const touchAt = (
      type: 'touchstart' | 'touchend',
      clientX: number,
      clientY: number,
      cancelable = true
    ): TouchEvent => {
      const point = new Touch({
        identifier: 0,
        target: document.body,
        clientX,
        clientY,
      });
      return new TouchEvent(type, {
        cancelable,
        touches: type === 'touchstart' ? [point] : [],
        changedTouches: [point],
      });
    };

    it('should not open a document whose drag ended before its touchend', () => {
      // Without a drop animation the CDK ends the drag, clearing draggedNode,
      // before the row's touchend runs.
      component.onNodeDown(mockDto, touchAt('touchstart', 0, 0));
      component.dragStarted(mockDto);
      component.dragEnded();

      const emitted: unknown[] = [];
      component.documentOpened.subscribe(e => emitted.push(e));
      component.onOpenDocument(mockDto, touchAt('touchend', 0, 0));

      expect(emitted).toHaveLength(0);
    });

    describe('on folder rows', () => {
      const folder: ProjectElement = {
        ...mockDto,
        id: 'folder-1',
        expandable: true,
        expanded: true,
      };

      it('should not toggle a folder after a scroll swipe that started on it', () => {
        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.onFolderRowTouch(folder, touchAt('touchend', 0, -200));
        // A click the browser may still send is swallowed too.
        component.onFolderRowClick(folder, new MouseEvent('click'));

        expect(projectStateService.toggleExpanded).not.toHaveBeenCalled();
      });

      it('should not toggle a folder when its drag ends after the touchend', () => {
        // The drop animates (reduced motion gives everything a transition),
        // so the row's touchend comes first.
        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.dragStarted(folder);
        component.onFolderRowTouch(folder, touchAt('touchend', 0, 0));
        component.dragEnded();

        expect(projectStateService.toggleExpanded).not.toHaveBeenCalled();
      });

      it('should not toggle a folder when its drag ended before the touchend', () => {
        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.dragStarted(folder);
        component.dragEnded();
        component.onFolderRowTouch(folder, touchAt('touchend', 0, 0));

        expect(projectStateService.toggleExpanded).not.toHaveBeenCalled();
      });

      it('should toggle a folder again on the first tap after a drag', () => {
        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.dragStarted(folder);
        component.dragEnded();
        component.onFolderRowTouch(folder, touchAt('touchend', 0, 0));

        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.toggleExpandedTouch(folder, touchAt('touchend', 2, 3));

        expect(projectStateService.toggleExpanded).toHaveBeenCalledOnce();
        expect(projectStateService.toggleExpanded).toHaveBeenCalledWith(
          'folder-1'
        );
      });

      it('should not toggle a folder after a long press opened its context menu', () => {
        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.onContextMenuOpen(
          folder,
          new PointerEvent('contextmenu', { pointerType: 'touch' })
        );
        component.onFolderRowTouch(folder, touchAt('touchend', 0, 0));

        expect(projectStateService.toggleExpanded).not.toHaveBeenCalled();
      });

      it('should neither expand nor open a folder after a swipe when clicking a folder opens it', () => {
        folderClickOpens.set(true);
        const open = vi.spyOn(component, 'onOpenDocument');
        const collapsed = { ...folder, expanded: false };

        component.onNodeDown(collapsed, touchAt('touchstart', 0, 0));
        component.onFolderRowTouch(collapsed, touchAt('touchend', 0, -200));

        expect(projectStateService.setExpanded).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
      });

      it('should not cancel a touchend that cannot be cancelled', () => {
        // The touchend that ends a scroll; cancelling it only logs an error.
        const touchEnd = touchAt('touchend', 0, -200, false);
        const preventDefault = vi.spyOn(touchEnd, 'preventDefault');

        component.onNodeDown(folder, touchAt('touchstart', 0, 0));
        component.onFolderRowTouch(folder, touchEnd);

        expect(preventDefault).not.toHaveBeenCalled();
      });
    });
  });
});
