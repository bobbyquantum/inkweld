import { NO_ERRORS_SCHEMA } from '@angular/core';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { extendedSchema } from '@components/element-ref/extended-schema';
import { SettingsService } from '@services/core/settings.service';
import { SystemConfigService } from '@services/core/system-config.service';
import {
  AllSelection,
  EditorState,
  Selection,
  type Transaction,
} from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';
import { of, Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import {
  clickAfter,
  linesIn,
  OpenChapter,
  paragraph,
  type,
} from '../../../testing/open-chapter';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { EditorToolbarComponent } from './editor-toolbar.component';

// @bobbyquantum/ngx-editor, prosemirror-commands and prosemirror-schema-list
// are all mocked globally in setup-vitest.ts

describe('EditorToolbarComponent', () => {
  /** Swap the mock view for one holding a real document of paragraphs. */
  function useRealDocument(...paragraphs: string[]) {
    const view = {
      state: EditorState.create({
        doc: extendedSchema.node(
          'doc',
          null,
          paragraphs.map(text =>
            extendedSchema.node(
              'paragraph',
              null,
              text ? extendedSchema.text(text) : undefined
            )
          )
        ),
      }),
      dispatch: (tr: Transaction) => {
        view.state = view.state.apply(tr);
      },
      focus: vi.fn(),
    };
    component.editor = { view } as unknown as typeof component.editor;
    return view;
  }

  let component: EditorToolbarComponent;
  let fixture: ComponentFixture<EditorToolbarComponent>;
  let mockEditorView: {
    state: {
      schema: {
        cached: Record<string, unknown>;
        marks: Record<string, unknown>;
        nodes: Record<string, unknown>;
      };
      selection: {
        from: number;
        to: number;
        $from: unknown;
        $to: unknown;
        $head: unknown;
        $anchor: unknown;
        empty: boolean;
      };
      tr: {
        setBlockType: Mock;
        setNodeMarkup: Mock;
        lift: Mock;
        wrap: Mock;
        replaceSelectionWith: Mock;
        addMark: Mock;
        removeMark: Mock;
        setStoredMarks: Mock;
        scrollIntoView: Mock;
        insert: Mock;
        doc: {
          lastChild: unknown;
          content: { size: number };
          descendants: Mock;
        };
        docChanged: boolean;
      };
      doc: { nodesBetween: Mock; slice: Mock };
      storedMarks: null;
    };
    dispatch: Mock;
    focus: Mock;
  };
  let updateSubject: Subject<void>;

  beforeEach(async () => {
    updateSubject = new Subject<void>();

    // Create mock marks and nodes with proper structure
    const createMockMark = (name: string) => ({
      name,
      isInSet: vi.fn().mockReturnValue(false),
      create: vi.fn().mockReturnValue({ type: { name } }),
    });

    // A minimal ResolvedPos. `node(depth)` returns a node whose spec has no
    // `tableRole`, so prosemirror-tables treats the position as outside a
    // table — which is what the non-table tests expect.
    const createMockResolvedPos = () => ({
      pos: 0,
      depth: 0,
      marks: () => [],
      node: () => ({ type: { name: 'paragraph', spec: {} } }),
      blockRange: vi.fn().mockReturnValue(null),
    });

    const createMockNode = (name: string) => ({
      name,
      create: vi.fn().mockReturnValue({ type: { name } }),
      spec: { attrs: {} },
    });

    mockEditorView = {
      state: {
        schema: {
          // prosemirror-tables' tableNodeTypes() memoises on schema.cached,
          // so a real ProseMirror Schema always has this object.
          cached: {},
          marks: {
            strong: createMockMark('strong'),
            em: createMockMark('em'),
            u: createMockMark('u'),
            s: createMockMark('s'),
            code: createMockMark('code'),
            link: createMockMark('link'),
          },
          nodes: {
            heading: createMockNode('heading'),
            paragraph: createMockNode('paragraph'),
            bullet_list: createMockNode('bullet_list'),
            ordered_list: createMockNode('ordered_list'),
            list_item: createMockNode('list_item'),
            blockquote: createMockNode('blockquote'),
            horizontal_rule: createMockNode('horizontal_rule'),
            table: createMockNode('table'),
            table_row: createMockNode('table_row'),
            table_cell: createMockNode('table_cell'),
            table_header: createMockNode('table_header'),
          },
        },
        selection: {
          from: 0,
          to: 0,
          $from: createMockResolvedPos(),
          $to: {},
          // A real ProseMirror Selection always exposes $head and $anchor.
          // prosemirror-tables' isInTable() reads $head.depth, so leaving
          // them out throws inside the debounced selection-state update.
          $head: createMockResolvedPos(),
          $anchor: createMockResolvedPos(),
          empty: true,
        },
        tr: {
          setBlockType: vi.fn().mockReturnThis(),
          setNodeMarkup: vi.fn().mockReturnThis(),
          lift: vi.fn().mockReturnThis(),
          wrap: vi.fn().mockReturnThis(),
          replaceSelectionWith: vi.fn().mockReturnThis(),
          addMark: vi.fn().mockReturnThis(),
          removeMark: vi.fn().mockReturnThis(),
          setStoredMarks: vi.fn().mockReturnThis(),
          scrollIntoView: vi.fn().mockReturnThis(),
          insert: vi.fn().mockReturnThis(),
          // The doc left behind after replaceSelectionWith(table); the
          // trailing-paragraph guard inspects its last child.
          doc: {
            lastChild: null,
            content: { size: 10 },
            descendants: vi.fn(),
          },
          docChanged: false,
        },
        doc: {
          nodesBetween: vi.fn(),
          slice: vi.fn().mockReturnValue({ content: { forEach: vi.fn() } }),
        },
        storedMarks: null,
      },
      dispatch: vi.fn(),
      focus: vi.fn(),
    };

    const mockDialogRef = {
      afterClosed: () => of(undefined),
    } as unknown as MatDialogRef<unknown>;

    const mockDialog = {
      open: vi.fn().mockReturnValue(mockDialogRef),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), EditorToolbarComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialog, useValue: mockDialog },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EditorToolbarComponent);
    component = fixture.componentInstance;

    // Set up mock editor
    component.editor = {
      view: mockEditorView,
      update: updateSubject.asObservable(),
      destroy: vi.fn(),
    } as unknown as typeof component.editor;

    fixture.detectChanges();
  });

  afterEach(() => {
    updateSubject.complete();
    vi.useRealTimers();
  });

  it('gives every icon-only toolbar button an accessible name', () => {
    const buttons = Array.from(
      (
        fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>('button')
    );
    const unnamed = buttons.filter(
      button =>
        !button.getAttribute('aria-label')?.trim() &&
        !button.textContent?.replace(/\s+/g, '').length
    );

    expect(buttons.length).toBeGreaterThan(10);
    expect(unnamed).toEqual([]);
    expect(
      fixture.nativeElement
        .querySelector('[data-testid="toolbar-undo"]')
        .getAttribute('aria-label')
    ).toBe('Undo (Ctrl+Z)');
  });

  it.each([
    'toggleBold',
    'toggleItalic',
    'toggleUnderline',
    'toggleStrike',
    'toggleCode',
    'toggleBulletList',
    'toggleOrderedList',
    'toggleBlockquote',
    'undo',
    'redo',
  ] as const)('should run %s and refocus the editor', name => {
    vi.useFakeTimers();
    component[name]();
    vi.runAllTimers();
    expect(mockEditorView.focus).toHaveBeenCalled();
  });

  describe('Undo and Redo', () => {
    let view: EditorView;

    beforeEach(() => {
      view = OpenChapter.with(paragraph('The ferry left.')).openEditor();
      component.editor = { view } as unknown as typeof component.editor;
      vi.useFakeTimers();
    });

    /** What can be seen a moment after the editor has changed. */
    const settle = () => {
      updateSubject.next();
      vi.runAllTimers();
      fixture.detectChanges();
    };

    const button = (testId: string) =>
      document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;

    /** Which of the two is greyed out. */
    const greyed = (place: 'toolbar' | 'overflow') =>
      ['undo', 'redo'].filter(name =>
        button(`${place}-${name}`).matches(':disabled, [aria-disabled="true"]')
      );

    it('are greyed out as long as they would do nothing', () => {
      settle();
      expect(greyed('toolbar')).toEqual(['undo', 'redo']);

      clickAfter(view, 'left');
      type(view, ' late');
      settle();
      expect(greyed('toolbar')).toEqual(['redo']);

      button('toolbar-undo').click();
      settle();
      expect(linesIn(view)).toEqual(['The ferry left.']);
      expect(greyed('toolbar')).toEqual(['undo']);

      button('toolbar-redo').click();
      settle();
      expect(linesIn(view)).toEqual(['The ferry left late.']);
      expect(greyed('toolbar')).toEqual(['redo']);
    });

    it('do the same in the menu of a narrow toolbar', () => {
      clickAfter(view, 'left');
      type(view, ' late');
      settle();
      component.overflowGroups.set(new Set(['history']));
      fixture.detectChanges();
      const openMenu = () => {
        button('toolbar-overflow-btn').click();
        fixture.detectChanges();
      };
      openMenu();
      expect(greyed('overflow')).toEqual(['redo']);

      button('overflow-undo').click();
      settle();
      expect(linesIn(view)).toEqual(['The ferry left.']);
      openMenu();
      expect(greyed('overflow')).toEqual(['undo']);

      button('overflow-redo').click();
      settle();
      expect(linesIn(view)).toEqual(['The ferry left late.']);
    });

    it('do nothing while the toolbar is disabled', () => {
      clickAfter(view, 'left');
      type(view, ' late');
      component.disabled = true;
      component.undo();
      expect(linesIn(view)).toEqual(['The ferry left late.']);
    });
  });

  describe('Headings', () => {
    it('should set heading level 1', () => {
      vi.useFakeTimers();
      component.setHeading(1);
      vi.runAllTimers();
      expect(mockEditorView.state.tr.setBlockType).toHaveBeenCalled();
      expect(mockEditorView.dispatch).toHaveBeenCalled();
      expect(mockEditorView.focus).toHaveBeenCalled();
    });

    it('should convert to paragraph when level is 0', () => {
      component.setHeading(0);
      expect(mockEditorView.state.tr.setBlockType.mock.calls[0][2]).toBe(
        mockEditorView.state.schema.nodes['paragraph']
      );
      expect(mockEditorView.dispatch).toHaveBeenCalled();
    });

    it('should return correct heading label', () => {
      // Default is 0 (paragraph)
      expect(component.getHeadingLabel()).toBe('P');
    });
  });

  describe('Insert Operations', () => {
    it('should insert a horizontal rule and carry on below it', () => {
      const view = useRealDocument('above');
      view.state = view.state.apply(
        view.state.tr.setSelection(Selection.atEnd(view.state.doc))
      );
      component.insertHorizontalRule();
      expect(view.state.doc.toString()).toBe(
        'doc(paragraph("above"), horizontal_rule, paragraph)'
      );
      expect(view.state.selection.$from.index(0)).toBe(2);
    });

    it('should clear formatting', () => {
      const view = useRealDocument('bold');
      const strong = view.state.schema.marks['strong'].create();
      const tr = view.state.tr.addMark(1, 5, strong);
      view.state = view.state.apply(tr.setSelection(new AllSelection(tr.doc)));
      component.clearFormatting();
      expect(view.state.doc.toString()).toBe('doc(paragraph("bold"))');
    });
  });

  describe('Tables', () => {
    it('should insert a table with a header row and put the cursor in it', () => {
      const view = useRealDocument('');
      component.insertTable(3, 2);

      const table = view.state.doc.firstChild!;
      expect(table.childCount).toBe(3);
      const cellTypes = (row: number) =>
        table.child(row).children.map(cell => cell.type.name);
      expect(cellTypes(0)).toEqual(['table_header', 'table_header']);
      expect(cellTypes(2)).toEqual(['table_cell', 'table_cell']);
      expect(view.state.selection.$from.node(3)).toBe(table.child(0).child(0));
    });

    it('should append a trailing paragraph when the table ends the document', () => {
      const view = useRealDocument('');
      component.insertTable();
      expect(view.state.doc.childCount).toBe(2);
      expect(view.state.doc.lastChild!.type.name).toBe('paragraph');
    });

    it('should not append a paragraph when content already follows the table', () => {
      const view = useRealDocument('', 'after');
      component.insertTable();
      expect(view.state.doc.childCount).toBe(2);
      expect(view.state.doc.lastChild!.textContent).toBe('after');
    });

    it('should put a table inserted from a cell below the whole table', () => {
      const view = useRealDocument('');
      component.insertTable(2, 2);
      const first = view.state.doc.firstChild!;
      component.insertTable(3, 3);

      const { doc, selection } = view.state;
      expect(doc.firstChild!.eq(first)).toBe(true);
      expect(doc.child(1).childCount).toBe(3);
      expect(selection.$from.node(1)).toBe(doc.child(1));
      expect(doc.lastChild!.type.name).toBe('paragraph');
    });

    it('should do nothing when the schema has no table nodes', () => {
      delete mockEditorView.state.schema.nodes['table'];
      component.insertTable();
      expect(mockEditorView.dispatch).not.toHaveBeenCalled();
    });

    it('should not insert a table while disabled', () => {
      component.disabled = true;
      component.insertTable();
      expect(mockEditorView.dispatch).not.toHaveBeenCalled();
    });

    it.each([
      ['addRowBefore'],
      ['addRowAfter'],
      ['deleteRow'],
      ['addColumnBefore'],
      ['addColumnAfter'],
      ['deleteColumn'],
      ['mergeCells'],
      ['splitCell'],
      ['toggleHeaderRow'],
      ['toggleHeaderColumn'],
      ['deleteTable'],
    ])('should run the %s command and refocus the editor', name => {
      // prosemirror-tables is not mocked: outside a table each command
      // correctly reports "not applicable" and dispatches nothing. What the
      // toolbar owns is running the command without throwing and handing
      // focus back to the editor afterwards.
      vi.useFakeTimers();
      expect(() =>
        (component[name as keyof typeof component] as () => void).call(
          component
        )
      ).not.toThrow();
      vi.runAllTimers();
      expect(mockEditorView.focus).toHaveBeenCalled();
    });

    it('should not run table commands while disabled', () => {
      component.disabled = true;
      component.addRowAfter();
      component.deleteTable();
      // execCommand returns before touching the view at all.
      expect(mockEditorView.focus).not.toHaveBeenCalled();
      expect(mockEditorView.dispatch).not.toHaveBeenCalled();
    });

    it('should report inTable as false outside a table', () => {
      expect(component.inTable()).toBe(false);
    });
  });

  describe('Edge Cases', () => {
    it('should handle missing editor view gracefully', () => {
      component.editor = { view: null } as unknown as typeof component.editor;

      // These should not throw
      expect(() => component.toggleBold()).not.toThrow();
      expect(() => component.setHeading(1)).not.toThrow();
      expect(() => component.insertHorizontalRule()).not.toThrow();
      expect(() => component.undo()).not.toThrow();
    });

    it('should handle missing mark types gracefully', () => {
      mockEditorView.state.schema.marks = {};
      component.editor = {
        view: mockEditorView,
        update: updateSubject.asObservable(),
      } as unknown as typeof component.editor;

      // Should not throw even with missing marks
      expect(() => component.toggleBold()).not.toThrow();
    });
  });

  // ============================================================
  // Link / Image / Alignment commands
  // ============================================================

  describe('Link Operations', () => {
    it('should emit insertLinkClick when insertLink is called', () => {
      const spy = vi.fn();
      component.insertLinkClick.subscribe(spy);
      component.insertLink();
      expect(spy).toHaveBeenCalled();
    });

    it('should not emit insertLinkClick when toolbar is disabled', () => {
      const spy = vi.fn();
      component.insertLinkClick.subscribe(spy);
      component.disabled = true;
      component.insertLink();
      expect(spy).not.toHaveBeenCalled();
    });

    it('should not remove a link while disabled', () => {
      component.disabled = true;
      component.removeLink();
      expect(mockEditorView.dispatch).not.toHaveBeenCalled();
    });

    it('should not throw when removeLink is called and editor view is null', () => {
      component.editor = { view: null } as unknown as typeof component.editor;
      expect(() => component.removeLink()).not.toThrow();
    });

    it('should dispatch removeMark when removeLink is called', () => {
      vi.useFakeTimers();
      component.removeLink();
      vi.runAllTimers();
      expect(mockEditorView.dispatch).toHaveBeenCalled();
    });
  });

  describe('Image Insert', () => {
    it('should emit insertImageClick when insertImage is called', () => {
      const spy = vi.fn();
      component.insertImageClick.subscribe(spy);
      component.insertImage();
      expect(spy).toHaveBeenCalled();
    });
  });

  describe('Alignment', () => {
    it('should not dispatch when disabled', () => {
      component.disabled = true;
      component.setAlign('center');
      expect(mockEditorView.dispatch).not.toHaveBeenCalled();
    });

    it('should not throw when editor view is null', () => {
      component.editor = { view: null } as unknown as typeof component.editor;
      expect(() => component.setAlign('center')).not.toThrow();
    });

    it('should dispatch when alignment changes and doc changed', () => {
      mockEditorView.state.tr.docChanged = true;
      component.setAlign('center');
      expect(mockEditorView.dispatch).toHaveBeenCalled();
    });
  });

  describe('Comments toggle', () => {
    it('names the add-comment shortcut to a writer', () => {
      expect(component.commentTooltipKey).toBe(
        'editor.toolbar.commentsTooltip'
      );
    });

    it('names the Mac shortcut on a Mac', () => {
      const userAgent = vi
        .spyOn(navigator, 'userAgent', 'get')
        .mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)');
      try {
        const mac = TestBed.createComponent(
          EditorToolbarComponent
        ).componentInstance;
        expect(mac.commentTooltipKey).toBe('editor.toolbar.commentsTooltipMac');
      } finally {
        userAgent.mockRestore();
      }
    });

    it("doesn't offer a reader a shortcut they can't use", () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      expect(component.commentTooltipKey).toBe('editor.comments.panelTitle');
    });
  });

  describe('onMenuClosed', () => {
    it('should refocus editor when menu closes', () => {
      vi.useFakeTimers();
      component.onMenuClosed();
      vi.runAllTimers();
      expect(mockEditorView.focus).toHaveBeenCalled();
    });
  });

  // ============================================================
  // Overflow System Tests
  // ============================================================

  describe('Overflow System', () => {
    describe('isOverflowed()', () => {
      it('should return true for a group that is in overflowGroups', () => {
        component.overflowGroups.set(new Set(['history', 'insert']));
        expect(component.isOverflowed('history')).toBe(true);
        expect(component.isOverflowed('insert')).toBe(true);
        expect(component.isOverflowed('lists')).toBe(false);
      });
    });

    describe('hasOverflow computed', () => {
      it('should be false when no groups have overflowed', () => {
        component.overflowGroups.set(new Set());
        expect(component.hasOverflow()).toBe(false);
      });

      it('should be true when at least one group has overflowed', () => {
        component.overflowGroups.set(new Set(['history']));
        expect(component.hasOverflow()).toBe(true);
      });
    });

    describe('recalculateOverflow()', () => {
      it('should clear overflow when disabled', () => {
        component.overflowGroups.set(new Set(['history', 'insert']));
        component.disabled = true;
        component.recalculateOverflow();
        expect(component.overflowGroups().size).toBe(0);
      });

      it('should not throw when toolbarEl is not available', () => {
        // Simulate missing element (e.g. in server-side rendering)
        const original = component.toolbarEl;
        (component as unknown as { toolbarEl: null }).toolbarEl = null!;
        expect(() => component.recalculateOverflow()).not.toThrow();
        (component as unknown as { toolbarEl: typeof original }).toolbarEl =
          original;
      });

      it('should not change overflow when container has zero width', () => {
        vi.useFakeTimers();
        // offsetWidth returns 0 by default in jsdom
        component.overflowGroups.set(new Set(['history']));
        component.recalculateOverflow();
        // requestAnimationFrame callback fires — but offsetWidth is 0, so no change
        vi.runAllTimers();
        expect(component.isOverflowed('history')).toBe(true);
      });

      it('should overflow lower-priority groups first when space is insufficient', () => {
        vi.useFakeTimers();
        const el = component.toolbarEl.nativeElement;

        // Give the container a defined width. 300px leaves enough room
        // (after padding + reserved overflow-button width) for history
        // (highest priority) to stay while lower-priority groups overflow.
        Object.defineProperty(el, 'offsetWidth', {
          value: 300,
          configurable: true,
        });

        // Simulate visible group elements with non-zero widths
        const makeGroupEl = (width: number) =>
          ({
            offsetWidth: width,
            classList: { contains: () => false },
          }) as unknown as HTMLElement;

        vi.spyOn(el, 'querySelector').mockImplementation((sel: string) => {
          if (
            sel.includes('data-toolbar-group') ||
            sel.includes('data-toolbar-divider')
          ) {
            return makeGroupEl(50);
          }
          return null;
        });

        vi.spyOn(el, 'querySelectorAll').mockImplementation((_sel: string) => {
          return [{ offsetWidth: 40 }] as unknown as NodeListOf<Element>;
        });

        component.recalculateOverflow();
        // Flush double requestAnimationFrame
        vi.runAllTimers();

        // insert (lowest priority) should be overflowed first;
        // history is now highest priority and should stay visible.
        // Total = 6 groups * (50 + 50) = 600; available ≈ 300 - padding
        // - 44 overflow reserve ≈ ~180, so lower-priority groups overflow
        // but history stays.
        const overflow = component.overflowGroups();
        expect(overflow.has('insert')).toBe(true);
        expect(overflow.has('history')).toBe(false);
      });

      it('should budget for flex gaps so the row never bleeds into the pinned-toggle reservation', () => {
        vi.useFakeTimers();
        const el = component.toolbarEl.nativeElement;

        // jsdom reports no padding, so available = 300 - 44 = 256.
        Object.defineProperty(el, 'offsetWidth', {
          value: 300,
          configurable: true,
        });

        // 6 groups * 42 = 252 of cached width fits in 256 on its own, but
        // once the 4px flex gaps between the 12 children (44px) are budgeted
        // the row no longer fits and the lowest-priority group must move
        // into the overflow menu.
        vi.spyOn(el, 'querySelector').mockImplementation((sel: string) => {
          if (sel.includes('data-toolbar-group')) {
            return {
              offsetWidth: 42,
              classList: { contains: () => false },
            } as unknown as Element;
          }
          if (sel.includes('data-toolbar-divider')) {
            return { offsetWidth: 0 } as unknown as Element;
          }
          return null;
        });

        component.recalculateOverflow();
        vi.runAllTimers();

        expect(component.isOverflowed('insert')).toBe(true);
        expect(component.isOverflowed('history')).toBe(false);
      });

      it('should recalculate overflow when the auto-review feature flag flips', async () => {
        const config = TestBed.inject(SystemConfigService);
        // Auto-Review only shows for a user who has chosen "Allow AI".
        const settings = TestBed.inject(SettingsService);
        settings.setAiAllowed(true);
        const spy = vi.spyOn(component, 'recalculateOverflow');

        const features = config.systemFeatures();
        (
          config as unknown as {
            systemFeaturesSignal: { set: (value: unknown) => void };
          }
        ).systemFeaturesSignal.set({ ...features, aiAutoReview: true });

        fixture.detectChanges();
        await fixture.whenStable();

        expect(spy).toHaveBeenCalled();
        settings.setAiAllowed(false);
      });

      it('should clear overflow when all groups fit (using cache)', () => {
        vi.useFakeTimers();
        component.overflowGroups.set(new Set(['history', 'insert']));

        const el = component.toolbarEl.nativeElement;
        Object.defineProperty(el, 'offsetWidth', {
          value: 2000,
          configurable: true,
        });

        // Pre-populate the cache with small natural widths for all groups
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('formatting', 10);
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('heading', 10);
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('alignment', 10);
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('lists', 10);
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('insert', 10);
        (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths.set('history', 10);

        // Simulate visible groups with small widths (so cache stays at 10)
        vi.spyOn(el, 'querySelector').mockImplementation((sel: string) => {
          if (sel.includes('data-toolbar-group')) {
            return {
              offsetWidth: 10,
              classList: { contains: () => false },
            } as unknown as Element;
          }
          if (sel.includes('data-toolbar-divider')) {
            return { offsetWidth: 0 } as unknown as Element;
          }
          return null;
        });

        vi.spyOn(el, 'querySelectorAll').mockImplementation(
          () => [] as unknown as NodeListOf<Element>
        );

        component.recalculateOverflow();
        vi.runAllTimers();

        // Total width = 6 * 10 = 60, available = 2000 - 44 = 1956 → all fit
        expect(component.overflowGroups().size).toBe(0);
      });
    });

    describe('initResizeObserver()', () => {
      it('should disconnect the observer on destroy', () => {
        const disconnect = vi.fn();
        vi.stubGlobal(
          'ResizeObserver',
          class {
            observe = vi.fn();
            disconnect = disconnect;
          }
        );
        component.initResizeObserver();
        component.ngOnDestroy();
        vi.unstubAllGlobals();
        expect(disconnect).toHaveBeenCalled();
      });

      it('should skip initialisation when ResizeObserver is unavailable', () => {
        const original = (globalThis as Record<string, unknown>)[
          'ResizeObserver'
        ];
        delete (globalThis as Record<string, unknown>)['ResizeObserver'];

        expect(() => component.initResizeObserver()).not.toThrow();

        (globalThis as Record<string, unknown>)['ResizeObserver'] = original;
      });
    });

    describe('seedGroupWidthCache()', () => {
      it('should not throw when toolbarEl is not available', () => {
        const original = component.toolbarEl;
        (component as unknown as { toolbarEl: null }).toolbarEl = null!;
        expect(() => component.seedGroupWidthCache()).not.toThrow();
        (component as unknown as { toolbarEl: typeof original }).toolbarEl =
          original;
      });

      it('should populate groupNaturalWidths from visible groups', () => {
        vi.useFakeTimers();
        const el = component.toolbarEl.nativeElement;

        // Simulate visible groups with known widths
        vi.spyOn(el, 'querySelector').mockImplementation((sel: string) => {
          if (sel.includes('data-toolbar-group')) {
            return { offsetWidth: 80 } as unknown as Element;
          }
          if (sel.includes('data-toolbar-divider')) {
            return { offsetWidth: 12 } as unknown as Element;
          }
          return null;
        });

        component.seedGroupWidthCache();
        vi.runAllTimers();

        const cache = (
          component as unknown as { groupNaturalWidths: Map<string, number> }
        ).groupNaturalWidths;
        expect(cache.get('formatting')).toBe(92); // 80 + 12
        expect(cache.get('history')).toBe(92);
      });
    });

    describe('Template overflow rendering', () => {
      /** Force all groups into the overflow menu and re-render */
      async function setAllGroupsOverflowed(): Promise<void> {
        component.overflowGroups.set(
          new Set([
            'formatting',
            'heading',
            'alignment',
            'lists',
            'insert',
            'history',
          ])
        );
        fixture.detectChanges();
        await fixture.whenStable();
      }

      it('should mark overflow groups with CSS class when overflowed', async () => {
        await setAllGroupsOverflowed();

        const el = fixture.nativeElement as HTMLElement;

        // Verify overflow state via signals
        expect(component.isOverflowed('history')).toBe(true);
        expect(component.isOverflowed('insert')).toBe(true);
        expect(component.isOverflowed('lists')).toBe(true);
        expect(component.isOverflowed('alignment')).toBe(true);
        expect(component.isOverflowed('heading')).toBe(true);
        expect(component.isOverflowed('formatting')).toBe(true);
        expect(component.hasOverflow()).toBe(true);

        expect(
          el.querySelector('[data-testid="toolbar-overflow-btn"]')
        ).not.toBeNull();

        // Toolbar groups ARE in the DOM (for measurement) but have the hidden class
        const historyEl = el.querySelector('[data-toolbar-group="history"]');
        expect(historyEl).not.toBeNull();
        expect(historyEl!.classList.contains('toolbar-group--hidden')).toBe(
          true
        );
      });

      it('should show all groups without hidden class when none are overflowed', async () => {
        component.overflowGroups.set(new Set());
        fixture.detectChanges();
        await fixture.whenStable();

        const el = fixture.nativeElement as HTMLElement;

        // All groups should be present and visible
        const groupNames = [
          'formatting',
          'heading',
          'alignment',
          'lists',
          'insert',
          'history',
        ] as const;
        for (const name of groupNames) {
          const groupEl = el.querySelector(`[data-toolbar-group="${name}"]`);
          expect(groupEl).not.toBeNull();
          expect(groupEl!.classList.contains('toolbar-group--hidden')).toBe(
            false
          );
        }

        // No overflow button
        expect(
          el.querySelector('[data-testid="toolbar-overflow-btn"]')
        ).toBeNull();
      });
    });
  });
});
