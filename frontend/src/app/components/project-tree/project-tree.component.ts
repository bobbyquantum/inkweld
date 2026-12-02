import {
  CdkDrag,
  type CdkDragDrop,
  type CdkDragMove,
  CdkDragPlaceholder,
  CdkDragPreview,
  type CdkDragSortEvent,
  CdkDropList,
  DragDropModule,
} from '@angular/cdk/drag-drop';
import { CdkContextMenuTrigger, CdkMenu, CdkMenuItem } from '@angular/cdk/menu';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  EventEmitter,
  inject,
  Injector,
  input,
  type OnDestroy,
  Output,
  output,
  signal,
  untracked,
  ViewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
  MatSnackBar,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type DocumentFormat,
  type DocumentRole,
  getDocumentRole,
  isConversation,
  isScene,
} from '@models/scene-metadata';
import { ProjectSearchService } from '@services/core/project-search.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { SettingsService } from '@services/core/settings.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { projectRouteCommands } from '@utils/tab-route';

import { type ProjectElement } from '../../models/project-element';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { LoggerService } from '../../services/core/logger.service';
import { ElementNavigationService } from '../../services/project/element-navigation.service';
import { TreeNodeIconComponent } from './components/tree-node-icon/tree-node-icon.component';
import { buildMoveDialogData } from './move-dialog-data';

/**
 * `event instanceof TouchEvent`, safe where the browser has no TouchEvent:
 * desktop Firefox without a touchscreen leaves it undefined, and a bare
 * `instanceof` there throws, so every click on a tree row failed.
 */
function isTouchEvent(event: unknown): event is TouchEvent {
  return typeof TouchEvent !== 'undefined' && event instanceof TouchEvent;
}

/**
 * Component for displaying and managing the project tree with ARIA accessibility.
 */
/** How long the "moved to Trash" snackbar (and its Undo) stays up */
const TRASH_UNDO_DURATION_MS = 8000;

