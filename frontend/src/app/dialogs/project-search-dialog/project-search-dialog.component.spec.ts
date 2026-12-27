import {
  provideZonelessChangeDetection,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { type Element, ElementType } from '@inkweld/index';
import { type TagDefinition } from '@models/tag.model';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { FindInDocumentService } from '../../services/core/find-in-document.service';
import {
  type ProjectSearchProgress,
  type ProjectSearchResult,
  ProjectSearchService,
} from '../../services/core/project-search.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { RelationshipService } from '../../services/relationship/relationship.service';
import { TagService } from '../../services/tag/tag.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';
import { ProjectSearchDialogComponent } from './project-search-dialog.component';

const makeElement = (
  id: string,
  name: string,
  type = ElementType.Item
): Element => ({
  id,
  name,
  type,
  parentId: null,
  order: 0,
  level: 0,
  expandable: false,
  version: 1,
  metadata: {},
});

const makeResult = (id: string, name: string): ProjectSearchResult => ({
  element: makeElement(id, name),
  documentId: `user:proj:${id}`,
  path: '',
  snippets: [{ before: 'foo ', match: 'bar', after: ' baz' }],
  matchCount: 1,
});

describe('ProjectSearchDialogComponent', () => {
  let component: ProjectSearchDialogComponent;
  let fixture: ComponentFixture<ProjectSearchDialogComponent>;
  let mockDialogRef: MockedObject<MatDialogRef<ProjectSearchDialogComponent>>;
  let mockProjectSearchService: MockedObject<ProjectSearchService>;
  let mockProjectState: MockedObject<ProjectStateService>;
  let mockFindInDocument: MockedObject<FindInDocumentService>;
  let mockTagService: Partial<TagService>;
  let allTags: WritableSignal<TagDefinition[]>;
  let elements: WritableSignal<Element[]>;
  let mockRelationshipService: Partial<RelationshipService>;
  let mockWorldbuildingService: Partial<WorldbuildingService>;

  beforeEach(async () => {
    mockDialogRef = {
      close: vi.fn(),
    } as Partial<
      MockedObject<MatDialogRef<ProjectSearchDialogComponent>>
    > as MockedObject<MatDialogRef<ProjectSearchDialogComponent>>;

    mockProjectSearchService = {
      search: vi
        .fn()
        .mockResolvedValue(
          undefined
        ) as MockedObject<ProjectSearchService>['search'],
      rememberedFilters: vi.fn().mockReturnValue(null),
      rememberFilters: vi.fn(),
    } as Partial<
      MockedObject<ProjectSearchService>
    > as MockedObject<ProjectSearchService>;

    elements = signal<Element[]>([]);
    mockProjectState = {
      openDocument: vi.fn(),
      elements,
      project: signal(undefined),
    } as Partial<
      MockedObject<ProjectStateService>
    > as MockedObject<ProjectStateService>;

    mockFindInDocument = {
      open: vi.fn(),
      search: vi.fn(),
    } as Partial<
      MockedObject<FindInDocumentService>
    > as MockedObject<FindInDocumentService>;

    allTags = signal<TagDefinition[]>([]);
    mockTagService = {
      allTags,
      elementTags: signal([]),
      getElementsWithTag: vi.fn().mockReturnValue([]),
    };

    mockRelationshipService = {
      hasRelationships: vi.fn().mockReturnValue(false),
      getRelationshipView: vi
        .fn()
        .mockReturnValue({ outgoing: [], incoming: [] }),
      relationships: signal([]),
    };

    mockWorldbuildingService = {
      getSchemas: vi.fn().mockReturnValue([]),
      getSchemaById: vi.fn().mockReturnValue(null),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        ProjectSearchDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: ProjectSearchService, useValue: mockProjectSearchService },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: FindInDocumentService, useValue: mockFindInDocument },
        { provide: TagService, useValue: mockTagService },
        { provide: RelationshipService, useValue: mockRelationshipService },
        { provide: WorldbuildingService, useValue: mockWorldbuildingService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectSearchDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('onSearchChange', () => {
    it('should update searchQuery signal', () => {
      component.onSearchChange('hello world');
      expect(component.searchQuery()).toBe('hello world');
    });

    it('should reset displayedCount on change', () => {
      component.loadMore(); // increase it first
      component.onSearchChange('x');
      expect(component.displayedCount()).toBe(50); // PAGE_SIZE
    });

    it('should mark hasQuery true for query >= 2 chars', () => {
      component.onSearchChange('ab');
      expect(component.hasQuery).toBe(true);
    });

    it('hasQuery should be false for single char query', () => {
      component.onSearchChange('x');
      expect(component.hasQuery).toBe(false);
    });

    it('hasQuery should be false for whitespace-only query', () => {
      component.onSearchChange('  ');
      expect(component.hasQuery).toBe(false);
    });
  });

  describe('keyboard navigation', () => {
    const twoResults: ProjectSearchProgress = {
      scanned: 1,
      total: 1,
      results: [makeResult('a', 'Alpha'), makeResult('b', 'Beta')],
      done: true,
    };

    beforeEach(() => {
      component.progress.set(twoResults);
      component.selectedIndex.set(0);
    });

    it('ArrowDown increments selectedIndex', () => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowDown' });
      document.dispatchEvent(event);
      expect(component.selectedIndex()).toBe(1);
    });

    it.each<{
      key: string;
      startIndex: number;
      expected: number;
    }>([
      { key: 'ArrowDown', startIndex: 1, expected: 1 },
      { key: 'ArrowUp', startIndex: 1, expected: 0 },
      { key: 'ArrowUp', startIndex: 0, expected: 0 },
    ])(
      '$key from index $startIndex -> $expected',
      ({ key, startIndex, expected }) => {
        component.selectedIndex.set(startIndex);
        const event = new KeyboardEvent('keydown', { key });
        document.dispatchEvent(event);
        expect(component.selectedIndex()).toBe(expected);
      }
    );

    it('Escape closes the dialog', () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape' });
      document.dispatchEvent(event);
      expect(mockDialogRef.close).toHaveBeenCalled();
    });

    it('Enter calls selectResult for current selection', () => {
      component.selectedIndex.set(0);
      const spy = vi.spyOn(component, 'selectResult');
      const event = new KeyboardEvent('keydown', { key: 'Enter' });
      document.dispatchEvent(event);
      expect(spy).toHaveBeenCalledWith(twoResults.results[0]);
    });
  });

  describe('onResultMouseEnter', () => {
    it('should NOT change selectedIndex before mouse has moved (prevents render-time hover)', () => {
      component.selectedIndex.set(0);
      component.onResultMouseEnter(2);
      expect(component.selectedIndex()).toBe(0);
    });

    it('should change selectedIndex after a mousemove event has fired', () => {
      document.dispatchEvent(new MouseEvent('mousemove'));
      component.selectedIndex.set(0);
      component.onResultMouseEnter(2);
      expect(component.selectedIndex()).toBe(2);
    });
  });

  describe('onResultClick', () => {
    it('should set selectedIndex and call selectResult', () => {
      const result = makeResult('c', 'Charlie');
      const spy = vi.spyOn(component, 'selectResult');
      component.onResultClick(result, 3);
      expect(component.selectedIndex()).toBe(3);
      expect(spy).toHaveBeenCalledWith(result);
    });
  });

  describe('selectResult', () => {
    it('should do nothing when result is undefined', () => {
      component.selectResult(undefined);
      expect(mockProjectState.openDocument).not.toHaveBeenCalled();
    });

    it('should open document and close dialog', () => {
      const result = makeResult('d', 'Delta');
      component.searchQuery.set('search term');
      component.selectResult(result);
      expect(mockProjectState.openDocument).toHaveBeenCalledWith(
        result.element
      );
      expect(mockDialogRef.close).toHaveBeenCalled();
    });
  });

  describe('getSnippetHtml', () => {
    it('escapes HTML in before/after/match and wraps match in <mark>', () => {
      const html = component.getSnippetHtml({
        before: '<b>',
        match: 'hello',
        after: '</b>',
      });
      expect(html).toBe('&lt;b&gt;<mark>hello</mark>&lt;/b&gt;');
    });
  });

  describe('progressValue', () => {
    it('returns 0 when total is 0', () => {
      component.progress.set({
        scanned: 0,
        total: 0,
        results: [],
        done: false,
      });
      expect(component.progressValue).toBe(0);
    });

    it('returns 50 when half done', () => {
      component.progress.set({
        scanned: 5,
        total: 10,
        results: [],
        done: false,
      });
      expect(component.progressValue).toBe(50);
    });

    it('returns 100 when fully scanned', () => {
      component.progress.set({
        scanned: 10,
        total: 10,
        results: [],
        done: true,
      });
      expect(component.progressValue).toBe(100);
    });
  });

  describe('pre-selected tags from dialog data', () => {
    beforeEach(async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [
          translocoTestProvider(),
          ProjectSearchDialogComponent,
          MatDialogModule,
        ],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: mockDialogRef },
          { provide: MAT_DIALOG_DATA, useValue: { tagIds: ['tag-1'] } },
          {
            provide: ProjectSearchService,
            useValue: mockProjectSearchService,
          },
          { provide: ProjectStateService, useValue: mockProjectState },
          { provide: FindInDocumentService, useValue: mockFindInDocument },
          { provide: TagService, useValue: mockTagService },
          { provide: RelationshipService, useValue: mockRelationshipService },
          { provide: WorldbuildingService, useValue: mockWorldbuildingService },
        ],
      }).compileComponents();

      fixture = TestBed.createComponent(ProjectSearchDialogComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    it('should start with the given tags selected and the filter panel open', () => {
      expect(component.selectedTagIds()).toEqual(['tag-1']);
      expect(component.showFilters()).toBe(true);
      expect(component.isTagSelected('tag-1')).toBe(true);
    });

    it('should run the initial browse with the tag filter applied', () => {
      expect(mockProjectSearchService.search).toHaveBeenCalledWith(
        '',
        expect.any(Function),
        expect.any(AbortSignal),
        expect.objectContaining({ tagIds: ['tag-1'] })
      );
    });

    it('should list the given tags first, each in its own colour', () => {
      const tag = (id: string, color: string) => ({
        id,
        name: id,
        icon: 'label',
        color,
      });
      allTags.set([tag('tag-0', '#212121'), tag('tag-1', '#ffd600')]);
      fixture.detectChanges();

      const chips = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
          '.tag-chip'
        ),
      ];
      expect(
        chips.map(chip => [
          chip.dataset['testid'],
          chip.style.getPropertyValue('--tag-color'),
          chip.style.getPropertyValue('--tag-text-color'),
        ])
      ).toEqual([
        ['filter-tag-tag-1', '#ffd600', '#000000'],
        ['filter-tag-tag-0', '#212121', '#ffffff'],
      ]);
    });
  });

  describe('remembered filters', () => {
    const tag = (id: string) => ({
      id,
      name: id,
      icon: 'label',
      color: '#000',
    });

    it('should open with the filters it was closed with', () => {
      allTags.set([tag('tag-0'), tag('tag-1')]);
      mockProjectSearchService.rememberedFilters.mockReturnValue({
        tagIds: ['tag-1', 'deleted-tag'],
        elementTypes: [ElementType.Item],
        schemaIds: ['deleted-schema'],
        relatedToElementId: 'deleted-element',
        panelOpen: true,
      });

      const reopened = TestBed.createComponent(
        ProjectSearchDialogComponent
      ).componentInstance;

      expect(reopened.selectedTagIds()).toEqual(['tag-1']);
      expect(reopened.selectedElementTypes()).toEqual([ElementType.Item]);
      expect(reopened.selectedSchemaIds()).toEqual([]);
      expect(reopened.relatedToElementId()).toBe('');
      expect(reopened.showFilters()).toBe(true);
      expect(reopened.availableTags().map(t => t.id)).toEqual([
        'tag-1',
        'tag-0',
      ]);
    });

    it('should show whom the elements are related to', () => {
      mockRelationshipService.hasRelationships = () => true;
      elements.set([makeElement('el-1', 'Ada'), makeElement('el-2', 'Ben')]);
      mockProjectSearchService.rememberedFilters.mockReturnValue({
        relatedToElementId: 'el-2',
        panelOpen: true,
      });

      const reopened = TestBed.createComponent(ProjectSearchDialogComponent);
      reopened.detectChanges();
      const select = (
        reopened.nativeElement as HTMLElement
      ).querySelector<HTMLSelectElement>('[data-testid="filter-related-to"]')!;
      expect(select.value).toBe('el-2');

      reopened.componentInstance.clearFilters();
      reopened.detectChanges();
      expect(select.value).toBe('');
    });

    it('should hand over its filters when it closes', () => {
      component.toggleFilters();
      component.toggleTag('tag-1');
      fixture.destroy();

      expect(mockProjectSearchService.rememberFilters).toHaveBeenCalledWith(
        expect.objectContaining({ tagIds: ['tag-1'], panelOpen: true })
      );
    });
  });

  describe('picker', () => {
    const find = (id: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        `[data-testid="${id}"]`
      );

    beforeEach(() => {
      allTags.set([
        { id: 'tag-0', name: 'Hero', icon: 'label', color: '#212121' },
        { id: 'tag-1', name: 'Villain', icon: 'label', color: '#ffd600' },
      ]);
      component.toggleFilters();
      fixture.detectChanges();
      find('find-tags')!.click();
      fixture.detectChanges();
    });

    it('should list the tags that match what is typed', () => {
      const input = find('filter-picker-input') as HTMLInputElement;
      input.value = 'vil';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      expect(find('filter-picker-item-tag-1')).not.toBeNull();
      expect(find('filter-picker-item-tag-0')).toBeNull();
    });

    it('should filter by the tapped tag and list it first afterwards', () => {
      find('filter-picker-item-tag-1')!.click();
      fixture.detectChanges();
      expect(component.selectedTagIds()).toEqual(['tag-1']);
      expect(
        find('filter-picker-item-tag-1')!.getAttribute('aria-pressed')
      ).toBe('true');

      find('filter-picker-done')!.click();
      fixture.detectChanges();
      expect(find('filter-picker')).toBeNull();
      expect(component.availableTags()[0].id).toBe('tag-1');
    });

    it('should pick schemas too', () => {
      component.openPicker('schemas', document.createElement('div'));
      component.togglePickerItem('schema-1');
      expect(component.selectedSchemaIds()).toEqual(['schema-1']);
    });

    it('should take the focus from the button that it covers', () => {
      expect(document.activeElement).toBe(find('filter-picker'));
    });

    it('should show the start of the row afterwards, where the chosen are', () => {
      const row = find('filter-tag-tag-0')!.parentElement!;
      row.scrollLeft = 50;
      find('filter-picker-done')!.click();
      fixture.detectChanges();
      expect(row.scrollLeft).toBe(0);
    });

    it('should not open the result behind it on Enter', () => {
      component.onDocumentKeydown(
        new KeyboardEvent('keydown', { key: 'Enter' })
      );
      expect(component.picker()).toBe('tags');
      expect(mockDialogRef.close).not.toHaveBeenCalled();
    });

    it('should go back on Escape, and not pass it on to the dialog', () => {
      const passedOn = vi.fn();
      fixture.nativeElement.addEventListener('keydown', passedOn);
      find('filter-picker-input')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );

      expect(component.picker()).toBeNull();
      expect(passedOn).not.toHaveBeenCalled();
    });
  });

  describe('filters', () => {
    describe('toggleFilters', () => {
      it('should toggle showFilters signal', () => {
        expect(component.showFilters()).toBe(false);
        component.toggleFilters();
        expect(component.showFilters()).toBe(true);
        component.toggleFilters();
        expect(component.showFilters()).toBe(false);
      });
    });

    describe('toggleTag', () => {
      it('should add tag ID when not selected', () => {
        component.toggleTag('tag-1');
        expect(component.selectedTagIds()).toEqual(['tag-1']);
      });

      it('should remove tag ID when already selected', () => {
        component.toggleTag('tag-1');
        component.toggleTag('tag-1');
        expect(component.selectedTagIds()).toEqual([]);
      });

      it('should support multiple tags', () => {
        component.toggleTag('tag-1');
        component.toggleTag('tag-2');
        expect(component.selectedTagIds()).toEqual(['tag-1', 'tag-2']);
      });
    });

    describe('toggleElementType', () => {
      it('should add element type when not selected', () => {
        component.toggleElementType(ElementType.Item);
        expect(component.selectedElementTypes()).toEqual([ElementType.Item]);
      });

      it('should remove element type when already selected', () => {
        component.toggleElementType(ElementType.Item);
        component.toggleElementType(ElementType.Item);
        expect(component.selectedElementTypes()).toEqual([]);
      });
    });

    describe('setRelatedToElement', () => {
      it('should set related element ID', () => {
        component.setRelatedToElement('el-1');
        expect(component.relatedToElementId()).toBe('el-1');
      });

      it('should clear with empty string', () => {
        component.setRelatedToElement('el-1');
        component.setRelatedToElement('');
        expect(component.relatedToElementId()).toBe('');
      });
    });

    describe('clearFilters', () => {
      it('should reset all filters', () => {
        component.toggleTag('tag-1');
        component.toggleElementType(ElementType.Worldbuilding);
        component.setRelatedToElement('el-1');
        expect(component.activeFilterCount()).toBe(3);

        component.clearFilters();
        expect(component.selectedTagIds()).toEqual([]);
        expect(component.selectedElementTypes()).toEqual([]);
        expect(component.relatedToElementId()).toBe('');
        expect(component.activeFilterCount()).toBe(0);
      });
    });

    describe('activeFilterCount', () => {
      it('should count tags as one filter', () => {
        component.toggleTag('tag-1');
        component.toggleTag('tag-2');
        expect(component.activeFilterCount()).toBe(1);
      });

      it('should count element types as one filter', () => {
        component.toggleElementType(ElementType.Item);
        expect(component.activeFilterCount()).toBe(1);
      });

      it('should count related-to as one filter', () => {
        component.setRelatedToElement('el-1');
        expect(component.activeFilterCount()).toBe(1);
      });
    });

    describe('isTagSelected', () => {
      it('should return false when tag is not selected', () => {
        expect(component.isTagSelected('tag-1')).toBe(false);
      });

      it('should return true when tag is selected', () => {
        component.toggleTag('tag-1');
        expect(component.isTagSelected('tag-1')).toBe(true);
      });
    });

    describe('isElementTypeSelected', () => {
      it('should return false when type is not selected', () => {
        expect(component.isElementTypeSelected(ElementType.Item)).toBe(false);
      });

      it('should return true when type is selected', () => {
        component.toggleElementType(ElementType.Item);
        expect(component.isElementTypeSelected(ElementType.Item)).toBe(true);
      });
    });

    describe('toggleSchema', () => {
      it('should add schema ID when not selected', () => {
        component.toggleSchema('schema-1');
        expect(component.selectedSchemaIds()).toEqual(['schema-1']);
      });

      it('should remove schema ID when already selected', () => {
        component.toggleSchema('schema-1');
        component.toggleSchema('schema-1');
        expect(component.selectedSchemaIds()).toEqual([]);
      });

      it('isSchemaSelected should return correct state', () => {
        expect(component.isSchemaSelected('schema-1')).toBe(false);
        component.toggleSchema('schema-1');
        expect(component.isSchemaSelected('schema-1')).toBe(true);
      });

      it('should count in activeFilterCount', () => {
        component.toggleSchema('schema-1');
        expect(component.activeFilterCount()).toBe(1);
      });

      it('clearFilters should reset schema selection', () => {
        component.toggleSchema('schema-1');
        component.clearFilters();
        expect(component.selectedSchemaIds()).toEqual([]);
      });
    });
  });

  describe('pagination', () => {
    it('visibleResults should limit results to displayedCount', () => {
      const manyResults: ProjectSearchResult[] = Array.from(
        { length: 80 },
        (_, i) => makeResult(`el-${i}`, `Element ${i}`)
      );
      component.progress.set({
        scanned: 80,
        total: 80,
        results: manyResults,
        done: true,
      });
      // Default page size is 50
      expect(component.results).toHaveLength(50);
      expect(component.hasMoreResults()).toBe(true);
      expect(component.totalResults).toBe(80);

      component.loadMore();
      expect(component.results).toHaveLength(80);
      expect(component.hasMoreResults()).toBe(false);
    });
  });

  describe('getIcon', () => {
    it('returns folder icon for Folder type', () => {
      const result = makeResult('f', 'Folder');
      result.element = makeElement('f', 'Folder', ElementType.Folder);
      expect(component.getIcon(result)).toBe('folder');
    });

    it('returns the same icon for a visual novel as its type filter', () => {
      const result = makeResult('v', 'Novel');
      result.element = makeElement('v', 'Novel', ElementType.VisualNovel);
      expect(component.getIcon(result)).toBe('theater_comedy');
      expect(component.elementTypeOptions).toContainEqual({
        type: ElementType.VisualNovel,
        labelKey: 'visualNovels',
        icon: 'theater_comedy',
      });
    });

    it('returns description icon for Item type', () => {
      const result = makeResult('i', 'Item');
      result.element = makeElement('i', 'Item', ElementType.Item);
      expect(component.getIcon(result)).toBe('description');
    });

    it('returns schema icon for worldbuilding element with schema', () => {
      const el = makeElement('w', 'WB', ElementType.Worldbuilding);
      el.schemaId = 'char-schema';
      const result = makeResult('w', 'WB');
      result.element = el;
      vi.mocked(mockWorldbuildingService.getSchemaById!).mockReturnValue({
        id: 'char-schema',
        name: 'Character',
        icon: 'person',
        description: '',
        version: 1,
        tabs: [],
      });
      expect(component.getIcon(result)).toBe('person');
    });

    it('returns category icon for Worldbuilding type without schema', () => {
      const result = makeResult('w2', 'WB2');
      result.element = makeElement('w2', 'WB2', ElementType.Worldbuilding);
      expect(component.getIcon(result)).toBe('category');
    });
  });

  describe('runSearch progress callback', () => {
    it('should auto-select first result when results arrive with no selection', () => {
      const result = makeResult('e1', 'Element 1');
      mockProjectSearchService.search.mockImplementation(
        (_query, onProgress) => {
          onProgress({
            scanned: 1,
            total: 1,
            results: [result],
            done: true,
          });
          return Promise.resolve();
        }
      );

      component['runSearch']('test');

      expect(component.selectedIndex()).toBe(0);
    });

    it('should reset selectedIndex when it exceeds shrinking results', () => {
      const results = [makeResult('e1', 'E1'), makeResult('e2', 'E2')];
      // First emit: two results, auto-selects index 0
      // Second emit: reduced to one result while selectedIndex was 1
      mockProjectSearchService.search.mockImplementation(
        (_query, onProgress) => {
          onProgress({
            scanned: 1,
            total: 2,
            results,
            done: false,
          });
          return Promise.resolve();
        }
      );

      component['runSearch']('test');
      // selectedIndex is now 0 from first progress; set it to 1
      component.selectedIndex.set(1);

      // Emit progress with only 1 result — selectedIndex 1 >= length 1
      mockProjectSearchService.search.mockImplementation(
        (_query, onProgress) => {
          onProgress({
            scanned: 2,
            total: 2,
            results: [results[0]],
            done: true,
          });
          return Promise.resolve();
        }
      );

      component['runSearch']('test again');
      // runSearch resets selectedIndex to -1, then progress fires with 1 result
      // so (length > 0 && index < 0) triggers set(0)
      expect(component.selectedIndex()).toBe(0);
    });

    it('should not reset selectedIndex when current selection is valid', () => {
      const results = [makeResult('e1', 'E1'), makeResult('e2', 'E2')];
      let progressFn: ((p: ProjectSearchProgress) => void) | null = null;
      mockProjectSearchService.search.mockImplementation(
        (_query, onProgress) => {
          progressFn = onProgress;
          // Initial progress auto-selects
          onProgress({
            scanned: 1,
            total: 2,
            results,
            done: false,
          });
          return Promise.resolve();
        }
      );

      component['runSearch']('test');
      // Set a valid selectedIndex
      component.selectedIndex.set(1);

      // Fire another progress with same results — index is still valid
      progressFn!({
        scanned: 2,
        total: 2,
        results,
        done: true,
      });

      // selectedIndex should remain at 1 (not reset to 0)
      expect(component.selectedIndex()).toBe(1);
    });
  });
});
