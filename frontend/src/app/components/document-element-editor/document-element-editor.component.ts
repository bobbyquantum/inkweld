import { DragDropModule } from '@angular/cdk/drag-drop';
import {
  afterNextRender,
  type AfterViewChecked,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  EnvironmentInjector,
  inject,
  Input,
  input,
  type OnChanges,
  type OnDestroy,
  type OnInit,
  type Signal,
  signal,
  type SimpleChanges,
  untracked,
  ViewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatOptionModule } from '@angular/material/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  Editor,
  NgxEditorModule,
  type Toolbar,
} from '@bobbyquantum/ngx-editor';
import {
  type CommentMarkAttrs,
  CommentPanelComponent,
  CommentPopoverComponent,
} from '@components/comment-mark';
import { type AddCommentDialogData } from '@dialogs/add-comment-dialog/add-comment-dialog.component';
import { type InsertLinkDialogResult } from '@dialogs/insert-link-dialog/insert-link-dialog.component';
import { type SnapshotsDialogData } from '@dialogs/snapshots-dialog/snapshots-dialog.component';
import { type TagEditorDialogData } from '@dialogs/tag-editor-dialog/tag-editor-dialog.component';
import { DismissableDirective } from '@directives/dismissable.directive';
import { LongPressMenuDirective } from '@directives/long-press-menu.directive';
import { parseProseAddress } from '@inkweld/project-library';
import {
  type AutoReviewMarkAttrs,
  type SpeechNodeAttrs,
} from '@inkweld/prosemirror/schema';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DocumentSyncState } from '@models/document-sync-state';
import { editorAppearanceStyles } from '@models/editor-appearance';
import { isConversation } from '@models/scene-metadata';
import { type ResolvedTag } from '@models/tag.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { FindInDocumentService } from '@services/core/find-in-document.service';
import { InsertImageService } from '@services/core/insert-image.service';
import { InsertLinkService } from '@services/core/insert-link.service';
import { LoggerService } from '@services/core/logger.service';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { ViewportService } from '@services/core/viewport.service';
import {
  AutoReviewApiService,
  type AutoReviewClickEvent,
} from '@services/lint/auto-review.service';
import { UnreadableDocumentError } from '@services/local/document-persistence';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { CommentService } from '@services/project/comment.service';
import { ConversationService } from '@services/project/conversation.service';
import { DocumentService } from '@services/project/document.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ZenModeService } from '@services/project/zen-mode.service';
import { RelationshipService } from '@services/relationship';
import { DocStatsService } from '@services/sync/doc-stats.service';
import { UnsentEditsService } from '@services/sync/unsent-edits.service';
import { TagService } from '@services/tag/tag.service';
import { besideLine } from '@utils/beside-line';
import { focusAt } from '@utils/focus-at';
import { openFormDialog } from '@utils/form-dialog';
import { replaceTrimmedText } from '@utils/replace-text';
import { countDocumentWords } from '@utils/word-count';
import type { MarkType, ResolvedPos } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { firstValueFrom, type Subscription } from 'rxjs';

import { AutoReviewPanelComponent } from '../auto-review-panel/auto-review-panel.component';
import { AutoReviewPopoverService } from '../auto-review-panel/auto-review-popover.service';
import {
  addLine,
  castOf,
  deleteSpeech,
  focusSpeechEnd,
  isSpeech,
  setConversationMode,
  setSpeaker,
  type Speaker,
  speakerKey,
  speakerOf,
  speechToDescription,
  toggleExtension,
} from '../conversation';
import { ConversationBarComponent } from '../conversation/conversation-bar/conversation-bar.component';
import {
  type SpeakerPickerAction,
  SpeakerPickerComponent,
} from '../conversation/speaker-picker/speaker-picker.component';
import { EditorFloatingMenuComponent } from '../editor-floating-menu';
import { EditorToolbarComponent } from '../editor-toolbar';
import {
  cancelElementRef,
  deleteElementRef,
  type ElementRefAction,
  type ElementRefContextData,
  ElementRefContextMenuComponent,
  ElementRefPopupComponent,
  ElementRefService,
  ElementRefTooltipComponent,
  type ElementRefTooltipData,
  type ElementSearchResult,
  extendedSchema,
  hasElementRef,
  insertElementRef,
  removeElementRefTrigger,
  resumeAfterElementRef,
  updateElementRefText,
} from '../element-ref';
import { FindInDocumentComponent } from '../find-in-document';
import { createMediaUrl } from '../image-paste';
import { UnreadableNoticeComponent } from '../unreadable-notice/unreadable-notice.component';
import { setWritingModes } from '../writing-modes';
import { ZenStatusOverlayComponent } from '../zen-status-overlay/zen-status-overlay.component';

/** Largest size of a suggestion's window; the stylesheet knows the width too. */
const SUGGESTION_SIZE = { width: 320, height: 300 };
/** Between that window and the place that was pressed. */
const SUGGESTION_GAP = 12;

