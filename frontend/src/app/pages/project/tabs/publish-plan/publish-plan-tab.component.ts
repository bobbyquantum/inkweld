import {
  type CdkDrag,
  type CdkDragDrop,
  DragDropModule,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ProjectCoverComponent } from '@components/project-cover/project-cover.component';
import { PublishPreviewComponent } from '@components/publish-preview/publish-preview.component';
import { PublishStyleEditorComponent } from '@components/publish-style-editor/publish-style-editor.component';
import {
  PublishCompleteDialogComponent,
  type PublishCompleteDialogData,
  type PublishCompleteDialogResult,
} from '@dialogs/publish-complete-dialog/publish-complete-dialog.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type BackmatterItem,
  BackmatterType,
  ChapterHeadingStyle,
  ChapterNumbering,
  type ElementItem,
  type FrontmatterItem,
  FrontmatterType,
  PublishFormat,
  type PublishPlan,
  type PublishPlanItem,
  PublishPlanItemType,
  SeparatorStyle,
} from '@models/publish-plan';
import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { type PublishedFile } from '@models/published-file';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  defaultMatterTitle,
  isGeneratedMatter,
  matterContent,
} from '@services/publish/matter-content';
import {
  addablePlanItems,
  coveredElementIds,
  isPlannableType,
  NON_TEXT_TYPES,
  uncoveredPlanItems,
} from '@services/publish/plan-contents';
import {
  type PublishingResult,
  PublishService,
} from '@services/publish/publish.service';
import {
  type PlanItemStats,
  type PlanSummaryStats,
  PublishPlanStatsService,
} from '@services/publish/publish-plan-stats.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { typographyLanguageFor } from '@services/publish/typography';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';
import { firstValueFrom, type Subscription } from 'rxjs';

import { FileSizePipe } from '../../../../pipes/file-size.pipe';
import { NovelPreviewComponent } from './novel-preview/novel-preview.component';

type PlanSection =
  'metadata' | 'contents' | 'formatting' | 'publish' | 'preview';

