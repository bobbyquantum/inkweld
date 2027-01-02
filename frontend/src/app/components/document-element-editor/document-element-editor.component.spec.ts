import { provideHttpClient } from '@angular/common/http';
import {
  NO_ERRORS_SCHEMA,
  provideZonelessChangeDetection,
  signal,
  SimpleChange,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { type Editor } from '@bobbyquantum/ngx-editor';
import {
  AddCommentDialogComponent,
  type AddCommentDialogData,
} from '@dialogs/add-comment-dialog/add-comment-dialog.component';
import { type InsertLinkDialogResult } from '@dialogs/insert-link-dialog/insert-link-dialog.component';
import { type Element, type Project } from '@inkweld/index';
import { proseTabDocumentId } from '@inkweld/project-library';
import { TranslocoService } from '@jsverse/transloco';
import {
  DEFAULT_EDITOR_APPEARANCE,
  type EditorAppearance,
} from '@models/editor-appearance';
import { type ResolvedTag } from '@models/tag.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { FindInDocumentService } from '@services/core/find-in-document.service';
import { InsertImageService } from '@services/core/insert-image.service';
import { InsertLinkService } from '@services/core/insert-link.service';
import { SettingsService } from '@services/core/settings.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { AutoReviewApiService } from '@services/lint/auto-review.service';
import { UnreadableDocumentError } from '@services/local/document-persistence';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { CommentService } from '@services/project/comment.service';
import { ConversationService } from '@services/project/conversation.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ZenModeService } from '@services/project/zen-mode.service';
import { RelationshipService } from '@services/relationship';
import { UnsentEditsService } from '@services/sync/unsent-edits.service';
import { TagService } from '@services/tag/tag.service';
import { type Node } from 'prosemirror-model';
import {
  EditorState,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import {
  type EditorView,
  EditorView as ProseMirrorView,
} from 'prosemirror-view';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closedDialog } from '../../../testing/closed-dialog';
import { touchEvent } from '../../../testing/touch-event';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { phonePage, placeOf } from '../../../testing/visible-area';
import { DocumentSyncState } from '../../models/document-sync-state';
import { AutoReviewPopoverService } from '../auto-review-panel/auto-review-popover.service';
import { type CommentMarkAttrs } from '../comment-mark/comment-mark-schema';
import { ElementRefService } from '../element-ref/element-ref.service';
import { extendedSchema } from '../element-ref/extended-schema';
import { createWritingModesPlugin, getWritingModes } from '../writing-modes';
import { DocumentElementEditorComponent } from './document-element-editor.component';

// @bobbyquantum/ngx-editor is mocked globally in setup-vitest.ts

describe('DocumentElementEditorComponent', () => {
  let component: DocumentElementEditorComponent;
  let fixture: ComponentFixture<DocumentElementEditorComponent>;
  let documentServiceMock: Partial<DocumentService>;
  let projectStateServiceMock: Partial<ProjectStateService>;
  let settingsServiceMock: Partial<SettingsService>;
  let dialogGatewayMock: Partial<DialogGatewayService>;
  let wordCountSignal: ReturnType<typeof signal<number>>;
  /** The documents whose edits the server refuses */
  const refusedIds = signal<string[]>([]);
  let syncStatusSignal: ReturnType<typeof signal<DocumentSyncState>>;
  let canWriteSignal: ReturnType<typeof signal<boolean>>;
  let showCommentsSignal: ReturnType<typeof signal<boolean>>;
  let editorAppearanceSignal: WritableSignal<EditorAppearance>;
  let zenFocusSignal: WritableSignal<boolean>;
  let zenTypewriterSignal: WritableSignal<boolean>;
  let page: ReturnType<typeof phonePage>;

  const mockProject: Project = {
    id: '1',
    title: 'Test Project',
    slug: 'test-project',
    description: 'Test Description',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  beforeEach(async () => {
    syncStatusSignal = signal(DocumentSyncState.Synced);
    wordCountSignal = signal(0);
    const isLoadingSignal = signal(false);
    const projectSignal = signal<Project | undefined>(mockProject);
    const elementsSignal = signal<Element[]>([]);
    canWriteSignal = signal(true);
    showCommentsSignal = signal(true);

    documentServiceMock = {
      setupCollaboration: vi.fn().mockResolvedValue(undefined),
      otherEditor: vi.fn(),
      disconnect: vi.fn(),
      getSyncStatusSignal: vi.fn().mockReturnValue(syncStatusSignal),
      getWordCountSignal: vi.fn().mockReturnValue(wordCountSignal),
    };

    projectStateServiceMock = {
      isLoading: isLoadingSignal,
      project: projectSignal,
      elements: elementsSignal,
      canWrite: canWriteSignal,
      showComments: showCommentsSignal,
    };

    editorAppearanceSignal = signal({ ...DEFAULT_EDITOR_APPEARANCE });
    zenFocusSignal = signal(false);
    zenTypewriterSignal = signal(false);

    settingsServiceMock = {
      editorAppearance: editorAppearanceSignal,
      zenFocusMode: zenFocusSignal,
      zenTypewriterScrolling: zenTypewriterSignal,
      getSetting: vi.fn().mockReturnValue(true),
      markdownShortcuts: vi.fn().mockReturnValue(false) as never,
      aiAllowed: signal(false),
    };

    dialogGatewayMock = {
      openInsertLinkDialog: vi.fn().mockResolvedValue(undefined),
      openTagEditorDialog: vi.fn().mockResolvedValue(undefined),
    };

    page = phonePage();
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), DocumentElementEditorComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        { provide: DocumentService, useValue: documentServiceMock },
        { provide: ProjectStateService, useValue: projectStateServiceMock },
        { provide: SettingsService, useValue: settingsServiceMock },
        { provide: DialogGatewayService, useValue: dialogGatewayMock },
        {
          provide: UnsentEditsService,
          useValue: { isRefused: (id: string) => refusedIds().includes(id) },
        },
        page.provider,
      ],
    }).compileComponents();
    refusedIds.set([]);

    fixture = TestBed.createComponent(DocumentElementEditorComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture?.destroy();
    vi.restoreAllMocks();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('element reference menu actions', () => {
    const contextData = {
      elementId: 'el-1',
      elementType: 'WORLDBUILDING',
      displayText: 'Ada',
      originalName: 'Ada',
      nodePos: 1,
      position: { x: 0, y: 0 },
    } as never;

    function deleteReference(): ReturnType<typeof vi.spyOn> {
      const remove = vi
        .spyOn(
          TestBed.inject(RelationshipService),
          'removeRelationshipsFromDocument'
        )
        .mockImplementation(() => 0);
      component.contextMenuData.set(contextData);
      component.onContextMenuAction({
        type: 'delete',
        nodePos: 1,
        elementId: 'el-1',
      });
      return remove;
    }

    it("delete removes the reference's relationship", () => {
      expect(deleteReference()).toHaveBeenCalledWith('invalid', 'el-1');
      expect(component.contextMenuData()).toBeNull();
    });

    it('opens for a finger that rests on the text, too', () => {
      vi.useFakeTimers();
      try {
        fixture.detectChanges();
        const text = (
          fixture.nativeElement as HTMLElement
        ).querySelector<HTMLElement>('ngx-editor')!;
        const onRightClick = vi.fn();
        text.addEventListener('contextmenu', onRightClick);

        text.dispatchEvent(
          touchEvent('touchstart', [{ clientX: 20, clientY: 30 }])
        );
        vi.advanceTimersByTime(500);

        expect(onRightClick).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it('delete keeps the relationship while another mention remains', () => {
      const mention = extendedSchema.nodes['elementRef'].create({
        elementId: 'el-1',
        displayText: 'Ada',
      });
      const view = {
        state: EditorState.create({
          doc: extendedSchema.node('doc', null, [
            extendedSchema.node('paragraph', null, [mention, mention]),
          ]),
        }),
        dispatch(tr: Transaction) {
          this.state = this.state.apply(tr);
        },
        focus: vi.fn(),
      };
      component.editor = { view, destroy: vi.fn() } as unknown as Editor;

      expect(deleteReference()).not.toHaveBeenCalled();
      expect(view.state.doc.firstChild!.childCount).toBe(1);
      expect(deleteReference()).toHaveBeenCalledWith('invalid', 'el-1');
    });

    it.each([true, false])(
      'close gives the focus back to the text only when nothing opens (%s)',
      backToText => {
        const focus = vi.fn();
        component.editor = {
          view: {
            state: EditorState.create({ schema: extendedSchema }),
            focus,
          },
          destroy: vi.fn(),
        } as unknown as Editor;
        component.contextMenuData.set(contextData);

        component.onContextMenuAction({ type: 'close', backToText });

        expect(component.contextMenuData()).toBeNull();
        expect(focus).toHaveBeenCalledTimes(backToText ? 1 : 0);
      }
    );

    it('neither edits nor deletes for someone who cannot write', () => {
      (projectStateServiceMock.canWrite as WritableSignal<boolean>).set(false);
      const dispatch = vi.fn();
      component.editor = {
        view: {
          state: EditorState.create({ schema: extendedSchema }),
          dispatch,
        },
        destroy: vi.fn(),
      } as unknown as Editor;

      expect(deleteReference()).not.toHaveBeenCalled();
      component.contextMenuData.set(contextData);
      component.onContextMenuAction({
        type: 'edit-text',
        nodePos: 1,
        newText: 'Countess',
      });

      expect(dispatch).not.toHaveBeenCalled();
      expect(component.contextMenuData()).toBeNull();
    });
  });

  describe('auto-review suggestion clicks', () => {
    // The editor is a mock, without a text to look the words up in
    beforeEach(() => {
      vi.spyOn(
        TestBed.inject(AutoReviewPopoverService),
        'describe'
      ).mockImplementation((_view, attrs) => ({ ...attrs, original: 'teh' }));
    });

    function clickSuggestion(
      suggestion = 'the',
      coords = { x: 10, y: 20 }
    ): AutoReviewApiService {
      const api = TestBed.inject(AutoReviewApiService);
      fixture.detectChanges();
      api.clickEvent.set({
        attrs: { id: 'r1', message: 'Typo', suggestion } as never,
        coords,
      });
      TestBed.tick();
      return api;
    }

    function box(): HTMLElement | null {
      return (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="auto-review-popover"]'
      );
    }

    it('open the suggestion, with the words it is for', () => {
      const api = clickSuggestion();
      expect(component.autoReviewPopoverAttrs()).toEqual(
        expect.objectContaining({ id: 'r1', original: 'teh' })
      );
      expect(api.clickEvent()).toBeNull();

      fixture.detectChanges();
      expect(
        box()!.querySelector('[data-testid="auto-review-popover-original"]')!
          .textContent
      ).toBe('teh');
    });

    it.each([
      ['accept', true],
      ['reject', true],
      ['accept', false],
    ] as const)(
      '%s it, and close the box once the server has done it (%s)',
      async (action, done) => {
        component.documentId = 'testuser:test-project:chapter-1';
        const resolve = vi
          .spyOn(TestBed.inject(AutoReviewPopoverService), 'resolve')
          .mockResolvedValue(done);
        clickSuggestion();
        fixture.detectChanges();

        box()!
          .querySelector<HTMLElement>(
            `[data-testid="auto-review-popover-${action}"]`
          )!
          .click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(resolve).toHaveBeenCalledExactlyOnceWith(
          action,
          expect.objectContaining({ id: 'r1', suggestion: 'the' }),
          { username: 'testuser', slug: 'test-project', docId: 'chapter-1' },
          component.editor.view
        );
        expect(box() === null).toBe(done);
      }
    );

    it('stay on the screen of a phone, above its keyboard', () => {
      clickSuggestion('the', { x: 380, y: 330 });
      fixture.detectChanges();
      expect(placeOf(box()!)).toEqual({
        above: false,
        left: 84,
        edge: 342,
        room: 300,
      });

      page.openKeyboard();
      fixture.detectChanges();
      expect(placeOf(box()!)).toMatchObject({ above: true, edge: 318 });
    });

    it('offer no Accept for a remark, which has no text to put in', () => {
      clickSuggestion('');
      fixture.detectChanges();

      const actions = [...box()!.querySelectorAll('button')].map(
        ({ dataset }) => dataset['testid']
      );
      expect(actions).toEqual([
        'auto-review-popover-reject',
        'auto-review-popover-close',
      ]);
    });

    it('open nothing for someone who cannot accept it', () => {
      (projectStateServiceMock.canWrite as WritableSignal<boolean>).set(false);
      const api = clickSuggestion();
      expect(component.autoReviewPopoverAttrs()).toBeNull();
      expect(api.clickEvent()).toBeNull();
    });
  });

  it('closes the auto-review panel after AI was turned off, but not opens it', () => {
    vi.spyOn(
      TestBed.inject(SystemConfigService),
      'isAiAutoReviewEnabled'
    ).mockReturnValue(false);
    component.autoReviewPanelOpen.set(true);

    component.toggleAutoReviewPanel();
    expect(component.autoReviewPanelOpen()).toBe(false);

    component.toggleAutoReviewPanel();
    expect(component.autoReviewPanelOpen()).toBe(false);
  });

  it('takes the open auto-review panel away when "No AI" is chosen', async () => {
    const enabled = signal(true);
    vi.spyOn(
      TestBed.inject(SystemConfigService),
      'isAiAutoReviewEnabled'
    ).mockImplementation(() => enabled());
    component.autoReviewPanelOpen.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.autoReviewPanelOpen()).toBe(true);

    enabled.set(false);
    await fixture.whenStable();
    expect(component.autoReviewPanelOpen()).toBe(false);

    // It doesn't come back by itself either
    enabled.set(true);
    await fixture.whenStable();
    expect(component.autoReviewPanelOpen()).toBe(false);
  });

  describe('status bar tag button', () => {
    function tagButton(): HTMLButtonElement {
      return fixture.nativeElement.querySelector(
        '[data-testid="status-bar-tags-button"]'
      );
    }

    it('is named "Manage tags" when the document has no tags', () => {
      fixture.detectChanges();

      expect(tagButton().getAttribute('aria-label')).toBe('Manage tags');
    });

    it('lists the assigned tags in its name', () => {
      vi.spyOn(
        TestBed.inject(TagService),
        'getResolvedTagsForElement'
      ).mockReturnValue([
        { assignment: { id: 'a1' }, definition: { name: 'Draft' } },
        { assignment: { id: 'a2' }, definition: { name: 'Villain' } },
      ] as ResolvedTag[]);
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(tagButton().getAttribute('aria-label')).toBe(
        'Manage tags (tagged Draft, Villain)'
      );
    });

    it('reads and edits the tags of the element, not of the document id', () => {
      const getTags = vi.spyOn(
        TestBed.inject(TagService),
        'getResolvedTagsForElement'
      );
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();
      tagButton().click();

      expect(getTags).toHaveBeenCalledWith('doc-1');
      expect(dialogGatewayMock.openTagEditorDialog).toHaveBeenCalledWith(
        expect.objectContaining({ elementId: 'doc-1' })
      );
    });
  });

  describe('initialization', () => {
    it('should initialize with default values', () => {
      expect(component.documentId).toBe('invalid');
      expect(component.zenMode).toBe(false);
      expect(component.tabsDisabled).toBe(false);
    });

    it('should have default toolbar configuration', () => {
      expect(component.toolbar).toBeDefined();
      expect(component.toolbar.length).toBeGreaterThan(0);
    });

    it('should have color presets', () => {
      expect(component.colorPresets).toBeDefined();
      expect(component.colorPresets).toHaveLength(20);
    });
  });

  describe('Markdown input rules', () => {
    const createEditor = (): { options: { inputRules: boolean } } =>
      (
        component as unknown as {
          createEditor: () => { options: { inputRules: boolean } };
        }
      ).createEditor();

    it('are off unless the user opted in', () => {
      expect(createEditor().options.inputRules).toBe(false);
    });

    it('are on when the setting is enabled', () => {
      (
        settingsServiceMock.markdownShortcuts as unknown as ReturnType<
          typeof vi.fn
        >
      ).mockReturnValue(true);
      expect(createEditor().options.inputRules).toBe(true);
    });
  });

  it('leaves the links in pasted text to our own plugin', () => {
    const { options } = (
      component as unknown as {
        createEditor: () => {
          options: { features: { linkOnPaste?: boolean } };
        };
      }
    ).createEditor();

    expect(options.features.linkOnPaste).toBe(false);
  });

  describe('documentId handling', () => {
    it('should set documentId via input', () => {
      component.documentId = 'testuser:test-project:doc-1';
      expect(component.documentId).toBe('testuser:test-project:doc-1');
    });

    it('should format documentId with project info when incomplete', () => {
      component.documentId = 'doc-1';
      fixture.detectChanges();

      // The ensureProperDocumentId should format it
      // Since project is available, it should become testuser:test-project:doc-1
      expect(component.documentId).toBe('testuser:test-project:doc-1');
    });
  });

  describe('syncState', () => {
    it('should return sync state from document service', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(component.syncState()).toBe(DocumentSyncState.Synced);
      expect(documentServiceMock.getSyncStatusSignal).toHaveBeenCalled();
    });
  });

  describe('syncTooltip', () => {
    it('should return synced tooltip when synced', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe('Document synced');
    });

    it('does not call a chapter synced whose edits the server refuses', () => {
      component.documentId = 'testuser:test-project:doc-1';
      refusedIds.set(['testuser:test-project:doc-1']);
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe(
        'Not in the project: you can only view it now'
      );
      const dot = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="document-sync-dot"]'
      )!;
      expect(dot.classList).toContain('unavailable');
    });

    it('should return syncing tooltip when syncing', () => {
      syncStatusSignal.set(DocumentSyncState.Syncing);
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe('Syncing…');
    });

    it('should return offline tooltip for local state', () => {
      syncStatusSignal.set(DocumentSyncState.Local);
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe('Offline - changes saved locally');
    });

    it('says when the browser does not store the changes', () => {
      syncStatusSignal.set(DocumentSyncState.Local);
      TestBed.inject(DocumentStorageService).hold('alice:novel:chapter', {
        text: new Uint8Array(),
        isWhole: true,
        isSent: false,
      });

      expect(component.syncTooltip()).toBe(
        "This browser isn't saving your changes"
      );
    });

    it('should return unavailable tooltip for unavailable state', () => {
      syncStatusSignal.set(DocumentSyncState.Unavailable);
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe('Unable to connect to server');
    });

    it('should append stats text when doc stats are available', () => {
      component.documentId = 'testuser:test-project:doc-1';
      component.docStatsTooltip.set('3 documents · 1.2 MB');
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe(
        'Document synced\n3 documents · 1.2 MB'
      );
    });

    it('should clear stats text when document changes', () => {
      component.documentId = 'testuser:test-project:doc-1';
      component.docStatsTooltip.set('3 documents · 1.2 MB');
      fixture.detectChanges();

      component.documentId = 'testuser:test-project:doc-2';
      fixture.detectChanges();

      expect(component.docStatsTooltip()).toBe('');
    });

    it('should recompute the tooltip after a language change', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();
      const before = component.syncTooltip();

      const transloco = TestBed.inject(TranslocoService);
      const translateSpy = vi.spyOn(transloco, 'translate');
      transloco.setActiveLang('en');
      fixture.detectChanges();
      component.syncTooltip();

      expect(translateSpy).toHaveBeenCalled();
      expect(component.syncTooltip()).toBe(before);
    });
  });

  describe('wordCount', () => {
    it('should return word count from document service', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(component.wordCount()).toBe(0);
      expect(documentServiceMock.getWordCountSignal).toHaveBeenCalled();
    });
  });

  describe('wordCountFormatted', () => {
    it('should format 0 words as "0"', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(component.wordCountFormatted()).toBe((0).toLocaleString());
    });
  });

  describe('readingTime', () => {
    it('should return empty string when word count is 0', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();

      expect(component.readingTime()).toBe('');
    });

    it('should return estimated reading time for non-zero word count', () => {
      component.documentId = 'testuser:test-project:doc-1';
      wordCountSignal.set(400);
      fixture.detectChanges();

      // 400 words / 200 wpm = 2 min
      expect(component.readingTime()).toBe('~2 min read');
    });

    it('should round up to at least 1 minute for small word counts', () => {
      component.documentId = 'testuser:test-project:doc-1';
      wordCountSignal.set(50);
      fixture.detectChanges();

      expect(component.readingTime()).toBe('~1 min read');
    });
  });

  describe('ngOnDestroy', () => {
    it('should destroy editor on destroy', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();
      component.ngOnInit();

      const editorDestroySpy = vi.spyOn(component.editor, 'destroy');
      component.ngOnDestroy();

      expect(editorDestroySpy).toHaveBeenCalled();
    });

    it('should disconnect from document service on destroy', () => {
      component.documentId = 'testuser:test-project:doc-1';
      fixture.detectChanges();
      component.ngOnInit();
      component.ngOnDestroy();

      expect(documentServiceMock.disconnect).toHaveBeenCalledWith(
        'testuser:test-project:doc-1',
        component.editor
      );
    });
  });

  describe('editor appearance', () => {
    const hostStyle = (name: string): string =>
      (fixture.nativeElement as HTMLElement).style.getPropertyValue(name);

    it('sets the default appearance as custom properties on the host', () => {
      fixture.detectChanges();
      expect(hostStyle('--editor-font-size')).toBe('16px');
      expect(hostStyle('--editor-line-height')).toBe('1.5');
      expect(hostStyle('--editor-column-width')).toBe('100%');
    });

    it('follows a change to the appearance', () => {
      fixture.detectChanges();
      editorAppearanceSignal.set({
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'serif',
        fontSize: 20,
        columnWidth: 'medium',
        firstLineIndent: true,
      });
      fixture.detectChanges();
      expect(hostStyle('--editor-font-size')).toBe('20px');
      expect(hostStyle('--editor-font-family')).toContain('Source Serif 4');
      expect(hostStyle('--editor-column-width')).toBe('72ch');
      expect(hostStyle('--editor-first-line-indent')).toBe('2em');
    });
  });

  describe('zen writing aids', () => {
    let view: ProseMirrorView;
    let mount: HTMLElement;

    /** Give the component a real view carrying the writing-modes plugin. */
    function useRealView(): void {
      // ngOnInit creates the (mocked) ngx-editor, so replace it afterwards.
      fixture.detectChanges();
      mount = document.createElement('div');
      document.body.appendChild(mount);
      view = new ProseMirrorView(mount, {
        state: EditorState.create({
          schema: extendedSchema,
          plugins: [createWritingModesPlugin()],
        }),
      });
      component.editor = { view, destroy: vi.fn() } as unknown as Editor;
      component['editorReady'].set(true);
    }

    afterEach(() => {
      view?.destroy();
      mount?.remove();
    });

    it('switches on the chosen modes in the zen editor', () => {
      component.zenMode = true;
      zenFocusSignal.set(true);
      useRealView();
      fixture.detectChanges();
      expect(getWritingModes(view.state)).toEqual({
        focus: true,
        typewriter: false,
      });

      zenTypewriterSignal.set(true);
      zenFocusSignal.set(false);
      fixture.detectChanges();
      expect(getWritingModes(view.state)).toEqual({
        focus: false,
        typewriter: true,
      });
    });

    it('keeps them off outside zen mode', () => {
      zenFocusSignal.set(true);
      zenTypewriterSignal.set(true);
      useRealView();
      fixture.detectChanges();
      expect(getWritingModes(view.state)).toEqual({
        focus: false,
        typewriter: false,
      });
    });

    it('shows the zen status line instead of the status bar in zen mode', () => {
      component.zenMode = true;
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(
        root.querySelector('[data-testid="zen-status-overlay"]')
      ).not.toBeNull();
      expect(
        root.querySelector('[data-testid="status-bar-tags-button"]')
      ).toBeNull();
    });

    it('counts the words written since zen mode was entered', () => {
      component.zenMode = true;
      useRealView();
      view.dispatch(view.state.tr.insertText('one two three', 1));
      wordCountSignal.set(3);
      expect(component.zenSessionWords()).toBe(0);

      fixture.detectChanges();
      wordCountSignal.set(10);
      expect(component.zenSessionWords()).toBe(7);
      wordCountSignal.set(1);
      expect(component.zenSessionWords()).toBe(-2);
    });

    it('starts a new session count when the zen editor switches document', () => {
      component.zenMode = true;
      component.documentId = 'testuser:test-project:doc-1';
      useRealView();
      view.dispatch(view.state.tr.insertText('one two three', 1));
      fixture.detectChanges();
      wordCountSignal.set(5);
      expect(component.zenSessionWords()).toBe(2);

      component.documentId = 'testuser:test-project:doc-2';
      component.ngOnChanges({
        documentId: new SimpleChange(
          'testuser:test-project:doc-1',
          'testuser:test-project:doc-2',
          false
        ),
      });
      expect(component.zenSessionWords()).toBe(0);

      // The next document's baseline is taken once its editor is ready.
      const next = new ProseMirrorView(document.createElement('div'), {
        state: EditorState.create({ schema: extendedSchema }),
      });
      component.editor = { view: next, destroy: vi.fn() } as unknown as Editor;
      next.dispatch(next.state.tr.insertText('a b c d e', 1));
      component['editorReady'].set(true);
      fixture.detectChanges();
      wordCountSignal.set(6);
      expect(component.zenSessionWords()).toBe(1);
      next.destroy();
    });

    it('does not count a session outside zen mode', () => {
      useRealView();
      fixture.detectChanges();
      wordCountSignal.set(10);
      expect(component.zenSessionWords()).toBe(0);
    });
  });

  describe('collaboration setup', () => {
    it('ignores a setup that finishes after the editor switched document', async () => {
      let finishSetup!: () => void;
      documentServiceMock.setupCollaboration = vi.fn(
        () =>
          new Promise<void>(resolve => {
            finishSetup = resolve;
          })
      );
      vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(cb => {
        cb(0);
        return 0;
      });
      component.documentId = 'testuser:test-project:doc-1';
      const first = new ProseMirrorView(document.createElement('div'), {
        state: EditorState.create({ schema: extendedSchema }),
      });
      component.editor = { view: first, destroy: vi.fn() } as unknown as Editor;

      component.ngAfterViewChecked();
      expect(documentServiceMock.setupCollaboration).toHaveBeenCalledWith(
        component.editor,
        'testuser:test-project:doc-1'
      );

      // The document switches while the first setup is still running.
      const second = new ProseMirrorView(document.createElement('div'), {
        state: EditorState.create({ schema: extendedSchema }),
      });
      component.editor = {
        view: second,
        destroy: vi.fn(),
      } as unknown as Editor;
      component.documentId = 'testuser:test-project:doc-2';

      finishSetup();
      await Promise.resolve();
      await Promise.resolve();
      expect(component['editorReady']()).toBe(false);

      first.destroy();
      second.destroy();
    });

    describe('while the text is on its way', () => {
      const query = (testId: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(
          `[data-testid="${testId}"]`
        );
      let finish: () => void;
      let fail: (reason: Error) => void;
      let setup: ReturnType<typeof vi.fn>;

      async function open(documentId: string): Promise<void> {
        const calls = setup.mock.calls.length;
        fixture.componentRef.setInput('documentId', documentId);
        fixture.detectChanges();
        await vi.waitFor(() =>
          expect(setup.mock.calls.length).toBeGreaterThan(calls)
        );
      }

      beforeEach(async () => {
        setup = vi.fn(
          () =>
            new Promise<void>((resolve, reject) => {
              finish = resolve;
              fail = reject;
            })
        );
        documentServiceMock.setupCollaboration = setup as never;
        component['createEditor'] = () => {
          const view = new ProseMirrorView(null, {
            state: EditorState.create({ schema: extendedSchema }),
          });
          return {
            view,
            update: new Subject(),
            destroy: () => view.destroy(),
          } as unknown as Editor;
        };
        await open('testuser:test-project:doc-1');
      });

      it('lets nobody type into an editor that has no text yet', async () => {
        const isInert = () => query('document-editor')?.hasAttribute('inert');
        expect(isInert()).toBe(true);
        expect(fixture.nativeElement.textContent).toContain(
          'Loading document...'
        );

        finish();
        await vi.waitFor(() => expect(component['editorReady']()).toBe(true));
        fixture.detectChanges();

        expect(isInert()).toBe(false);
        expect(fixture.nativeElement.textContent).not.toContain(
          'Loading document...'
        );
      });

      it('says when this browser cannot read it, and shows no editor', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        fail(new UnreadableDocumentError('doc-1', new Error('gone')));
        await vi.waitFor(() => {
          fixture.detectChanges();
          expect(query('unreadable-document')).not.toBeNull();
        });
        expect(query('document-editor')).toBeNull();
        // Trying again and again would change nothing
        expect(setup).toHaveBeenCalledTimes(1);

        await open('testuser:test-project:doc-2');
        expect(query('unreadable-document')).toBeNull();
        expect(query('document-editor')).not.toBeNull();
      });

      it('tries again after any other failure', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        fail(new Error('Not synced yet'));
        await vi.waitFor(() => {
          component.ngAfterViewChecked();
          expect(setup).toHaveBeenCalledTimes(2);
        });
        expect(query('unreadable-document')).toBeNull();
      });
    });
  });

  describe('zen mode over the tab', () => {
    const documentId = 'testuser:test-project:doc-1';
    let zenFixture: ComponentFixture<DocumentElementEditorComponent>;
    let tab: DocumentElementEditorComponent;
    let zen: DocumentElementEditorComponent;
    const mounts: HTMLElement[] = [];

    /** Give a component a real editor on the document. */
    function open(
      target: ComponentFixture<DocumentElementEditorComponent>,
      zenMode: boolean
    ): void {
      const mount = document.body.appendChild(document.createElement('div'));
      mounts.push(mount);
      const paragraph = extendedSchema.node('paragraph', null, [
        extendedSchema.text('The night ferry'),
      ]);
      const view = new ProseMirrorView(mount, {
        state: EditorState.create({
          doc: extendedSchema.node('doc', null, [paragraph]),
        }),
      });
      vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect());
      target.componentInstance['createEditor'] = () =>
        ({
          view,
          update: new Subject(),
          destroy: () => view.destroy(),
        }) as unknown as Editor;
      target.componentRef.setInput('zenMode', zenMode);
      target.componentRef.setInput('documentId', documentId);
      target.detectChanges();
    }

    function startZenMode(): void {
      zenFixture = TestBed.createComponent(DocumentElementEditorComponent);
      zen = zenFixture.componentInstance;
      open(zenFixture, true);
    }

    async function openZenMode(): Promise<void> {
      startZenMode();
      await vi.waitFor(() => expect(zen['editorReady']()).toBe(true));
      TestBed.tick();
    }

    function closeZenMode(): void {
      zenFixture.destroy();
      TestBed.tick();
    }

    const cursor = (editor: Editor) => editor.view.state.selection.from;
    const moveTo = ({ view }: Editor, pos: number) =>
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, pos))
      );
    /** How many of an element the tab shows, and how many zen mode does. */
    const shown = (selector: string) =>
      [fixture, zenFixture].map(
        ({ nativeElement }) =>
          (nativeElement as HTMLElement).querySelectorAll(selector).length
      );

    beforeEach(async () => {
      tab = component;
      documentServiceMock.otherEditor = (_id, editor) =>
        [tab, zen].map(c => c.editor).find(other => other !== editor);
      open(fixture, false);
      await vi.waitFor(() => expect(tab['editorReady']()).toBe(true));
      TestBed.tick();
    });

    afterEach(() => mounts.splice(0).forEach(mount => mount.remove()));

    it('goes on where the cursor was, and so does the tab afterwards', async () => {
      moveTo(tab.editor, 5);
      await openZenMode();
      expect(cursor(zen.editor)).toBe(5);
      expect(zen.editor.view.hasFocus()).toBe(true);

      moveTo(zen.editor, 9);
      closeZenMode();
      expect(cursor(tab.editor)).toBe(9);
      expect(tab.editor.view.hasFocus()).toBe(true);
    });

    it('takes no focus for someone who can only read', async () => {
      canWriteSignal.set(false);
      await openZenMode();
      expect(zen.editor.view.hasFocus()).toBe(false);

      closeZenMode();
      expect(tab.editor.view.hasFocus()).toBe(false);
    });

    it('asks for a comment in a window that stays on a click beside it', async () => {
      const openWindow = vi
        .spyOn(TestBed.inject(MatDialog), 'open')
        .mockReturnValue(closedDialog() as MatDialogRef<unknown>);
      const { view } = tab.editor;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4))
      );

      await tab.addComment();

      expect(openWindow).toHaveBeenCalledExactlyOnceWith(
        AddCommentDialogComponent,
        expect.objectContaining({ disableClose: true })
      );
      expect(view.hasFocus()).toBe(true);
    });

    it('adds the comment while its window is still open', async () => {
      const openWindow = vi
        .spyOn(TestBed.inject(MatDialog), 'open')
        .mockReturnValue(closedDialog() as MatDialogRef<unknown>);
      const addComment = vi
        .spyOn(TestBed.inject(CommentService), 'addComment')
        .mockResolvedValue('failed');
      const { view } = tab.editor;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4))
      );
      await tab.addComment();
      const [, config] = openWindow.mock.calls[0];
      const { add } = config!.data as AddCommentDialogData;
      const { signal } = new AbortController();

      await expect(add('Which harbour?', signal)).resolves.toBe('failed');

      expect(addComment).toHaveBeenCalledExactlyOnceWith(
        view,
        'Which harbour?',
        'testuser',
        'test-project',
        signal
      );
    });

    it('asks for no comment when nothing is selected', async () => {
      const openWindow = vi.spyOn(TestBed.inject(MatDialog), 'open');

      await tab.addComment();

      expect(openWindow).not.toHaveBeenCalled();
    });

    it('leaves the cursor of the tab alone when it closes before it was ready', () => {
      moveTo(tab.editor, 5);
      startZenMode();
      closeZenMode();
      expect(cursor(tab.editor)).toBe(5);
      expect(TestBed.inject(ZenModeService).editorOpen()).toBe(false);
    });

    it.each([
      [
        'openInsertImageDialog',
        () => TestBed.inject(InsertImageService).trigger(),
      ],
      [
        'openInsertLinkDialog',
        () => TestBed.inject(InsertLinkService).trigger(),
      ],
      [
        'addComment',
        () =>
          TestBed.inject(CommentService).addCommentTrigger.update(n => n + 1),
      ],
    ] as const)(
      'answers a shortcut only in the editor in front (%s)',
      async (method, press) => {
        const inTab = vi.spyOn(tab, method).mockResolvedValue();
        press();
        TestBed.tick();
        expect(inTab).toHaveBeenCalledTimes(1);

        await openZenMode();
        const inZen = vi.spyOn(zen, method).mockResolvedValue();
        press();
        TestBed.tick();
        expect(inZen).toHaveBeenCalledTimes(1);
        expect(inTab).toHaveBeenCalledTimes(1);

        closeZenMode();
        press();
        TestBed.tick();
        expect(inTab).toHaveBeenCalledTimes(2);
      }
    );

    it('answers a shortcut once, whatever happens to the project later', () => {
      const openDialog = vi.fn().mockResolvedValue(undefined);
      dialogGatewayMock.openInsertImageDialog = openDialog;
      TestBed.inject(InsertImageService).trigger();
      TestBed.tick();
      expect(openDialog).toHaveBeenCalledOnce();

      // As after a reconnect
      (projectStateServiceMock.project as WritableSignal<Project>).set({
        ...mockProject,
      });
      TestBed.tick();
      expect(openDialog).toHaveBeenCalledOnce();
    });

    it('shows the @ list only in the editor it was opened in', async () => {
      await openZenMode();
      const elementRefs = TestBed.inject(ElementRefService);
      elementRefs.openPopup({ x: 0, y: 0 });
      TestBed.tick();
      expect(shown('app-element-ref-popup')).toEqual([0, 1]);

      closeZenMode();
      expect(elementRefs.isPopupOpen()).toBe(false);
    });

    it('takes the find bar, and gives it back', async () => {
      const find = TestBed.inject(FindInDocumentService);
      await openZenMode();
      find.open();
      TestBed.tick();
      expect(shown('app-find-in-document')).toEqual([0, 1]);

      closeZenMode();
      expect(find.isOpen()).toBe(false);
      find.open();
      TestBed.tick();
      expect(shown('app-find-in-document')[0]).toBe(1);
    });

    it('keeps new comments with the document of the tab', async () => {
      const setDocument = vi.spyOn(
        TestBed.inject(CommentService),
        'setActiveDocumentId'
      );
      await openZenMode();
      closeZenMode();
      expect(setDocument).toHaveBeenLastCalledWith(documentId);
    });

    it('opens a clicked comment only in the editor in front', async () => {
      await openZenMode();
      TestBed.inject(CommentService).commentClickEvent.set({
        attrs: { commentId: 'c1' } as CommentMarkAttrs,
        coords: { x: 1, y: 2 },
      });
      TestBed.tick();
      expect(zen.commentPopoverAttrs()?.commentId).toBe('c1');
      expect(tab.commentPopoverAttrs()).toBeNull();
    });

    it('leaves the document to the tab', async () => {
      await openZenMode();
      const { editor } = zen;
      closeZenMode();
      expect(documentServiceMock.disconnect).toHaveBeenCalledExactlyOnceWith(
        documentId,
        editor
      );
    });

    it('puts the editor of another document on the page', async () => {
      await openZenMode();
      const { editor } = zen;
      const page = zenFixture.nativeElement as HTMLElement;
      const first = page.querySelector('ngx-editor');
      expect(first).not.toBeNull();

      const next = 'testuser:test-project:doc-2';
      vi.mocked(documentServiceMock.disconnect!).mockClear();
      zen['createEditor'] = () =>
        ({
          ...editor,
          view: new ProseMirrorView(null, {
            state: EditorState.create({ schema: extendedSchema }),
          }),
        }) as unknown as Editor;
      zenFixture.componentRef.setInput('documentId', next);
      zenFixture.detectChanges();

      expect(documentServiceMock.disconnect).toHaveBeenCalledWith(
        documentId,
        editor
      );
      expect(page.querySelectorAll('ngx-editor')).toHaveLength(1);
      expect(page.querySelector('ngx-editor')).not.toBe(first);
    });
  });

  describe('enterZenMode', () => {
    it('should ask the project shell to toggle zen mode', () => {
      const zenModeService = TestBed.inject(ZenModeService);
      const requestSpy = vi.spyOn(zenModeService, 'requestToggle');

      component.enterZenMode();

      expect(requestSpy).toHaveBeenCalledOnce();
    });
  });

  describe('openInsertLinkDialog', () => {
    it('should do nothing when editor view is unavailable', async () => {
      // editor is not initialized — view is undefined
      await component.openInsertLinkDialog();
      expect(dialogGatewayMock.openInsertLinkDialog).not.toHaveBeenCalled();
    });

    describe('with initialized editor', () => {
      beforeEach(() => {
        component.documentId = 'testuser:test-project:doc-1';
        fixture.detectChanges();
        component.ngOnInit();
      });

      it('adds an image only when the browser has stored it', async () => {
        dialogGatewayMock.openInsertImageDialog = vi.fn().mockResolvedValue({
          mediaId: 'img-1',
          imageBlob: new Blob(['map']),
          filename: 'Harbour map.png',
        });
        const store = vi
          .spyOn(TestBed.inject(InsertImageService), 'store')
          .mockResolvedValue(false);
        const view = new ProseMirrorView(null, {
          state: EditorState.create({ schema: extendedSchema }),
        });
        component.editor = { view, destroy: vi.fn() } as unknown as Editor;

        await component.openInsertImageDialog();
        expect(store).toHaveBeenCalledExactlyOnceWith(
          'testuser/test-project',
          'img-1',
          expect.any(Blob),
          'Harbour map.png'
        );
        expect(view.state.doc.toString()).not.toContain('image');

        store.mockResolvedValue(true);
        await component.openInsertImageDialog();
        expect(view.state.doc.toString()).toContain('image');
        view.destroy();
      });

      it('should call openInsertLinkDialog on the gateway when editor view exists', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue(undefined);

        await component.openInsertLinkDialog();

        expect(dialogGatewayMock.openInsertLinkDialog).toHaveBeenCalledOnce();
      });

      it('should dispatch removeMark when result href is empty (remove link)', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue({ href: '', openInNewTab: false });

        const dispatchSpy = vi.spyOn(component.editor.view, 'dispatch');

        await component.openInsertLinkDialog();

        expect(dispatchSpy).toHaveBeenCalled();
      });

      it('should dispatch insert when result has linkText and selection is empty', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue({
          href: 'https://example.com',
          openInNewTab: true,
          linkText: 'click me',
        });

        const view = component.editor.view;
        // Use mockImplementation to prevent call-through to real ProseMirror
        // dispatch, which would call state.apply(tr) on our fake tr object.
        const dispatchSpy = vi
          .spyOn(view, 'dispatch')
          .mockImplementation(() => {});

        // Replace state with a plain object so we can control all fields.
        // The real ProseMirror Transaction.insert rejects non-Node objects, so
        // we must stub the entire tr chain rather than patching individual methods.
        const fakeTr = { insert: vi.fn().mockReturnThis() };
        const fakeTextNode = {};
        const fakeMark = { type: { name: 'link' } };
        (view as unknown as Record<string, unknown>)['state'] = {
          selection: {
            from: 0,
            to: 0,
            empty: true,
            $from: {
              marks: () => [],
              start: () => 0,
              parentOffset: 0,
              parent: {
                childBefore: () => ({ node: null }),
                childAfter: () => ({ node: null }),
                content: { size: 0 },
              },
            },
            ranges: [],
          },
          storedMarks: null,
          schema: {
            marks: {
              link: {
                name: 'link',
                isInSet: () => null,
                create: () => fakeMark,
              },
            },
            text: vi.fn().mockReturnValue(fakeTextNode),
          },
          doc: {
            textBetween: () => '',
            content: { size: 0 },
            nodeSize: 0,
            rangeHasMark: () => false,
          },
          tr: fakeTr,
          reconfigure: () => ({}),
          plugins: [],
        };

        await component.openInsertLinkDialog();

        expect(dispatchSpy).toHaveBeenCalled();
        expect(fakeTr.insert).toHaveBeenCalledWith(0, fakeTextNode);
      });

      it('should dispatch addMark when selection is non-empty', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue({
          href: 'https://example.com',
          openInNewTab: false,
        });

        const view = component.editor.view;
        // Use mockImplementation to prevent call-through to real ProseMirror
        // dispatch, which would call state.apply(tr) on our fake tr object.
        const dispatchSpy = vi
          .spyOn(view, 'dispatch')
          .mockImplementation(() => {});

        // Replace state with a plain object so selection.empty can be set to
        // false (the real ProseMirror Selection has a getter-only property).
        const fakeTr = { addMark: vi.fn().mockReturnThis() };
        (view as unknown as Record<string, unknown>)['state'] = {
          selection: {
            from: 1,
            to: 5,
            empty: false,
            $from: {
              marks: () => [],
              start: () => 0,
              parentOffset: 0,
              parent: {
                childBefore: () => ({ node: null }),
                childAfter: () => ({ node: null }),
                content: { size: 0 },
              },
            },
            ranges: [],
          },
          storedMarks: null,
          schema: {
            marks: {
              link: {
                name: 'link',
                isInSet: () => null,
                create: vi.fn().mockReturnValue({ type: { name: 'link' } }),
              },
            },
          },
          doc: {
            textBetween: () => '',
            content: { size: 0 },
            nodeSize: 0,
            rangeHasMark: () => false,
            nodesBetween: vi.fn(),
            slice: vi.fn().mockReturnValue({
              content: { forEach: vi.fn() },
            }),
          },
          tr: fakeTr,
          reconfigure: () => ({}),
          plugins: [],
        };

        await component.openInsertLinkDialog();

        expect(dispatchSpy).toHaveBeenCalled();
        expect(fakeTr.addMark).toHaveBeenCalledWith(1, 5, expect.anything());
      });

      it('should return early without dispatching when destroyed after dialog resolves', async () => {
        // Destroy the component before the dialog result is consumed
        component.ngOnDestroy();
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue({
          href: 'https://example.com',
          openInNewTab: false,
        });

        const dispatchSpy = vi.spyOn(component.editor.view, 'dispatch');

        await component.openInsertLinkDialog();

        expect(dispatchSpy).not.toHaveBeenCalled();
      });

      const editLinkWhileOthersWrite = async (
        linkRemoved: boolean
      ): Promise<Node> => {
        const link = (href: string) =>
          extendedSchema.marks['link'].create({ href });
        const paragraph = (...content: Node[]) =>
          extendedSchema.node('paragraph', null, content);
        let state = EditorState.create({
          doc: extendedSchema.node('doc', null, [
            paragraph(extendedSchema.text('It was late.')),
            paragraph(
              extendedSchema.text('See the '),
              extendedSchema.text('map', [link('https://old.com')]),
              extendedSchema.text(' now.')
            ),
          ]),
        });
        const linkStart = 23;
        state = state.apply(
          state.tr.setSelection(
            TextSelection.create(state.doc, linkStart + (linkRemoved ? 0 : 1))
          )
        );
        if (linkRemoved) {
          // The cursor is at the start of the link, which types no link
          state = state.apply(
            state.tr.setStoredMarks([link('https://old.com')])
          );
        }
        const view = {
          state,
          focus: vi.fn(),
          dispatch: (tr: Transaction) => {
            view.state = view.state.apply(tr);
          },
        };
        component.editor = {
          view,
          destroy: vi.fn(),
        } as unknown as Editor;
        let confirm!: (result: InsertLinkDialogResult) => void;
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockReturnValue(
          new Promise<InsertLinkDialogResult>(resolve => (confirm = resolve))
        );

        const editing = component.openInsertLinkDialog();
        const { tr } = view.state;
        if (linkRemoved) {
          tr.removeMark(0, tr.doc.content.size, extendedSchema.marks['link']);
        }
        view.dispatch(tr.insertText('Rain fell. ', 1));
        confirm({
          href: 'https://new.com',
          openInNewTab: false,
          linkText: 'site',
        });
        await editing;

        const { doc } = view.state;
        expect(doc.child(0).textContent).toBe('Rain fell. It was late.');
        const linked = doc
          .child(1)
          .children.filter(node => node.marks.length > 0);
        expect(linked.map(node => node.text)).toEqual(['site']);
        expect(linked[0].marks[0].attrs['href']).toBe('https://new.com');
        return doc.child(1);
      };

      it('changes the link it was opened on after others wrote above it', async () => {
        const line = await editLinkWhileOthersWrite(false);
        expect(line.textContent).toBe('See the site now.');
      });

      it('only inserts when that link is gone by then', async () => {
        const line = await editLinkWhileOthersWrite(true);
        expect(line.textContent).toBe('See the sitemap now.');
      });

      it('should expand range and pre-fill href when cursor is inside an existing link', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue(undefined);

        const view = component.editor.view;
        const existingMark = { attrs: { href: 'https://existing.com' } };
        const linkMarkType = {
          name: 'link',
          isInSet: vi
            .fn()
            .mockReturnValueOnce(existingMark) // storedMarks check → found
            .mockReturnValue(existingMark), // isSameLink walks
          create: vi.fn(),
        };
        const fakeNode = { marks: [], textContent: 'link text', nodeSize: 9 };
        (view as unknown as Record<string, unknown>)['state'] = {
          selection: {
            from: 5,
            to: 5,
            empty: true,
            $from: {
              marks: () => [],
              start: () => 0,
              parentOffset: 5,
              parent: {
                // Walk left: one node before cursor
                childBefore: vi
                  .fn()
                  .mockReturnValueOnce({ node: fakeNode, offset: 0 })
                  .mockReturnValue({ node: null, offset: 0 }),
                // Walk right: no node after cursor
                childAfter: vi
                  .fn()
                  .mockReturnValue({ node: null, offset: 0, nodeSize: 0 }),
                content: { size: 10 },
              },
            },
            ranges: [],
          },
          storedMarks: [{}],
          schema: { marks: { link: linkMarkType } },
          doc: {
            textBetween: () => '',
            content: { size: 0 },
            nodeSize: 0,
            rangeHasMark: () => false,
            slice: () => ({ content: [fakeNode] }),
          },
          tr: {},
          reconfigure: () => ({}),
          plugins: [],
        };

        await component.openInsertLinkDialog();

        expect(dialogGatewayMock.openInsertLinkDialog).toHaveBeenCalledWith(
          expect.objectContaining({
            existingHref: 'https://existing.com',
            linkText: 'link text',
          })
        );
      });

      it('should detect existing link href from non-empty selection', async () => {
        (
          dialogGatewayMock.openInsertLinkDialog as ReturnType<typeof vi.fn>
        ).mockResolvedValue(undefined);

        const view = component.editor.view;
        const existingMark = { attrs: { href: 'https://selection-link.com' } };
        const linkMarkType = {
          name: 'link',
          isInSet: vi.fn().mockReturnValue(existingMark),
          create: vi.fn(),
        };
        const fakeTr = { addMark: vi.fn().mockReturnThis() };
        (view as unknown as Record<string, unknown>)['state'] = {
          selection: {
            from: 1,
            to: 5,
            empty: false,
            $from: {
              marks: () => [],
              start: () => 0,
              parentOffset: 1,
              parent: {
                childBefore: () => ({ node: null }),
                childAfter: () => ({ node: null }),
                content: { size: 0 },
              },
            },
            ranges: [],
          },
          storedMarks: null,
          schema: { marks: { link: linkMarkType } },
          doc: {
            textBetween: () => '',
            content: { size: 0 },
            nodeSize: 0,
            rangeHasMark: () => false,
            // nodesBetween calls callback with each node
            nodesBetween: vi
              .fn()
              .mockImplementation(
                (
                  _from: number,
                  _to: number,
                  cb: (node: { marks: unknown[] }) => void
                ) => {
                  cb({ marks: [{}] }); // triggers linkMark.isInSet
                }
              ),
            slice: vi.fn().mockReturnValue({
              content: { forEach: vi.fn() },
            }),
          },
          tr: fakeTr,
          reconfigure: () => ({}),
          plugins: [],
        };

        await component.openInsertLinkDialog();

        expect(dialogGatewayMock.openInsertLinkDialog).toHaveBeenCalledWith(
          expect.objectContaining({
            existingHref: 'https://selection-link.com',
          })
        );
      });
    });
  });

  describe('comments for a reader', () => {
    const clicked: CommentMarkAttrs = {
      commentId: 'c1',
      authorName: 'Alice',
      preview: 'Hi',
      messageCount: 1,
      resolved: false,
      createdAt: 1,
      localOnly: false,
      messages: null,
    };

    const render = async () => {
      canWriteSignal.set(false);
      fixture.detectChanges();
      await fixture.whenStable();
      const commentService = TestBed.inject(CommentService);
      commentService.commentClickEvent.set({
        attrs: clicked,
        coords: { x: 1, y: 2 },
      });
      fixture.detectChanges();
      await fixture.whenStable();
      return commentService;
    };
    const root = () => fixture.nativeElement as HTMLElement;
    const snapshotsButton = () =>
      root().querySelector('[data-testid="toolbar-snapshots"]');

    it('keeps the comments a project shows its readers', async () => {
      await render();

      expect(root().querySelector('app-editor-toolbar')).toBeTruthy();
      expect(
        root().querySelector('.editor-container')?.classList
      ).not.toContain('comments-hidden');
      expect(component.commentPopoverAttrs()).toEqual(clicked);
    });

    it('hides snapshots, which only a writer can restore', async () => {
      await render();

      expect(root().querySelector('.status-actions')).toBeTruthy();
      expect(snapshotsButton()).toBeNull();
    });

    it('hides comments a public link does not share', async () => {
      showCommentsSignal.set(false);
      const commentService = await render();

      // The toolbar would hold only the comments button
      expect(root().querySelector('app-editor-toolbar')).toBeNull();
      expect(root().querySelector('.editor-container')?.classList).toContain(
        'comments-hidden'
      );
      expect(component.commentPopoverAttrs()).toBeNull();
      expect(commentService.commentClickEvent()).toBeNull();
    });

    it('keeps the toolbar and snapshots for a writer', () => {
      showCommentsSignal.set(false);
      canWriteSignal.set(true);
      // Checked straight away: a writer's toolbar schedules a selection
      // update that would read this spec's stubbed editor state
      fixture.detectChanges();

      expect(root().querySelector('app-editor-toolbar')).toBeTruthy();
      expect(snapshotsButton()).toBeTruthy();
    });
  });

  describe('local comment replies', () => {
    const attrs = (messageCount: number): CommentMarkAttrs => ({
      commentId: 'c1',
      authorName: 'Alice',
      preview: 'Hi',
      messageCount,
      resolved: false,
      createdAt: 1,
      localOnly: true,
      messages: null,
    });

    it('stores the reply in the mark and refreshes the open popover', () => {
      const commentService = TestBed.inject(CommentService);
      const view = {} as EditorView;
      component.editor = { view, destroy: vi.fn() } as unknown as Editor;
      const addLocalReply = vi
        .spyOn(commentService, 'addLocalReply')
        .mockImplementation(() => undefined);
      vi.spyOn(commentService, 'getCommentMarks').mockReturnValue([attrs(2)]);
      component.commentPopoverAttrs.set(attrs(1));

      component.onLocalCommentReply({ commentId: 'c1', text: 'Reply' });

      expect(addLocalReply).toHaveBeenCalledWith(view, 'c1', 'Reply');
      expect(component.commentPopoverAttrs()?.messageCount).toBe(2);
    });

    it('leaves a popover for another comment alone', () => {
      const commentService = TestBed.inject(CommentService);
      component.editor = {
        view: {} as EditorView,
        destroy: vi.fn(),
      } as unknown as Editor;
      vi.spyOn(commentService, 'addLocalReply').mockImplementation(
        () => undefined
      );
      const other = { ...attrs(1), commentId: 'other' };
      component.commentPopoverAttrs.set(other);

      component.onLocalCommentReply({ commentId: 'c1', text: 'Reply' });

      expect(component.commentPopoverAttrs()).toBe(other);
    });
  });

  describe('deleting a local comment message', () => {
    const attrs = (messageCount: number): CommentMarkAttrs => ({
      commentId: 'c1',
      authorName: 'Alice',
      preview: 'Hi',
      messageCount,
      resolved: false,
      createdAt: 1,
      localOnly: true,
      messages: null,
    });

    it('deletes it from the mark and refreshes the open popover', () => {
      const commentService = TestBed.inject(CommentService);
      const view = {} as EditorView;
      component.editor = { view, destroy: vi.fn() } as unknown as Editor;
      const deleteLocalMessage = vi
        .spyOn(commentService, 'deleteLocalMessage')
        .mockImplementation(() => undefined);
      vi.spyOn(commentService, 'getCommentMarks').mockReturnValue([attrs(1)]);
      component.commentPopoverAttrs.set(attrs(2));

      component.onLocalCommentMessageDeleted({
        commentId: 'c1',
        messageId: 'm2',
      });

      expect(deleteLocalMessage).toHaveBeenCalledWith(view, 'c1', 'm2');
      expect(component.commentPopoverAttrs()?.messageCount).toBe(1);
    });

    it('closes the popover when the comment is gone', () => {
      const commentService = TestBed.inject(CommentService);
      component.editor = {
        view: {} as EditorView,
        destroy: vi.fn(),
      } as unknown as Editor;
      vi.spyOn(commentService, 'deleteLocalMessage').mockImplementation(
        () => undefined
      );
      vi.spyOn(commentService, 'getCommentMarks').mockReturnValue([]);
      component.commentPopoverAttrs.set(attrs(1));

      component.onLocalCommentMessageDeleted({
        commentId: 'c1',
        messageId: 'm1',
      });

      expect(component.commentPopoverAttrs()).toBeNull();
    });
  });

  describe('conversations', () => {
    let host: HTMLElement;
    let view: EditorView;

    function line(name: string, text: string) {
      return extendedSchema.nodes['speech'].create(
        { speakerName: name },
        extendedSchema.nodes['dialogue'].create(null, extendedSchema.text(text))
      );
    }

    function speakers(): string[] {
      const out: string[] = [];
      view.state.doc.forEach(node =>
        out.push(
          node.type.name === 'speech'
            ? `${node.attrs['speakerName']}${node.attrs['extension'] ? `/${node.attrs['extension']}` : ''}`
            : node.type.name
        )
      );
      return out;
    }

    beforeEach(() => {
      host = document.createElement('div');
      document.body.appendChild(host);
      const doc = extendedSchema.nodes['doc'].create(null, [
        line('Mara', 'Hi'),
        line('Tomas', 'Yo'),
      ]);
      view = new ProseMirrorView(host, {
        state: EditorState.create({ doc }),
      });
      // Let the component initialise first, then swap in a real view.
      fixture.detectChanges();
      component.editor = { view, destroy: vi.fn() } as unknown as Editor;
    });

    afterEach(() => {
      view.destroy();
      host.remove();
    });

    it('knows when the document is a conversation', () => {
      component.documentId = 'testuser:test-project:doc-1';
      expect(component.isConversationDoc()).toBe(false);
      (
        projectStateServiceMock.elements as ReturnType<typeof signal<Element[]>>
      ).set([
        {
          id: 'doc-1',
          name: 'Kitchen',
          metadata: { format: 'conversation' },
        } as unknown as Element,
      ]);
      expect(component.isConversationDoc()).toBe(true);
    });

    it('adds a line for a speaker picked from "Someone new"', () => {
      component.openAddSpeaker(new DOMRect());
      expect(component.speakerPicker()).toMatchObject({
        mode: 'add',
        cast: [
          { id: null, name: 'Mara' },
          { id: null, name: 'Tomas' },
        ],
      });
      component.onSpeakerPicked({ id: 'el-ana', name: 'Ana' });
      // The cursor is in Mara's line, so Ana answers right after it.
      expect(speakers()).toEqual(['Mara', 'Ana', 'Tomas']);
      expect(component.speakerPicker()).toBeNull();
    });

    it('changes a line from an avatar click', () => {
      const conversation = TestBed.inject(ConversationService);
      conversation.speakerClick.set({
        pos: 0,
        speaker: { id: null, name: 'Mara' },
        rect: new DOMRect(),
      });
      TestBed.tick();
      expect(component.speakerPicker()).toMatchObject({
        mode: 'change',
        pos: 0,
      });
      expect(conversation.speakerClick()).toBeNull();

      component.onSpeakerPicked({ id: null, name: 'Tomas' });
      expect(speakers()).toEqual(['Tomas', 'Tomas']);
    });

    it('ignores avatar clicks that no longer point at a line', () => {
      TestBed.inject(ConversationService).speakerClick.set({
        pos: 1,
        speaker: { id: null, name: 'Mara' },
        rect: new DOMRect(),
      });
      TestBed.tick();
      expect(component.speakerPicker()).toBeNull();
    });

    it('runs line actions from the picker', () => {
      const open = () =>
        component.speakerPicker.set({
          mode: 'change',
          anchor: new DOMRect(),
          cast: [],
          pos: 0,
          current: { id: null, name: 'Mara' },
          extension: null,
        });
      open();
      component.onSpeakerAction('offscreen');
      expect(speakers()).toEqual(['Mara/os', 'Tomas']);
      open();
      component.onSpeakerAction('voiceover');
      expect(speakers()).toEqual(['Mara/vo', 'Tomas']);
      open();
      component.onSpeakerAction('description');
      expect(speakers()).toEqual(['paragraph', 'Tomas']);
      component.speakerPicker.set({
        mode: 'change',
        anchor: new DOMRect(),
        cast: [],
        pos: view.state.doc.child(0).nodeSize,
        current: { id: null, name: 'Tomas' },
        extension: null,
      });
      component.onSpeakerAction('delete');
      expect(speakers()).toEqual(['paragraph']);
    });

    it('leaves the document alone when the line moved while the picker was open', () => {
      const open = () =>
        component.speakerPicker.set({
          mode: 'change',
          anchor: new DOMRect(),
          cast: [],
          pos: 0,
          current: { id: null, name: 'Ana' },
          extension: null,
        });
      open();
      component.onSpeakerPicked({ id: null, name: 'Tomas' });
      open();
      component.onSpeakerAction('delete');
      component.speakerPicker.set({
        mode: 'change',
        anchor: new DOMRect(),
        cast: [],
        pos: 9999,
        current: { id: null, name: 'Mara' },
        extension: null,
      });
      component.onSpeakerAction('delete');
      expect(speakers()).toEqual(['Mara', 'Tomas']);
      expect(component.speakerPicker()).toBeNull();
    });

    it('does nothing without an open picker', () => {
      component.onSpeakerPicked({ id: null, name: 'Ana' });
      component.onSpeakerAction('delete');
      expect(speakers()).toEqual(['Mara', 'Tomas']);
    });
  });

  describe('in a worldbuilding tab', () => {
    const documentId = proseTabDocumentId('testuser:test-project:hero', 'lore');

    beforeEach(() => {
      component.documentId = documentId;
      fixture.componentRef.setInput('embedded', true);
      fixture.detectChanges();
    });

    it('leaves what belongs to the whole element to the page', () => {
      const host = fixture.nativeElement as HTMLElement;
      const find = (id: string) => host.querySelector(`[data-testid="${id}"]`);
      expect(host.classList).toContain('embedded');
      expect(find('toolbar-zen-mode')).toBeNull();
      expect(find('toolbar-snapshots')).toBeNull();
      expect(find('status-bar-tags-button')).toBeNull();
      expect(find('document-sync-dot')).not.toBeNull();
    });

    it('looks the element up by its own id', () => {
      expect(component.documentId).toBe(documentId);
      expect(component.bareElementId()).toBe('hero');
    });

    it('starts relationships from the element, in the context of the tab', () => {
      const add = vi
        .spyOn(TestBed.inject(RelationshipService), 'addRelationship')
        .mockReturnValue({} as never);
      component.editor = {
        view: {
          state: EditorState.create({ schema: extendedSchema }),
          dispatch: vi.fn(),
          focus: vi.fn(),
        },
        destroy: vi.fn(),
      } as unknown as Editor;

      component.onElementSelected({
        element: { id: 'ada', name: 'Ada', type: 'WORLDBUILDING' },
      } as never);

      expect(add).toHaveBeenCalledWith('hero', 'ada', 'referenced-in', {
        displayText: 'Ada',
        documentContext: { documentId },
      });
    });
  });
});
