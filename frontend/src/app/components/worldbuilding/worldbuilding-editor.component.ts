import { DragDropModule } from '@angular/cdk/drag-drop';
import { TextFieldModule } from '@angular/cdk/text-field';
import { CommonModule } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  type OnDestroy,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
  type WritableSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  disabled,
  type FieldTree,
  form as createForm,
  FormField,
} from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DateFieldComponent } from '@components/date-picker/date-field/date-field.component';
import { DocumentElementEditorComponent } from '@components/document-element-editor/document-element-editor.component';
import {
  ElementRefTooltipComponent,
  type ElementRefTooltipData,
} from '@components/element-ref';
import { ElementRefService } from '@components/element-ref/element-ref.service';
import { GeneratorDiceComponent } from '@components/generator-dice/generator-dice.component';
import { MetaPanelComponent } from '@components/meta-panel/meta-panel.component';
import { RelationshipFieldComponent } from '@components/relationship-field/relationship-field.component';
import {
  proseTabDocumentId,
  WORLDBUILDING_TAB_TYPES,
  type WorldbuildingTabType,
  worldbuildingTabType,
} from '@inkweld/project-library';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { tabCanvasId } from '@models/canvas-edit';
import { DocumentSyncState } from '@models/document-sync-state';
import { type ElementAppearance } from '@models/element-appearance';
import { type ResolvedTag } from '@models/tag.model';
import { WORLDBUILDING_ICONS } from '@models/worldbuilding-icons';
import { GeneratorLibraryService } from '@services/generator/generator-library.service';
import { RelationshipFieldService } from '@services/relationship/relationship-field.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';
import {
  type SchemaEditEvent,
  SchemaEditService,
} from '@services/worldbuilding/schema-edit.service';
import { summariseLocalAdditions } from '@services/worldbuilding/schema-merge';
import {
  type ElementSchemaState,
  WorldbuildingService,
} from '@services/worldbuilding/worldbuilding.service';
import { confirmLoss } from '@utils/confirm-loss';
import { schemaContentHash } from '@utils/schema-hash';

import {
  type Element as ApiElement,
  type ElementType,
} from '../../../api-client';
import { type SnapshotsDialogData } from '../../dialogs/snapshots-dialog/snapshots-dialog.component';
import { type TagEditorDialogData } from '../../dialogs/tag-editor-dialog/tag-editor-dialog.component';
import {
  type ElementTypeSchema,
  type FieldSchema,
  type TabSchema,
} from '../../models/schema-types';
import { CanvasTabComponent } from '../../pages/project/tabs/canvas/canvas-tab.component';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { DocumentStorageService } from '../../services/local/document-storage.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { ElementSyncProviderFactory } from '../../services/sync/element-sync-provider.factory';
import { UnsentEditsService } from '../../services/sync/unsent-edits.service';
import { TagService } from '../../services/tag/tag.service';
import { AppearanceEditorComponent } from './appearance-panel/appearance-editor/appearance-editor.component';
import { AppearancePanelComponent } from './appearance-panel/appearance-panel.component';
import { IdentityPanelComponent } from './identity-panel/identity-panel.component';
import { MediaPanelComponent } from './media-panel/media-panel.component';

/** Re-exported so existing importers of the editor keep working. */
export type { SchemaEditEvent };

/**
 * Main worldbuilding editor component that renders the dynamic
 * editor logic that used to be in a separate dynamic component.
 */
/** True for a non-null, non-array object — i.e. a nested field group. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Immutably write `value` at a key path, creating intermediate groups. */
function writeAt(
  target: Record<string, unknown>,
  path: string[],
  value: unknown
): Record<string, unknown> {
  const [head, ...rest] = path;
  if (head === undefined) return target;
  if (rest.length === 0) {
    return { ...target, [head]: value };
  }
  const child = target[head];
  return {
    ...target,
    [head]: writeAt(isPlainRecord(child) ? child : {}, rest, value),
  };
}

/**
 * Recursively merge `patch` into `target`, matching `FormGroup.patchValue`:
 * a nested object merges into the existing group rather than replacing it,
 * so patching one field of a group leaves its siblings intact.
 */
function deepPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    out[key] =
      isPlainRecord(value) && isPlainRecord(current)
        ? deepPatch(current, value)
        : value;
  }
  return out;
}

/**
 * Merge `data` into `shape`, keeping `shape`'s keys and structure.
 *
 * Only keys the schema produced are copied across, and a value whose shape
 * disagrees with the default it would replace is skipped — so a scalar
 * arriving where a group is expected (or vice versa) leaves the model valid
 * instead of corrupting the field tree.
 */
function mergeIntoShape(
  shape: Record<string, unknown>,
  data: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...shape };
  for (const [key, incoming] of Object.entries(data)) {
    if (!(key in shape)) continue;
    const current = shape[key];
    if (isPlainRecord(current)) {
      if (isPlainRecord(incoming)) {
        out[key] = mergeIntoShape(current, incoming);
      } else {
        console.warn(
          `[WorldbuildingEditor] Skipping field "${key}": expected an object but got ${typeof incoming}`
        );
      }
    } else if (Array.isArray(current)) {
      if (Array.isArray(incoming)) out[key] = [...(incoming as unknown[])];
    } else {
      out[key] = incoming;
    }
  }
  return out;
}

/** A prose or canvas tab of the element, open for reading or writing. */
interface OpenContentTab {
  /** Changes with everything the editor inside is set up for. */
  id: string;
  tabKey: string;
  type: 'prose' | 'canvas';
  /** The prose document or the canvas the tab shows. */
  contentId: string;
}

/** Icon a new tab starts with, replaced when the tab becomes a canvas. */
const DEFAULT_TAB_ICON = 'article';
const CANVAS_TAB_ICON = 'dashboard';

/** Whether two plain form values (scalars, arrays, records) are the same. */
function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The part of `current` that differs from `base`, keeping the group
 * structure. An array counts as one value.
 */
function changedValues(
  current: Record<string, unknown>,
  base: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(current)) {
    const before = base[key];
    if (isPlainRecord(value) && isPlainRecord(before)) {
      const nested = changedValues(value, before);
      if (Object.keys(nested).length > 0) out[key] = nested;
    } else if (!sameValue(value, before)) {
      out[key] = value;
    }
  }
  return out;
}

/** The element a loaded form belongs to, which the inputs may have left. */
interface FormOwner {
  elementId: string;
  username: string;
  slug: string;
}

@Component({
  selector: 'app-worldbuilding-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    FormField,
    TextFieldModule,
    DragDropModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatExpansionModule,
    MatListModule,
    MatMenuModule,
    MatTooltipModule,
    MetaPanelComponent,
    IdentityPanelComponent,
    MediaPanelComponent,
    AppearancePanelComponent,
    AppearanceEditorComponent,
    RelationshipFieldComponent,
    ElementRefTooltipComponent,
    GeneratorDiceComponent,
    DateFieldComponent,
    TranslocoModule,
    DocumentElementEditorComponent,
    CanvasTabComponent,
  ],
  templateUrl: './worldbuilding-editor.component.html',
  styleUrls: [
    './worldbuilding-editor.component.scss',
    './worldbuilding-editor-field-grid.scss',
    './worldbuilding-editor-content-tabs.scss',
  ],
})
export class WorldbuildingEditorComponent implements OnDestroy {
  // Input properties
  elementId = input.required<string>();
  elementType = input.required<ElementType>();
  username = input.required<string>();
  slug = input.required<string>();

  /**
   * When set, the editor renders in preview mode using this schema directly
   * (e.g. from the template designer's Preview tab) instead of loading a real
   * element. No data is loaded, synced, or saved; the form is read-only.
   */
  previewSchema = input<ElementTypeSchema | null>(null);