@Component({
  selector: 'app-document-element-editor',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    NgxEditorModule,
    MatSelectModule,
    MatOptionModule,
    DragDropModule,
    AutoReviewPanelComponent,
    DismissableDirective,
    ElementRefPopupComponent,
    ElementRefContextMenuComponent,
    ElementRefTooltipComponent,
    EditorToolbarComponent,
    EditorFloatingMenuComponent,
    FindInDocumentComponent,
    LongPressMenuDirective,
    CommentPopoverComponent,
    CommentPanelComponent,
    ConversationBarComponent,
    SpeakerPickerComponent,
    TranslocoModule,
    UnreadableNoticeComponent,
    ZenStatusOverlayComponent,
  ],
  // The user's editor appearance (font, size, spacing, column width), as CSS
  // custom properties the stylesheets below read.
  host: {
    '[style]': 'appearanceStyles()',
    '[class.embedded]': 'embedded()',
  },
  templateUrl: './document-element-editor.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: [
    './document-element-editor.component.scss',
    './document-element-editor-appearance.scss',
    './document-element-editor-tables.scss',
    './document-element-editor-conversation.scss',
    './document-element-editor-read-only.scss',
    './document-element-editor-embedded.scss',
  ],
})
export class DocumentElementEditorComponent
  implements OnInit, OnChanges, OnDestroy, AfterViewChecked
{
  private readonly documentService = inject(DocumentService);
  protected projectState = inject(ProjectStateService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly settingsService = inject(SettingsService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly insertImageService = inject(InsertImageService);
  private readonly insertLinkService = inject(InsertLinkService);
  protected elementRefService = inject(ElementRefService);
  protected findService = inject(FindInDocumentService);
  private readonly tagService = inject(TagService);
  protected commentService = inject(CommentService);
  private readonly conversationService = inject(ConversationService);
  private readonly logger = inject(LoggerService);
  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;

  private _documentId = 'invalid';
  private readonly documentIdSignal = signal<string>(this._documentId);
  @Input() set documentId(id: string) {
    this._documentId = id;
    this.documentIdSignal.set(id);
    this.docStatsTooltip.set('');
  }
  get documentId(): string {
    return this._documentId;
  }
  private readonly zenModeSignal = signal(false);
  /** This instance is the one in the zen-mode overlay. */
  @Input() set zenMode(value: boolean) {
    this.zenModeSignal.set(value);
  }
  get zenMode(): boolean {
    return this.zenModeSignal();
  }
  @Input() tabsDisabled = false;
  /**
   * The editor is one part of another page: it fills its container, and what
   * belongs to the whole element (tags, snapshots, zen mode, AI review) is
   * left to that page.
   */
  readonly embedded = input(false);

  /** Context menu data for element references */
  contextMenuData = signal<ElementRefContextData | null>(null);

  /** Tooltip data for element references */
  tooltipData = signal<ElementRefTooltipData | null>(null);

  /** Comment popover state */
  commentPopoverAttrs = signal<CommentMarkAttrs | null>(null);
  commentPopoverPosition = signal<{ x: number; y: number }>({ x: 0, y: 0 });

  /** Comment panel state */
  commentPanelOpen = signal(false);
  commentMarks = signal<CommentMarkAttrs[]>([]);
  commentPositions = signal<Record<string, number>>({});

  editor!: Editor;
  toolbar: Toolbar = [
    ['bold', 'italic'],
    ['underline', 'strike'],
    [{ heading: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] }],
    ['align_left', 'align_center', 'align_right', 'align_justify'],
    ['horizontal_rule', 'format_clear'],
    ['undo', 'redo'],
  ];
  floatToolbar: Toolbar = [['bold', 'italic']];
  colorPresets = [
    '#000000',
    '#434343',
    '#666666',
    '#999999',
    '#b7b7b7',
    '#cccccc',
    '#d9d9d9',
    '#efefef',
    '#f3f3f3',
    '#ffffff',
    '#980000',
    '#ff0000',
    '#ff9900',
    '#ffff00',
    '#00ff00',
    '#00ffff',
    '#4a86e8',
    '#0000ff',
    '#9900ff',
    '#ff00ff',
  ];
  private idFormatted = false;
  private collaborationSetup = false;
  private destroyed = false; // Track if component is destroyed to prevent stale async operations
  private editorScrollCleanup: (() => void) | null = null;
  private editorUpdateSub: Subscription | null = null;
  private commentRefreshFrame: number | null = null;

  /** Auto-Review panel state */
  autoReviewPanelOpen = signal(false);
  autoReviewSuggestionPositions = signal<Record<string, number>>({});
  private readonly autoReviewApi = inject(AutoReviewApiService);
  private readonly systemConfig = inject(SystemConfigService);

  /** Auto-Review popover (click on highlighted text in editor body) */
  protected readonly autoReviewPopover = inject(AutoReviewPopoverService);
  autoReviewPopoverAttrs = signal<AutoReviewMarkAttrs | null>(null);
  autoReviewPopoverPosition = signal<{ x: number; y: number }>({ x: 0, y: 0 });
  /** At the words that were pressed, always inside what can be seen. */
  protected readonly autoReviewPlacement = computed(() => {
    const { x, y } = this.autoReviewPopoverPosition();
    return besideLine(
      { left: x, top: y, bottom: y },
      SUGGESTION_SIZE,
      this.viewport.visibleArea(),
      SUGGESTION_GAP
    );
  });

  /**
   * True once the editor has the document's text and plugins (including
   * conversations). Until then it is not shown: it is empty, and what somebody
   * typed into it would be gone when the text arrives.
   */
  protected readonly editorReady = signal(false);
  /** This browser can't read its copy, and there is no other to be had. */
  protected readonly isUnreadable = signal(false);
  /** Bumped on every editor update so the conversation bar re-reads state. */
  readonly editorVersion = signal(0);
  /** Conversation shown as a screenplay page rather than bubbles. */
  readonly scriptView = signal(false);
  /** Open speaker picker, if any. */
  readonly speakerPicker = signal<SpeakerPickerState | null>(null);

  readonly syncState = computed(() => {
    return this.documentService.getSyncStatusSignal(this.documentIdSignal())();
  });

  private readonly docStatsService = inject(DocStatsService);
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly unsentEdits = inject(UnsentEditsService);
  private readonly transloco = inject(TranslocoService);
  private readonly zenModeService = inject(ZenModeService);
  private readonly environmentInjector = inject(EnvironmentInjector);
  private readonly viewport = inject(ViewportService);
  readonly docStatsTooltip = signal('');

  /**
   * Zen mode's editor lies over the one in the tab. What the app has only once
   * (shortcuts, the @ list, the find bar) belongs to the one in front.
   */
  protected readonly isInFront = computed(
    () => this.zenModeSignal() || !this.zenModeService.editorOpen()
  );

  onDocSyncHover(): void {
    if (this.storageContext.isLocalMode() || this.embedded()) return;
    const docId = this.documentIdSignal();
    if (!docId || docId === 'invalid') return;
    void this.docStatsService.fetchStats(docId).then(stats => {
      // Only apply the result if the active document hasn't changed while the
      // async fetch was in flight, so the tooltip never shows another doc's data.
      if (docId === this.documentIdSignal()) {
        this.docStatsTooltip.set(this.docStatsService.formatStats(stats));
      }
    });
  }

  /** The user may only read this by now, and the server lacks their edits. */
  private readonly isRefused = computed(() =>
    this.unsentEdits.isRefused(this.documentIdSignal())
  );

  /** What the dot shows: as if there was no connection for refused edits. */
  protected readonly dotState = computed(() =>
    this.isRefused() ? DocumentSyncState.Unavailable : this.syncState()
  );

  readonly syncTooltip = computed(() => {
    void this.transloco.activeLang();
    if (this.isRefused()) {
      return this.transloco.translate('editor.document.syncRefused');
    }
    const stats = this.docStatsTooltip();
    let base: string;
    switch (this.syncState()) {
      case DocumentSyncState.Synced:
        base = this.transloco.translate('editor.document.syncSynced');
        break;
      case DocumentSyncState.Syncing:
        base = this.transloco.translate('editor.document.syncSyncing');
        break;
      case DocumentSyncState.Local:
        base = this.transloco.translate(
          this.documentStorage.isNotSaving()
            ? 'app.notSaved.status'
            : 'editor.document.syncLocal'
        );
        break;
      default:
        base = this.transloco.translate('editor.document.syncUnavailable');
    }
    return stats ? `${base}\n${stats}` : base;
  });

  readonly wordCount = computed(() => {
    return this.documentService.getWordCountSignal(this.documentIdSignal())();
  });

  /** The document's word count when this zen-mode editor became ready. */
  private readonly zenStartWords = signal<number | null>(null);

  /** Words added (negative: removed) since zen mode was entered. */
  readonly zenSessionWords = computed(() => {
    const start = this.zenStartWords();
    return start === null ? 0 : this.wordCount() - start;
  });

  /** CSS custom properties for the user's editor appearance. */
  readonly appearanceStyles = computed(() =>
    editorAppearanceStyles(this.settingsService.editorAppearance())
  );

  /** Word count formatted with locale separators (e.g. 1,234) */
  readonly wordCountFormatted = computed(() =>
    this.wordCount().toLocaleString()
  );

  /**
   * Estimated reading time at 200 words per minute.
   * Returns an empty string when the document has no words.
   */
  readonly readingTime = computed(() => {
    const wc = this.wordCount();
    if (wc === 0) return '';
    const minutes = Math.max(1, Math.ceil(wc / 200));
    void this.transloco.activeLang();
    return this.transloco.translate('editor.document.readingTime', { minutes });
  });

  /** Resolved tags assigned to the current element */
  readonly elementTags = computed((): ResolvedTag[] => {
    const id = this.bareElementId();
    return id ? this.tagService.getResolvedTagsForElement(id) : [];
  });

  /** Comma-separated names of the assigned tags, for the tag button's label */
  readonly elementTagNames = computed(() =>
    this.elementTags()
      .map(tag => tag.definition.name)
      .join(', ')
  );

  /**
   * Bare element id (last segment of `username:slug:elementId`), also for a
   * prose tab of the element.
   * Used for lookups against `projectState.elements()` which key by element id.
   */
  readonly bareElementId = computed(() => {
    const docId = this.documentIdSignal();
    if (!docId || docId === 'invalid') return '';
    const parts = parseProseAddress(docId).documentId.split(':');
    return parts.at(-1) ?? '';
  });

  /**
   * Id relationships start from. A prose tab's belong to its worldbuilding
   * element, which lists relationships by its bare id.
   */
  private relationshipSourceId(): string {
    return parseProseAddress(this.documentId).tabKey === null
      ? this.documentId
      : this.bareElementId();
  }

  /** Whether the current document is written as a conversation. */
  readonly isConversationDoc = computed(() => {
    const id = this.bareElementId();
    if (!id) return false;
    const element = this.projectState.elements().find(e => e.id === id);
    return isConversation(element?.metadata);
  });

  /** Element name for the current document */
  readonly elementName = computed(() => {
    const id = this.bareElementId();
    if (!id) return 'Untitled';
    const elements = this.projectState.elements();
    const element = elements.find(e => e.id === id);
    return element?.name ?? 'Untitled';
  });

  constructor() {
    // Switch the editor into (or out of) conversation mode as the document's
    // format is known or changes.
    effect(() => {
      const conversation = this.isConversationDoc();
      if (this.editorReady() && this.editor?.view) {
        setConversationMode(this.editor.view, conversation);
      }
    });

    // Typewriter scrolling and focus mode are zen-mode writing aids: only the
    // zen editor turns them on, as the user's settings say.
    effect(() => {
      const zen = this.zenModeSignal();
      const modes = {
        focus: zen && this.settingsService.zenFocusMode(),
        typewriter: zen && this.settingsService.zenTypewriterScrolling(),
      };
      if (this.editorReady() && this.editor?.view) {
        setWritingModes(this.editor.view, modes);
      }
    });

    // The zen editor counts the session's words from the document as it was
    // when the editor became ready.
    effect(() => {
      if (!this.zenModeSignal() || !this.editorReady()) return;
      const doc = this.editor?.view?.state.doc;
      if (doc && untracked(this.zenStartWords) === null) {
        this.zenStartWords.set(countDocumentWords(doc));
      }
    });

    // An avatar was clicked in a speech: offer a different speaker.
    effect(() => {
      const event = this.conversationService.speakerClick();
      if (!event || !this.isInFront()) return;
      this.conversationService.speakerClick.set(null);
      const node = this.editor?.view?.state.doc.nodeAt(event.pos);
      if (!isSpeech(node)) return;
      this.speakerPicker.set({
        mode: 'change',
        anchor: event.rect,
        pos: event.pos,
        current: event.speaker,
        extension: (node.attrs as SpeechNodeAttrs).extension,
        cast: castOf(this.editor.view.state.doc),
      });
    });

    effect(() => {
      const isLoading = this.projectState.isLoading();
      if (!isLoading && !this.idFormatted) {
        this.ensureProperDocumentId();
        // ngAfterViewChecked will handle setupCollaboration once editor.view is ready
      }
    });

    // Watch for canWrite changes and update editor editable state
    // This handles the case where access info is loaded after initial render
    effect(() => {
      // Read canWrite to establish reactive dependency - changes trigger this effect
      const _canWrite = this.projectState.canWrite();
      // Only update if editor is initialized and collaboration is set up
      if (this.editor?.view && this.collaborationSetup) {
        this.updateEditableState();
      }
    });

    // Watch for element ref click events from the service
    effect(() => {
      const clickEvent = this.elementRefService.clickEvent();
      if (clickEvent && this.isInFront()) {
        // Get the element for display
        const element = this.elementRefService.getElementById(
          clickEvent.elementId
        );
        const originalName =
          element?.name ?? clickEvent.originalName ?? clickEvent.displayText;

        // Set context menu data
        this.contextMenuData.set({
          elementId: clickEvent.elementId,
          elementType: clickEvent.elementType,
          displayText: clickEvent.displayText,
          originalName,
          position: {
            x: clickEvent.mouseEvent.clientX,
            y: clickEvent.mouseEvent.clientY,
          },
          nodePos: clickEvent.nodePos,
        });

        // Clear the event from the service
        this.elementRefService.clearClickEvent();
      }
    });

    // Watch for tooltip data from the service
    effect(() => {
      const data = this.elementRefService.tooltipData();
      this.tooltipData.set(this.isInFront() ? data : null);
    });

    // The keyboard shortcuts for a picture, a link (Mod-K) and a comment
    // (Ctrl+Alt+M)
    this.onShortcut(this.insertImageService.triggerCount, () =>
      this.openInsertImageDialog()
    );
    this.onShortcut(this.insertLinkService.triggerCount, () =>
      this.openInsertLinkDialog()
    );
    this.onShortcut(this.commentService.addCommentTrigger, () =>
      this.addComment()
    );

    // The find bar searches the editor in front, and new comments belong to
    // its document
    effect(onCleanup => {
      if (!this.editorReady() || !this.isInFront()) return;
      const { editor, documentId } = this;
      untracked(() => this.findService.setEditor(editor));
      this.commentService.setActiveDocumentId(documentId);
      onCleanup(() => this.giveWay(editor));
    });

    // Watch for comment click events from the plugin
    effect(() => {
      const event = this.commentService.commentClickEvent();
      if (event && this.isInFront()) {
        // A public link that hides comments doesn't open them either
        if (this.projectState.showComments()) {
          this.commentPopoverAttrs.set(event.attrs);
          this.commentPopoverPosition.set(event.coords);
        }
        this.commentService.commentClickEvent.set(null);
      }
    });

    // When a review finishes (reviewing goes false), tick the doc version so
    // the panel re-scans marks. Use a 500ms delay so Yjs sync has time to
    // apply the mark updates from the server before we scan the doc.
    effect(onCleanup => {
      const isReviewing = this.autoReviewApi.reviewing();
      if (!isReviewing && this.autoReviewPanelOpen()) {
        const timeoutId = setTimeout(() => {
          this.autoReviewApi.tickDocVersion();
          this.refreshAutoReviewPanel();
        }, 500);
        // Cancel the pending refresh if the signal changes again or the
        // effect is torn down, keeping the refresh single-shot.
        onCleanup(() => clearTimeout(timeoutId));
      }
    });

    // "No AI" takes an open panel away, whose button would still send the text
    effect(() => {
      if (this.systemConfig.isAiAutoReviewEnabled()) return;
      untracked(() => {
        if (this.autoReviewPanelOpen()) this.toggleAutoReviewPanel();
      });
    });

    // Watch for auto-review click events from the ProseMirror plugin
    effect(() => {
      const event: AutoReviewClickEvent | null =
        this.autoReviewApi.clickEvent();
      if (event && this.isInFront()) {
        this.autoReviewApi.clickEvent.set(null);
        // A suggestion is only for someone who can accept it into the text.
        if (!untracked(() => this.projectState.canWrite())) return;
        this.autoReviewPopoverAttrs.set(
          this.autoReviewPopover.describe(this.editor.view, event.attrs)
        );
        this.autoReviewPopoverPosition.set(event.coords);
      }
    });
  }

  /** Answer a shortcut of the text, which counts how often it was pressed. */
  private onShortcut(
    presses: Signal<number>,
    answer: () => Promise<void>
  ): void {
    let answered = untracked(presses);
    effect(() => {
      const count = presses();
      if (count === answered) return;
      answered = count;
      // Untracked: a change to what the answer reads is not another press
      untracked(() => {
        if (this.isInFront() && this.editor?.view && this.collaborationSetup) {
          void answer();
        }
      });
    });
  }

  ngOnInit(): void {
    this.logger.debug(
      'DocumentEditor',
      'ngOnInit - documentId:',
      this.documentId
    );
    this.ensureProperDocumentId();

    // Only create editor if we have a valid documentId
    // Otherwise, ngOnChanges will create it when documentId is set by routing
    if (this.documentId && this.documentId !== 'invalid') {
      this.logger.debug(
        'DocumentEditor',
        'ngOnInit - creating editor for',
        this.documentId
      );
      this.editor = this.createEditor();
    } else {
      this.logger.debug(
        'DocumentEditor',
        'ngOnInit - waiting for valid documentId from routing'
      );
    }
  }

  ngAfterViewChecked(): void {
    // This runs after every view check, but we use collaborationSetup flag to only setup once
    // This catches both initial load and when ngx-editor is recreated for another document
    if (
      this.documentId &&
      this.documentId !== 'invalid' &&
      !this.collaborationSetup &&
      this.editor.view // Ensure the view is actually initialized
    ) {
      // Validate documentId format before proceeding
      const parts = this.documentId.split(':');
      if (parts.length !== 3 || parts.some(part => !part.trim())) {
        console.error(
          `[DocumentEditor] Invalid documentId format: "${this.documentId}"`
        );
        return;
      }

      this.logger.debug(
        'DocumentEditor',
        'ngAfterViewChecked - calling setupCollaboration:',
        this.documentId
      );

      // CRITICAL: Set flag IMMEDIATELY to prevent multiple calls
      this.collaborationSetup = true;

      // Use requestAnimationFrame to ensure the view is fully rendered before setup
      requestAnimationFrame(() => {
        // Check if component was destroyed or editor changed while waiting
        if (this.destroyed || !this.editor?.view?.dom) {
          this.logger.debug(
            'DocumentEditor',
            'Skipping setupCollaboration - component destroyed or editor invalid'
          );
          this.collaborationSetup = false;
          return;
        }

        // A document switch replaces the editor while setup may still be
        // running; a completion for the previous editor must not mark the
        // new one as ready.
        const editor = this.editor;
        const documentId = this.documentId;
        this.documentService
          .setupCollaboration(editor, documentId)
          .then(() => {
            // Check again after async operation
            if (
              this.destroyed ||
              this.editor !== editor ||
              this.documentId !== documentId ||
              !this.editor?.view?.dom
            ) {
              return;
            }
            this.logger.debug(
              'DocumentEditor',
              `setupCollaboration complete, editor doc size: ${this.editor.view.state.doc.nodeSize}`
            );

            // Plugins are in place: conversation mode can now be applied.
            this.editorReady.set(true);

            // Set read-only mode for viewers who can't write
            this.updateEditableState();

            // Subscribe to editor updates so the auto-review panel re-scans
            // marks when the Yjs doc changes (e.g. server inserts review marks).
            this.editorUpdateSub = this.editor.update.subscribe(() => {
              if (this.isConversationDoc()) {
                this.editorVersion.update(v => v + 1);
              }
              this.autoReviewApi.tickDocVersion();
              if (this.autoReviewPanelOpen()) {
                this.refreshAutoReviewPanel();
              }
              this.scheduleCommentRefresh();
            });
            // A panel opened before that has missed the text arriving
            this.refreshCommentPanel();
            this.refreshAutoReviewPanel();
            if (this.commentPanelOpen() || this.autoReviewPanelOpen()) {
              this.setupEditorScrollListener();
            }
            if (this.zenMode) this.takeOverFromTab();
          })
          .catch((error: unknown) => {
            console.error(
              `[DocumentEditor] Failed to setup collaboration for ${documentId}:`,
              error
            );
            // A newer document's setup has taken over
            if (this.editor !== editor) return;
            if (error instanceof UnreadableDocumentError) {
              this.isUnreadable.set(true);
              return;
            }
            // Reset flag on error to allow retry
            this.collaborationSetup = false;
          });
      });
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['documentId'] && !changes['documentId'].firstChange) {
      const prevDocId = changes['documentId'].previousValue as string;
      const newDocId = changes['documentId'].currentValue as string;

      // CRITICAL: Destroy editor FIRST before disconnecting
      // This prevents Yjs awareness cleanup from trying to update a live editor
      if (prevDocId && prevDocId !== 'invalid') {
        this.logger.debug(
          'DocumentEditor',
          'ngOnChanges - destroying old editor'
        );
        this.teardownEditorScrollListener();
        this.giveWay(this.editor);
        this.editor.destroy();
        this.documentService.disconnect(prevDocId, this.editor);
      }

      this.editorReady.set(false);
      this.isUnreadable.set(false);
      // A new document starts a new zen session count, with nothing open.
      this.zenStartWords.set(null);
      this.speakerPicker.set(null);
      this.contextMenuData.set(null);
      this.closeCommentPopover();
      this.closeAutoReviewPopover();

      // Only setup new connection if we have a valid new documentId
      if (newDocId && newDocId !== 'invalid' && !newDocId.endsWith(':')) {
        this.idFormatted = false;
        this.collaborationSetup = false; // Reset collaboration flag

        // Recreate editor instance for the new document
        this.logger.debug(
          'DocumentEditor',
          'ngOnChanges - creating new editor for tab'
        );
        this.editor = this.createEditor();

        this.ensureProperDocumentId();

        // DO NOT call setupCollaboration here!
        // The template builds a new ngx-editor for the new editor, and
        // ngAfterViewChecked will call setupCollaboration when the view is
        // actually ready.
      }
    }
  }

  /**
   * Create the ngx-editor instance. Its Markdown input rules (headings, quotes,
   * lists, bold/italic, smart quotes) are opt-in via Settings → General, since
   * prose commonly starts a line with "#" or "-". Its own links for pasted
   * text are off: it takes every word with a dot for an address ("9 p.m.") and
   * replaces the addresses of real links. createClipboardPlugin makes them, and
   * createOpenLinkPlugin opens them. So is its history, which doesn't get over
   * a co-author's changes: createHistoryPlugin keeps one.
   */
  private createEditor(): Editor {
    return new Editor({
      history: false,
      inputRules: this.settingsService.markdownShortcuts(),
      schema: extendedSchema,
      features: { linkOnPaste: false, resizeImage: true },
    });
  }

  ngOnDestroy(): void {
    // Mark as destroyed to prevent stale async operations
    this.destroyed = true;

    // Clean up scroll listener
    this.teardownEditorScrollListener();

    // Clean up editor update subscription
    if (this.commentRefreshFrame !== null) {
      cancelAnimationFrame(this.commentRefreshFrame);
    }
    this.editorUpdateSub?.unsubscribe();
    this.editorUpdateSub = null;

    if (!this.editor) return;

    this.giveWay(this.editor);
    if (this.zenMode) this.handBackToTab();

    // Destroy editor FIRST before disconnecting
    // This prevents awareness cleanup from trying to update a destroyed editor
    this.editor.destroy();

    // Now disconnect from Yjs - this will trigger awareness cleanup
    // but the editor is already destroyed so it won't crash
    if (this.documentId !== 'invalid' && this.documentId) {
      this.documentService.disconnect(this.documentId, this.editor);
    }
  }

  /** Leave what the app has only once to the editor that comes in front. */
  private giveWay(editor: Editor): void {
    this.findService.releaseEditor(editor);
    this.elementRefService.closePopup();
    this.autoReviewPopover.withdrawUndo(editor.view);
  }

  /** Zen mode is for writing: go on right away, where the cursor was. */
  private takeOverFromTab(): void {
    this.zenModeService.editorOpen.set(true);
    if (!this.projectState.canWrite()) return;
    const { view } = this.editor;
    const tab = this.documentService.otherEditor(this.documentId, this.editor);
    const { selection } = (tab?.view ?? view).state;
    // Only a text that is shown can take the focus
    afterNextRender(
      () => {
        if (!view.isDestroyed) focusAt(view, selection);
      },
      { injector: this.environmentInjector }
    );
  }

  /** Zen mode closes: go on in the tab, where the cursor was here. */
  private handBackToTab(): void {
    this.zenModeService.editorOpen.set(false);
    const tab = this.documentService.otherEditor(this.documentId, this.editor);
    if (!tab || !this.editorReady() || !this.projectState.canWrite()) return;
    const { selection } = this.editor.view.state;
    // The page behind zen mode can take the focus once it is shown again
    afterNextRender(
      () => {
        if (!tab.view.isDestroyed) focusAt(tab.view, selection);
      },
      { injector: this.environmentInjector }
    );
  }

  /** "Someone new" in the conversation bar: pick a speaker for a new line. */
  openAddSpeaker(anchor: DOMRect): void {
    const view = this.editor?.view;
    if (!view) return;
    this.speakerPicker.set({
      mode: 'add',
      anchor,
      cast: castOf(view.state.doc),
    });
  }

  closeSpeakerPicker(): void {
    this.speakerPicker.set(null);
    this.editor?.view?.focus();
  }

  /** A speaker was chosen: add their line, or give the line to them. */
  onSpeakerPicked(speaker: Speaker): void {
    const picker = this.speakerPicker();
    const view = this.editor?.view;
    if (!picker || !view) return;
    if (picker.mode === 'add') {
      addLine(speaker)(view.state, view.dispatch);
    } else if (this.pickerLineStillThere(picker)) {
      setSpeaker(picker.pos, speaker)(view.state, view.dispatch);
      // Leave the cursor in the line that was just changed.
      focusSpeechEnd(picker.pos)(view.state, view.dispatch);
    }
    this.closeSpeakerPicker();
  }

  /** A line action from the speaker picker (change mode only). */
  onSpeakerAction(action: SpeakerPickerAction): void {
    const picker = this.speakerPicker();
    const view = this.editor?.view;
    if (picker?.mode !== 'change' || !view) return;
    if (!this.pickerLineStillThere(picker)) {
      this.closeSpeakerPicker();
      return;
    }
    const command = {
      offscreen: toggleExtension(picker.pos, 'os'),
      voiceover: toggleExtension(picker.pos, 'vo'),
      description: speechToDescription(picker.pos),
      delete: deleteSpeech(picker.pos),
    }[action];
    command(view.state, view.dispatch);
    this.closeSpeakerPicker();
  }

  /**
   * Whether the line a "change" picker was opened for is still at its
   * position. A collaborator's edit while the picker is open can move it,
   * and acting on whatever is there now would change someone else's line.
   */
  private pickerLineStillThere(
    picker: Extract<SpeakerPickerState, { mode: 'change' }>
  ): boolean {
    const doc = this.editor?.view?.state.doc;
    if (!doc || picker.pos < 0 || picker.pos >= doc.content.size) return false;
    const node = doc.nodeAt(picker.pos);
    return (
      isSpeech(node) &&
      speakerKey(speakerOf(node)) === speakerKey(picker.current)
    );
  }

  /**
   * Ensures the document ID has the proper format (username:project:docId)
   */
  private ensureProperDocumentId(): boolean {
    if (this.idFormatted) return true;
    if (
      this.documentId.includes(':') &&
      this.documentId.split(':').length === 3
    ) {
      this.idFormatted = true;
      return true;
    }
    const project = this.projectState.project();
    if (project) {
      const formattedId = `${project.username}:${project.slug}:${this.documentId}`;
      this.documentId = formattedId;
      this.idFormatted = true;
      return true;
    } else {
      return false;
    }
  }

  /**
   * Handle selection of an element from the popup
   * @param result The search result representing the selected element
   */
  onElementSelected(result: ElementSearchResult): void {
    if (!this.editor?.view) return;

    const attrs = this.elementRefService.createNodeAttrs({
      id: result.element.id,
      name: result.element.name,
      type: result.element.type,
    });

    insertElementRef(this.editor.view, attrs);
    this.elementRefService.closePopup();

    // Create a relationship in the centralized store
    // The source is the current document, the target is the referenced element
    this.relationshipService.addRelationship(
      this.relationshipSourceId(),
      result.element.id,
      'referenced-in',
      {
        displayText: result.element.name,
        documentContext: {
          documentId: this.documentId,
        },
      }
    );
  }

  /** The @ popup was dismissed: carry on typing where the `@` is. */
  onElementRefPopupClosed(): void {
    if (this.editor?.view) cancelElementRef(this.editor.view);
    this.elementRefService.closePopup();
  }

  /** Backspace in the empty @ popup takes the `@` away with it. */
  onElementRefTriggerRemoved(): void {
    if (this.editor?.view) removeElementRefTrigger(this.editor.view);
    this.elementRefService.closePopup();
  }

  /**
   * Handle actions from the element reference context menu
   * @param action The action object with type and data
   */
  onContextMenuAction(action: ElementRefAction): void {
    switch (action.type) {
      case 'close':
        this.contextMenuData.set(null);
        if (action.backToText && this.editor?.view) {
          resumeAfterElementRef(this.editor.view);
        }
        break;

      case 'navigate': {
        const element = this.elementRefService.getElementById(action.elementId);
        if (element) {
          this.elementNavigation.openElement(element);
        }
        this.contextMenuData.set(null);
        break;
      }

      case 'edit-text': {
        // Update the element reference display text
        if (this.editor?.view && this.projectState.canWrite()) {
          updateElementRefText(
            this.editor.view,
            action.nodePos,
            action.newText
          );
        }
        this.contextMenuData.set(null);
        break;
      }

      case 'delete': {
        if (!this.projectState.canWrite()) {
          this.contextMenuData.set(null);
          break;
        }
        // Delete the element reference from the document
        if (this.editor?.view) {
          deleteElementRef(this.editor.view, action.nodePos);
        }
        // The backlink stays while the document still mentions the element
        const state = this.editor?.view?.state;
        if (!state || !hasElementRef(state, action.elementId)) {
          this.relationshipService.removeRelationshipsFromDocument(
            this.documentId,
            action.elementId
          );
        }
        this.contextMenuData.set(null);
        break;
      }
    }
  }

  /**
   * Updates the editor's editable state based on user permissions.
   * Viewers cannot edit, so set editable to false for them.
   * When access info loads and user can write, set editable to true.
   */
  private updateEditableState(): void {
    const canWrite = this.projectState.canWrite();
    this.logger.debug(
      'DocumentEditor',
      'updateEditableState - canWrite:',
      canWrite
    );

    if (this.editor?.view) {
      // Dispatch UPDATE_EDITABLE meta to set editor editable state
      const { dispatch, state } = this.editor.view;
      const tr = state.tr.setMeta('UPDATE_EDITABLE', canWrite);
      dispatch(tr);
      this.findService.refreshEditable();
      this.logger.debug(
        'DocumentEditor',
        `Editor set to ${canWrite ? 'editable' : 'read-only'} mode`
      );
    }
  }

  /**
   * Open the tag editor dialog for this document
   */
  openTagsDialog(): void {
    const data: TagEditorDialogData = {
      elementId: this.bareElementId(),
      elementName: this.elementName(),
    };

    void this.dialogGateway.openTagEditorDialog(data);
  }

  /**
   * Open the snapshots dialog for this document
   */
  enterZenMode(): void {
    this.zenModeService.requestToggle();
  }

  openSnapshotsDialog(): void {
    const data: SnapshotsDialogData = {
      documentId: this.documentId,
      currentWordCount: this.wordCount(),
    };

    void this.dialogGateway.openSnapshotsDialog(data);
  }

  /**
   * Open the insert image dialog and insert the selected image into the document
   */
  async openInsertImageDialog(): Promise<void> {
    if (!this.editor?.view) return;

    const project = this.projectState.project();
    if (!project) return;

    const result = await this.dialogGateway.openInsertImageDialog({
      username: project.username,
      slug: project.slug,
    });

    if (result?.mediaId && result?.imageBlob) {
      // Save the image to local storage, unless it came from there
      const projectKey = `${project.username}/${project.slug}`;
      const isStored =
        result.reused ||
        (await this.insertImageService.store(
          projectKey,
          result.mediaId,
          result.imageBlob,
          result.filename
        ));
      if (!isStored) return;

      // At the cursor, which moves along with what others write meanwhile
      const imageNode = this.editor.view.state.schema.nodes['image'].create({
        src: createMediaUrl(result.mediaId),
      });
      const { state } = this.editor.view;
      const tr = state.tr.insert(state.selection.from, imageNode);
      this.editor.view.dispatch(tr);
      this.editor.view.focus();
    }
  }

  /**
   * Open the insert/edit link dialog and apply or remove the link mark.
   * Triggered by the toolbar button, floating menu, or Mod-K keyboard shortcut.
   *
   * Two modes:
   *  - Text selected: wraps selection with the link mark (URL-only dialog).
   *  - No selection: shows text+URL fields. Inserts a new linked text node at
   *    the cursor, or changes the link the cursor is in.
   */
  async openInsertLinkDialog(): Promise<void> {
    const view = this.editor?.view;
    if (!view) return;
    const { state } = view;
    const linkMark = state.schema.marks['link'];
    if (!linkMark) return;
    const { empty } = state.selection;
    const { from, to, href } = this.linkTarget(state, linkMark);
    const text = from === to ? '' : this.buildSelectedText(state, from, to);
    const result = await this.dialogGateway.openInsertLinkDialog({
      existingHref: href || undefined,
      selectedText: empty ? undefined : text || undefined,
      linkText: empty ? text || undefined : undefined,
    });
    if (!result || this.destroyed || this.editor?.view !== view) return;
    // Somebody else may have written meanwhile: the selection has moved along
    const now = this.linkTarget(view.state, linkMark);
    if (empty && now.href !== href) {
      // The link is gone, so there is only the place in the text
      now.from = now.to = view.state.selection.from;
    }
    this.applyLinkResult(view, result, now.from, now.to, empty, linkMark);
  }

  /** The selection, or the whole link the cursor is in, and its address. */
  private linkTarget(
    state: EditorState,
    linkMark: MarkType
  ): { from: number; to: number; href: string } {
    const { from, to, empty, $from } = state.selection;
    if (!empty) {
      return {
        from,
        to,
        href: this.findHrefInSelection(state, linkMark, from, to),
      };
    }
    const link = linkMark.isInSet(state.storedMarks ?? $from.marks());
    if (!link) return { from, to, href: '' };
    const href = link.attrs['href'] as string;
    return { ...this.expandCursorLinkRange(linkMark, $from, href), href };
  }

  private expandCursorLinkRange(
    linkMark: MarkType,
    $from: ResolvedPos,
    existingHref: string
  ): { from: number; to: number } {
    const parentStart = $from.start();
    const parent = $from.parent;
    let startOffset = $from.parentOffset;
    let endOffset = $from.parentOffset;
    const isSameLink = (
      marks: readonly ReturnType<typeof linkMark.isInSet>[]
    ): boolean => {
      const m = linkMark.isInSet(
        marks as Parameters<typeof linkMark.isInSet>[0]
      );
      return !!(m && (m.attrs['href'] as string) === existingHref);
    };
    while (startOffset > 0) {
      const child = parent.childBefore(startOffset);
      if (!child.node || !isSameLink(child.node.marks)) break;
      startOffset = child.offset;
    }
    while (endOffset < parent.content.size) {
      const child = parent.childAfter(endOffset);
      if (!child.node || !isSameLink(child.node.marks)) break;
      endOffset = child.offset + child.node.nodeSize;
    }
    return { from: parentStart + startOffset, to: parentStart + endOffset };
  }

  private findHrefInSelection(
    state: EditorState,
    linkMark: MarkType,
    from: number,
    to: number
  ): string {
    let href = '';
    state.doc.nodesBetween(from, to, node => {
      const link = linkMark.isInSet(node.marks);
      if (link && !href) {
        href = link.attrs['href'] as string;
      }
    });
    return href;
  }

  private buildSelectedText(
    state: EditorState,
    from: number,
    to: number
  ): string {
    let text = '';
    state.doc.slice(from, to).content.forEach(node => {
      text += node.textContent;
    });
    return text;
  }

  private applyLinkResult(
    view: EditorView,
    result: InsertLinkDialogResult,
    from: number,
    to: number,
    empty: boolean,
    linkMark: MarkType
  ): void {
    const target = result.openInNewTab ? '_blank' : undefined;
    const rel = result.openInNewTab ? 'noopener noreferrer' : undefined;
    const currentState = view.state;
    if (result.href === '') {
      view.dispatch(currentState.tr.removeMark(from, to, linkMark));
    } else if (empty && result.linkText) {
      const { tr } = currentState;
      const mark = linkMark.create({ href: result.href, target, rel });
      if (from === to) {
        tr.insert(from, currentState.schema.text(result.linkText, [mark]));
      } else {
        // Editing the link around the cursor: change it in place
        replaceTrimmedText(tr, from, to, result.linkText);
        tr.addMark(from, tr.mapping.map(to), mark);
      }
      view.dispatch(tr);
    } else {
      view.dispatch(
        currentState.tr.addMark(
          from,
          to,
          linkMark.create({ href: result.href, target, rel })
        )
      );
    }
    view.focus();
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Comment operations
  // ─────────────────────────────────────────────────────────────────────────

  async addComment(): Promise<void> {
    if (!this.editor?.view) return;
    // Adding a comment writes a mark into the document
    if (!this.projectState.canWrite()) return;
    const project = this.projectState.project();
    if (!project) return;

    const { view } = this.editor;
    if (view.state.selection.empty) return;

    const { AddCommentDialogComponent } =
      await import('../../dialogs/add-comment-dialog/add-comment-dialog.component');
    const dialogRef = openFormDialog<unknown, AddCommentDialogData, void>(
      this.dialog,
      AddCommentDialogComponent,
      {
        width: '400px',
        autoFocus: 'first-tabbable',
        data: {
          add: (text, cancelled) =>
            this.commentService.addComment(
              view,
              text,
              project.username,
              project.slug,
              cancelled
            ),
        },
      }
    );

    await firstValueFrom(dialogRef.afterClosed());
    if (view.isDestroyed) return;
    view.focus();
    this.refreshCommentPanel();
  }

  onCommentResolved(commentId: string): void {
    if (!this.editor?.view) return;
    // Keep the mark but update its resolved state (visible as faded highlight)
    this.commentService.updateCommentMarkCache(this.editor.view, commentId, {
      resolved: true,
    });
    this.refreshCommentPanel();
  }

  onCommentDeleted(commentId: string): void {
    if (!this.editor?.view) return;
    this.commentService.removeCommentMark(this.editor.view, commentId);
    this.refreshCommentPanel();
  }

  onCommentUpdated(event: {
    commentId: string;
    updates: Partial<CommentMarkAttrs>;
  }): void {
    if (!this.editor?.view) return;
    this.commentService.updateCommentMarkCache(
      this.editor.view,
      event.commentId,
      event.updates
    );
    this.refreshCommentPanel();
    this.refreshCommentPopover(event.commentId);
  }

  onLocalCommentReply(event: { commentId: string; text: string }): void {
    if (!this.editor?.view) return;
    this.commentService.addLocalReply(
      this.editor.view,
      event.commentId,
      event.text
    );
    this.refreshCommentPanel();
    this.refreshCommentPopover(event.commentId);
  }
  onLocalCommentMessageDeleted(event: {
    commentId: string;
    messageId: string;
  }): void {
    if (!this.editor?.view) return;
    this.commentService.deleteLocalMessage(
      this.editor.view,
      event.commentId,
      event.messageId
    );
    this.refreshCommentPanel();
    const stillThere = this.commentService
      .getCommentMarks(this.editor.view)
      .some(a => a.commentId === event.commentId);
    // Deleting the last message removed the comment.
    if (
      !stillThere &&
      this.commentPopoverAttrs()?.commentId === event.commentId
    ) {
      this.closeCommentPopover();
      return;
    }
    this.refreshCommentPopover(event.commentId);
  }

  /** Re-read the open popover's attrs from the mark after it changed. */
  private refreshCommentPopover(commentId: string): void {
    if (this.commentPopoverAttrs()?.commentId !== commentId) return;
    if (!this.editor?.view) return;
    const attrs = this.commentService
      .getCommentMarks(this.editor.view)
      .find(a => a.commentId === commentId);
    if (attrs) this.commentPopoverAttrs.set(attrs);
  }

  closeCommentPopover(): void {
    this.commentPopoverAttrs.set(null);
    this.commentService.activeCommentId.set(null);
  }

  toggleCommentPanel(): void {
    const isOpen = !this.commentPanelOpen();
    this.commentPanelOpen.set(isOpen);
    if (isOpen && this.editor?.view) {
      this.commentMarks.set(
        this.commentService.getCommentMarks(this.editor.view)
      );
      this.computeCommentPositions();
      this.setupEditorScrollListener();
    } else if (!this.autoReviewPanelOpen()) {
      this.teardownEditorScrollListener();
    }
  }

  private refreshCommentPanel(): void {
    if (this.commentPanelOpen() && this.editor?.view) {
      this.commentMarks.set(
        this.commentService.getCommentMarks(this.editor.view)
      );
      this.computeCommentPositions();
    }
  }

  /**
   * After an edit, keep the comments beside their text: move the threads in
   * the panel, and close the popover of a comment that is gone. Once a frame.
   */
  private scheduleCommentRefresh(): void {
    const popoverId = this.commentPopoverAttrs()?.commentId;
    if (!this.commentPanelOpen() && !popoverId) return;
    if (this.commentRefreshFrame !== null) return;
    this.commentRefreshFrame = requestAnimationFrame(() => {
      this.commentRefreshFrame = null;
      const view = this.editor?.view;
      if (!view) return;
      if (this.commentPanelOpen()) this.computeCommentPositions();
      const openId = this.commentPopoverAttrs()?.commentId;
      if (
        openId &&
        !this.commentService
          .getCommentMarks(view)
          .some(a => a.commentId === openId)
      ) {
        this.closeCommentPopover();
      }
    });
  }

  /** Compute Y offsets of each comment mark relative to the editor content top */
  private computeCommentPositions(): void {
    if (!this.editor?.view) return;
    const view = this.editor.view;

    const scrollContainer = view.dom.closest('.NgxEditor__Content') as
      HTMLElement | undefined;
    if (!scrollContainer) return;

    const scrollTop = scrollContainer.scrollTop;
    const containerRect = scrollContainer.getBoundingClientRect();

    const marksWithPos = this.commentService.getCommentMarksWithPositions(view);
    const positions: Record<string, number> = {};

    for (const { attrs, from } of marksWithPos) {
      try {
        const coords = view.coordsAtPos(from);
        // Convert viewport Y to document-relative Y
        positions[attrs.commentId] = coords.top - containerRect.top + scrollTop;
      } catch {
        // Position may be invalid if mark is in a deleted node
      }
    }

    this.commentPositions.set(positions);
  }

  /** Listen to editor scroll to keep comment positions in sync */
  private setupEditorScrollListener(): void {
    if (this.editorScrollCleanup) return;
    const scrollContainer = this.editor?.view?.dom.closest(
      '.NgxEditor__Content'
    ) as HTMLElement | undefined;
    if (!scrollContainer) return;

    const handler = () => {
      this.computeCommentPositions();
      this.computeAutoReviewPositions();
    };
    scrollContainer.addEventListener('scroll', handler, { passive: true });
    this.editorScrollCleanup = () =>
      scrollContainer.removeEventListener('scroll', handler);
  }

  private teardownEditorScrollListener(): void {
    this.editorScrollCleanup?.();
    this.editorScrollCleanup = null;
  }

  /** Highlight comment marks in the editor when hovering a sidebar thread */
  onCommentHover(commentId: string | null): void {
    // Remove previous hover highlights
    document
      .querySelectorAll('.comment-highlight--sidebar-hover')
      .forEach(el => el.classList.remove('comment-highlight--sidebar-hover'));

    // Add highlight to hovered comment's marks
    if (commentId) {
      document
        .querySelectorAll(`[data-comment-id="${CSS.escape(commentId)}"]`)
        .forEach(el => el.classList.add('comment-highlight--sidebar-hover'));
    }
  }

  // ─── Lint Panel ───────────────────────────────────────────────────────

  toggleAutoReviewPanel(): void {
    // An open panel can always be closed, also after AI was turned off
    if (
      !this.autoReviewPanelOpen() &&
      !this.systemConfig.isAiAutoReviewEnabled()
    ) {
      return;
    }
    this.autoReviewPanelOpen.set(!this.autoReviewPanelOpen());
    if (this.autoReviewPanelOpen() && this.editor?.view) {
      this.autoReviewApi.tickDocVersion();
      this.computeAutoReviewPositions();
      this.setupEditorScrollListener();
    } else if (!this.autoReviewPanelOpen() && !this.commentPanelOpen()) {
      this.teardownEditorScrollListener();
    }
  }

  private refreshAutoReviewPanel(): void {
    if (this.autoReviewPanelOpen() && this.editor?.view) {
      this.autoReviewApi.tickDocVersion();
      this.computeAutoReviewPositions();
    }
  }

  /** Compute Y offsets of each lint mark relative to the editor content top */
  private computeAutoReviewPositions(): void {
    if (!this.editor?.view) return;
    const view = this.editor.view;

    const scrollContainer = view.dom.closest('.NgxEditor__Content') as
      HTMLElement | undefined;
    if (!scrollContainer) return;

    const scrollTop = scrollContainer.scrollTop;
    const containerRect = scrollContainer.getBoundingClientRect();

    const lintType = view.state.schema.marks['auto_review'];
    const positions: Record<string, number> = {};
    const seen = new Set<string>();

    if (lintType) {
      view.state.doc.descendants((node, pos) => {
        for (const mark of node.marks) {
          if (
            mark.type === lintType &&
            typeof mark.attrs['id'] === 'string' &&
            !seen.has(mark.attrs['id'])
          ) {
            seen.add(mark.attrs['id']);
            try {
              const coords = view.coordsAtPos(pos);
              positions[mark.attrs['id']] =
                coords.top - containerRect.top + scrollTop;
            } catch {
              // Position may be invalid if mark is in a deleted node
            }
          }
        }
        // Descend into children so we visit inline text nodes where
        // auto_review marks actually live (same fix as scanDocumentMarks).
        return true;
      });
    }

    this.autoReviewSuggestionPositions.set(positions);
  }

  /** Highlight auto-review marks in the editor when hovering a sidebar suggestion */
  onAutoReviewHover(suggestionId: string | null): void {
    document
      .querySelectorAll('.auto-review-highlight--sidebar-hover')
      .forEach(el =>
        el.classList.remove('auto-review-highlight--sidebar-hover')
      );

    if (suggestionId) {
      document
        .querySelectorAll(`[data-auto-review-id="${CSS.escape(suggestionId)}"]`)
        .forEach(el =>
          el.classList.add('auto-review-highlight--sidebar-hover')
        );
    }
  }

  onAutoReviewSuggestionAccepted(_id: string): void {
    this.autoReviewApi.tickDocVersion();
    this.refreshAutoReviewPanel();
  }

  onAutoReviewSuggestionRejected(_id: string): void {
    this.autoReviewApi.tickDocVersion();
    this.refreshAutoReviewPanel();
  }

  closeAutoReviewPopover(): void {
    this.autoReviewPopoverAttrs.set(null);
  }

  /** Accept or Reject in the box on the highlighted text. */
  async resolveFromPopover(action: 'accept' | 'reject'): Promise<void> {
    const attrs = this.autoReviewPopoverAttrs();
    const project = this.projectState.project();
    if (!attrs || !project) return;
    const { username, slug } = project;
    const resolved = await this.autoReviewPopover.resolve(
      action,
      attrs,
      { username, slug, docId: this.bareElementId() },
      this.editor.view
    );
    if (!resolved) return;
    this.autoReviewApi.tickDocVersion();
    if (this.autoReviewPopoverAttrs() === attrs) this.closeAutoReviewPopover();
    this.refreshAutoReviewPanel();
  }
}

/** The open speaker picker: adding a line, or changing the line at `pos`. */
type SpeakerPickerState =
  | { mode: 'add'; anchor: DOMRect; cast: Speaker[] }
  | {
      mode: 'change';
      anchor: DOMRect;
      cast: Speaker[];
      pos: number;
      current: Speaker;
      extension: SpeechNodeAttrs['extension'];
    };
