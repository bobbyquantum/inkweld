import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CommandRegistryService } from '../../services/core/command-registry.service';
import {
  type QuickOpenResult,
  QuickOpenService,
} from '../../services/core/quick-open.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';
import {
  QuickOpenDialogComponent,
  type QuickOpenDialogData,
} from './quick-open-dialog.component';

describe('QuickOpenDialogComponent', () => {
  let component: QuickOpenDialogComponent;
  let fixture: ComponentFixture<QuickOpenDialogComponent>;
  let mockDialogRef: { close: ReturnType<typeof vi.fn> };
  let mockQuickOpenService: {
    search: ReturnType<typeof vi.fn>;
    hasProject: ReturnType<typeof vi.fn>;
  };
  let unregisterCommands: (() => void) | undefined;
  let mockProjectState: {
    openDocument: ReturnType<typeof vi.fn>;
    project: ReturnType<typeof vi.fn>;
  };
  let mockWorldbuildingService: {
    getSchemaById: ReturnType<typeof vi.fn>;
  };

  const mockProject: Project = {
    id: 'project-1',
    title: 'Test Project',
    slug: 'test-project',
    username: 'testuser',
  } as Project;

  const mockElements: Element[] = [
    {
      id: 'doc-1',
      name: 'Introduction',
      type: ElementType.Item,
      level: 0,
      parentId: null,
      expandable: false,
      order: 0,
      version: 1,
      metadata: {},
    },
    {
      id: 'doc-2',
      name: 'Chapter One',
      type: ElementType.Item,
      level: 0,
      parentId: null,
      expandable: false,
      order: 1,
      version: 1,
      metadata: {},
    },
    {
      id: 'wb-1',
      name: 'Main Character',
      type: ElementType.Worldbuilding,
      level: 0,
      parentId: null,
      expandable: false,
      order: 2,
      version: 1,
      schemaId: 'character-v1',
      metadata: {},
    },
  ];

  const mockSearchResults: QuickOpenResult[] = [
    {
      element: mockElements[0],
      matchPositions: [0, 1, 2, 3, 4],
      score: 100,
      path: '',
      isRecent: true,
    },
    {
      element: mockElements[1],
      matchPositions: [],
      score: 50,
      path: '',
      isRecent: false,
    },
  ];

  async function setup(data?: QuickOpenDialogData): Promise<void> {
    // jsdom has no scrollIntoView; the CDK listbox scrolls the option it
    // makes active on click.
    Element.prototype.scrollIntoView ??= () => undefined;
    TestBed.resetTestingModule();
    mockDialogRef = {
      close: vi.fn(),
    };

    mockQuickOpenService = {
      search: vi.fn().mockReturnValue(mockSearchResults),
      hasProject: vi.fn().mockReturnValue(true),
    };

    mockProjectState = {
      openDocument: vi.fn(),
      project: vi.fn().mockReturnValue(mockProject),
    };

    mockWorldbuildingService = {
      getSchemaById: vi.fn().mockReturnValue({ icon: 'person' }),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), QuickOpenDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data ?? null },
        { provide: QuickOpenService, useValue: mockQuickOpenService },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: WorldbuildingService, useValue: mockWorldbuildingService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(QuickOpenDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await setup();
  });

  afterEach(() => {
    unregisterCommands?.();
    unregisterCommands = undefined;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('search', () => {
    it('should update search query on input', () => {
      component.onSearchChange('test');
      expect(component.searchQuery()).toBe('test');
    });

    it('should reset selection index when query changes', () => {
      component.onSearchChange('intro');
      expect(component.selectedIndex()).toBe(0);
    });

    it('should call search service on query change', () => {
      component.onSearchChange('test');
      // Trigger computed evaluation
      component.results();
      expect(mockQuickOpenService.search).toHaveBeenCalledWith('test');
    });
  });

  describe('result selection', () => {
    it('should select result and close dialog on click', () => {
      const result = mockSearchResults[0];
      component.onResultClick(result, 0);

      expect(mockProjectState.openDocument).toHaveBeenCalledWith(
        result.element
      );
      expect(mockDialogRef.close).toHaveBeenCalledWith({
        element: result.element,
      });
    });

    it('should update selected index on mouse enter', () => {
      document.dispatchEvent(new MouseEvent('mousemove'));
      component.onResultMouseEnter(1);
      expect(component.selectedIndex()).toBe(1);
    });

    it('keeps the best match selected when results appear under a still pointer', () => {
      document.dispatchEvent(new MouseEvent('mousemove'));
      component.onSearchChange('a');
      component.onResultMouseEnter(1);
      expect(component.selectedIndex()).toBe(0);
    });

    it('should not select undefined result', () => {
      component.selectResult(undefined);
      expect(mockProjectState.openDocument).not.toHaveBeenCalled();
      expect(mockDialogRef.close).not.toHaveBeenCalled();
    });
  });

  describe('icons', () => {
    it('should return description icon for Item type', () => {
      const result: QuickOpenResult = {
        element: mockElements[0], // Item type
        matchPositions: [],
        score: 0,
        path: '',
        isRecent: false,
      };
      expect(component.getIcon(result)).toBe('description');
    });

    it('should look up worldbuilding icon from schema', () => {
      const result: QuickOpenResult = {
        element: mockElements[2], // Worldbuilding type with schemaId
        matchPositions: [],
        score: 0,
        path: '',
        isRecent: false,
      };
      expect(component.getIcon(result)).toBe('person');
      expect(mockWorldbuildingService.getSchemaById).toHaveBeenCalledWith(
        'character-v1'
      );
    });

    it('should return category icon for worldbuilding without schema', () => {
      mockWorldbuildingService.getSchemaById.mockReturnValue(null);
      const result: QuickOpenResult = {
        element: mockElements[2],
        matchPositions: [],
        score: 0,
        path: '',
        isRecent: false,
      };
      expect(component.getIcon(result)).toBe('category');
    });
  });

  describe('highlighting', () => {
    it('should highlight matched characters', () => {
      const result: QuickOpenResult = {
        element: { ...mockElements[0], name: 'Test' },
        matchPositions: [0, 2], // T and s
        score: 0,
        path: '',
        isRecent: false,
      };
      const html = component.getHighlightedName(result);
      expect(html).toContain('<mark>T</mark>');
      expect(html).toContain('<mark>s</mark>');
      expect(html).toContain('e');
      expect(html).toContain('t');
    });

    it('should return plain text when no match positions', () => {
      const result: QuickOpenResult = {
        element: { ...mockElements[0], name: 'Test' },
        matchPositions: [],
        score: 0,
        path: '',
        isRecent: false,
      };
      const html = component.getHighlightedName(result);
      expect(html).toBe('Test');
      expect(html).not.toContain('<mark>');
    });

    it('should escape HTML characters', () => {
      const result: QuickOpenResult = {
        element: {
          ...mockElements[0],
          name: '<script>alert(1)</script>',
        },
        matchPositions: [],
        score: 0,
        path: '',
        isRecent: false,
      };
      const html = component.getHighlightedName(result);
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });
  });

  it('should not call files recent that were never opened', () => {
    const headings = () =>
      [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll(
          '.results-header'
        ),
      ].map(el => el.textContent?.trim());
    const [recent, other] = mockSearchResults;

    mockQuickOpenService.search.mockReturnValue([
      { ...recent, isRecent: true },
      { ...other, isRecent: false },
    ]);
    component.onSearchChange('x');
    component.onSearchChange('');
    fixture.detectChanges();
    expect(headings()).toEqual(['Recent Files', 'Other Files']);

    mockQuickOpenService.search.mockReturnValue([
      { ...recent, isRecent: false },
    ]);
    component.onSearchChange('x');
    component.onSearchChange('');
    fixture.detectChanges();
    expect(headings()).toEqual(['Files']);
  });

  describe('showingRecent', () => {
    it('should return true when query is empty', () => {
      component.onSearchChange('');
      expect(component.showingRecent()).toBe(true);
    });

    it('should return true when query is whitespace', () => {
      component.onSearchChange('   ');
      expect(component.showingRecent()).toBe(true);
    });

    it('should return false when query has content', () => {
      component.onSearchChange('test');
      expect(component.showingRecent()).toBe(false);
    });
  });

  describe('track by', () => {
    it('should return element id for tracking', () => {
      const result = mockSearchResults[0];
      expect(component.trackByElementId(0, result)).toBe(result.element.id);
    });
  });

  describe('keyboard navigation', () => {
    const key = (k: string): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: k, cancelable: true });

    it('moves the selection within the results and exposes it to screen readers', () => {
      component.onDocumentKeydown(key('ArrowDown'));
      expect(component.selectedIndex()).toBe(1);
      component.onDocumentKeydown(key('ArrowDown'));
      expect(component.selectedIndex()).toBe(1);
      expect(component.activeDescendant()).toBe('quick-open-option-1');
      component.onDocumentKeydown(key('ArrowUp'));
      component.onDocumentKeydown(key('ArrowUp'));
      expect(component.selectedIndex()).toBe(0);
    });

    it('opens the selected file with Enter', () => {
      component.onDocumentKeydown(key('Enter'));
      expect(mockProjectState.openDocument).toHaveBeenCalledWith(
        mockElements[0]
      );
    });

    it('closes with Escape', () => {
      component.onDocumentKeydown(key('Escape'));
      expect(mockDialogRef.close).toHaveBeenCalledWith();
    });

    it('wires the input to the listbox as a combobox', async () => {
      await fixture.whenStable();
      const input = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="quick-open-search"]'
      )!;
      expect(input.getAttribute('role')).toBe('combobox');
      expect(input.getAttribute('aria-controls')).toBe('quick-open-listbox');
      expect(input.getAttribute('aria-activedescendant')).toBe(
        'quick-open-option-0'
      );
      const root = fixture.nativeElement as HTMLElement;
      expect(
        root.querySelector('#quick-open-listbox')?.getAttribute('role')
      ).toBe('listbox');
      const option = root.querySelector('#quick-open-option-0');
      expect(option?.getAttribute('role')).toBe('option');
      expect(option?.getAttribute('aria-selected')).toBe('true');
      expect(
        root
          .querySelector('#quick-open-option-1')
          ?.getAttribute('aria-selected')
      ).toBe('false');
    });

    it('moves aria-selected with the selection', async () => {
      component.onDocumentKeydown(key('ArrowDown'));
      fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      expect(
        root
          .querySelector('#quick-open-option-1')
          ?.getAttribute('aria-selected')
      ).toBe('true');
    });

    it('opens a file when its option is clicked', async () => {
      await fixture.whenStable();
      (
        (fixture.nativeElement as HTMLElement).querySelector(
          '#quick-open-option-1'
        ) as HTMLElement
      ).click();
      expect(mockProjectState.openDocument).toHaveBeenCalledWith(
        mockElements[1]
      );
      expect(mockDialogRef.close).toHaveBeenCalledWith({
        element: mockElements[1],
      });
    });
  });

  describe('command mode', () => {
    let toggleZen: ReturnType<typeof vi.fn<() => void>>;

    beforeEach(() => {
      toggleZen = vi.fn<() => void>();
      unregisterCommands = TestBed.inject(CommandRegistryService).register([
        {
          id: 'test.zen',
          labelKey: 'app.commands.toggleZenMode',
          icon: 'self_improvement',
          category: 'view',
          shortcuts: ['Mod-Shift-z'],
          run: toggleZen,
        },
        {
          id: 'test.snapshot',
          labelKey: 'app.commands.takeSnapshot',
          category: 'document',
          enabled: () => false,
          run: vi.fn(),
        },
      ]);
    });

    it('switches to commands when the query starts with >', () => {
      expect(component.mode()).toBe('files');
      component.onSearchChange('>zen');
      expect(component.mode()).toBe('commands');
      expect(component.commandQuery()).toBe('zen');
      expect(component.results()).toEqual([]);
      expect(component.commandResults().map(m => m.command.id)).toEqual([
        'test.zen',
      ]);
    });

    it('opens in commands mode when asked to', async () => {
      await setup({ mode: 'commands' });
      expect(component.searchQuery()).toBe('>');
      expect(component.mode()).toBe('commands');
    });

    it('only offers commands outside a project', () => {
      mockQuickOpenService.hasProject.mockReturnValue(false);
      fixture = TestBed.createComponent(QuickOpenDialogComponent);
      component = fixture.componentInstance;
      component.onSearchChange('zen');
      expect(component.mode()).toBe('commands');
      expect(component.commandQuery()).toBe('zen');
    });

    it('switches modes while open', () => {
      component.setMode('commands');
      expect(component.searchQuery()).toBe('>');
      component.setMode('commands');
      expect(component.searchQuery()).toBe('>');
      component.setMode('files');
      expect(component.searchQuery()).toBe('');
    });

    it('renders commands with category, shortcut and greyed disabled ones', async () => {
      component.onSearchChange('>');
      fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const zen = root.querySelector(
        '[data-testid="quick-open-command-test.zen"]'
      )!;
      expect(zen.textContent).toContain('Toggle zen mode');
      expect(zen.textContent).toContain('View');
      expect(zen.querySelectorAll('kbd')).toHaveLength(3);
      const snapshot = root.querySelector(
        '[data-testid="quick-open-command-test.snapshot"]'
      )!;
      expect(snapshot.getAttribute('aria-disabled')).toBe('true');
      expect(snapshot.classList).toContain('disabled');
    });

    it('closes with the chosen command on Enter', () => {
      component.onSearchChange('>zen');
      component.onDocumentKeydown(
        new KeyboardEvent('keydown', { key: 'Enter' })
      );
      expect(mockDialogRef.close).toHaveBeenCalledWith({
        commandId: 'test.zen',
      });
      // The service runs it after the dialog has closed.
      expect(toggleZen).not.toHaveBeenCalled();
    });

    it('runs a command when its option is clicked, but not a disabled one', async () => {
      component.onSearchChange('>');
      fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      (
        root.querySelector(
          '[data-testid="quick-open-command-test.snapshot"]'
        ) as HTMLElement
      ).click();
      expect(mockDialogRef.close).not.toHaveBeenCalled();
      (
        root.querySelector(
          '[data-testid="quick-open-command-test.zen"]'
        ) as HTMLElement
      ).click();
      expect(mockDialogRef.close).toHaveBeenCalledWith({
        commandId: 'test.zen',
      });
    });

    it('ignores disabled commands', () => {
      component.onSearchChange('>snapshot');
      const [match] = component.commandResults();
      component.onCommandClick(match, 0);
      expect(mockDialogRef.close).not.toHaveBeenCalled();
    });

    it('shows an empty state when no command matches', async () => {
      component.onSearchChange('>qqqzzz');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="quick-open-commands-empty"]'
        )?.textContent
      ).toContain('qqqzzz');
    });

    it('highlights matched label characters', () => {
      component.onSearchChange('>zen');
      const [match] = component.commandResults();
      expect(component.getHighlightedLabel(match)).toContain(
        '<mark>zen</mark>'
      );
    });
  });
});
