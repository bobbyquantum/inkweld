import {
  NO_ERRORS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { phonePage } from '../../../testing/visible-area';
import { EditorFloatingMenuComponent } from './editor-floating-menu.component';

// @bobbyquantum/ngx-editor and prosemirror-commands are mocked globally in setup-vitest.ts

describe('EditorFloatingMenuComponent', () => {
  let component: EditorFloatingMenuComponent;
  let fixture: ComponentFixture<EditorFloatingMenuComponent>;
  let mockEditorView: {
    state: {
      schema: { marks: Record<string, unknown> };
      selection: {
        from: number;
        to: number;
        $from: unknown;
        empty: boolean;
        ranges: unknown[];
      };
      tr: { addMark: Mock; removeMark: Mock };
      doc: { rangeHasMark: Mock; nodesBetween: Mock; slice: Mock };
      storedMarks: null;
    };
    dispatch: Mock;
    focus: Mock;
    coordsAtPos: Mock;
    hasFocus: Mock;
    editable: boolean;
  };
  let updateSubject: Subject<void>;
  let page: ReturnType<typeof phonePage>;

  beforeEach(async () => {
    page = phonePage();
    updateSubject = new Subject<void>();

    const createMockMark = (name: string) => ({
      name,
      isInSet: vi.fn().mockReturnValue(false),
      create: vi.fn().mockReturnValue({ type: { name } }),
    });

    mockEditorView = {
      state: {
        schema: {
          marks: {
            strong: createMockMark('strong'),
            em: createMockMark('em'),
            u: createMockMark('u'),
            s: createMockMark('s'),
            link: createMockMark('link'),
          },
        },
        selection: {
          from: 0,
          to: 5,
          $from: { marks: () => [] },
          empty: false,
          ranges: [],
        },
        tr: {
          addMark: vi.fn().mockReturnThis(),
          removeMark: vi.fn().mockReturnThis(),
        },
        doc: {
          rangeHasMark: vi.fn().mockReturnValue(false),
          nodesBetween: vi.fn(),
          slice: vi.fn().mockReturnValue({ content: { forEach: vi.fn() } }),
        },
        storedMarks: null,
      },
      dispatch: vi.fn(),
      focus: vi.fn(),
      coordsAtPos: vi
        .fn()
        .mockReturnValue({ top: 100, bottom: 120, left: 200, right: 250 }),
      hasFocus: vi.fn().mockReturnValue(true),
      editable: true,
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), EditorFloatingMenuComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [provideZonelessChangeDetection(), page.provider],
    }).compileComponents();

    fixture = TestBed.createComponent(EditorFloatingMenuComponent);
    component = fixture.componentInstance;

    component.editor = {
      view: mockEditorView,
      update: updateSubject.asObservable(),
      destroy: vi.fn(),
    } as unknown as typeof component.editor;

    fixture.detectChanges();
  });

  afterEach(() => {
    updateSubject.complete();
  });

  it('names every formatting button after its tooltip', () => {
    const buttons = Array.from(
      (
        fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>('button')
    );

    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')?.trim()).toBeTruthy();
    }
  });

  it.each([
    'toggleBold',
    'toggleItalic',
    'toggleUnderline',
    'toggleStrike',
  ] as const)('should focus the editor after %s', name => {
    component[name]();
    expect(mockEditorView.focus).toHaveBeenCalled();
  });

  describe('link toggle', () => {
    it('should emit insertLink when toggleLink is called', () => {
      const spy = vi.fn();
      component.insertLink.subscribe(spy);
      component.toggleLink();
      expect(spy).toHaveBeenCalled();
    });

    it('should hide the menu when toggleLink is called', () => {
      type PositionState = { visible: boolean };
      const comp = component as unknown as {
        positionState: ReturnType<
          typeof import('@angular/core').signal<PositionState>
        >;
      };
      // Make menu visible first
      comp.positionState.update((s: PositionState) => ({
        ...s,
        visible: true,
      }));
      component.toggleLink();
      expect(comp.positionState().visible).toBe(false);
    });
  });

  describe('state updates', () => {
    it('should update state when editor emits update', () => {
      mockEditorView.state.doc.rangeHasMark.mockReturnValue(true);

      updateSubject.next();
      fixture.detectChanges();

      // State should be updated based on rangeHasMark returning true
      expect(component.isBold()).toBe(true);
    });

    it('shows for a selection, but not in read-only text', () => {
      const visible = () =>
        (
          component as unknown as { positionState: () => { visible: boolean } }
        ).positionState().visible;
      updateSubject.next();
      expect(visible()).toBe(true);

      // Read-only text can be selected to copy it; nothing here applies
      mockEditorView.editable = false;
      updateSubject.next();
      expect(visible()).toBe(false);
    });

    describe('with a finger', () => {
      const place = () => (fixture.nativeElement as HTMLElement).style;
      const top = () => parseFloat(place().top);

      /** Selects from one line of the page to another one. */
      const select = (first: number, last = first) => {
        mockEditorView.coordsAtPos.mockImplementation((pos: number) => {
          const line =
            pos === mockEditorView.state.selection.from ? first : last;
          return { top: line, bottom: line + 20, left: 200, right: 250 };
        });
        updateSubject.next();
        fixture.detectChanges();
      };

      beforeEach(() => {
        vi.stubGlobal('matchMedia', (query: string) => ({
          matches: query === '(pointer: coarse)',
        }));
      });

      it('opens below the selection, but never behind the keyboard', () => {
        select(400);
        expect(top()).toBe(452);

        page.openKeyboard();
        fixture.detectChanges();
        expect(top()).toBe(352);

        page.closeKeyboard();
        fixture.detectChanges();
        expect(top()).toBe(452);
      });

      it('stays inside a page that is narrower than the window', () => {
        mockEditorView.coordsAtPos.mockReturnValue({
          top: 400,
          bottom: 420,
          left: 380,
          right: 400,
        });
        updateSubject.next();
        fixture.detectChanges();
        expect(place().left).toBe('182px');
      });

      it('stays in sight when an iPhone has moved the page up', () => {
        page.openKeyboard(200);

        select(500);
        expect(top()).toBe(552);

        select(210, 640);
        expect(top()).toBe(210);
      });
    });
  });
});
