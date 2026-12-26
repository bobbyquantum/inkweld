import {
  NO_ERRORS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { NodeSelection } from 'prosemirror-state';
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
import { extendedSchema } from '../element-ref/extended-schema';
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

  beforeEach(async () => {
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
      providers: [provideZonelessChangeDetection()],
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

  it('stays away from a selected block without text', () => {
    const { nodes } = extendedSchema;
    const doc = nodes['doc'].create(null, [
      nodes['story_step'].create({ kind: 'else' }),
    ]);
    const selection = NodeSelection.create(doc, 0);
    Object.assign(mockEditorView.state, { selection });
    mockEditorView.coordsAtPos.mockClear();
    component['updatePosition']();
    expect(component['positionState']().visible).toBe(false);
    expect(mockEditorView.coordsAtPos).not.toHaveBeenCalled();
  });

  it('stays away once the editor has closed', () => {
    Object.assign(mockEditorView, { isDestroyed: true });
    mockEditorView.coordsAtPos.mockClear();
    component['updatePosition']();
    expect(mockEditorView.coordsAtPos).not.toHaveBeenCalled();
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

    it('should prefer below-selection placement on coarse pointers', () => {
      const matchMediaSpy = vi
        .spyOn(globalThis, 'matchMedia')
        .mockImplementation((query: string) => ({
          matches: query === '(pointer: coarse)',
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }));

      updateSubject.next();
      fixture.detectChanges();

      const position = (
        component as unknown as { positionState: () => { top: number } }
      ).positionState();
      expect(position.top).toBeGreaterThan(120);

      matchMediaSpy.mockRestore();
    });
  });
});