  /**
   * When true, the preview renders interactive schema-editing affordances
   * (add/remove/reorder fields and tabs) and emits {@link SchemaEditEvent}s via
   * `schemaEdit` for the owning template editor to apply. Ignored outside
   * preview mode; the live element editor is unaffected.
   */
  editMode = input(false);

  /** Emits schema-editing intents when `editMode` is active. */
  readonly schemaEdit = output<SchemaEditEvent>();

  /** Emits updated schema metadata (name/icon/description/name generator) from the Schema Details section. */
  readonly schemaInfoChange = output<{
    name?: string;
    icon?: string;
    description?: string;
    nameGeneratorId?: string;
  }>();

  /** Emits the schema's default appearance when edited from the Styling section. */
  readonly defaultAppearanceChange = output<ElementAppearance>();

  /** True when rendering a transient schema preview (no element persistence). */
  readonly previewMode = computed(() => this.previewSchema() !== null);

  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly generatorLibrary = inject(GeneratorLibraryService);
  protected readonly projectState = inject(ProjectStateService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly tagService = inject(TagService);
  private readonly syncProviderFactory = inject(ElementSyncProviderFactory);
  private readonly transloco = inject(TranslocoService);
  private readonly appearanceService = inject(AppearanceService);
  private readonly elementRefService = inject(ElementRefService);
  private readonly relationshipFieldService = inject(RelationshipFieldService);
  private readonly schemaEditService = inject(SchemaEditService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly unsentEdits = inject(UnsentEditsService);
  private readonly injector = inject(Injector);

  /**
   * True while the user is editing this element's own schema copy in place.
   * Distinct from `editMode`, which only applies to template previews.
   */
  readonly elementSchemaEditing = signal(false);

  /** Validation error from the last rejected element-schema edit, if any. */
  readonly schemaEditError = signal<string | null>(null);

  /** How this element's schema copy relates to the shared project schema. */
  readonly schemaState = signal<ElementSchemaState | null>(null);

  /** Whether the element's schema copy differs from the shared schema. */
  readonly isCustomSchema = computed(
    () => this.schemaState()?.isCustom ?? false
  );

  /** Whether the shared schema has changed since this element last synced. */
  readonly sharedSchemaUpdated = computed(
    () => this.schemaState()?.sharedUpdated ?? false
  );

  /** Whether the shared schema this element came from still exists. */
  readonly sharedSchemaMissing = computed(() => {
    const state = this.schemaState();
    return !!state && state.sharedSchema === null;
  });

  private unsubscribeSchemaObserver: (() => void) | null = null;

  /** Tooltip data mirrored from the element-ref service (hover previews). */
  readonly tooltipData = signal<ElementRefTooltipData | null>(null);

  // Schema and form
  schema = signal<ElementTypeSchema | null>(null);

  /**
   * The form's data, and the single source of truth for it.
   *
   * Field keys and types come from the resolved `ElementTypeSchema` at
   * runtime, so the shape is a plain record rather than a statically-typed
   * model. Dotted schema keys (`"group.child"`) are stored nested, so this
   * mirrors exactly what gets persisted.
   */
  readonly model: WritableSignal<Record<string, unknown>> = signal({});

  /**
   * Signal Forms tree over {@link model}.
   *
   * Built once and never rebuilt: the tree follows the model, so replacing
   * the model's whole key set on a schema change is enough. Read-only mode
   * is declared here rather than imperatively toggled — `disabled` on the
   * root propagates to every field, and re-evaluates when `canWrite()` or
   * preview mode changes.
   */
  readonly form = createForm(this.model, path => {
    disabled(path, () => this.previewMode() || !this.projectState.canWrite());
  });

  /** Computed element name from project state */
  elementName = computed(() => {
    if (this.previewMode()) {
      return this.previewSchema()?.name || 'Untitled';
    }
    const elements = this.projectState.elements();
    const element = elements.find(e => e.id === this.elementId());
    return element?.name || 'Untitled';
  });

  /** Material icon for the element, derived from its schema. */
  elementIcon = computed(() => {
    const schema = this.schema();
    return schema?.icon || 'category';
  });

  /** Sync state from the project elements provider */
  readonly syncState = toSignal(
    this.syncProviderFactory.getProvider().syncState$,
    { initialValue: this.syncProviderFactory.getProvider().getSyncState() }
  );

  /** The user may only read this by now, and the server lacks their edits. */
  private readonly isRefused = computed(() =>
    this.unsentEdits.isRefused(
      `worldbuilding:${this.username()}:${this.slug()}:${this.elementId()}`
    )
  );

  /** What the dot shows: as if there was no connection for refused edits. */
  protected readonly dotState = computed(() =>
    this.isRefused() ? DocumentSyncState.Unavailable : this.syncState()
  );

  /** Sync status tooltip text derived from the current sync state */
  readonly syncTooltip = computed(() => {
    // Track active language so the tooltip recomputes on language change.
    void this.transloco.activeLang();
    if (this.isRefused()) {
      return this.transloco.translate('worldbuilding.editor.syncRefused');
    }
    switch (this.syncState()) {
      case DocumentSyncState.Synced:
        return this.transloco.translate('worldbuilding.editor.syncSynced');
      case DocumentSyncState.Syncing:
        return this.transloco.translate('worldbuilding.editor.syncSyncing');
      case DocumentSyncState.Local:
        return this.transloco.translate(
          this.documentStorage.isNotSaving()
            ? 'app.notSaved.status'
            : 'worldbuilding.editor.syncLocal'
        );
      default:
        return this.transloco.translate('worldbuilding.editor.syncUnavailable');
    }
  });

  /** Resolved tags for this element (raw elementId used for worldbuilding) */
  readonly elementTags = computed((): ResolvedTag[] =>
    this.tagService.getResolvedTagsForElement(this.elementId())
  );

  /** Open the tag editor dialog */
  openTagsDialog(): void {
    const data: TagEditorDialogData = {
      elementId: this.elementId(),
      elementName: this.elementName(),
    };
    void this.dialogGateway.openTagEditorDialog(data);
  }

  /** Reference to the identity panel for accessing its resolved image URL */
  identityPanel = viewChild(IdentityPanelComponent);

  /** Reference to the appearance panel (Styling tab) for live preview sync. */
  appearancePanel = viewChild(AppearancePanelComponent);

  /** The panels with a prose or canvas editor on a phone, in their order */
  private readonly contentPanels = viewChildren<
    unknown,
    ElementRef<HTMLElement>
  >('contentPanel', { read: ElementRef });

  /**
   * In preview mode, seed the identity panel's appearance and image from the
   * schema's defaults so the preview shows the configured styling.
   */
  protected readonly seedPreviewAppearance = effect(() => {
    if (!this.previewMode()) return;
    const panel = this.identityPanel();
    const schema = this.previewSchema();
    if (panel && schema) {
      panel.appearance.set(schema.defaultAppearance);
      panel.identity.set({ image: schema.defaultImage });
    }
  });

  /**
   * Keep the identity panel's appearance in sync with the appearance panel so
   * the editor's backgrounds update live (e.g. while dragging the slider).
   */
  protected onAppearanceChange(appearance: ElementAppearance): void {
    this.identityPanel()?.appearance.set(appearance);
  }

  /**
   * Resolved menu background derived from the element's appearance config
   * and the active theme. `null` means no custom background.
   */
  readonly menuBackground = computed(() => {
    const appearance = this.identityPanel()?.appearance();
    return this.appearanceService.resolveRegion(appearance?.menu, 'menu');
  });

  /** Resolved content background (see {@link menuBackground}). */
  readonly contentBackground = computed(() => {
    const appearance = this.identityPanel()?.appearance();
    return this.appearanceService.resolveRegion(appearance?.content, 'content');
  });

  /**
   * Background of the scrolling area. In the accordion that is the menu's,
   * because its panels are the menu; it belongs to the area and not to the
   * panels, which would stretch it with every panel that is opened.
   */
  protected readonly areaBackground = computed(() =>
    this.useSidenav()
      ? this.contentBackground()
      : (this.menuBackground() ?? this.contentBackground())
  );

  /**
   * Cache of resolved blob URLs for `media://` background image references,
   * keyed by the raw reference. Populated asynchronously by {@link resolveBgImage}.
   */
  private readonly resolvedImageUrls = signal<Record<string, string>>({});

  /**
   * Resolve any `media://` image references used by the current backgrounds so
   * they render as loadable blob URLs. Runs whenever the backgrounds change.
   */
  protected readonly resolveBackgroundImages = effect(() => {
    for (const bg of [this.menuBackground(), this.contentBackground()]) {
      const ref = this.extractImageRef(bg?.background);
      if (ref?.startsWith('media://') && !this.resolvedImageUrls()[ref]) {
        void this.resolveBgImage(ref);
      }
    }
  });

  private async resolveBgImage(ref: string): Promise<void> {
    const url = await this.appearanceService.resolveImageReference(
      ref,
      this.username(),
      this.slug()
    );
    if (url) {
      this.resolvedImageUrls.update(m => ({ ...m, [ref]: url }));
    }
  }

  private extractImageRef(background: string | undefined): string | null {
    if (!background) return null;
    const match = /url\('(.*)'\)/.exec(background);
    return match?.[1] ?? null;
  }

  /**
   * Build the CSS value to bind to `--wb-bg` for a resolved background,
   * substituting any cached blob URL for `media://` image references so the
   * browser can actually load the image.
   */
  protected backgroundCss(
    bg: ReturnType<AppearanceService['resolveRegion']>
  ): string | null {
    if (!bg) return null;
    if (bg.type !== 'image') return bg.background;
    const ref = this.extractImageRef(bg.background);
    const resolved = ref ? this.resolvedImageUrls()[ref] : undefined;
    if (resolved) return `url('${resolved}')`;
    // An unresolved `media:` reference (either `media://` or the prose-image
    // `media:` form) must not reach CSS: the browser would try to load it
    // and the deployed CSP blocks it, logging a console error. Return nothing
    // until the async resolve lands and re-renders.
    if (ref?.startsWith('media:')) return null;
    return bg.background;
  }

  /** Reference to the meta panel for controlling expanded state on mobile */
  metaPanel = viewChild(MetaPanelComponent);

  /** Currently selected section in the sidenav/accordion */
  selectedSection = signal<string>('identity');

  /** Whether to use sidenav layout (true) or accordion layout (false) */
  useSidenav = signal(true);

  /**
   * Accordion layout: the prose or canvas panel that is open. Only one can be,
   * because their editors share shortcuts and dialogs meant for a single one.
   */
  protected readonly expandedContentTab = signal<string | null>(null);

  /** The tabs there were when a tab was last added, to tell which is new. */
  private readonly tabsBeforeAdding = signal<{
    elementId: string;
    keys: Set<string>;
  } | null>(null);

  /** Accordion layout: the tab that was just added, which opens by itself. */
  protected readonly addedTabKey = computed(() => {
    const before = this.tabsBeforeAdding();
    if (before?.elementId !== this.elementId()) return null;
    return this.getTabs().find(tab => !before.keys.has(tab.key))?.key ?? null;
  });

  /** The prose or canvas tab on screen, if one is. */
  private readonly openContentTab = computed<OpenContentTab | null>(
    () => {
      const tabKey = this.useSidenav()
        ? this.selectedSection()
        : this.expandedContentTab();
      const tab = this.getTabs().find(t => t.key === tabKey);
      if (!tab || !this.showsContent(tab)) return null;
      const type = worldbuildingTabType(tab);
      if (type === 'fields') return null;
      const contentId =
        type === 'prose'
          ? proseTabDocumentId(
              `${this.username()}:${this.slug()}:${this.elementId()}`,
              tab.key
            )
          : tabCanvasId(this.elementId(), tab.key);
      return { id: `${type}:${contentId}`, tabKey: tab.key, type, contentId };
    },
    { equal: (a, b) => a?.id === b?.id }
  );

  /**
   * The tab whose editor is rendered: {@link openContentTab}, with a render
   * without any when it changes to another tab. An editor clears what it
   * shares with the rest of the app as it closes, which must not happen after
   * the next one has set it.
   */
  private readonly renderedContentTab = signal<OpenContentTab | null>(null);

  /**
   * {@link renderedContentTab} as a list, so that the template replaces the
   * editor when the tab changes instead of handing it another one's contents.
   */
  protected readonly openContentTabs = computed(() => {
    const open = this.renderedContentTab();
    return open ? [open] : [];
  });

  /**
   * Emits when a prose or canvas tab has closed without another opening. Both
   * tell collaborators where the user is while they are open, so the page has
   * to say it again.
   */
  readonly contentTabClosed = output<void>();
  private contentTabWasOpen = false;

  /** Whether the initial schema/data load is still in progress */
  isInitialLoading = signal(true);

  private unsubscribeObserver: (() => void) | null = null;
  private readonly resizeCleanup: (() => void) | null = null;
  /**
   * The model as last loaded, received or saved. What the user has typed but
   * not saved yet is the difference between {@link model} and this, so a
   * remote change can be merged around it and a save writes nothing else.
   */
  private storedModel: Record<string, unknown> = {};
  /** The element {@link model} was loaded from; null while loading. */
  private formOwner: FormOwner | null = null;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly flushOnPageHide = () => void this.flushPendingSave();
  private loadSequence = 0;
  private schemaEditorSectionInitialized = false;

  constructor() {
    // In the schema editor, land on Schema Details (the top tab) first.
    // Guarded by a flag so it only runs once and never overrides a later
    // selection the user makes.
    effect(() => {
      if (
        this.previewMode() &&
        this.editMode() &&
        !this.schemaEditorSectionInitialized
      ) {
        this.schemaEditorSectionInitialized = true;
        this.selectedSection.set('schema-details');
      }
    });

    // Layout detection: sidenav for large desktop + tablet landscape, accordion otherwise
    const browserWindow = globalThis.window;
    if (browserWindow) {
      const updateLayout = () => {
        const width = browserWindow.innerWidth;
        const shouldUseSidenav = width >= 760;
        this.useSidenav.set(shouldUseSidenav);
      };
      updateLayout();
      browserWindow.addEventListener('resize', updateLayout);
      this.resizeCleanup = () =>
        browserWindow.removeEventListener('resize', updateLayout);
    }

    effect(() => {
      const next = this.openContentTab();
      const rendered = untracked(this.renderedContentTab);
      if (!next || !rendered || rendered.id === next.id) {
        this.renderedContentTab.set(next);
        return;
      }
      this.renderedContentTab.set(null);
      afterNextRender(
        () => this.renderedContentTab.set(this.openContentTab()),
        {
          injector: this.injector,
        }
      );
    });

    effect(() => {
      const isOpen = this.openContentTab() !== null;
      if (this.contentTabWasOpen && !isOpen) {
        afterNextRender(() => this.contentTabClosed.emit(), {
          injector: this.injector,
        });
      }
      this.contentTabWasOpen = isOpen;
    });

    // Keep meta panel expanded when visible in the new layout
    effect(() => {
      const panel = this.metaPanel();
      if (panel) {
        panel.isExpanded.set(true);
      }
    });

    effect(() => {
      const id = this.elementId();
      const username = this.username();
      const slug = this.slug();

      // In preview mode, build the form from the transient schema and stop.
      if (this.previewMode()) {
        const schema = this.previewSchema();
        this.schema.set(schema);
        this.model.set({});
        if (schema) {
          this.buildFormFromSchema(schema);
          untracked(() => this.leaveMissingSection(schema));
        }
        this.isInitialLoading.set(false);
        return;
      }

      // Only load when all required values are available
      if (id && username && slug) {
        this.selectedSection.set('identity');
        this.expandedContentTab.set(null);

        // Load data first, then setup realtime sync
        // This ensures the form is built before the observer can fire
        void this.loadElementData(id).then(() => {
          void this.setupRealtimeSync(id);
        });
      }
    });

    // Auto-save on form changes, with a trailing debounce so a save doesn't
    // follow every keystroke. Whatever ends the edit sooner (leaving the
    // element, a schema change, closing the page) flushes it instead.
    effect(() => {
      // Track the model; every edit through [formField] writes to it.
      this.model();
      untracked(() => this.scheduleAutoSave());
    });
    browserWindow?.addEventListener('pagehide', this.flushOnPageHide);

    // Mirror hover-tooltip data from the element-ref service so relationship
    // field cards (and meta-panel rows) render their preview popover here.
    effect(() => {
      this.tooltipData.set(this.elementRefService.tooltipData());
    });

    // Re-evaluate schema drift whenever the shared schema library changes so
    // the "update available" flag appears live when a template is edited.
    effect(() => {
      this.worldbuildingService.schemas();
      if (this.previewMode()) return;
      // Only the library is tracked; the element's own schema signal changes
      // as part of refreshSchemaState and must not re-trigger this effect.
      untracked(() => {
        if (this.schema()) void this.refreshSchemaState();
      });
    });
  }

  ngOnDestroy(): void {
    void this.flushPendingSave();
    globalThis.window?.removeEventListener('pagehide', this.flushOnPageHide);
    if (this.unsubscribeObserver) {
      this.unsubscribeObserver();
    }
    if (this.unsubscribeSchemaObserver) {
      this.unsubscribeSchemaObserver();
    }
    if (this.resizeCleanup) {
      this.resizeCleanup();
    }
    // Blob URLs come from LocalStorageService.getMediaUrl and are owned by its
    // cache (revoked on project close via revokeProjectUrls). Revoking them
    // here would leave a revoked URL in that cache, so the next consumer gets a
    // dead blob URL. Deliberately do not revoke.
  }

  private async loadElementData(elementId: string): Promise<void> {
    const currentLoad = ++this.loadSequence;
    // Edits to the element shown until now are still in the model.
    void this.flushPendingSave();
    this.formOwner = null;
    this.isInitialLoading.set(true);
    this.schema.set(null);
    this.model.set({});

    try {
      const username = this.username();
      const slug = this.slug();

      // Load the element's own schema copy (copied from the shared project
      // schema on first open if the element predates per-element schemas).
      this.elementSchemaEditing.set(false);
      this.schemaEditError.set(null);
      this.schemaState.set(null);
      const schemaToUse = await this.resolveElementSchema(
        elementId,
        username,
        slug
      );
      if (currentLoad !== this.loadSequence) return;

      this.schema.set(schemaToUse);
      if (schemaToUse) {
        this.buildFormFromSchema(schemaToUse);
        this.ensureRelationshipFieldTypes(schemaToUse);
      }

      const data = await this.worldbuildingService.getWorldbuildingData(
        elementId,
        username,
        slug
      );
      if (currentLoad !== this.loadSequence) return;
      if (data) {
        this.updateFormFromData(data);
      }
      this.formOwner = { elementId, username, slug };
      this.scheduleAutoSave();
    } catch (error) {
      console.error('[WorldbuildingEditor] Error loading element data:', error);
    } finally {
      if (currentLoad === this.loadSequence) {
        this.isInitialLoading.set(false);
      }
    }
  }

  /**
   * Resolve the schema an element should render, populating `schemaState`.
   * Falls back to initialising the element (write access required) when it
   * has no schema yet.
   */
  private async resolveElementSchema(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementTypeSchema | null> {
    if (!username || !slug) return null;
    const state = await this.worldbuildingService.getElementSchemaState(
      elementId,
      username,
      slug
    );
    if (state) {
      this.schemaState.set(state);
      return state.schema;
    }
    const initialised = await this.initializeIfNeeded(
      elementId,
      username,
      slug
    );
    if (initialised) {
      this.schemaState.set(
        await this.worldbuildingService.getElementSchemaState(
          elementId,
          username,
          slug
        )
      );
    }
    return initialised;
  }

  /**
   * Initialize a worldbuilding element if possible (write access required).
   * Returns the schema after initialization, or null if not applicable.
   */
  private async initializeIfNeeded(
    elementId: string,
    username: string,
    slug: string
  ): Promise<ElementTypeSchema | null> {
    if (!this.projectState.canWrite()) return null;

    const element: ApiElement | undefined = this.projectState
      .elements()
      .find((el: ApiElement) => el.id === elementId);
    if (!element) return null;

    await this.worldbuildingService.initializeWorldbuildingElement(
      element,
      username,
      slug
    );

    return this.worldbuildingService.getSchemaForElement(
      elementId,
      username,
      slug
    );
  }

  private buildFormFromSchema(schema: ElementTypeSchema): void {
    if (!schema?.tabs) {
      console.warn('[WorldbuildingEditor] No tabs in schema');
      return;
    }

    const next: Record<string, unknown> = {};

    schema.tabs.forEach((tab: TabSchema) => {
      tab.fields?.forEach((field: FieldSchema) => {
        const value = this.defaultValueForField(field);
        if (value === undefined) {
          return;
        }

        const groupName = this.getFieldGroupName(field);
        if (groupName) {
          const existing = next[groupName];
          if (isPlainRecord(existing)) {
            existing[this.getFieldControlName(field)] = value;
          } else if (existing === undefined) {
            next[groupName] = { [this.getFieldControlName(field)]: value };
          } else {
            // A top-level field shares the group's key; the model can't hold
            // both. Keep the top-level value and skip the nested field.
            console.warn(
              `[WorldbuildingEditor] Skipping nested field "${field.key}": ` +
                `"${groupName}" is already a non-group field`
            );
          }
        } else if (isPlainRecord(next[field.key])) {
          // A nested group with this key already exists; skip the flat field.
          console.warn(
            `[WorldbuildingEditor] Skipping field "${field.key}": ` +
              `it conflicts with a nested field group`
          );
        } else {
          next[field.key] = value;
        }
      });
    });

    this.storedModel = next;
    this.model.set(next);
    // Read-only state is declarative (see the `disabled` rule on `form`), and
    // auto-save is wired via the constructor effect that watches `model()`.
  }

  /**
   * Initial value for a field, or `undefined` for an unsupported type (which
   * the caller skips). `undefined` is never a legitimate field value, so it
   * doubles safely as the "no control" signal the old code used `null` for.
   */
  private defaultValueForField(field: FieldSchema): unknown {
    switch (field.type) {
      case 'text':
      case 'textarea':
      case 'number':
      case 'date':
      case 'select':
        return '';
      case 'multiselect':
        return [] as string[];
      case 'array':
        return [] as string[];
      case 'checkbox':
        return false;
      case 'relationship':
        // The canonical value lives in the relationships store; the model
        // only mirrors linked element ids for form completeness and is
        // excluded from persistence (see flushPendingSave).
        return [] as string[];
      default:
        console.warn(
          `[WorldbuildingEditor] Unsupported field type "${field.type}" for "${field.key}"`
        );
        return undefined;
    }
  }

  /**
   * Self-heal: make sure every relationship field on the loaded schema has a
   * backing relationship type registered (idempotent).
   */
  private ensureRelationshipFieldTypes(schema: ElementTypeSchema): void {
    // The server refuses it from somebody who may only read. The project here
    // would then count as changed and never sent, for good.
    if (!this.projectState.canWrite()) return;
    for (const tab of schema.tabs ?? []) {
      for (const field of tab.fields ?? []) {
        if (this.relationshipFieldService.isRelationshipField(field)) {
          this.relationshipFieldService.ensureTypeForField(schema.id, field);
        }
      }
    }
  }

  /**
   * Merge persisted/remote data into the model, keeping the schema-derived
   * shape: only keys the schema produced are written, and a value whose shape
   * disagrees with the default (e.g. a scalar where a group is expected) is
   * skipped rather than corrupting the tree. Values the user has changed and
   * not saved yet stay as typed.
   */
  private updateFormFromData(data: unknown): void {
    if (!isPlainRecord(data)) return;
    const unsaved = changedValues(this.model(), this.storedModel);
    this.storedModel = mergeIntoShape(this.storedModel, data);
    this.model.set(deepPatch(this.storedModel, unsaved));
  }

  private async setupRealtimeSync(elementId: string): Promise<void> {
    if (this.unsubscribeObserver) {
      this.unsubscribeObserver();
    }
    if (this.unsubscribeSchemaObserver) {
      this.unsubscribeSchemaObserver();
    }
    this.unsubscribeSchemaObserver =
      await this.worldbuildingService.observeElementSchema(
        elementId,
        () => void this.refreshSchemaState(),
        this.username(),
        this.slug()
      );
    this.unsubscribeObserver = await this.worldbuildingService.observeChanges(
      elementId,
      data => {
        if (elementId !== this.elementId()) return;
        void (async () => {
          // If we don't have a schema yet, try to get it from the synced data
          // This handles the case where WebSocket sync completes after initial load
          if (!this.schema() && data['schemaId']) {
            const username = this.username();
            const slug = this.slug();
            if (username && slug) {
              const syncedSchema =
                await this.worldbuildingService.getSchemaForElement(
                  elementId,
                  username,
                  slug
                );
              if (syncedSchema) {
                this.schema.set(syncedSchema);
                this.buildFormFromSchema(syncedSchema);
                this.ensureRelationshipFieldTypes(syncedSchema);
              }
            }
          }

          this.updateFormFromData(data);
        })();
      },
      this.username(),
      this.slug()
    );
  }

  /** Start (or restart) the auto-save delay if there is anything to save. */
  private scheduleAutoSave(): void {
    this.cancelAutoSave();
    if (this.previewMode()) return;
    const unsaved = changedValues(this.model(), this.storedModel);
    if (Object.keys(unsaved).length === 0) return;
    this.autoSaveTimer = setTimeout(() => void this.flushPendingSave(), 500);
  }

  private cancelAutoSave(): void {
    if (this.autoSaveTimer === null) return;
    clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = null;
  }

  /** Save the values the user has changed since the last load or save. */
  private async flushPendingSave(): Promise<void> {
    this.cancelAutoSave();
    const owner = this.formOwner;
    if (!owner || this.previewMode()) return;

    const stored = this.storedModel;
    const persistable = this.stripRelationshipValues(
      changedValues(this.model(), stored),
      '',
      this.getRelationshipFieldKeys()
    ) as Record<string, unknown>;
    if (Object.keys(persistable).length === 0) return;

    await this.worldbuildingService.saveWorldbuildingData(
      owner.elementId,
      persistable,
      owner.username,
      owner.slug
    );
    // Unless the save's own echo, a remote change or a rebuilt form has
    // already moved it on.
    if (this.storedModel === stored) {
      this.storedModel = deepPatch(stored, persistable);
    }
  }

  /** Keys of all relationship fields in the current schema (not persisted). */
  private getRelationshipFieldKeys(): Set<string> {
    const keys = new Set<string>();
    for (const tab of this.schema()?.tabs ?? []) {
      for (const field of tab.fields ?? []) {
        if (this.relationshipFieldService.isRelationshipField(field)) {
          keys.add(field.key);
        }
      }
    }
    return keys;
  }

  /**
   * Deep copy of the form value with every path matching a relationship
   * field's key removed — including dotted keys nested inside group objects,
   * which a top-level filter would miss. Non-relationship fields and the
   * surrounding object structure are preserved.
   */
  private stripRelationshipValues(
    value: unknown,
    path: string,
    keys: Set<string>
  ): unknown {
    if (keys.has(path)) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const childPath = path ? `${path}.${key}` : key;
      const cleaned = this.stripRelationshipValues(child, childPath, keys);
      if (cleaned !== undefined) {
        out[key] = cleaned;
      }
    }
    return out;
  }

  getTabs(): TabSchema[] {
    return this.schema()?.tabs || [];
  }

  /** Select a section in the sidenav/accordion */
  selectSection(section: string): void {
    this.selectedSection.set(section);
  }

  /** Go to Identity if the section on screen is a tab the schema lost. */
  private leaveMissingSection(schema: ElementTypeSchema): void {
    const section = this.selectedSection();
    if (this.isTabSection() && !schema.tabs?.some(t => t.key === section)) {
      this.selectSection('identity');
    }
  }

  /** Whether the currently selected section is a schema tab */
  isTabSection(): boolean {
    const section = this.selectedSection();
    return (
      !!section &&
      section !== 'identity' &&
      section !== 'relationships' &&
      section !== 'media' &&
      section !== 'styling' &&
      section !== 'schema-details'
    );
  }

  protected getTab(key: string): TabSchema | undefined {
    return this.getTabs().find(t => t.key === key);
  }

  /** Get the display label for a section */
  getSectionLabel(section: string): string {
    if (section === 'identity') return 'Identity & Details';
    if (section === 'relationships') return 'Relationships';
    if (section === 'styling') return 'Styling';
    if (section === 'schema-details') {
      return this.transloco.translate('templates.editor.schemaDetails');
    }
    return this.getTab(section)?.label || section;
  }

  /** Get icon for a tab schema */
  getTabIcon(tab: TabSchema): string {
    return tab.icon || DEFAULT_TAB_ICON;
  }

  protected readonly tabTypes = WORLDBUILDING_TAB_TYPES;

  protected tabType(tab: TabSchema): WorldbuildingTabType {
    return worldbuildingTabType(tab);
  }

  /**
   * Whether a tab shows an editor of its own instead of fields. While the
   * template is being edited, and in its preview, a note stands in for it.
   */
  protected showsContent(tab: TabSchema): boolean {
    return (
      worldbuildingTabType(tab) !== 'fields' &&
      !this.previewMode() &&
      !this.schemaEditingEnabled()
    );
  }

  protected onContentPanelClosed(tabKey: string): void {
    this.expandedContentTab.update(open => (open === tabKey ? null : open));
  }

  /** Change what a tab holds, with an icon to match if it had the default. */
  protected onTabTypeChange(tab: TabSchema, type: WorldbuildingTabType): void {
    const patch: Partial<TabSchema> = { type };
    if (type === 'canvas' && this.getTabIcon(tab) === DEFAULT_TAB_ICON) {
      patch.icon = CANVAS_TAB_ICON;
    } else if (type !== 'canvas' && tab.icon === CANVAS_TAB_ICON) {
      patch.icon = DEFAULT_TAB_ICON;
    }
    this.onUpdateTab(tab.key, patch);
  }

  getFieldsForTab(tabKey: string): FieldSchema[] {
    const tab = this.getTabs().find(t => t.key === tabKey);
    return tab?.fields || [];
  }

  // ---------------------------------------------------------------------------
  // Schema edit mode (preview only)
  // ---------------------------------------------------------------------------

  /**
   * Route a schema edit intent: in a template preview it goes to the owning
   * template editor; on a real element it is applied to the element's own
   * schema copy right here.
   */
  protected emitSchemaEdit(event: SchemaEditEvent): void {
    if (this.previewMode()) {
      if (!this.editMode()) return;
      this.schemaEdit.emit(event);
      return;
    }
    if (!this.elementSchemaEditing()) return;
    void this.applyElementSchemaEdit(event);
  }

  /** True when interactive schema editing affordances should render. */
  protected schemaEditingEnabled(): boolean {
    return (
      (this.editMode() && this.previewMode()) || this.elementSchemaEditing()
    );
  }

  /** True when editing the shared template (Schema Details, defaults, etc.). */
  protected templateEditingEnabled(): boolean {
    return this.editMode() && this.previewMode();
  }

  // ---------------------------------------------------------------------------
  // Per-element schema: edit / sync / revert
  // ---------------------------------------------------------------------------

  /** Whether the current user may change this element's schema copy. */
  protected canEditElementSchema(): boolean {
    return !this.previewMode() && this.projectState.canWrite();
  }

  /** Toggle in-place editing of this element's schema copy. */
  toggleElementSchemaEditing(): void {
    if (!this.canEditElementSchema()) return;
    const next = !this.elementSchemaEditing();
    this.elementSchemaEditing.set(next);
    if (!next) {
      this.schemaEditError.set(null);
    }
  }

  /** Apply one edit to the element's schema copy and persist it. */
  private async applyElementSchemaEdit(event: SchemaEditEvent): Promise<void> {
    const current = this.schema();
    if (!current) return;
    const result = this.schemaEditService.applyEdit(current, event, {
      removeRelationshipTypes: false,
    });
    if (result.error) {
      this.schemaEditError.set(result.error);
      return;
    }
    this.schemaEditError.set(null);
    const renamed = this.renamedFieldValue(event);
    await this.rebuildFormForSchema(result.schema);
    if (renamed && !this.isValueFilled(this.getValue(renamed.key))) {
      this.updateAt(renamed.key, renamed.value);
      // Before the schema, so nobody sees the new key without its value
      await this.flushPendingSave();
    }
    if (event.type === 'add-tab') {
      const added = result.schema.tabs.at(-1);
      if (added) this.selectSection(added.key);
    } else if (
      event.type === 'remove-tab' &&
      this.selectedSection() === event.tabKey
    ) {
      this.selectSection('identity');
    }
    const state = await this.worldbuildingService.saveElementSchema(
      this.elementId(),
      result.schema,
      this.username(),
      this.slug()
    );
    if (state) this.schemaState.set(state);
  }

  /**
   * The value to carry over when an edit renames a field's key, which is what
   * the value is stored under. Null when there is nothing to carry: no
   * rename, no value, a changed type, or a relationship field, whose links
   * are stored by relationship type.
   */
  private renamedFieldValue(
    event: SchemaEditEvent
  ): { key: string; value: unknown } | null {
    if (event.type !== 'update-field') return null;
    const key = event.patch.key?.trim();
    if (!key || key === event.fieldKey) return null;
    const field = this.getFieldsForTab(event.tabKey).find(
      f => f.key === event.fieldKey
    );
    if (!field || field.type === 'relationship') return null;
    if (event.patch.type && event.patch.type !== field.type) return null;
    const value = this.getValue(event.fieldKey);
    return this.isValueFilled(value) ? { key, value } : null;
  }

  /**
   * Pull the current shared schema into this element's copy. A customised copy
   * keeps its own tabs and fields; any other is replaced, and loses those that
   * the template has dropped. Asks for confirmation first.
   */
  async syncSchemaFromShared(): Promise<void> {
    const state = this.schemaState();
    if (!state?.sharedSchema || !this.canEditElementSchema()) return;

    const summary = summariseLocalAdditions(state.schema, state.sharedSchema);
    const localOnly = [...summary.localOnlyTabs, ...summary.localOnlyFields];
    let messageKey = 'worldbuilding.schemaSource.syncConfirm';
    if (localOnly.length > 0) {
      messageKey = state.isCustom
        ? 'worldbuilding.schemaSource.syncConfirmWithLocal'
        : 'worldbuilding.schemaSource.syncConfirmWithRemoved';
    }
    const message = [
      this.transloco.translate(messageKey, { items: localOnly.join(', ') }),
    ];
    if (summary.retypedTabs.length > 0) {
      message.push(
        this.transloco.translate('worldbuilding.schemaSource.syncRetypedTabs', {
          items: summary.retypedTabs.join(', '),
        })
      );
    }
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('worldbuilding.schemaSource.syncTitle'),
      message: message.join(' '),
      confirmText: this.transloco.translate(
        'worldbuilding.schemaSource.syncAction'
      ),
      cancelText: this.transloco.translate('cancel'),
    });
    if (!confirmed) return;

    const next = await this.worldbuildingService.syncElementSchema(
      this.elementId(),
      this.username(),
      this.slug()
    );
    if (next) {
      this.schemaState.set(next);
      await this.rebuildFormForSchema(next.schema);
    }
  }