@Component({
  selector: 'app-publish-plan-tab',
  templateUrl: './publish-plan-tab.component.html',
  styleUrls: ['./publish-plan-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    TooltipAriaLabelDirective,
    CdkScrollable,
    CommonModule,
    DragDropModule,
    MatButtonModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatDividerModule,
    MatListModule,
    MatMenuModule,
    MatSelectModule,
    MatTooltipModule,
    NovelPreviewComponent,
    ProjectCoverComponent,
    RouterLink,
    PublishPreviewComponent,
    PublishStyleEditorComponent,
    DatePipe,
    DecimalPipe,
    FileSizePipe,
    TranslocoModule,
  ],
})
export class PublishPlanTabComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = inject(MatDialog);
  protected projectState = inject(ProjectStateService);
  private readonly publishService = inject(PublishService);
  private readonly publishedFilesService = inject(PublishedFilesService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly transloco = inject(TranslocoService);
  private readonly statsService = inject(PublishPlanStatsService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly navigation = inject(ElementNavigationService);
  private readonly visualNovels = inject(VisualNovelService);
  private paramSubscription: Subscription | null = null;
  private readonly resizeCleanup: (() => void) | null = null;

  /** The front or back matter item whose text is being edited. */
  protected readonly editingItemId = signal<string | null>(null);

  /** The project has loaded, but it has no plan with the id in the address. */
  protected readonly planMissing = computed(
    () =>
      this.plan() === null &&
      this.projectState.project() !== undefined &&
      !this.projectState.isLoading()
  );

  /** Expose ElementType for template */
  protected readonly ElementType = ElementType;

  /** The plan ID from route params */
  protected planId = signal<string>('');

  /** The current plan from state (source of truth) */
  protected plan = computed((): PublishPlan | null => {
    const id = this.planId();
    if (!id) return null;
    return this.projectState.getPublishPlan(id) ?? null;
  });

  /** Whether the preview is outdated (plan changed since last preview) */
  protected previewOutdated = signal(false);

  /** Currently selected section in sidenav/accordion */
  protected selectedSection = signal<PlanSection>('metadata');

  /** Whether to use sidenav layout (desktop) or accordion (mobile) */
  protected useSidenav = signal(true);

  protected readonly novels = this.visualNovels.novels;

  /** Whether the plan publishes a visual novel instead of a book. */
  protected readonly isNovel = computed(
    () => this.plan()?.format === PublishFormat.VISUAL_NOVEL
  );

  /** The visual novel that the plan publishes, unless it was deleted. */
  protected readonly novel = computed(() => {
    const plan = this.plan();
    return plan && this.isNovel()
      ? this.visualNovels.novelOfPlan(plan)
      : undefined;
  });

  /** Whether there is anything in the plan to publish. */
  protected readonly hasContents = computed(() =>
    this.isNovel()
      ? !!this.novel()?.config.chapters.length
      : !!this.plan()?.items.length
  );

  /**
   * The sections of this plan. A visual novel has its chapters and its look in
   * its own settings.
   */
  protected readonly sections = computed(() =>
    this.isNovel()
      ? this.allSections.filter(
          ({ key }) => key !== 'contents' && key !== 'formatting'
        )
      : this.allSections
  );

  /** Sidenav navigation items */
  private readonly allSections: {
    key: PlanSection;
    icon: string;
    labelKey: string;
  }[] = [
    {
      key: 'metadata',
      icon: 'menu_book',
      labelKey: 'publish.planEditor.metadata',
    },
    { key: 'contents', icon: 'list', labelKey: 'publish.planEditor.contents' },
    {
      key: 'formatting',
      icon: 'format_paint',
      labelKey: 'publish.planEditor.style',
    },
    {
      key: 'preview',
      icon: 'visibility',
      labelKey: 'publish.planEditor.preview',
    },
    {
      key: 'publish',
      icon: 'publish',
      labelKey: 'publish.planEditor.publish',
    },
  ];

  /** Expandable sections (accordion mode) */
  protected metadataExpanded = signal(true);
  protected optionsExpanded = signal(false);
  protected itemsExpanded = signal(true);
  /** Preview panel has been opened at least once (accordion mode) */
  protected previewExpanded = signal(false);

  /** Documents whose word count has been re-read since this editor opened. */
  private readonly recounted = new Set<string>();

  /** Per-document word counts, resolved lazily by the stats service */
  protected readonly wordCounts = this.statsService.wordCounts;

  /** Roll-up statistics for the current plan */
  protected readonly planSummary = computed((): PlanSummaryStats | null => {
    const plan = this.plan();
    if (!plan) return null;
    return this.statsService.summary(plan, this.elements(), this.wordCounts());
  });

  /** Show add item menu */
  protected showAddItemMenu = signal(false);

  /** Whether preview was auto-loaded */
  private previewAutoLoaded = false;

  /** Available formats. Only a project with a visual novel can publish one. */
  protected readonly formats = computed(() =>
    Object.values(PublishFormat).filter(
      format =>
        format !== PublishFormat.VISUAL_NOVEL ||
        this.isNovel() ||
        this.novels().length > 0
    )
  );
  protected readonly chapterNumberings = Object.values(ChapterNumbering);
  protected readonly chapterHeadingStyles = Object.values(ChapterHeadingStyle);
  /** Numeral formats offered for number-based chapter headings. */
  protected readonly chapterNumerals = [
    ChapterNumbering.Numeric,
    ChapterNumbering.Roman,
    ChapterNumbering.Written,
  ];

  /** Whether a heading style prints a chapter number. */
  protected usesChapterNumbers(
    style: ChapterHeadingStyle | undefined
  ): boolean {
    return (
      style === ChapterHeadingStyle.Number ||
      style === ChapterHeadingStyle.ChapterNumber ||
      style === ChapterHeadingStyle.ChapterNumberAndName
    );
  }
  protected readonly frontmatterTypes = Object.values(FrontmatterType);
  protected readonly backmatterTypes = Object.values(BackmatterType);
  protected readonly separatorStyles = Object.values(SeparatorStyle);

  /** Project elements for adding to plan */
  protected elements = computed(() => this.projectState.elements());

  /**
   * Elements that produce output when published: documents and worldbuilding
   * entries. Folders are containers; canvases, timelines and relationship
   * charts have no text representation and are skipped.
   */
  protected documentElements = computed(() =>
    this.elements().filter(
      e => e.type === ElementType.Item || isWorldbuildingType(e.type)
    )
  );

  /** Get project cover image URL */
  protected projectCoverImage = computed(
    () => this.projectState.project()?.coverImage ?? null
  );

  /** Published files for this plan (filtered by planId, falling back to planName) */
  protected publishedFiles = computed(() => {
    const plan = this.plan();
    if (!plan) return [];
    return this.allPublishedFiles().filter(
      f => f.planId === plan.id || (!f.planId && f.planName === plan.name)
    );
  });

  private readonly allPublishedFiles = toSignal(
    this.publishedFilesService.files$,
    { initialValue: [] as PublishedFile[] }
  );

  constructor() {
    const browserWindow = globalThis.window;
    if (browserWindow) {
      const updateLayout = (): void => {
        this.useSidenav.set(browserWindow.innerWidth >= 760);
      };
      updateLayout();
      browserWindow.addEventListener('resize', updateLayout);
      this.resizeCleanup = () =>
        browserWindow.removeEventListener('resize', updateLayout);
    }

    // Count the words of every document the plan publishes. Counts are
    // cached app-wide, so a document is re-read the first time this editor
    // sees it (opening the plan, adding it, or converting a note inside a
    // listed folder to a scene) rather than showing a count from before its
    // latest edits.
    effect(() => {
      const plan = this.plan();
      if (!plan) return;
      const stale = this.statsService
        .publishedDocumentIds(plan, this.elements())
        .filter(id => !this.recounted.has(id));
      if (stale.length === 0) return;
      for (const id of stale) this.recounted.add(id);
      untracked(() => this.statsService.recount(stale));
    });

    // Another device can turn the plan into one without the open section.
    effect(() => {
      const open = this.selectedSection();
      if (!this.sections().some(({ key }) => key === open)) {
        this.selectedSection.set('metadata');
      }
    });

    // Reactively load published files when project becomes available (handles refresh)
    effect(() => {
      const project = this.projectState.project();
      if (project) {
        const projectKey = `${project.username}/${project.slug}`;
        this.publishedFilesService.loadFiles(projectKey).catch(() => {});
      }
    });
  }

  ngOnInit(): void {
    this.paramSubscription = this.route.paramMap.subscribe(params => {
      const newPlanId = params.get('tabId') || '';
      this.planId.set(newPlanId);
    });
  }

  ngOnDestroy(): void {
    if (this.paramSubscription) {
      this.paramSubscription.unsubscribe();
      this.paramSubscription = null;
    }
    if (this.resizeCleanup) {
      this.resizeCleanup();
    }
  }

  /** Element ids referenced by the plan's element items */
  private planElementIds(plan: PublishPlan): string[] {
    return plan.items
      .filter(
        (item): item is ElementItem => item.type === PublishPlanItemType.Element
      )
      .map(item => item.elementId);
  }

  /** Statistics for one contents row */
  itemStats(item: PublishPlanItem): PlanItemStats {
    return this.statsService.itemStats(
      item,
      this.elements(),
      this.wordCounts()
    );
  }

  /** Re-read every document's word count from current content */
  refreshStats(): void {
    const plan = this.plan();
    if (!plan) return;
    const ids = this.planElementIds(plan);
    this.statsService.invalidate(ids);
    this.statsService.ensureCounted(ids);
  }

  /** Notes inside a folder row, which the folder does not publish. */
  skippedNotes(item: PublishPlanItem): Element[] {
    return this.statsService.skippedNotes(item, this.elements());
  }

  /**
   * Turn the notes inside a folder row into scenes so the folder publishes
   * them (the tree's "Convert to Scene", for all of them at once).
   */
  publishSkippedNotes(item: PublishPlanItem): void {
    const notes = this.skippedNotes(item);
    if (notes.length === 0) return;
    for (const note of notes) {
      this.projectState.setDocumentRole(note.id, 'scene');
    }
    this.previewOutdated.set(true);
    this.snackBar.open(
      this.transloco.translate(this.notesKey('converted', notes.length), {
        count: notes.length,
      }),
      undefined,
      { duration: 3000 }
    );
  }

  /** Helper: update plan in state */
  private updatePlan(changes: Partial<PublishPlan>): void {
    if (!this.projectState.canWrite()) return;
    const plan = this.plan();
    if (!plan) return;
    const updated = { ...plan, ...changes };
    this.projectState.updatePublishPlan(updated);
    this.previewOutdated.set(true);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Plan Name & Format
  // ─────────────────────────────────────────────────────────────────────────────

  updateName(event: Event): void {
    const plan = this.plan();
    if (!plan) return;
    const name = (event.target as HTMLInputElement).value;
    // A plan without a name can't be told apart in the list or on its tab.
    if (!name.trim()) return;
    this.updatePlan({ name });
  }

  /** Put the last saved name back when the field is left empty. */
  restoreBlankName(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input.value.trim()) input.value = this.plan()?.name ?? '';
  }

  updateFormat(event: Event): void {
    const plan = this.plan();
    if (!plan) return;
    const format = (event.target as HTMLSelectElement).value as PublishFormat;
    this.updateFormatSelect({ value: format });
  }

  /** Handle mat-select format change */
  updateFormatSelect(event: { value: PublishFormat }): void {
    const plan = this.plan();
    if (!plan) return;
    const { value: format } = event;
    // Say which novel, so that adding another one doesn't change the plan.
    const novelId =
      format === PublishFormat.VISUAL_NOVEL
        ? this.visualNovels.novelOfPlan(plan)?.element.id
        : undefined;
    this.updatePlan({ format, ...(novelId ? { novelId } : {}) });
  }

  protected updateNovel(novelId: string): void {
    this.updatePlan({ novelId });
  }

  protected openNovel(): void {
    const novel = this.novel();
    if (novel) this.navigation.openElement(novel.element);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Metadata
  // ─────────────────────────────────────────────────────────────────────────────

  updateMetadata(field: string, event: Event): void {
    const plan = this.plan();
    if (!plan) return;
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement)
      .value;
    this.updatePlan({
      metadata: { ...plan.metadata, [field]: value },
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Options
  // ─────────────────────────────────────────────────────────────────────────────

  updateOption(option: string, event: Event): void {
    const plan = this.plan();
    if (!plan) return;
    const target = event.target as HTMLInputElement;
    const value = target.type === 'checkbox' ? target.checked : target.value;
    this.updatePlan({
      options: { ...plan.options, [option]: value },
    });
  }

  /** Handle mat-select change for a plan option */
  updateOptionSelect(option: string, event: { value: string }): void {
    const plan = this.plan();
    if (!plan) return;
    this.updatePlan({
      options: { ...plan.options, [option]: event.value },
    });
  }

  /** Handle mat-checkbox change */
  updateOptionCheckbox(option: string, event: { checked: boolean }): void {
    const plan = this.plan();
    if (!plan) return;
    this.updatePlan({
      options: { ...plan.options, [option]: event.checked },
    });
  }

  /** Whether curly quotes/dashes apply, falling back to the format default. */
  typographicQuotesOn(plan: PublishPlan): boolean {
    return typographyLanguageFor(plan) !== null;
  }

  /** Replace the plan's PublishStyles object. */
  updateStyles(styles: PublishStyles): void {
    this.updatePlan({ styles });
  }

  /**
   * Returns the plan's styles, or a freshly-created default tree when the
   * plan was persisted before the typography pipeline existed (or by an
   * older client that omitted the field). Bound by the template so the
   * style editor always receives a fully-populated object.
   */
  effectiveStyles(plan: PublishPlan): PublishStyles {
    return plan.styles ?? createDefaultPublishStyles();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Items Management
  // ─────────────────────────────────────────────────────────────────────────────

  dropItem(event: CdkDragDrop<PublishPlanItem[]>): void {
    const plan = this.plan();
    if (!plan) return;

    // Cross-list drop from project tree
    if (event.previousContainer !== event.container) {
      const node = event.item.data as { id?: string; type?: ElementType };
      if (node?.id && node?.type !== undefined) {
        this.addElement(node.id, event.currentIndex);
      }
      return;
    }

    const items = [...plan.items];
    moveItemInArray(items, event.previousIndex, event.currentIndex);

    this.updatePlan({ items });
  }

  /**
   * Predicate: folders, documents and worldbuilding entries can be dropped
   * into the list; canvases, timelines and charts have nothing to publish.
   */
  canEnterPublishList = (drag: CdkDrag): boolean => {
    const data = drag.data as { type?: ElementType } | undefined;
    return isPlannableType(data?.type);
  };

  /** Handle element selection from dropdown */
  onElementSelected(event: { value: string | null }): void {
    if (event.value) {
      this.addElement(event.value);
    }
  }

  /** Get icon for element type */
  getElementIcon(element: {
    type: ElementType;
    schemaId?: string | null;
  }): string {
    switch (element.type) {
      case ElementType.Folder:
        return 'folder';
      case ElementType.Item:
        return 'description';
      case ElementType.Worldbuilding:
        // Look up icon from schema using schemaId
        if (element.schemaId) {
          const project = this.projectState.project();
          if (project) {
            return this.worldbuildingService.getIconForType(
              element.schemaId,
              project.username,
              project.slug
            );
          }
        }
        return 'auto_awesome';
      default:
        return 'article';
    }
  }

  /** Move item up in list (for keyboard accessibility) */
  moveItemUp(index: number): void {
    if (index <= 0) return;
    const plan = this.plan();
    if (!plan) return;

    const items = [...plan.items];
    moveItemInArray(items, index, index - 1);
    this.updatePlan({ items });
  }

  /** Move item down in list (for keyboard accessibility) */
  moveItemDown(index: number): void {
    const plan = this.plan();
    if (!plan) return;
    if (index >= plan.items.length - 1) return;

    const items = [...plan.items];
    moveItemInArray(items, index, index + 1);
    this.updatePlan({ items });
  }

  /** Move item to the start of the list */
  moveItemToTop(index: number): void {
    if (index <= 0) return;
    const plan = this.plan();
    if (!plan) return;

    const items = [...plan.items];
    moveItemInArray(items, index, 0);
    this.updatePlan({ items });
  }

  /** Move item to the end of the list */
  moveItemToBottom(index: number): void {
    const plan = this.plan();
    if (!plan) return;
    const last = plan.items.length - 1;
    if (index < 0 || index >= last) return;

    const items = [...plan.items];
    moveItemInArray(items, index, last);
    this.updatePlan({ items });
  }

  /**
   * Where front matter and a table of contents are inserted: after the run of
   * front matter already at the start of the plan, so each new page lands
   * ahead of the body and earlier additions keep their order.
   */
  private frontInsertIndex(items: readonly PublishPlanItem[]): number {
    const index = items.findIndex(
      item => item.type !== PublishPlanItemType.Frontmatter
    );
    return index === -1 ? items.length : index;
  }

  /**
   * Add items to the end of the body: ahead of the run of back matter that
   * closes the plan, so a new chapter doesn't follow the acknowledgments.
   */
  private appendToBody(
    items: readonly PublishPlanItem[],
    added: readonly PublishPlanItem[]
  ): PublishPlanItem[] {
    let end = items.length;
    while (end > 0 && items[end - 1].type === PublishPlanItemType.Backmatter) {
      end--;
    }
    return [...items.slice(0, end), ...added, ...items.slice(end)];
  }

  addElement(elementId: string, index?: number): void {
    const plan = this.plan();
    if (!plan) return;

    const element = this.elements().find(e => e.id === elementId);
    const [newItem] = addablePlanItems(plan, this.elements(), [
      { id: elementId, type: element?.type ?? ElementType.Item },
    ]);
    if (!newItem) {
      // Already published by the plan, or a folder whose contents partly are.
      this.snackBar.open(
        this.transloco.translate('publish.planEditor.alreadyIncluded', {
          name: element?.name ?? '',
        }),
        undefined,
        { duration: 3000 }
      );
      return;
    }

    let items: PublishPlanItem[];
    if (index !== undefined && index >= 0 && index <= plan.items.length) {
      items = [...plan.items];
      items.splice(index, 0, newItem);
    } else {
      items = this.appendToBody(plan.items, [newItem]);
    }
    this.updatePlan({ items });
    this.showAddItemMenu.set(false);
  }

  addFrontmatter(contentType: FrontmatterType): void {
    const plan = this.plan();
    if (!plan) return;

    const newItem: PublishPlanItem = {
      id: crypto.randomUUID(),
      type: PublishPlanItemType.Frontmatter,
      contentType,
    };

    const items = [...plan.items];
    items.splice(this.frontInsertIndex(items), 0, newItem);
    this.updatePlan({ items });
    this.showAddItemMenu.set(false);
    if (this.hasMatterText(newItem)) this.editingItemId.set(newItem.id);
  }

  addBackmatter(contentType: BackmatterType): void {
    const plan = this.plan();
    if (!plan) return;

    const newItem: PublishPlanItem = {
      id: crypto.randomUUID(),
      type: PublishPlanItemType.Backmatter,
      contentType,
    };

    this.updatePlan({ items: [...plan.items, newItem] });
    this.showAddItemMenu.set(false);
    this.editingItemId.set(newItem.id);
  }

  addSeparator(style: SeparatorStyle): void {
    const plan = this.plan();
    if (!plan) return;

    const newItem: PublishPlanItem = {
      id: crypto.randomUUID(),
      type: PublishPlanItemType.Separator,
      style,
    };

    this.updatePlan({ items: this.appendToBody(plan.items, [newItem]) });
    this.showAddItemMenu.set(false);
  }

  addTableOfContents(): void {
    const plan = this.plan();
    if (!plan) return;

    const newItem: PublishPlanItem = {
      id: crypto.randomUUID(),
      type: PublishPlanItemType.TableOfContents,
      title: 'Contents',
      depth: 2,
      includePageNumbers: false,
    };

    const items = [...plan.items];
    items.splice(this.frontInsertIndex(items), 0, newItem);
    this.updatePlan({ items });
    this.showAddItemMenu.set(false);
  }

  /** Pick one or more documents from the project and append them */
  async addDocuments(): Promise<void> {
    const plan = this.plan();
    if (!plan) return;

    const alreadyAdded = [...coveredElementIds(plan, this.elements())];
    const result = await this.dialogGateway.openElementPickerDialog({
      title: this.transloco.translate('publish.planEditor.addDocumentsTitle'),
      subtitle: this.transloco.translate(
        'publish.planEditor.addDocumentsSubtitle'
      ),
      excludeIds: alreadyAdded,
      excludeTypes: [...NON_TEXT_TYPES],
      foldersIncludeChildren: true,
    });
    if (!result || result.elements.length === 0) return;

    // The plan may have changed (or the route moved on) while the picker was
    // open; append to the current plan rather than the captured snapshot.
    const current = this.plan();
    if (!current || current.id !== plan.id) return;
    const newItems = addablePlanItems(
      current,
      this.elements(),
      result.elements
    );
    if (newItems.length === 0) return;
    this.updatePlan({ items: this.appendToBody(current.items, newItems) });
  }

  /**
   * Add everything the plan does not publish yet. Top-level folders are
   * added whole, so the publication follows the tree (and the corkboard)
   * as scenes are reordered; see {@link uncoveredPlanItems}.
   */
  addEverything(): void {
    const plan = this.plan();
    if (!plan) return;

    const newItems = uncoveredPlanItems(plan, this.elements());
    if (newItems.length > 0) {
      this.updatePlan({ items: this.appendToBody(plan.items, newItems) });
    }
  }

  async removeItem(itemId: string): Promise<void> {
    const typed = this.plan()?.items.find(item => item.id === itemId);
    if (typed && this.hasTypedText(typed)) {
      const confirmed = await this.dialogGateway.openConfirmationDialog({
        title: this.transloco.translate(
          'publish.planEditor.matter.deleteTitle'
        ),
        message: this.transloco.translate(
          'publish.planEditor.matter.deleteMessage',
          { name: this.getItemLabel(typed) }
        ),
        confirmText: this.transloco.translate('delete'),
        cancelText: this.transloco.translate('cancel'),
      });
      if (!confirmed) return;
    }
    const plan = this.plan();
    if (!plan) return;

    const items = plan.items.filter(item => item.id !== itemId);
    this.updatePlan({ items });
  }

  /** Whether a row is a front or back matter page with text of its own. */
  hasMatterText(
    item: PublishPlanItem
  ): item is FrontmatterItem | BackmatterItem {
    return (
      (item.type === PublishPlanItemType.Frontmatter ||
        item.type === PublishPlanItemType.Backmatter) &&
      !isGeneratedMatter(item.contentType)
    );
  }

  /** Whether a row holds words that exist nowhere else. */
  private hasTypedText(item: PublishPlanItem): boolean {
    return (
      this.hasMatterText(item) &&
      !!(item.customTitle?.trim() || item.customContent?.trim())
    );
  }

  /** Whether publishing leaves the page out because nothing was typed. */
  isMatterEmpty(item: FrontmatterItem | BackmatterItem): boolean {
    const metadata = this.plan()?.metadata;
    return !!metadata && matterContent(item, metadata) === null;
  }

  /** Open or close the title and text fields of a front/back matter row. */
  toggleItemEditor(itemId: string): void {
    this.editingItemId.update(id => (id === itemId ? null : itemId));
  }

  updateMatter(
    itemId: string,
    field: 'customTitle' | 'customContent',
    event: Event
  ): void {
    const plan = this.plan();
    if (!plan) return;
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement)
      .value;
    this.updatePlan({
      items: plan.items.map(item =>
        item.id === itemId && this.hasMatterText(item)
          ? { ...item, [field]: value }
          : item
      ),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Item Display
  // ─────────────────────────────────────────────────────────────────────────────

  getItemLabel(item: PublishPlanItem): string {
    switch (item.type) {
      case PublishPlanItemType.Element: {
        const element = this.elements().find(e => e.id === item.elementId);
        return item.titleOverride?.trim() || element?.name || 'Unknown Element';
      }
      case PublishPlanItemType.Frontmatter:
      case PublishPlanItemType.Backmatter:
        return item.customTitle?.trim() || this.matterLabel(item.contentType);
      case PublishPlanItemType.Separator:
        return `Separator: ${this.formatEnumLabel(item.style)}`;
      case PublishPlanItemType.TableOfContents: {
        const title = item.title?.trim();
        // 'Contents' is the default title a new TOC item is created with.
        return title && title !== 'Contents' ? title : 'Table of Contents';
      }
      case PublishPlanItemType.Worldbuilding:
        return `Worldbuilding: ${item.title}`;
      default:
        return 'Unknown Item';
    }
  }

  getItemIcon(item: PublishPlanItem): string {
    switch (item.type) {
      case PublishPlanItemType.Element: {
        const element = this.elements().find(e => e.id === item.elementId);
        return element ? this.getElementIcon(element) : 'description';
      }
      case PublishPlanItemType.Frontmatter:
        return 'first_page';
      case PublishPlanItemType.Backmatter:
        return 'last_page';
      case PublishPlanItemType.Separator:
        return 'horizontal_rule';
      case PublishPlanItemType.TableOfContents:
        return 'list';
      case PublishPlanItemType.Worldbuilding:
        return 'public';
      default:
        return 'help';
    }
  }

  /** Name of a kind of page: the heading it gets when published. */
  matterLabel(contentType: FrontmatterType | BackmatterType): string {
    return defaultMatterTitle(contentType) ?? this.formatEnumLabel(contentType);
  }

  formatEnumLabel(value: string): string {
    return value
      .replaceAll('-', ' ')
      .replaceAll(/([a-z])([A-Z])/g, '$1 $2')
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  }

  /** Short format name for compact buttons (e.g. "EPUB", "PDF") */
  getFormatShortName(format: PublishFormat): string {
    const names: Record<PublishFormat, string> = {
      [PublishFormat.EPUB]: 'EPUB',
      [PublishFormat.PDF_SIMPLE]: 'PDF',
      [PublishFormat.HTML]: 'HTML',
      [PublishFormat.HTML_SITE]: 'Website',
      [PublishFormat.VISUAL_NOVEL]: 'Novel',
      [PublishFormat.MARKDOWN]: 'Markdown',
    };
    return names[format] || format;
  }

  /**
   * Translation key for a document/entry/page-estimate count, picking the
   * singular form for exactly one. Resolved with the transloco pipe so it renders once the
   * publish scope has loaded (the synchronous translate API would return the
   * raw key on a direct page load).
   */
  countKey(kind: 'documents' | 'entries' | 'pages', count: number): string {
    const key = kind === 'pages' ? 'pagesEstimate' : kind;
    return count === 1
      ? `publish.planEditor.stats.${key}One`
      : `publish.planEditor.stats.${key}`;
  }

  /** Translation key for a skipped-notes message, singular for one note. */
  notesKey(kind: 'skipped' | 'convert' | 'converted', count: number): string {
    return count === 1
      ? `publish.planEditor.notes.${kind}One`
      : `publish.planEditor.notes.${kind}`;
  }

  /** Translation key for reading time: minutes only, or hours and minutes */
  readingTimeKey(minutes: number): string {
    return minutes < 60
      ? 'publish.planEditor.stats.readMinutes'
      : 'publish.planEditor.stats.readHours';
  }

  /** Interpolation params matching {@link readingTimeKey} */
  readingTimeParams(minutes: number): { hours: number; minutes: number } {
    return minutes < 60
      ? { hours: 0, minutes }
      : { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
  }

  /** Get friendly display name for format */
  getFormatDisplayName(format: PublishFormat): string {
    const names: Record<PublishFormat, string> = {
      [PublishFormat.EPUB]: 'EPUB (E-Book)',
      [PublishFormat.PDF_SIMPLE]: 'PDF',
      [PublishFormat.HTML]: 'HTML (Single Page)',
      [PublishFormat.HTML_SITE]: 'Website (Multi-Page HTML)',
      [PublishFormat.VISUAL_NOVEL]: 'Visual Novel (Playable HTML)',
      [PublishFormat.MARKDOWN]: 'Markdown',
    };
    return names[format] || format;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Section Navigation
  // ─────────────────────────────────────────────────────────────────────────────

  selectSection(section: PlanSection): void {
    this.selectedSection.set(section);
    if (section === 'preview') {
      this.previewAutoLoaded = true;
    }
  }

  /** Whether preview tab is currently shown */
  protected isPreviewSection(): boolean {
    return this.selectedSection() === 'preview';
  }

  /** Download a previously published file */
  async downloadPublishedFile(fileId: string): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;
    const projectKey = `${project.username}/${project.slug}`;
    try {
      await this.publishedFilesService.downloadFile(projectKey, fileId);
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : this.transloco.translate('publish.planEditor.downloadFailed');
      this.snackBar.open(msg, this.transloco.translate('dismiss'), {
        duration: 5000,
      });
    }
  }

  /** Open the sharing options and link of an earlier version. */
  openPublishedFile(file: PublishedFile): void {
    const projectKey = this.projectState.projectKey();
    if (projectKey) {
      this.showPublishDialog({ file, projectKey, existing: true });
    }
  }

  /** Delete a published file */
  async deletePublishedFile(file: PublishedFile): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const project = this.projectState.project();
    if (!project) return;
    const projectKey = `${project.username}/${project.slug}`;
    const shared = this.publishedFilesService.getShareUrl(file) !== null;
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('publish.planEditor.deleteVersionTitle'),
      message: this.transloco.translate(
        shared
          ? 'publish.planEditor.deleteSharedVersionMessage'
          : 'publish.planEditor.deleteVersionMessage',
        { name: file.filename }
      ),
      confirmText: this.transloco.translate('delete'),
      cancelText: this.transloco.translate('cancel'),
    });
    if (!confirmed) return;
    try {
      await this.publishedFilesService.deleteFile(projectKey, file.id);
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : this.transloco.translate('publish.planEditor.deleteFailed');
      this.snackBar.open(msg, this.transloco.translate('dismiss'), {
        duration: 5000,
      });
    }
  }

  /** Get icon for a published format */
  getPublishedFormatIcon(format: string): string {
    switch (format as PublishFormat) {
      case PublishFormat.EPUB:
        return 'book';
      case PublishFormat.PDF_SIMPLE:
        return 'picture_as_pdf';
      case PublishFormat.HTML:
        return 'code';
      case PublishFormat.HTML_SITE:
        return 'web';
      case PublishFormat.VISUAL_NOVEL:
        return 'theater_comedy';
      case PublishFormat.MARKDOWN:
        return 'description';
      default:
        return 'insert_drive_file';
    }
  }

  /** Track if generation is in progress */
  protected isGenerating = signal(false);

  async generatePublication(): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const plan = this.plan();
    if (!plan || !this.hasContents()) return;

    // Prevent double-click
    if (this.isGenerating()) return;
    this.isGenerating.set(true);
    // Another project can be open once the book is made and uploaded.
    const projectKey = this.projectState.projectKey();

    try {
      // Show starting message
      this.snackBar.open(
        this.transloco.translate('publish.planEditor.generatingFormat', {
          format: this.getFormatDisplayName(plan.format),
        }),
        undefined,
        { duration: 2000 }
      );

      // Call the publish service with skipDownload so dialog can handle it
      const result: PublishingResult = await this.publishService.publish(
        plan.id,
        {
          skipDownload: true, // Let dialog handle download
        }
      );

      this.handlePublishResult(result, plan, projectKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.snackBar.open(
        this.transloco.translate('publish.planEditor.errorPrefix', {
          message,
        }),
        this.transloco.translate('dismiss'),
        { duration: 10000 }
      );
    } finally {
      this.isGenerating.set(false);
    }
  }

  private handlePublishResult(
    result: PublishingResult,
    plan: Pick<PublishPlan, 'format' | 'id'>,
    projectKey: string | null
  ): void {
    const savedFile: PublishedFile | undefined = result.savedFile;
    const blob: Blob | undefined = result.blob;

    if (result.success && savedFile && blob && projectKey) {
      this.showPublishDialog({
        file: savedFile,
        projectKey,
        blob,
        warnings: result.warnings,
      });
    } else if (result.success) {
      const stats = result.stats;
      let message: string;
      if (stats) {
        const isSingular = stats.wordCount === 1 && stats.chapterCount === 1;
        let statsKey: string;
        if (isSingular) {
          statsKey = 'publish.planEditor.generatedWithStats';
        } else {
          statsKey = 'publish.planEditor.generatedWithStatsPlural';
        }
        message = this.transloco.translate(statsKey, {
          format: this.getFormatDisplayName(plan.format),
          words: stats.wordCount.toLocaleString(),
          chapters: stats.chapterCount,
        });
      } else {
        message = this.transloco.translate(
          'publish.planEditor.generatedSuccessfully',
          {
            format: this.getFormatDisplayName(plan.format),
          }
        );
      }
      this.snackBar.open(message, this.transloco.translate('ok'), {
        duration: 5000,
      });
    } else if (result.cancelled) {
      this.snackBar.open(
        this.transloco.translate('publish.planEditor.generationCancelled'),
        undefined,
        { duration: 3000 }
      );
    } else {
      this.snackBar.open(
        this.transloco.translate('publish.planEditor.errorPrefix', {
          message: result.error,
        }),
        this.transloco.translate('dismiss'),
        { duration: 10000 }
      );
    }
  }

  private showPublishDialog(dialogData: PublishCompleteDialogData): void {
    const dialogRef = this.dialog.open<
      PublishCompleteDialogComponent,
      PublishCompleteDialogData,
      PublishCompleteDialogResult
    >(PublishCompleteDialogComponent, {
      data: dialogData,
      width: '480px',
      disableClose: false,
    });

    firstValueFrom(dialogRef.afterClosed())
      .then(() => this.focusGenerateButton())
      .catch(() => {});
  }

  /**
   * The button that started the export was disabled while it ran, so the
   * dialog has nothing to give focus back to.
   */
  private focusGenerateButton(): void {
    if (document.activeElement !== document.body) return;
    this.host.nativeElement
      .querySelector<HTMLElement>(
        '[data-testid="sidenav-generate-button"], [data-testid="generate-button"]'
      )
      ?.focus();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Section Toggles
  // ─────────────────────────────────────────────────────────────────────────────

  toggleMetadata(): void {
    this.metadataExpanded.update(v => !v);
  }

  toggleOptions(): void {
    this.optionsExpanded.update(v => !v);
  }

  toggleItems(): void {
    this.itemsExpanded.update(v => !v);
  }

  toggleAddItemMenu(): void {
    this.showAddItemMenu.update(v => !v);
  }
}
