import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ElementTypeSchema } from '../../models/schema-types';
import { ProjectStateService } from '../../services/project/project-state.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';
import { NewElementDialogComponent } from './new-element-dialog.component';

describe('NewElementDialogComponent', () => {
  let component: NewElementDialogComponent;
  let fixture: ComponentFixture<NewElementDialogComponent>;
  let dialogRef: MockedObject<MatDialogRef<NewElementDialogComponent>>;
  let mockProjectState: {
    project: ReturnType<typeof signal<Project | undefined>>;
    elements: ReturnType<typeof signal<Element[]>>;
  };
  let mockWorldbuildingService: {
    getAllSchemas: ReturnType<typeof vi.fn>;
    hasNoSchemas: ReturnType<typeof vi.fn>;
    schemas: ReturnType<typeof signal<ElementTypeSchema[]>>;
  };

  const mockProject: Project = {
    id: 'test-project-id',
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    description: '',
    createdDate: '2024-01-01',
    updatedDate: '2024-01-01',
  };

  const createMockSchemas = (
    schemas: Partial<ElementTypeSchema>[]
  ): ElementTypeSchema[] => {
    return schemas.map(schema => ({
      id: schema.id || 'generated-id',
      name: schema.name || 'Unknown',
      icon: schema.icon || 'help',
      description: schema.description || '',
      version: schema.version || 1,
      tabs: schema.tabs || [],
      ...schema,
    }));
  };

  beforeEach(async () => {
    dialogRef = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<NewElementDialogComponent>>;

    mockProjectState = {
      project: signal<Project | undefined>(undefined),
      elements: signal<Element[]>([]),
    };

    mockWorldbuildingService = {
      getAllSchemas: vi.fn(),
      hasNoSchemas: vi.fn(),
      schemas: signal<ElementTypeSchema[]>([]),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        NewElementDialogComponent,
        MatDialogModule,
        MatFormFieldModule,
        MatInputModule,
        MatSelectModule,
        MatButtonModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: WorldbuildingService, useValue: mockWorldbuildingService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(NewElementDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should initialize form with default values', () => {
    expect(component.form.name().value()).toBe('');
    expect(component.form.type().value()).toBe(ElementType.Item);
  });

  it('should validate required fields', () => {
    expect(component.form().invalid()).toBe(true);

    component.form.name().value.set('Test Element');
    component.form.type().value.set(ElementType.Item);

    expect(component.form().valid()).toBe(true);
  });

  it('should close dialog on cancel', () => {
    component.onCancel();
    expect(dialogRef.close).toHaveBeenCalled();
  });

  it('should close dialog with the trimmed name and type on create when valid', () => {
    component.form.name().value.set('  Test Element  ');
    component.form.type().value.set(ElementType.Item);
    component.onCreate();

    expect(dialogRef.close).toHaveBeenCalledWith({
      name: 'Test Element',
      type: ElementType.Item,
      schemaId: undefined,
      preset: undefined,
    });
  });

  it('should not close dialog on create when invalid', () => {
    component.onCreate();
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  describe('type selection', () => {
    it('starts with no type selected', () => {
      expect(component.selectedType()).toBeNull();
      expect(component.getSelectedOption()).toBeUndefined();
    });

    it('records the type, schema and preset when a type is selected', () => {
      component.selectType({
        type: ElementType.Item,
        label: 'Document',
        icon: 'description',
        description: 'A document',
        category: 'document',
      });
      expect(component.selectedType()).toBe(ElementType.Item);
      expect(component.form.type().value()).toBe(ElementType.Item);
      expect(
        component.isOptionSelected({
          type: ElementType.Item,
          label: 'Document',
          icon: 'description',
          description: 'A document',
          category: 'document',
        })
      ).toBe(true);
    });

    it('records a worldbuilding schema id on selection', () => {
      component.selectType({
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        label: 'Character',
        icon: 'person',
        description: 'A character',
        category: 'worldbuilding',
      });
      expect(component.selectedType()).toBe(ElementType.Worldbuilding);
      expect(component.selectedSchemaId()).toBe('character-v1');
    });

    it('records the preset on selection', () => {
      const scene = component
        .documentOptions()
        .find(o => o.preset === 'scene')!;
      component.selectType(scene);
      expect(component.selectedPreset()).toBe('scene');
    });
  });

  describe('showTypePicker', () => {
    it('shows the picker by default', () => {
      expect(component.showTypePicker()).toBe(true);
    });

    it('hides the picker when the type is preselected', async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), NewElementDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          { provide: MatDialogRef, useValue: dialogRef },
          {
            provide: MAT_DIALOG_DATA,
            useValue: {
              skipTypeSelection: true,
              preselectedType: ElementType.Folder,
            },
          },
          { provide: ProjectStateService, useValue: mockProjectState },
          { provide: WorldbuildingService, useValue: mockWorldbuildingService },
        ],
      }).compileComponents();
      const f = TestBed.createComponent(NewElementDialogComponent);
      const c = f.componentInstance;
      f.detectChanges();

      expect(c.showTypePicker()).toBe(false);
      expect(c.selectedType()).toBe(ElementType.Folder);
      expect(c.form.type().value()).toBe(ElementType.Folder);
    });

    it('preselects a preset, e.g. a scene', async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), NewElementDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          { provide: MatDialogRef, useValue: dialogRef },
          {
            provide: MAT_DIALOG_DATA,
            useValue: {
              skipTypeSelection: true,
              preselectedType: ElementType.Item,
              preselectedPreset: 'scene',
            },
          },
          { provide: ProjectStateService, useValue: mockProjectState },
          { provide: WorldbuildingService, useValue: mockWorldbuildingService },
        ],
      }).compileComponents();
      const f = TestBed.createComponent(NewElementDialogComponent);
      const c = f.componentInstance;
      f.detectChanges();

      expect(c.selectedType()).toBe(ElementType.Item);
      expect(c.selectedPreset()).toBe('scene');
    });
  });

  describe('onTypeCardKeydown', () => {
    const option = {
      type: ElementType.Item,
      label: 'Document',
      icon: 'description',
      description: 'A document',
      category: 'document' as const,
    };

    it('should select type on Enter key', () => {
      const event = new KeyboardEvent('keydown', { key: 'Enter' });
      vi.spyOn(event, 'preventDefault');
      component.onTypeCardKeydown(event, option);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(component.selectedType()).toBe(ElementType.Item);
    });

    it('should select type on Space key', () => {
      const event = new KeyboardEvent('keydown', { key: ' ' });
      vi.spyOn(event, 'preventDefault');
      component.onTypeCardKeydown(event, option);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(component.selectedType()).toBe(ElementType.Item);
    });

    it('should not select type on other keys', () => {
      const event = new KeyboardEvent('keydown', { key: 'Tab' });
      vi.spyOn(event, 'preventDefault');
      component.onTypeCardKeydown(event, option);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(component.selectedType()).toBeNull();
    });
  });

  describe('type filtering', () => {
    it('should return all options when search is empty', () => {
      component.searchQuery.set('');
      expect(component.filteredOptions().length).toBeGreaterThan(0);
      expect(component.filteredOptions()).toEqual(
        component.elementTypeOptions()
      );
    });

    it('should filter options by label', () => {
      component.searchQuery.set('folder');
      const filtered = component.filteredOptions();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].type).toBe(ElementType.Folder);
    });

    it('should filter options by description', () => {
      component.searchQuery.set('research');
      const filtered = component.filteredOptions();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].type).toBe(ElementType.Item);
      expect(filtered[0].preset).toBe('note');
    });

    it('should be case insensitive', () => {
      component.searchQuery.set('FOLDER');
      const filtered = component.filteredOptions();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].type).toBe(ElementType.Folder);
    });

    it('should return empty when no match', () => {
      component.searchQuery.set('nonexistent');
      expect(component.filteredOptions()).toHaveLength(0);
    });
  });

  describe('category grouping', () => {
    it('should separate document options', () => {
      const docOptions = component.documentOptions();
      expect(docOptions).toHaveLength(4); // Folder, Scene, Note, Conversation
      expect(docOptions.every(o => o.category === 'document')).toBe(true);
    });

    it('offers Scene and Note as presets of the Item type', () => {
      const docOptions = component.documentOptions();
      const scene = docOptions.find(o => o.preset === 'scene');
      const note = docOptions.find(o => o.preset === 'note');
      expect(scene?.type).toBe(ElementType.Item);
      expect(note?.type).toBe(ElementType.Item);
      expect(component.optionTestId(scene!)).toBe('element-type-item');
      expect(component.optionTestId(note!)).toBe('element-type-item-note');
      expect(component.optionKey(scene!)).not.toBe(component.optionKey(note!));
    });

    it('offers Conversation as a preset of the Item type', () => {
      const conversation = component
        .documentOptions()
        .find(o => o.preset === 'conversation');
      expect(conversation?.type).toBe(ElementType.Item);
      expect(conversation?.icon).toBe('forum');
      expect(component.optionTestId(conversation!)).toBe(
        'element-type-item-conversation'
      );
    });

    it('closes with the scene preset when a scene is created', () => {
      const scene = component
        .documentOptions()
        .find(o => o.preset === 'scene')!;
      component.selectType(scene);
      expect(component.isOptionSelected(scene)).toBe(true);
      component.model.update(m => ({ ...m, name: 'Chapter 1' }));
      component.onCreate();
      expect(dialogRef.close).toHaveBeenCalledWith({
        name: 'Chapter 1',
        type: ElementType.Item,
        schemaId: undefined,
        preset: 'scene',
      });
    });

    it('should start with no worldbuilding options', () => {
      const wbOptions = component.worldbuildingOptions();
      expect(wbOptions).toHaveLength(0);
    });
  });

  describe('sections', () => {
    it('orders non-empty sections document, worldbuilding, visualization', () => {
      const sections = component.sections();
      expect(sections.map(s => s.key)).toEqual(['document', 'visualization']);
      expect(sections[0].className).toBe('category-document');
      expect(sections[0].options).toHaveLength(4);
      expect(sections[1].className).toBe('category-visualization');
    });

    it('omits sections that have no matching options after filtering', () => {
      component.searchQuery.set('folder');
      const sections = component.sections();
      expect(sections).toHaveLength(1);
      expect(sections[0].key).toBe('document');
      expect(sections[0].options).toHaveLength(1);
    });

    it('returns no sections when nothing matches', () => {
      component.searchQuery.set('nonexistent');
      expect(component.sections()).toHaveLength(0);
    });
  });

  describe('namePlaceholder', () => {
    it('uses the schema-specific placeholder for known schema ids', () => {
      const character = {
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        label: 'Character',
        icon: 'person',
        description: 'A character',
        category: 'worldbuilding' as const,
      };
      component.elementTypeOptions.update(options => [...options, character]);
      component.selectType(character);
      expect(component.namePlaceholder()).toContain('Aragorn');
    });

    it('falls back to the document placeholder', () => {
      component.selectType({
        type: ElementType.Item,
        label: 'Scene',
        icon: 'description',
        description: 'A scene',
        category: 'document',
        preset: 'scene',
      });
      expect(component.namePlaceholder()).toContain('Chapter 1');
    });

    it('uses the folder placeholder for folders', () => {
      component.selectType({
        type: ElementType.Folder,
        label: 'Folder',
        icon: 'folder',
        description: 'A folder',
        category: 'document',
      });
      expect(component.namePlaceholder()).toContain('Act 1');
    });
  });

  describe('getSelectedOption', () => {
    it('should return undefined when no type selected', () => {
      expect(component.getSelectedOption()).toBeUndefined();
    });

    it('should return the selected option details', () => {
      component.selectType({
        type: ElementType.Folder,
        label: 'Folder',
        icon: 'folder',
        description: 'A folder',
        category: 'document',
      });
      const selected = component.getSelectedOption();
      expect(selected).toBeDefined();
      expect(selected?.type).toBe(ElementType.Folder);
      expect(selected?.label).toBe('Folder');
      expect(selected?.icon).toBe('folder');
    });

    it('distinguishes preset options sharing a type (Map vs Canvas)', () => {
      const options = component.elementTypeOptions();
      const mapOption = options.find(o => o.preset === 'map');
      const canvasOption = options.find(
        o => o.type === ElementType.Canvas && !o.preset
      );
      expect(mapOption).toBeDefined();
      expect(canvasOption).toBeDefined();

      component.selectType(mapOption!);
      expect(component.getSelectedOption()).toBe(mapOption);

      component.selectType(canvasOption!);
      expect(component.getSelectedOption()).toBe(canvasOption);
    });
  });

  describe('worldbuildingOnly', () => {
    it('hides document and visualization options', async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), NewElementDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideHttpClient(withXhr()),
          { provide: MatDialogRef, useValue: dialogRef },
          { provide: MAT_DIALOG_DATA, useValue: { worldbuildingOnly: true } },
          { provide: ProjectStateService, useValue: mockProjectState },
          { provide: WorldbuildingService, useValue: mockWorldbuildingService },
        ],
      }).compileComponents();
      const f = TestBed.createComponent(NewElementDialogComponent);
      const c = f.componentInstance;
      f.detectChanges();

      expect(c.documentOptions()).toHaveLength(0);
      expect(c.visualizationOptions()).toHaveLength(0);

      mockWorldbuildingService.hasNoSchemas.mockReturnValue(false);
      mockWorldbuildingService.getAllSchemas.mockReturnValue(
        createMockSchemas([
          { id: 'character-v1', name: 'Character', icon: 'person' },
        ])
      );
      mockProjectState.project.set(mockProject);
      f.detectChanges();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(c.worldbuildingOptions()).toHaveLength(1);
      expect(c.documentOptions()).toHaveLength(0);
    });
  });

  describe('worldbuilding type loading', () => {
    it('should load worldbuilding types when project is set', async () => {
      const mockSchemas = createMockSchemas([
        {
          id: 'character-v1',
          name: 'Character',
          icon: 'person',
          description: 'A character template',
        },
        {
          id: 'location-v1',
          name: 'Location',
          icon: 'place',
          description: 'A location template',
        },
      ]);

      mockWorldbuildingService.hasNoSchemas.mockReturnValue(false);
      mockWorldbuildingService.getAllSchemas.mockReturnValue(mockSchemas);

      mockProjectState.project.set(mockProject);
      fixture.detectChanges();

      // Wait for async loading
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(mockWorldbuildingService.getAllSchemas).toHaveBeenCalled();

      const wbOptions = component.worldbuildingOptions();
      expect(wbOptions).toHaveLength(2);
      expect(wbOptions[0].schemaId).toBe('character-v1');
      expect(wbOptions[1].schemaId).toBe('location-v1');
    });

    it('should handle errors when loading schemas', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      mockWorldbuildingService.hasNoSchemas.mockImplementation(() => {
        throw new Error('Load failed');
      });

      mockProjectState.project.set(mockProject);
      fixture.detectChanges();

      await new Promise(resolve => setTimeout(resolve, 50));

      expect(consoleErrorSpy).toHaveBeenCalled();
      // Should still have default document types (Folder, Scene, Note,
      // Conversation)
      expect(component.documentOptions()).toHaveLength(4);

      consoleErrorSpy.mockRestore();
    });

    it('should filter worldbuilding options by search', async () => {
      const mockSchemas = createMockSchemas([
        {
          id: 'character-v1',
          name: 'Character',
          icon: 'person',
          description: 'A character template',
        },
        {
          id: 'location-v1',
          name: 'Location',
          icon: 'place',
          description: 'A location template',
        },
      ]);

      mockWorldbuildingService.hasNoSchemas.mockReturnValue(false);
      mockWorldbuildingService.getAllSchemas.mockReturnValue(mockSchemas);

      mockProjectState.project.set(mockProject);
      fixture.detectChanges();

      await new Promise(resolve => setTimeout(resolve, 50));

      component.searchQuery.set('character');
      const filtered = component.filteredOptions();
      expect(filtered).toHaveLength(1);
      expect(filtered[0].schemaId).toBe('character-v1');
    });
  });
});