  /** Drop this element's customised schema copy and follow the shared schema. */
  async revertSchemaToShared(): Promise<void> {
    const state = this.schemaState();
    // With the shared schema deleted there is nothing to revert to, and
    // dropping the copy would leave the element with no fields to show.
    if (!state?.isCustom || !state.sharedSchema || !this.canEditElementSchema())
      return;
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('worldbuilding.schemaSource.revertTitle'),
      message: this.transloco.translate(
        'worldbuilding.schemaSource.revertConfirm'
      ),
      confirmText: this.transloco.translate(
        'worldbuilding.schemaSource.revertAction'
      ),
      cancelText: this.transloco.translate('cancel'),
    });
    if (!confirmed) return;

    const next = await this.worldbuildingService.revertElementSchema(
      this.elementId(),
      this.username(),
      this.slug()
    );
    if (next) {
      this.schemaState.set(next);
      this.elementSchemaEditing.set(false);
      await this.rebuildFormForSchema(next.schema);
    }
  }

  /**
   * Re-read the element's schema state (after a remote schema edit or a
   * shared library change) and rebuild the form if the copy itself changed.
   */
  private async refreshSchemaState(): Promise<void> {
    if (this.previewMode()) return;
    const id = this.elementId();
    const username = this.username();
    const slug = this.slug();
    if (!id || !username || !slug) return;
    const state = await this.worldbuildingService.getElementSchemaState(
      id,
      username,
      slug
    );
    if (!state) return;
    this.schemaState.set(state);
    const current = this.schema();
    if (
      !current ||
      schemaContentHash(current) !== schemaContentHash(state.schema)
    ) {
      await this.rebuildFormForSchema(state.schema);
    }
  }

  /** Swap in a new schema and rebuild the form, re-applying stored values. */
  private async rebuildFormForSchema(schema: ElementTypeSchema): Promise<void> {
    // The rebuilt form starts from the stored values, so store the rest first.
    // The schema itself changes at once: another edit may follow right away.
    const saved = this.flushPendingSave();
    this.schema.set(schema);
    this.buildFormFromSchema(schema);
    this.leaveMissingSection(schema);
    this.ensureRelationshipFieldTypes(schema);
    await saved;
    const data = await this.worldbuildingService.getWorldbuildingData(
      this.elementId(),
      this.username(),
      this.slug()
    );
    if (data) {
      this.updateFormFromData(data);
    }
    // Read-only state is declarative (see the `disabled` rule on `form`).
  }

  /**
   * Icons offered in the Schema Details and tab icon pickers. Covers every
   * built-in element-type icon plus the icons used by the default schemas'
   * tabs, so an existing schema's icon is always available. Callers should
   * use {@link getIconChoices} so the currently-selected icon is always
   * shown even if it isn't in this curated list.
   */
  protected getAvailableIcons(): string[] {
    return [...WORLDBUILDING_ICONS];
  }

  /**
   * The icon choices shown in a picker: the curated list plus the currently
   * selected icon (if it isn't already present) so the current value is
   * always visible and selectable.
   */
  protected getIconChoices(current?: string): string[] {
    if (!current) return this.getAvailableIcons();
    const all = this.getAvailableIcons();
    return all.includes(current) ? all : [...all, current];
  }

  /** Open the icon picker dialog and apply the chosen icon to a tab. */
  protected async pickTabIcon(tab: TabSchema): Promise<void> {
    const icon = await this.dialogGateway.openIconPickerDialog({
      current: this.getTabIcon(tab),
      icons: this.getIconChoices(this.getTabIcon(tab)),
      titleKey: 'worldbuilding.schemaEdit.tabIcon',
    });
    if (icon) {
      this.onUpdateTab(tab.key, { icon });
    }
  }

  /** Open the icon picker dialog and apply the chosen icon to the schema. */
  protected async pickSchemaIcon(): Promise<void> {
    const current = this.previewSchema()?.icon ?? 'category';
    const icon = await this.dialogGateway.openIconPickerDialog({
      current,
      icons: this.getIconChoices(current),
      titleKey: 'templates.editor.iconLabel',
    });
    if (icon) {
      this.onSchemaInfoChange({ icon });
    }
  }

  /**
   * Bring a prose or canvas panel to the top once it has opened, because its
   * editor is about as tall as the screen. Under reduced motion `afterExpand`
   * comes before the panel is drawn open.
   */
  protected showContentPanel(tabKey: string): void {
    afterNextRender(
      () => {
        const at = this.getTabs()
          .filter(tab => this.showsContent(tab))
          .findIndex(tab => tab.key === tabKey);
        this.contentPanels()[at]?.nativeElement.scrollIntoView({
          block: 'start',
          behavior: 'smooth',
        });
      },
      { injector: this.injector }
    );
  }

  protected onAddTab(): void {
    this.tabsBeforeAdding.set({
      elementId: this.elementId(),
      keys: new Set(this.getTabs().map(tab => tab.key)),
    });
    this.emitSchemaEdit({ type: 'add-tab' });
  }

  /**
   * How many links go with these fields when they are removed from a
   * template. An element's own copy keeps them: other elements may still
   * have the field.
   */
  private countLinksLost(fields: FieldSchema[]): number {
    if (!this.templateEditingEnabled()) return 0;
    return fields.reduce(
      (total, field) => total + this.relationshipFieldService.countLinks(field),
      0
    );
  }

  /** The warning about links a template edit deletes, or no text at all. */
  private linksLostDetails(count: number): string[] | undefined {
    if (count === 0) return undefined;
    return [
      this.transloco.translate(
        count === 1
          ? 'worldbuilding.schemaEdit.linksLostOne'
          : 'worldbuilding.schemaEdit.linksLost',
        { count }
      ),
    ];
  }

  /** Ask before a template edit that deletes a field's links; true if none. */
  private confirmLinksLost(field: FieldSchema): Promise<boolean> {
    return confirmLoss(
      () => this.countLinksLost([field]),
      count =>
        count === 0
          ? Promise.resolve(true)
          : this.dialogGateway.openConfirmationDialog({
              title: this.transloco.translate(
                'worldbuilding.schemaEdit.removeLinksTitle'
              ),
              message: this.transloco.translate(
                'worldbuilding.schemaEdit.removeLinksConfirm',
                { field: field.label }
              ),
              details: this.linksLostDetails(count),
              confirmText: this.transloco.translate('delete'),
              cancelText: this.transloco.translate('cancel'),
            })
    );
  }

  protected async onRemoveTab(tabKey: string): Promise<void> {
    const confirmed = await confirmLoss(
      () => this.countLinksLost(this.getFieldsForTab(tabKey)),
      count =>
        this.dialogGateway.openConfirmationDialog({
          title: this.transloco.translate(
            'worldbuilding.schemaEdit.removeTabTitle'
          ),
          message: this.transloco.translate(
            'worldbuilding.schemaEdit.removeTabConfirm',
            { tab: this.getTabLabel(tabKey) }
          ),
          details: this.linksLostDetails(count),
          confirmText: this.transloco.translate('delete'),
          cancelText: this.transloco.translate('cancel'),
        })
    );
    if (confirmed) {
      this.emitSchemaEdit({ type: 'remove-tab', tabKey });
    }
  }

  /** Emit an update to a tab's properties (label/icon/type). */
  protected onUpdateTab(tabKey: string, patch: Partial<TabSchema>): void {
    this.emitSchemaEdit({ type: 'update-tab', tabKey, patch });
  }

  /** Resolve a tab's display label by key (or the key itself). */
  private getTabLabel(tabKey: string): string {
    return this.getTabs().find(t => t.key === tabKey)?.label || tabKey;
  }

  protected onAddField(tabKey: string): void {
    this.emitSchemaEdit({ type: 'add-field', tabKey });
  }

  protected async onRemoveField(
    tabKey: string,
    fieldKey: string
  ): Promise<void> {
    const field = this.getFieldsForTab(tabKey).find(f => f.key === fieldKey);
    if (field && !(await this.confirmLinksLost(field))) return;
    this.emitSchemaEdit({ type: 'remove-field', tabKey, fieldKey });
  }

  protected onMoveField(tabKey: string, fieldKey: string, delta: -1 | 1): void {
    this.emitSchemaEdit({ type: 'move-field', tabKey, fieldKey, delta });
  }

  /** Emit a field config change (label/type/placeholder/description/options). */
  protected onUpdateField(
    tabKey: string,
    fieldKey: string,
    patch: Partial<FieldSchema>
  ): void {
    this.emitSchemaEdit({ type: 'update-field', tabKey, fieldKey, patch });
  }

  /** Open the field settings dialog and apply the returned patch. */
  async openFieldConfig(tabKey: string, field: FieldSchema): Promise<void> {
    const patch = await this.dialogGateway.openFieldConfigDialog({
      field,
      fieldTypes: this.getFieldTypes(),
      otherFieldKeys: this.getTabs()
        .flatMap(tab => tab.fields)
        .map(f => f.key)
        .filter(key => key !== field.key),
    });
    if (!patch) return;
    const staysRelationship =
      patch.type === undefined || patch.type === 'relationship';
    if (!staysRelationship && !(await this.confirmLinksLost(field))) return;
    this.onUpdateField(tabKey, field.key, patch);
  }

  private fieldTypeName(type: string): string {
    return this.transloco.translate(`templates.editor.fieldTypes.${type}`);
  }

  /** Field types offered in the field settings dialog. */
  protected getFieldTypes(): { value: string; label: string }[] {
    return [
      { value: 'text', label: this.fieldTypeName('text') },
      { value: 'textarea', label: this.fieldTypeName('textarea') },
      { value: 'number', label: this.fieldTypeName('number') },
      { value: 'date', label: this.fieldTypeName('date') },
      { value: 'select', label: this.fieldTypeName('select') },
      { value: 'multiselect', label: this.fieldTypeName('multiselect') },
      { value: 'checkbox', label: this.fieldTypeName('checkbox') },
      { value: 'array', label: this.fieldTypeName('array') },
      {
        value: 'relationship',
        label: this.transloco.translate(
          'templates.editor.fieldTypeRelationship'
        ),
      },
    ];
  }

  /** Generators offered as the template's name generator. */
  protected readonly generatorOptions = this.generatorLibrary.generators;

  /** Emit a schema metadata change from the Schema Details section. */
  protected onSchemaInfoChange(patch: {
    name?: string;
    icon?: string;
    description?: string;
    nameGeneratorId?: string;
  }): void {
    if (!this.templateEditingEnabled()) return;
    this.schemaInfoChange.emit(patch);
  }

  /** Emit an edited default appearance from the Styling section. */
  protected onDefaultAppearanceChange(appearance: ElementAppearance): void {
    if (!this.templateEditingEnabled()) return;
    this.defaultAppearanceChange.emit(appearance);
  }

  /** Count how many fields in a tab have been filled in by the user */
  getFilledFieldCountForTab(tabKey: string): number {
    const fields = this.getFieldsForTab(tabKey);
    let filled = 0;
    for (const field of fields) {
      if (this.isFieldFilled(field)) {
        filled++;
      }
    }
    return filled;
  }

  /** Check whether a single field has a non-empty value */
  private isFieldFilled(field: FieldSchema): boolean {
    return this.isValueFilled(this.getValue(field.key));
  }

  private isValueFilled(value: unknown): boolean {
    if (value === undefined) return false;
    if (value == null) return false;
    if (typeof value === 'boolean') {
      return value === true;
    }
    if (typeof value === 'string') {
      return value.trim().length > 0;
    }
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    if (typeof value === 'number') {
      return true;
    }
    return !!value;
  }

  getFieldOptions(
    field: FieldSchema
  ): Array<string | { value: string; label: string }> {
    return field.options ?? [];
  }

  getFieldGroupName(field: FieldSchema): string | null {
    if (!field.key.includes('.')) {
      return null;
    }

    return field.key.split('.')[0] ?? null;
  }

  getFieldControlName(field: FieldSchema): string {
    return field.key.includes('.')
      ? (field.key.split('.')[1] ?? field.key)
      : field.key;
  }

  getOptionValue(option: string | { value: string; label: string }): string {
    return typeof option === 'string' ? option : option.value;
  }

  getOptionLabel(option: string | { value: string; label: string }): string {
    return typeof option === 'string' ? option : option.label;
  }

  /** Raw value at a (possibly dotted) schema key, or `undefined`. */
  getValue(fieldKey: string): unknown {
    let value: unknown = this.model();
    for (const part of fieldKey.split('.')) {
      if (!isPlainRecord(value)) return undefined;
      value = value[part];
    }
    return value;
  }

  /**
   * Whether controls that write straight into the model (field dice, a list's
   * add and remove buttons) should be offered at all.
   *
   * They bypass whatever the form does about read-only state, so a visible
   * one would let a reader change a field they cannot otherwise touch — and
   * hand that edit to autosave.
   */
  protected canEditFields(): boolean {
    return !this.previewMode() && this.projectState.canWrite();
  }

  /**
   * Writes a rolled suggestion into a field. The user picked it from the
   * dice menu, so replacing whatever was there is what they asked for.
   */
  onGeneratorPicked(fieldKey: string, value: string): void {
    if (!this.canEditFields()) return;
    this.updateAt(fieldKey, value);
  }

  /**
   * The Signal Forms node for a (possibly dotted) schema key.
   *
   * The model is a runtime-shaped record, so nodes come back as
   * `FieldTree<unknown>`; the typed accessors below narrow them at the
   * binding site, which is what `[formField]` needs.
   */
  private nodeAt(fieldKey: string): FieldTree<unknown> | undefined {
    let node: unknown = this.form;
    for (const part of fieldKey.split('.')) {
      if (node === undefined || node === null) return undefined;
      node = (node as Record<string, unknown>)[part];
    }
    return node as FieldTree<unknown> | undefined;
  }

  /** Text-like field node (text, textarea, number, date, select). */
  getControl(fieldKey: string): FieldTree<string> {
    return this.nodeAt(fieldKey) as unknown as FieldTree<string>;
  }

  /** Boolean field node (checkbox). */
  getCheckboxControl(fieldKey: string): FieldTree<boolean> {
    return this.nodeAt(fieldKey) as unknown as FieldTree<boolean>;
  }

  /** Multi-value field node (multiselect). */
  getMultiControl(fieldKey: string): FieldTree<string[]> {
    return this.nodeAt(fieldKey) as unknown as FieldTree<string[]>;
  }

  /** Per-item nodes for an `array` field, in order. */
  getArrayItemControls(fieldKey: string): Array<FieldTree<string>> {
    const node = this.nodeAt(fieldKey) as unknown as
      ArrayLike<FieldTree<string>> | undefined;
    if (!node) return [];
    const length = this.getArrayValue(fieldKey).length;
    return Array.from({ length }, (_, i) => node[i]);
  }

  /** Current items of an `array` field. */
  getArrayValue(fieldKey: string): string[] {
    const value = this.getValue(fieldKey);
    return Array.isArray(value) ? (value as string[]) : [];
  }

  /** Append an empty item to a list field and put the cursor in it. */
  addArrayItem(fieldKey: string): void {
    if (!this.canEditFields()) return;
    const items = this.getArrayValue(fieldKey);
    this.updateAt(fieldKey, [...items, '']);
    const inputId = `field-${fieldKey}-${items.length}`;
    afterNextRender(() => document.getElementById(inputId)?.focus(), {
      injector: this.injector,
    });
  }

  removeArrayItem(fieldKey: string, index: number): void {
    if (!this.canEditFields()) return;
    const next = [...this.getArrayValue(fieldKey)];
    next.splice(index, 1);
    this.updateAt(fieldKey, next);
  }

  /**
   * Merge a partial value into the model, honouring dotted keys. Replaces
   * `FormGroup.patchValue` for callers that set values directly.
   */
  patchValue(patch: Record<string, unknown>): void {
    this.model.set(deepPatch(this.model(), patch));
  }

  /** Write a single (possibly dotted) key into the model immutably. */
  private updateAt(fieldKey: string, value: unknown): void {
    this.model.set(writeAt(this.model(), fieldKey.split('.'), value));
  }

  /** Handle rename request from identity panel */
  async onRenameRequested(): Promise<void> {
    const elements = this.projectState.elements();
    const element = elements.find(e => e.id === this.elementId());
    if (!element) return;

    const newName = await this.dialogGateway.openRenameDialog({
      currentName: element.name,
      title: this.transloco.translate('worldbuilding.editor.renameElement'),
    });

    if (newName) {
      this.projectState.renameNode(element, newName);
    }
  }

  /**
   * Open the snapshots dialog: for a real element, the element's snapshots; in
   * schema-edit mode, the template's snapshots.
   */
  openSnapshotsDialog(): void {
    if (this.templateEditingEnabled()) {
      const schemaId = this.previewSchema()?.id;
      if (schemaId) {
        void this.dialogGateway.openTemplateSnapshotsDialog(schemaId);
        return;
      }
    }
    const data: SnapshotsDialogData = {
      documentId: this.elementId(),
    };
    void this.dialogGateway.openSnapshotsDialog(data);
  }
}