@Component({
  imports: [
    TooltipAriaLabelDirective,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    DragDropModule,
    CdkContextMenuTrigger,
    CdkMenu,
    CdkMenuItem,
    CdkDrag,
    CdkDragPreview,
    CdkDragPlaceholder,
    CdkDropList,
    TreeNodeIconComponent,
    TranslocoModule,
  ],
  selector: 'app-project-tree',
  templateUrl: './project-tree.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./project-tree.component.scss'],
})
export class ProjectTreeComponent implements OnDestroy {
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);
  private readonly projectSearchService = inject(ProjectSearchService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly injector = inject(Injector);
  @ViewChild('treeContainer', { static: true })
  treeContainer!: ElementRef<HTMLElement>;
  @ViewChild('treeScroll', { static: true })
  treeScroll?: ElementRef<HTMLElement>;
  @ViewChild(CdkDropList) dropList!: CdkDropList<ProjectElement>;

  readonly projectStateService = inject(ProjectStateService);

  /** Whether to show the collapse button in the toolbar */
  showCollapseButton = input<boolean>(false);

  /**
   * Opt-in dense layout for the desktop sidebar. Passed in rather than read
   * from the user setting so the mobile drawer keeps its larger touch targets.
   */
  dense = input<boolean>(false);

  /** Emitted when the collapse button is clicked */
  collapseRequested = output<void>();

  // Map DTOs to internal model
  readonly treeElements = computed(() => {
    return this.projectStateService.visibleElements();
  });

  /** Pinned elements resolved from the current element list, in pin order. */
  readonly pinnedElements = computed(() => {
    const ids = this.projectStateService.pinnedElementIds();
    const elements = this.projectStateService.elements();
    return ids
      .map(id => elements.find(e => e.id === id))
      .filter((e): e is NonNullable<typeof e> => e !== undefined);
  });

  // Computed signal for home tab selection state
  readonly isHomeSelected = computed(() => {
    const tabs = this.projectStateService.openTabs();
    const idx = this.projectStateService.selectedTabIndex();
    const currentTab = tabs[idx];
    return currentTab?.systemType === 'home';
  });

  // Computed signal for whether home tab is open
  readonly isHomeOpen = computed(() => {
    return this.projectStateService
      .openTabs()
      .some(tab => tab.systemType === 'home');
  });

  /** Long-press delay before drag starts — 300ms on touch devices, 0 on desktop */
  readonly dragStartDelay = computed(() => {
    const isTouch =
      globalThis.matchMedia?.('(pointer: coarse)').matches ??
      (globalThis.navigator?.maxTouchPoints ?? 0) > 0;
    return isTouch ? 300 : 0;
  });

  /** IDs of external drop lists to connect to (publish plan when active) */
  readonly connectedDropLists = computed(() => {
    const tabs = this.projectStateService.openTabs();
    const idx = this.projectStateService.selectedTabIndex();
    const selected = tabs[idx];
    return selected?.type === 'publishPlan' ? ['publish-plan-items'] : [];
  });

  // Computed set of element IDs that have open tabs
  readonly openElementIds = computed(() => {
    const tabs = this.projectStateService.openTabs();
    const ids = new Set<string>();
    for (const tab of tabs) {
      if (tab.element?.id) {
        ids.add(tab.element.id);
      }
    }
    return ids;
  });

  /**
   * Checks if an element has an open tab.
   */
  hasOpenTab(elementId: string): boolean {
    return this.openElementIds().has(elementId);
  }

  // Other service signals
  readonly isLoading = this.projectStateService.isLoading;
  readonly isSaving = this.projectStateService.isSaving;
  readonly error = this.projectStateService.error;

  readonly settingsService = inject(SettingsService);
  protected readonly router = inject(Router);
  private readonly publicContext = inject(PublicProjectContextService);

  selectedItem: ProjectElement | null = null;

  /** The open "moved to Trash" snackbar and the project its Undo is for. */
  private undoSnackBar: {
    ref: MatSnackBarRef<TextOnlySnackBar>;
    projectKey: string | null;
  } | null = null;

  /** An Undo for one project must not linger into another. */
  private readonly dismissUndoOnProjectChange = effect(() => {
    const projectKey = this.projectStateService.projectKey();
    untracked(() => {
      if (this.undoSnackBar && this.undoSnackBar.projectKey !== projectKey) {
        this.undoSnackBar.ref.dismiss();
        this.undoSnackBar = null;
      }
    });
  });

  public ngOnDestroy(): void {
    // Clean up any pending timeout
    if (this.touchTimeout) {
      clearTimeout(this.touchTimeout);
      this.touchTimeout = null;
    }
  }
  currentDropLevel = 0;
  validLevelsArray: number[] = [0];
  draggedNode: ProjectElement | null = null;
  levelWidth = 24; // Width in pixels for each level of indentation

  // Parent folder highlight state - shows which folder the drop will land in
  targetParentFolderId = signal<string | null>(null);
  // Track the node above current drop position for parent folder calculation
  private nodeAboveDropPosition: ProjectElement | null = null;

  contextItem: ProjectElement | null = null;
  private recentTouchNodeId: string | null = null;
  private touchTimeout: ReturnType<typeof setTimeout> | null = null;
  /**
   * When a long-press fires the context menu on a touch device, the subsequent
   * `touchend` must not also open the element, toggle the folder or close the
   * mobile sidenav. This flag stores the node ID whose next touch should be
   * ignored.
   */
  private suppressTouchOpenNodeId: string | null = null;
  /** Touch start coordinates used to suppress open after scroll swipes */
  private touchStartX: number | null = null;
  private touchStartY: number | null = null;
  /**
   * Whether the current press turned into a drag. Cleared by the next press
   * rather than when the drag ends, because `cdkDragEnded` can fire before
   * the row's `touchend`: it does whenever the drop doesn't animate.
   */
  private pressBecameDrag = false;

  /** Minimum pixel movement before we consider the touch a scroll/drag */
  private static readonly TOUCH_MOVE_THRESHOLD = 10;

  @Output() documentOpened = new EventEmitter<Element>();

  constructor() {
    let tabsReady = false;
    // only update indicator after tabs load from storage
    effect(() => {
      const tabs = this.projectStateService.openTabs();
      // Track isHomeSelected to trigger updates when switching to/from home
      const isHome = this.isHomeSelected();
      if (!tabsReady && tabs.length > 0) {
        tabsReady = true;
      }
      if (tabsReady) {
        const idx = this.projectStateService.selectedTabIndex();
        // Home tab is now in openTabs array at index 0, so direct indexing works
        const tab = tabs[idx] ?? null;
        let elemId: string | null = null;
        if (
          (tab?.type === 'document' ||
            tab?.type === 'folder' ||
            tab?.type === 'worldbuilding' ||
            tab?.type === 'timeline') &&
          tab.element
        ) {
          elemId = tab.element.id;
        }
        // Clear selectedItem when on home tab, otherwise find matching element
        if (isHome || !elemId) {
          this.selectedItem = null;
        } else {
          this.selectedItem =
            this.projectStateService
              .visibleElements()
              .find(el => el.id === elemId) || null;
        }
      }
    });

    // Put the tree back where the user left it once its rows exist. The tree
    // is created late (@defer) and recreated when the sidebar collapses, and
    // elements arrive after the project loads, so wait for the first rows.
    let scrollRestored = false;
    effect(() => {
      if (scrollRestored || this.treeElements().length === 0) return;
      scrollRestored = true;
      afterNextRender(
        () => {
          const el = this.treeScroll?.nativeElement;
          const scrollTop = this.projectStateService.getTreeScrollTop();
          if (el && scrollTop > 0) el.scrollTop = scrollTop;
        },
        { injector: this.injector }
      );
    });
  }

  /** Records the tree's scroll position so it can be restored later. */
  onTreeScroll(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (target) this.projectStateService.setTreeScrollTop(target.scrollTop);
  }

  /**
   * Toggles the expanded state of a node.
   * @param node The project element to toggle.
   */
  toggleExpanded(node: ProjectElement) {
    this.projectStateService.toggleExpanded(node.id);
  }

  /**
   * Handles touch-based toggle to prevent double-firing with click events.
   * @param node The project element to toggle.
   * @param event The touch event.
   */
  toggleExpandedTouch(node: ProjectElement, event: TouchEvent) {
    this.markRecentTouch(node, event);
    if (this.isTap(node, event)) {
      this.projectStateService.toggleExpanded(node.id);
    }
  }

  /**
   * Swallow a touch on a folder row and remember it briefly, so the click
   * the browser synthesises afterwards is not handled a second time.
   */
  private markRecentTouch(node: ProjectElement, event: TouchEvent) {
    // The touchend that ends a scroll can't be cancelled (and makes no
    // click); trying anyway logs an error.
    if (event.cancelable) {
      event.preventDefault();
    }
    event.stopPropagation();

    if (this.touchTimeout) {
      clearTimeout(this.touchTimeout);
    }
    this.recentTouchNodeId = node.id;
    this.touchTimeout = globalThis.setTimeout(() => {
      this.recentTouchNodeId = null;
      this.touchTimeout = null;
    }, 300);
  }

  /**
   * Handles click-based toggle, but only if not recently handled by touch.
   * @param node The project element to toggle.
   * @param event The click event.
   */
  toggleExpandedClick(node: ProjectElement, event: MouseEvent) {
    event.stopPropagation();

    // Don't handle click if we recently handled a touch event for this node
    if (this.recentTouchNodeId === node.id) {
      return;
    }

    this.projectStateService.toggleExpanded(node.id);
  }

  /**
   * Click on a folder row (not its chevron). Expands or collapses it, or,
   * with the "clicking a folder opens it" preference on, expands it and
   * opens its folder view.
   */
  onFolderRowClick(node: ProjectElement, event: MouseEvent) {
    if (!this.settingsService.folderClickOpens()) {
      this.toggleExpandedClick(node, event);
      return;
    }
    event.stopPropagation();
    if (this.recentTouchNodeId === node.id) return;
    this.expandAndOpenFolder(node);
  }

  /** Touch counterpart of {@link onFolderRowClick}. */
  onFolderRowTouch(node: ProjectElement, event: TouchEvent) {
    if (!this.settingsService.folderClickOpens()) {
      this.toggleExpandedTouch(node, event);
      return;
    }
    this.markRecentTouch(node, event);
    if (this.isTap(node, event)) {
      this.expandAndOpenFolder(node);
    }
  }

  private expandAndOpenFolder(node: ProjectElement) {
    if (!node.expanded) {
      this.projectStateService.setExpanded(node.id, true);
    }
    this.onOpenDocument(node);
  }

  /**
   * Whether the touch that just ended on `node` was a tap. A row gets
   * `touchend` after every touch that starts on it, so this rules out the
   * rest: a drag, a scroll swipe, and a long press that opened the context
   * menu. None of those may open or toggle anything.
   */
  private isTap(node: ProjectElement, event: TouchEvent): boolean {
    const moved = this.touchMovedPastThreshold(event);
    if (this.suppressTouchOpenNodeId === node.id) {
      this.suppressTouchOpenNodeId = null;
      return false;
    }
    return !this.pressBecameDrag && !moved;
  }

  /** Whether the finger moved further than a tap allows since touchstart. */
  private touchMovedPastThreshold(event: TouchEvent): boolean {
    const startX = this.touchStartX;
    const startY = this.touchStartY;
    this.touchStartX = null;
    this.touchStartY = null;
    if (startX === null || startY === null) return false;
    const touch = event.changedTouches[0];
    return (
      Math.abs(touch.clientX - startX) >
        ProjectTreeComponent.TOUCH_MOVE_THRESHOLD ||
      Math.abs(touch.clientY - startY) >
        ProjectTreeComponent.TOUCH_MOVE_THRESHOLD
    );
  }

  /**
   * Handles the mousedown event on a node.
   * @param node The node that is being pressed.
   */
  public onNodeDown(node: ProjectElement, event?: Event) {
    this.selectedItem = node;
    this.pressBecameDrag = false;
    if (isTouchEvent(event) && event.touches.length === 1) {
      this.touchStartX = event.touches[0].clientX;
      this.touchStartY = event.touches[0].clientY;
    }
  }

  /**
   * Handles the drag start event.
   * @param node The node being dragged.
   */
  public dragStarted(node: ProjectElement) {
    this.draggedNode = node;
    this.pressBecameDrag = true;
    this.currentDropLevel = node.level;
    this.validLevelsArray = [node.level];
    this.nodeAboveDropPosition = null;
  }

  /**
   * Handles the drag end event.
   */
  public dragEnded() {
    this.draggedNode = null;
    this.targetParentFolderId.set(null);
    this.nodeAboveDropPosition = null;
    // Clear touch tracking so taps after a drag aren't suppressed
    this.touchStartX = null;
    this.touchStartY = null;
  }

  /**
   * Finds the parent folder for a given drop position and level.
   * @param nodeAbove The node above the drop position
   * @param dropLevel The level at which the item will be dropped
   * @returns The parent folder ID or null if dropping at root
   */
  private findParentFolderForDrop(
    nodeAbove: ProjectElement | null,
    dropLevel: number
  ): string | null {
    if (!nodeAbove || dropLevel === 0) {
      return null; // Dropping at root level
    }

    const elements = this.treeElements();

    // If dropping inside nodeAbove (it's a folder and we're one level deeper)
    if (nodeAbove.expandable && dropLevel === nodeAbove.level + 1) {
      return nodeAbove.id;
    }

    // Otherwise, find the parent folder at the target level
    // Walk backwards from nodeAbove to find a folder at level = dropLevel - 1
    const nodeAboveIndex = elements.findIndex(n => n.id === nodeAbove.id);
    for (let i = nodeAboveIndex; i >= 0; i--) {
      const node = elements[i];
      if (node.expandable && node.level === dropLevel - 1) {
        return node.id;
      }
      // If we've gone past the target level's parent, stop
      if (node.level < dropLevel - 1) {
        break;
      }
    }

    return null;
  }

  /**
   * Updates the parent folder highlight based on current drop position.
   */
  private updateParentFolderHighlight() {
    const parentFolderId = this.findParentFolderForDrop(
      this.nodeAboveDropPosition,
      this.currentDropLevel
    );
    this.targetParentFolderId.set(parentFolderId);
  }

  /**
   * Handles the drag move event to adjust the placeholder position.
   * @param event The drag move event.
   */
  public dragMove(event: CdkDragMove<ProjectElement>) {
    const pointerX = event.pointerPosition.x;

    const treeRect = this.treeContainer.nativeElement.getBoundingClientRect();
    const indentPerLevel = this.levelWidth;
    const relativeX = pointerX - treeRect.left;
    const intendedLevel = Math.floor(relativeX / indentPerLevel);
    const validLevels = this.validLevelsArray;

    const selectedLevel = validLevels.reduce(
      (prev, curr) =>
        Math.abs(curr - intendedLevel) < Math.abs(prev - intendedLevel)
          ? curr
          : prev,
      validLevels[0]
    );

    this.currentDropLevel = selectedLevel;
    const placeholderElement = this.treeContainer.nativeElement.querySelector(
      '.cdk-drag-placeholder'
    ) as HTMLElement;
    if (placeholderElement) {
      placeholderElement.style.marginLeft = `${Math.max(0, selectedLevel * indentPerLevel)}px`;
    }

    // Update parent folder highlight when level changes
    this.updateParentFolderHighlight();
  }

  /**
   * Handles the sort event during drag and drop to determine valid drop levels.
   *
   * @param event The drag sort event.
   */
  sorted(event: CdkDragSortEvent<ProjectElement[]>) {
    const { previousIndex, currentIndex, container, item } = event;

    // Item being dragged (cdkDragData sets this as ProjectElement, but TS infers container type)
    const draggedItem = item.data as unknown as ProjectElement;

    // Determine if dragging up or down
    const isDraggingDown = previousIndex < currentIndex;

    this.logger.debug('ProjectTree', 'Sorted event', {
      previousIndex,
      currentIndex,
      isDraggingDown,
      draggedItem: draggedItem.name,
    });

    const sortedNodes = container
      .getSortedItems()
      .map(dragItem => dragItem.data as unknown as ProjectElement);

    // Filter out the dragged item
    const filteredNodes = sortedNodes.filter(
      node => node.id !== draggedItem.id
    );

    // Determine nodes above and below based on the filtered list
    let nodeAbove = null;

    if (currentIndex > 0) {
      nodeAbove =
        currentIndex - 1 < filteredNodes.length
          ? filteredNodes[currentIndex - 1]
          : null;
    }

    const nodeBelow =
      currentIndex < filteredNodes.length ? filteredNodes[currentIndex] : null;

    this.logger.debug('ProjectTree', 'Valid Levels', {
      nodeAbove: nodeAbove?.name,
      nodeBelow: nodeBelow?.name,
      filteredLength: filteredNodes.length,
      currentIndex,
    });

    const { levels, defaultLevel } =
      this.projectStateService.getValidDropLevels(nodeAbove, nodeBelow);
    this.validLevelsArray = levels;
    this.currentDropLevel = defaultLevel;

    // Store nodeAbove for parent folder calculation
    this.nodeAboveDropPosition = nodeAbove;
    this.updateParentFolderHighlight();
  }

  /**
   * Handles the drop event to rearrange nodes.
   * @param event The drag drop event.
   */
  public async drop(event: CdkDragDrop<ProjectElement[]>) {
    const { previousIndex, currentIndex, container, item } = event;

    // A drag the tree did not accept (a folder released over the publish list,
    // whose enter predicate refuses folders) still reports `dropped` on the
    // tree, because the tree remains the drag's active container. The pointer
    // was never over the tree, so this is not a reorder: ignore it rather than
    // prompting to move the item back where it already is.
    if (!event.isPointerOverContainer) {
      return;
    }

    // Item being dragged (cdkDragData sets this as ProjectElement, but TS infers container type)
    const draggedItem = item.data as unknown as ProjectElement;

    // Determine if dragging up or down
    const isDraggingDown = previousIndex < currentIndex;

    this.logger.debug('ProjectTree', 'Drop event', {
      previousIndex,
      currentIndex,
      isDraggingDown,
      draggedItem: draggedItem.name,
    });

    const sortedNodes = container
      .getSortedItems()
      .map(dragItem => dragItem.data as unknown as ProjectElement);

    // Filter out the dragged item
    const filteredNodes = sortedNodes.filter(
      node => node.id !== draggedItem.id
    );
    const nodeAbove =
      currentIndex > 0 && currentIndex - 1 < filteredNodes.length
        ? filteredNodes[currentIndex - 1]
        : null;
    const node = draggedItem;

    // Always validate the drop before confirmation
    if (
      !this.projectStateService.isValidDrop(nodeAbove, this.currentDropLevel)
    ) {
      return;
    }

    // Work out the destination before the dialog, from the tree as the user
    // saw it. Not from `targetParentFolderId`: the CDK emits `cdkDragEnded`
    // before `cdkDropListDropped`, so `dragEnded()` has already cleared it.
    const dropLevel = this.currentDropLevel;
    const insertIndex = this.projectStateService.getDropInsertIndex(
      nodeAbove,
      dropLevel
    );
    const targetFolderId = this.findParentFolderForDrop(nodeAbove, dropLevel);

    const confirmed = await this.confirmMove(node, nodeAbove, dropLevel);
    if (!confirmed) return;

    this.projectStateService.moveElement(node.id, insertIndex, dropLevel);
    this.expandTargetFolder(targetFolderId);

    this.draggedNode = null;
    this.targetParentFolderId.set(null);
    this.nodeAboveDropPosition = null;
  }

  /**
   * Ask the user to confirm a move, unless they have turned prompts off.
   * Returns true when the move should proceed.
   */
  private async confirmMove(
    node: ProjectElement,
    nodeAbove: Element | null,
    dropLevel: number
  ): Promise<boolean> {
    // Ask first by default. The user can turn prompts off either in Project
    // Tree settings or by ticking "don't ask again" in this dialog.
    const confirmElementMoves = this.settingsService.getSetting<boolean>(
      'confirmElementMoves',
      true
    );
    if (!confirmElementMoves) {
      return true;
    }

    const result = await this.dialogGateway.openMoveElementDialog(
      buildMoveDialogData({
        node,
        treeNodes: this.treeElements(),
        elements: this.projectStateService.elements(),
        nodeAbove,
        dropLevel,
        projectName:
          this.projectStateService.project()?.title ||
          this.transloco.translate<string>(
            'project.breadcrumbs.untitledProject'
          ),
        untitledName: this.transloco.translate<string>('untitled'),
        translate: (key, params) =>
          this.transloco.translate<string>(key, params),
      })
    );

    if (!result) {
      return false;
    }
    if (result.dontAskAgain) {
      this.disableMovePrompts();
    }
    return true;
  }

  /** Persist the "don't ask again" choice, ignoring unavailable storage. */
  private disableMovePrompts(): void {
    try {
      this.settingsService.setSetting<boolean>('confirmElementMoves', false);
    } catch {
      // Storage can be unavailable (private mode/quota); the move proceeds.
    }
  }

  /** Reveal the destination folder when a move lands inside a collapsed one. */
  private expandTargetFolder(targetFolderId: string | null): void {
    if (!targetFolderId) return;
    const targetFolder = this.treeElements().find(
      el => el.id === targetFolderId
    );
    if (targetFolder && !targetFolder.expanded) {
      this.projectStateService.setExpanded(targetFolderId, true);
    }
  }

  /**
   * Handles the rename action from the context menu.
   * @param node The node to rename.
   */
  public async onRename(node: ProjectElement) {
    const newName = await this.dialogGateway.openRenameDialog({
      currentName: node.name,
      title: this.transloco.translate(this.renameTitleKey(node)),
    });

    if (newName) {
      this.projectStateService.renameNode(node, newName);
    }
  }

  /** Role-aware rename dialog title: Folder, Scene, Note or generic Item. */
  private renameTitleKey(node: ProjectElement): string {
    if (node.expandable) return 'project.tree.renameFolder';
    if (!this.isProseDocument(node)) return 'project.tree.renameItem';
    switch (getDocumentRole(this.liveElement(node).metadata)) {
      case 'scene':
        return 'project.tree.renameScene';
      case 'note':
        return 'project.tree.renameNote';
      default:
        return 'project.tree.renameItem';
    }
  }

  /** True for prose documents (the only elements that carry a role). */
  public isProseDocument(node: ProjectElement): boolean {
    return node.type === ElementType.Item;
  }

  /**
   * True when the document is explicitly marked as a scene.
   *
   * Reads the live element rather than `node.metadata`: the CDK context menu
   * captures its template context the first time it opens and reuses it, so
   * the `node` handed to the menu can be stale after a conversion.
   */
  public isSceneNode(node: ProjectElement): boolean {
    return isScene(this.liveElement(node).metadata);
  }

  /** True when the document is written as a conversation (live, as above). */
  public isConversationNode(node: ProjectElement): boolean {
    return isConversation(this.liveElement(node).metadata);
  }

  /** The current element for a (possibly stale) context-menu node. */
  private liveElement(node: ProjectElement): Element {
    return (
      this.projectStateService.elements().find(e => e.id === node.id) ?? node
    );
  }

  /**
   * Convert a prose document between the scene and note roles. Only the role
   * and tree icon change; content, comments and snapshots are untouched.
   */
  public onConvertRole(node: ProjectElement, role: DocumentRole): void {
    if (!this.isProseDocument(node)) return;
    this.projectStateService.setDocumentRole(node.id, role);
  }

  /**
   * Switch a prose document between prose and conversation. Content is
   * untouched; only the editor that presents it changes.
   */
  public onSwitchFormat(node: ProjectElement, format: DocumentFormat): void {
    if (!this.isProseDocument(node)) return;
    this.projectStateService.setDocumentFormat(node.id, format);
  }

  /**
   * Handles the delete action from the context menu: the element and its
   * subtree go to the Trash, with an Undo in the snackbar. No confirmation,
   * since nothing is lost; deleting for good is done from the Trash page.
   * @param node The node to move to the Trash.
   */
  public async onDelete(node: ProjectElement): Promise<void> {
    const projectKey = this.projectStateService.projectKey();
    const outcome = await this.projectStateService.moveToTrash(node.id);
    // The user may have opened another project while the write ran: say
    // nothing there about this one.
    if (this.projectStateService.projectKey() !== projectKey) return;
    if (outcome.status === 'failed') {
      this.snackBar.open(
        this.transloco.translate('project.trash.moveFailed', {
          name: node.name,
        }),
        this.transloco.translate('close'),
        { duration: TRASH_UNDO_DURATION_MS }
      );
      return;
    }
    if (outcome.status !== 'moved') return;
    const entry = outcome.entry;

    const ref = this.snackBar.open(
      this.transloco.translate('project.trash.movedToTrash', {
        name: node.name,
      }),
      this.transloco.translate('project.trash.undo'),
      { duration: TRASH_UNDO_DURATION_MS }
    );
    const undo = { ref, projectKey };
    this.undoSnackBar = undo;
    ref.afterDismissed().subscribe(() => {
      if (this.undoSnackBar === undo) this.undoSnackBar = null;
    });
    ref.onAction().subscribe(() => {
      void this.undoMoveToTrash(entry.id, projectKey);
    });
  }

  /**
   * Undo a move to the Trash, in the project it was made in only (ids can
   * repeat across projects); says so when it could not be stored.
   */
  private async undoMoveToTrash(
    entryId: string,
    projectKey: string | null
  ): Promise<void> {
    if (this.projectStateService.projectKey() !== projectKey) return;
    const outcome = await this.projectStateService.restoreFromTrash(entryId);
    if (outcome.status !== 'failed') return;
    this.snackBar.open(
      this.transloco.translate('project.trash.restoreFailed'),
      this.transloco.translate('close'),
      { duration: TRASH_UNDO_DURATION_MS }
    );
  }

  /**
   * Opens the context menu for a node.
   * When triggered from a touch event (long-press), suppress the subsequent
   * `touchend` so the document doesn't open and the mobile sidenav stays open.
   * @param data The node for which the context menu is opened.
   * @param event Optional originating event (used to detect touch origin).
   */
  public onContextMenuOpen(data: ProjectElement, event?: Event) {
    this.contextItem = data;
    // Detect touch origin: TouchEvent or a PointerEvent with pointerType === 'touch'
    const isTouch =
      isTouchEvent(event) ||
      (event instanceof PointerEvent && event.pointerType === 'touch');
    if (isTouch) {
      this.suppressTouchOpenNodeId = data.id;
    }
  }

  /**
   * Closes the context menu.
   */
  public onContextMenuClose() {
    this.contextItem = null;
    this.suppressTouchOpenNodeId = null;
  }

  public editProject() {
    this.projectStateService.showEditProjectDialog();
  }

  /**
   * Opens a document in the editor.
   * @param node The node to open.
   */
  public onOpenDocument(node: ProjectElement, event?: Event) {
    // From a row's touchend, open only if the touch was a tap
    if (isTouchEvent(event) && !this.isTap(node, event)) {
      return;
    }
    // Suppress opening if a long-press context menu was just triggered for this node
    if (this.suppressTouchOpenNodeId === node.id) {
      this.suppressTouchOpenNodeId = null;
      return;
    }
    // Suppress opening while a drag is in progress
    if (this.draggedNode !== null) {
      return;
    }
    // Convert ProjectElement back to Element
    const dto: Element = {
      id: node.id ?? '',
      name: node.name,
      type: node.type,
      parentId: node.parentId ?? null,
      level: node.level,
      order: node.order,
      version: 0,
      expandable: node.expandable || false,
      metadata: {},
    };
    this.documentOpened.emit(dto);
    this.elementNavigation.openElement(dto);
  }

  /**
   * Opens the new element dialog from the sidebar Create button. The new
   * element goes right after the selected (open) element, in the same parent;
   * with nothing selected it is created at the root.
   */
  public onCreateNewElement(): void {
    const selected = this.selectedItem
      ? this.projectStateService
          .elements()
          .find(e => e.id === this.selectedItem?.id)
      : undefined;
    if (!selected) {
      this.projectStateService.showNewElementDialog();
      return;
    }
    const parent = selected.parentId
      ? this.projectStateService
          .elements()
          .find(e => e.id === selected.parentId)
      : undefined;
    this.projectStateService.showNewElementDialog(parent, selected);
  }

  /**
   * Opens the new element dialog for the project root (from the context menu
   * on the empty space below the tree).
   */
  public onCreateNewElementAtRoot(): void {
    this.projectStateService.showNewElementDialog();
  }

  /**
   * Creates a new element inside a specific folder (from context menu).
   */
  public onCreateNewElementInFolder(folder: ProjectElement): void {
    // ProjectElement extends Element, so we can pass it directly
    this.projectStateService.showNewElementDialog(folder);
  }

  /**
   * Creates a new document with context awareness.
   * If a folder is selected, creates inside it.
   * If an item is selected, creates at the same level.
   */
  public onCreateNewDocument(): void {
    const parentElement = this.getParentForNewElement();
    this.projectStateService.showNewElementDialog(parentElement);
  }

  /**
   * Creates a new folder with context awareness, skipping type selection.
   * If a folder is selected, creates inside it.
   * If an item is selected, creates at the same level.
   */
  public onCreateNewFolder(): void {
    const parentElement = this.getParentForNewElement();
    this.projectStateService.showNewFolderDialog(parentElement);
  }

  /**
   * Determines the parent element for new items based on current selection.
   * - If a folder is selected: returns the folder (create inside it)
   * - If an item is selected: returns the item's parent (create at same level)
   * - If nothing is selected: returns undefined (create at root)
   */
  private getParentForNewElement(): Element | undefined {
    if (!this.selectedItem) {
      return undefined;
    }

    const selectedElement = this.projectStateService
      .elements()
      .find(e => e.id === this.selectedItem?.id);

    if (!selectedElement) {
      return undefined;
    }

    // If selected item is a folder, create inside it
    if (
      selectedElement.expandable ||
      selectedElement.type === ElementType.Folder
    ) {
      return selectedElement;
    }

    // If selected item is not a folder, create at the same level (use its parent)
    if (selectedElement.parentId) {
      const parent = this.projectStateService
        .elements()
        .find(e => e.id === selectedElement.parentId);
      return parent;
    }

    // If selected item has no parent, create at root
    return undefined;
  }

  /**
   * Navigates to the home tab.
   */
  public goHome(): void {
    const project = this.projectStateService.project();
    if (project) {
      this.selectedItem = null;
      this.projectStateService.openSystemTab('home');
      void this.router.navigate(
        projectRouteCommands(project, this.publicContext.active())
      );
    }
  }

  /**
   * Opens a pinned element (converts Element → ProjectElement for onOpenDocument).
   */
  public onOpenPinnedElement(element: Element): void {
    this.onOpenDocument({
      ...element,
      expanded: false,
      metadata: element.metadata ?? {},
    });
  }

  /**
   * Toggles pin state for a tree node (owner-only).
   */
  public onTogglePin(node: ProjectElement): void {
    this.projectStateService.togglePin(node.id);
  }

  /**
   * Opens the project-wide search dialog.
   */
  public openProjectSearch(): void {
    this.projectSearchService.open();
  }
}
