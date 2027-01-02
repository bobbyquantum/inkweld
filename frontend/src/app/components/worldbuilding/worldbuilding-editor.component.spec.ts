import { provideHttpClient, withXhr } from '@angular/common/http';
import { effect, provideZonelessChangeDetection, signal } from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockBehavior,
  TestBed,
} from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { type MatExpansionPanel } from '@angular/material/expansion';
import { By } from '@angular/platform-browser';
import { BehaviorSubject, EMPTY } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { type Element, ElementType } from '../../../api-client';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import {
  type ElementTypeSchema,
  type FieldSchema,
  type TabSchema,
} from '../../models/schema-types';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { DocumentStorageService } from '../../services/local/document-storage.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { RelationshipFieldService } from '../../services/relationship/relationship-field.service';
import { ElementSyncProviderFactory } from '../../services/sync/element-sync-provider.factory';
import { UnsentEditsService } from '../../services/sync/unsent-edits.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';
import { WorldbuildingEditorComponent } from './worldbuilding-editor.component';

type WorldbuildingMock = DeepMockProxy<WorldbuildingService>;

describe('WorldbuildingEditorComponent', () => {
  let component: WorldbuildingEditorComponent;
  let fixture: ComponentFixture<WorldbuildingEditorComponent>;
  let worldbuildingService: WorldbuildingMock;
  let dialogGatewayMock: {
    openRenameDialog: ReturnType<typeof vi.fn>;
    openTagEditorDialog: ReturnType<typeof vi.fn>;
    openSnapshotsDialog: ReturnType<typeof vi.fn>;
    openConfirmationDialog: ReturnType<typeof vi.fn>;
    openTemplateSnapshotsDialog: ReturnType<typeof vi.fn>;
    openFieldConfigDialog: ReturnType<typeof vi.fn>;
    openIconPickerDialog: ReturnType<typeof vi.fn>;
  };
  let matDialogMock: {
    open: ReturnType<typeof vi.fn>;
  };
  let mockProjectState: {
    elements: ReturnType<typeof signal<Element[]>>;
    trashedElementIds: ReturnType<typeof signal<Set<string>>>;
    canWrite: ReturnType<typeof signal<boolean>>;
    renameNode: ReturnType<typeof vi.fn>;
  };
  let syncStateSubject: BehaviorSubject<DocumentSyncState>;
  const refusedIds = signal<string[]>([]);

  const mockCharacterSchema: ElementTypeSchema = {
    id: 'character',
    name: 'Character',
    icon: 'person',
    description: 'Character schema',
    version: 1,
    tabs: [
      {
        key: 'basic',
        label: 'Basic Info',
        icon: 'info',
        order: 1,
        fields: [
          {
            key: 'name',
            label: 'Name',
            type: 'text',
            placeholder: 'Character name',
          },
          { key: 'age', label: 'Age', type: 'number' },
          { key: 'bio', label: 'Biography', type: 'textarea' },
          { key: 'birthDate', label: 'Birth Date', type: 'date' },
          {
            key: 'gender',
            label: 'Gender',
            type: 'select',
            options: ['Male', 'Female', 'Other'],
          },
          {
            key: 'traits',
            label: 'Traits',
            type: 'multiselect',
            options: [
              { value: 'brave', label: 'Brave' },
              { value: 'curious', label: 'Curious' },
            ],
          },
          { key: 'isAlive', label: 'Is Alive', type: 'checkbox' },
          { key: 'aliases', label: 'Aliases', type: 'array' },
        ],
      },
      {
        key: 'appearance',
        label: 'Appearance',
        icon: 'visibility',
        order: 2,
        fields: [
          { key: 'appearance.height', label: 'Height', type: 'text' },
          { key: 'appearance.weight', label: 'Weight', type: 'text' },
          {
            key: 'appearance.palette',
            label: 'Palette',
            type: 'multiselect',
            options: ['Warm', 'Cool'],
          },
          { key: 'appearance.features', label: 'Features', type: 'array' },
        ],
      },
    ],
    defaultValues: { name: '', age: 0 },
  };

  const mockElement: Element = {
    id: 'test-element-123',
    name: 'Test Character',
    type: ElementType.Worldbuilding,
    schemaId: 'character',
    parentId: null,
    level: 0,
    order: 0,
    expandable: false,
    version: 1,
    metadata: {},
  };

  beforeEach(async () => {
    worldbuildingService = mockDeep<WorldbuildingService>();

    // Mock the new abstraction methods
    worldbuildingService.getSchemaForElement.mockResolvedValue(
      mockCharacterSchema
    );
    worldbuildingService.getElementSchemaState.mockResolvedValue({
      schema: mockCharacterSchema,
      baseHash: 'base',
      sharedSchema: mockCharacterSchema,
      isCustom: false,
      sharedUpdated: false,
    });
    worldbuildingService.observeElementSchema.mockResolvedValue(() => {});
    worldbuildingService.saveElementSchema.mockImplementation((_id, schema) =>
      Promise.resolve({
        schema,
        baseHash: 'base',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: false,
      })
    );
    worldbuildingService.syncElementSchema.mockResolvedValue({
      schema: mockCharacterSchema,
      baseHash: 'base2',
      sharedSchema: mockCharacterSchema,
      isCustom: false,
      sharedUpdated: false,
    });
    worldbuildingService.revertElementSchema.mockResolvedValue({
      schema: mockCharacterSchema,
      baseHash: 'base',
      sharedSchema: mockCharacterSchema,
      isCustom: false,
      sharedUpdated: false,
    });
    worldbuildingService.getWorldbuildingData.mockResolvedValue({
      id: 'test-element-123',
      type: 'character',
      name: 'Test Character',
      age: '25',
    });
    worldbuildingService.observeChanges.mockResolvedValue(() => {});
    worldbuildingService.saveWorldbuildingData.mockResolvedValue();
    worldbuildingService.initializeWorldbuildingElement.mockResolvedValue();

    // Mock identity data methods
    worldbuildingService.getIdentityData.mockResolvedValue({});
    worldbuildingService.saveIdentityData.mockResolvedValue();
    worldbuildingService.observeIdentityChanges.mockResolvedValue(() => {});

    mockProjectState = {
      elements: signal<Element[]>([mockElement]),
      trashedElementIds: signal<Set<string>>(new Set()),
      canWrite: signal<boolean>(true),
      renameNode: vi.fn(),
    };

    dialogGatewayMock = {
      openRenameDialog: vi.fn().mockResolvedValue(null),
      openTagEditorDialog: vi.fn().mockResolvedValue(undefined),
      openSnapshotsDialog: vi.fn().mockResolvedValue(undefined),
      openConfirmationDialog: vi.fn().mockResolvedValue(true),
      openTemplateSnapshotsDialog: vi.fn().mockResolvedValue(undefined),
      openFieldConfigDialog: vi.fn().mockResolvedValue(undefined),
      openIconPickerDialog: vi.fn().mockResolvedValue(undefined),
    };
    matDialogMock = {
      open: vi.fn(),
    };

    const empty = <T>() => new BehaviorSubject<T>([] as T);
    const none = <T>() => new BehaviorSubject<T | null>(null);
    syncStateSubject = new BehaviorSubject<DocumentSyncState>(
      DocumentSyncState.Synced
    );
    const provider = {
      syncState$: syncStateSubject,
      getSyncState: () => syncStateSubject.getValue(),
      elements$: empty<Element[]>(),
      getElements: () => [],
      publishPlans$: empty<unknown[]>(),
      getPublishPlans: () => [],
      relationships$: empty<unknown[]>(),
      getRelationships: () => [],
      customRelationshipTypes$: empty<unknown[]>(),
      getCustomRelationshipTypes: () => [],
      schemas$: empty<unknown[]>(),
      getSchemas: () => [],
      timeSystems$: empty<unknown[]>(),
      getTimeSystems: () => [],
      elementTags$: empty<unknown[]>(),
      getElementTags: () => [],
      customTags$: empty<unknown[]>(),
      getCustomTags: () => [],
      mediaTags$: empty<unknown[]>(),
      getMediaTags: () => [],
      mediaProjectTags$: empty<unknown[]>(),
      getMediaProjectTags: () => [],
      projectMeta$: none<unknown>(),
      getProjectMeta: () => undefined,
      lastConnectionError$: none<string>(),
      recheckAccess$: none<void>(),
      errors$: empty<string>(),
      remotePresence$: empty<unknown[]>(),
      updateElements: vi.fn(),
      updatePublishPlans: vi.fn(),
      updateRelationships: vi.fn(),
      updateCustomRelationshipTypes: vi.fn(),
      updateSchemas: vi.fn(),
      updateTimeSystems: vi.fn(),
      updateElementTags: vi.fn(),
      updateCustomTags: vi.fn(),
      updateMediaTags: vi.fn(),
      updateMediaProjectTags: vi.fn(),
      updateProjectMeta: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      isConnected: vi.fn(() => false),
      setLocalPresence: vi.fn(),
      getCanvasContents: vi.fn(() => null),
      canvasContents$: vi.fn(() => EMPTY),
      applyCanvasEdit: vi.fn(),
    };
    const syncFactoryMock = {
      getProvider: vi.fn().mockReturnValue(provider),
    };

    await TestBed.configureTestingModule({
      // The editors of prose and canvas tabs have specs of their own.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      imports: [translocoTestProvider(), WorldbuildingEditorComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        { provide: WorldbuildingService, useValue: worldbuildingService },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: DialogGatewayService, useValue: dialogGatewayMock },
        { provide: MatDialog, useValue: matDialogMock },
        { provide: ElementSyncProviderFactory, useValue: syncFactoryMock },
        {
          provide: UnsentEditsService,
          useValue: { isRefused: (id: string) => refusedIds().includes(id) },
        },
      ],
    }).compileComponents();
    refusedIds.set([]);

    fixture = TestBed.createComponent(WorldbuildingEditorComponent);
    component = fixture.componentInstance;

    fixture.componentRef.setInput('elementId', 'test-element-123');
    fixture.componentRef.setInput('username', 'testuser');
    fixture.componentRef.setInput('slug', 'test-project');
    fixture.componentRef.setInput('elementType', ElementType.Worldbuilding);

    fixture.detectChanges();
    // Wait for effect to run
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeDefined();
  });

  it('should build the form from a preview schema without loading data', async () => {
    fixture.componentRef.setInput('previewSchema', mockCharacterSchema);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.previewMode()).toBe(true);
    expect(component.schema()).toBe(mockCharacterSchema);
    expect(component.getValue('name')).toBeDefined();
    expect(component.getValue('age')).toBeDefined();
    expect(component.isInitialLoading()).toBe(false);
    // Preview form is read-only.
    expect(component.form().disabled()).toBe(true);
  });

  describe('syncTooltip', () => {
    it('should return synced tooltip when synced', () => {
      expect(component.syncTooltip()).toBe('Document synced');
    });

    it('should return syncing tooltip when syncing', () => {
      syncStateSubject.next(DocumentSyncState.Syncing);
      expect(component.syncTooltip()).toBe('Syncing…');
    });

    it('should return offline tooltip for local state', () => {
      syncStateSubject.next(DocumentSyncState.Local);
      expect(component.syncTooltip()).toBe('Offline - changes saved locally');
    });

    it('says when the browser does not store the changes', () => {
      syncStateSubject.next(DocumentSyncState.Local);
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
      syncStateSubject.next(DocumentSyncState.Unavailable);
      expect(component.syncTooltip()).toBe('Unable to connect to server');
    });

    it('does not call an entry synced whose edits the server refuses', () => {
      const dot = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="worldbuilding-sync-dot"]'
        )!.classList;
      fixture.detectChanges();
      expect(dot()).toContain('synced');

      const id = `${component.username()}:${component.slug()}:${component.elementId()}`;
      refusedIds.set([`worldbuilding:${id}`]);
      fixture.detectChanges();

      expect(component.syncTooltip()).toBe(
        'Not in the project: you can only view it now'
      );
      expect(dot()).toContain('unavailable');
    });
  });

  describe('getTabs', () => {
    it('should return tabs from schema', () => {
      component['schema'].set(mockCharacterSchema);
      const tabs = component.getTabs();
      expect(tabs).toHaveLength(2);
      expect(tabs[0].key).toBe('basic');
      expect(tabs[1].key).toBe('appearance');
    });

    it('should return empty array when no schema', () => {
      component['schema'].set(null);
      const tabs = component.getTabs();
      expect(tabs).toEqual([]);
    });
  });

  describe('getFieldsForTab', () => {
    it('should return fields for existing tab', () => {
      component['schema'].set(mockCharacterSchema);
      const fields = component.getFieldsForTab('basic');
      expect(fields.length).toBeGreaterThan(0);
      expect(fields.some(f => f.key === 'name')).toBe(true);
    });

    it('should return empty array for non-existent tab', () => {
      component['schema'].set(mockCharacterSchema);
      const fields = component.getFieldsForTab('nonexistent');
      expect(fields).toEqual([]);
    });

    it('should return empty array when no schema', () => {
      component['schema'].set(null);
      const fields = component.getFieldsForTab('basic');
      expect(fields).toEqual([]);
    });
  });

  describe('getFilledFieldCountForTab', () => {
    beforeEach(() => {
      component['schema'].set(mockCharacterSchema);
      component['buildFormFromSchema'](mockCharacterSchema);
    });

    it('should return 0 when no fields are filled', () => {
      expect(component.getFilledFieldCountForTab('basic')).toBe(0);
    });

    it('should count text fields as filled when non-empty', () => {
      component.patchValue({ name: 'Alice' });
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should not count whitespace-only text as filled', () => {
      component.patchValue({ name: '   ' });
      expect(component.getFilledFieldCountForTab('basic')).toBe(0);
    });

    it('should count number fields as filled', () => {
      component.patchValue({ age: 25 });
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should count textarea fields as filled when non-empty', () => {
      component.patchValue({ bio: 'A brave warrior' });
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should count checkbox as filled when true', () => {
      component.patchValue({ isAlive: true });
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should count multiselect fields as filled when non-empty', () => {
      component.patchValue({ traits: ['brave'] });
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should not count checkbox as filled when false', () => {
      component.patchValue({ isAlive: false });
      expect(component.getFilledFieldCountForTab('basic')).toBe(0);
    });

    it('should count array fields as filled when non-empty', () => {
      component.addArrayItem('aliases');
      expect(component.getFilledFieldCountForTab('basic')).toBe(1);
    });

    it('should not count empty arrays as filled', () => {
      expect(component.getFilledFieldCountForTab('basic')).toBe(0);
    });

    it('should count multiple filled fields', () => {
      component.patchValue({
        name: 'Alice',
        age: 30,
        bio: 'A mage',
        isAlive: true,
      });
      component.addArrayItem('aliases');
      // 5 of 7 fields filled (name, age, bio, isAlive, aliases)
      expect(component.getFilledFieldCountForTab('basic')).toBe(5);
    });

    it('should count nested fields in appearance tab', () => {
      component.patchValue({ appearance: { height: '180cm' } });
      expect(component.getFilledFieldCountForTab('appearance')).toBe(1);
    });

    it('should return 0 for non-existent tab', () => {
      expect(component.getFilledFieldCountForTab('nonexistent')).toBe(0);
    });
  });

  describe('array field operations', () => {
    beforeEach(() => {
      // Build the form first
      component['buildFormFromSchema'](mockCharacterSchema);
    });

    it('should get form array for field', () => {
      expect(component.getArrayValue('aliases')).toEqual([]);
    });

    it('should add item to array field', () => {
      const initialLength = component.getArrayValue('aliases').length;
      component.addArrayItem('aliases');
      expect(component.getArrayValue('aliases')).toHaveLength(
        initialLength + 1
      );
    });

    it('should remove item from array field', () => {
      component.addArrayItem('aliases');
      component.addArrayItem('aliases');
      const initialLength = component.getArrayValue('aliases').length;
      component.removeArrayItem('aliases', 0);
      expect(component.getArrayValue('aliases')).toHaveLength(
        initialLength - 1
      );
    });
  });

  describe('buildFormFromSchema', () => {
    it('should build form with all field types', () => {
      component['buildFormFromSchema'](mockCharacterSchema);

      // Check text field
      expect(component.getValue('name')).toBeDefined();
      // Check number field
      expect(component.getValue('age')).toBeDefined();
      // Check textarea field
      expect(component.getValue('bio')).toBeDefined();
      // Check date field
      expect(component.getValue('birthDate')).toBeDefined();
      // Check select field
      expect(component.getValue('gender')).toBeDefined();
      // Check multiselect field
      expect(component.getValue('traits')).toEqual([]);
      // Check checkbox field
      expect(component.getValue('isAlive')).toBeDefined();
      // Check array field
      expect(component.getValue('aliases')).toEqual([]);
    });

    it('should handle nested fields with dot notation', () => {
      component['buildFormFromSchema'](mockCharacterSchema);

      // Check nested fields under 'appearance' group
      expect(component.getValue('appearance')).toBeDefined();
      expect(component.getValue('appearance.height')).toBeDefined();
      expect(component.getValue('appearance.palette')).toEqual([]);
      expect(component.getValue('appearance.weight')).toBeDefined();
    });

    it('should handle schema with no tabs gracefully', () => {
      const emptySchema: ElementTypeSchema = {
        ...mockCharacterSchema,
        tabs: undefined as unknown as ElementTypeSchema['tabs'],
      };
      // Should not throw
      component['buildFormFromSchema'](emptySchema);
      expect(component.form()).toBeDefined();
    });

    it('should not crash when a top-level field collides with a nested group', () => {
      const collisionSchema: ElementTypeSchema = {
        ...mockCharacterSchema,
        tabs: [
          {
            key: 'basic',
            label: 'Basic',
            fields: [
              { key: 'significance', label: 'Significance', type: 'text' },
            ],
          },
          {
            key: 'sig',
            label: 'Significance',
            fields: [
              {
                key: 'significance.cultural',
                label: 'Cultural',
                type: 'textarea',
              },
            ],
          },
        ],
      };

      // Should not throw.
      component['buildFormFromSchema'](collisionSchema);

      // The top-level field wins; the nested field is skipped.
      expect(component.getValue('significance')).toBe('');
      expect(component.getValue('significance.cultural')).toBeUndefined();
    });

    it('should not crash when a nested group collides with an existing flat field', () => {
      const collisionSchema: ElementTypeSchema = {
        ...mockCharacterSchema,
        tabs: [
          {
            key: 'basic',
            label: 'Basic',
            fields: [
              {
                key: 'significance.cultural',
                label: 'Cultural',
                type: 'textarea',
              },
              { key: 'significance', label: 'Significance', type: 'text' },
            ],
          },
        ],
      };

      // Should not throw.
      component['buildFormFromSchema'](collisionSchema);

      // The nested group wins; the flat field is skipped.
      expect(component.getValue('significance')).toEqual({ cultural: '' });
      expect(component.getValue('significance.cultural')).toBeDefined();
    });
  });

  describe('updateFormFromData', () => {
    beforeEach(() => {
      component['buildFormFromSchema'](mockCharacterSchema);
    });

    it('should update simple form values', () => {
      component['updateFormFromData']({ name: 'John Doe', age: 30 });
      expect(component.getValue('name')).toBe('John Doe');
      expect(component.getValue('age')).toBe(30);
    });

    it('should update nested form values', () => {
      component['updateFormFromData']({
        appearance: { height: '180cm', weight: '75kg' },
      });
      expect(component.getValue('appearance.height')).toBe('180cm');
      expect(component.getValue('appearance.weight')).toBe('75kg');
    });

    it('should update array form values', () => {
      component['updateFormFromData']({
        aliases: ['John', 'Johnny', 'J'],
      });
      const aliasesArray = component.getArrayValue('aliases');
      expect(aliasesArray).toHaveLength(3);
      expect(aliasesArray[0]).toBe('John');
      expect(aliasesArray[1]).toBe('Johnny');
    });

    it('should update nested array form values', () => {
      component['updateFormFromData']({
        appearance: { features: ['Scar', 'Tattoo'] },
      });

      const featuresArray = component.getArrayValue('appearance.features');
      expect(featuresArray).toHaveLength(2);
      expect(featuresArray[0]).toBe('Scar');
      expect(featuresArray[1]).toBe('Tattoo');
    });

    it('should update multiselect values from remote data', () => {
      component['updateFormFromData']({
        traits: ['brave'],
        appearance: { palette: ['Warm'] },
      });

      expect(component.getValue('traits')).toEqual(['brave']);
      expect(component.getValue('appearance.palette')).toEqual(['Warm']);
    });

    it('should warn when nested group data is not an object', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      component['updateFormFromData']({ appearance: 'unknown' });

      expect(consoleSpy).toHaveBeenCalledWith(
        '[WorldbuildingEditor] Skipping field "appearance": expected an object but got string'
      );
      consoleSpy.mockRestore();
    });

    it('does not save a remote update back', async () => {
      component['updateFormFromData']({ name: 'Test' });
      await component['flushPendingSave']();

      expect(worldbuildingService.saveWorldbuildingData).not.toHaveBeenCalled();
    });

    it('keeps what the user has typed when a remote change arrives', async () => {
      component.patchValue({ bio: 'Half a sen' });
      component['updateFormFromData']({
        name: 'Renamed elsewhere',
        bio: 'Old bio',
        appearance: { height: 'Tall' },
      });

      expect(component.getValue('name')).toBe('Renamed elsewhere');
      expect(component.getValue('appearance.height')).toBe('Tall');
      expect(component.getValue('bio')).toBe('Half a sen');

      await component['flushPendingSave']();
      expect(
        worldbuildingService.saveWorldbuildingData
      ).toHaveBeenLastCalledWith(
        'test-element-123',
        { bio: 'Half a sen' },
        'testuser',
        'test-project'
      );
    });
  });

  describe('lifecycle', () => {
    it('should clean up observers on destroy', () => {
      const mockUnsubscribe = vi.fn();
      component['unsubscribeObserver'] = mockUnsubscribe;

      component.ngOnDestroy();

      expect(mockUnsubscribe).toHaveBeenCalled();
    });

    it('should handle destroy when no observers exist', () => {
      component['unsubscribeObserver'] = null;

      // Should not throw
      expect(() => component.ngOnDestroy()).not.toThrow();
    });
  });

  describe('loadElementData', () => {
    it('should load schema and data on element load', async () => {
      await component['loadElementData']('test-element-123');

      // Should resolve the element's own schema copy (with drift state)
      expect(worldbuildingService.getElementSchemaState).toHaveBeenCalledWith(
        'test-element-123',
        'testuser',
        'test-project'
      );
      expect(component.schemaState()?.isCustom).toBe(false);
      expect(worldbuildingService.getWorldbuildingData).toHaveBeenCalledWith(
        'test-element-123',
        'testuser',
        'test-project'
      );
    });

    it('should handle missing schema by initializing element', async () => {
      worldbuildingService.getElementSchemaState.mockResolvedValueOnce(null);
      worldbuildingService.getSchemaForElement.mockResolvedValue(
        mockCharacterSchema
      );

      await component['loadElementData']('test-element-123');

      expect(
        worldbuildingService.initializeWorldbuildingElement
      ).toHaveBeenCalled();
    });

    it('should disable the form after loading when write access is unavailable', async () => {
      mockProjectState.canWrite.set(false);

      await component['loadElementData']('test-element-123');

      expect(component.form().disabled()).toBe(true);
    });

    it('should handle errors gracefully', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      worldbuildingService.getElementSchemaState.mockRejectedValue(
        new Error('Connection failed')
      );

      await component['loadElementData']('test-element-123');

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('setupRealtimeSync', () => {
    it('should set up observer for realtime changes', async () => {
      await component['setupRealtimeSync']('test-element-123');

      expect(worldbuildingService.observeChanges).toHaveBeenCalledWith(
        'test-element-123',
        expect.any(Function),
        'testuser',
        'test-project'
      );
    });

    it('should unsubscribe previous observer when setting up new one', async () => {
      const mockUnsubscribe = vi.fn();
      component['unsubscribeObserver'] = mockUnsubscribe;

      await component['setupRealtimeSync']('test-element-123');

      expect(mockUnsubscribe).toHaveBeenCalled();
    });

    it('should rebuild schema from realtime sync data when schema is missing', async () => {
      let changeHandler: ((data: Record<string, unknown>) => void) | undefined;

      worldbuildingService.observeChanges.mockReset();
      worldbuildingService.observeChanges.mockImplementation(
        (_elementId, callback) => {
          changeHandler = callback;
          return Promise.resolve(() => {});
        }
      );
      worldbuildingService.getSchemaForElement.mockClear();
      worldbuildingService.getSchemaForElement.mockResolvedValue(
        mockCharacterSchema
      );
      component['schema'].set(null);

      await component['setupRealtimeSync']('test-element-123');
      changeHandler?.({ schemaId: 'character', name: 'Realtime Name' });
      await fixture.whenStable();

      expect(worldbuildingService.getSchemaForElement).toHaveBeenCalledWith(
        'test-element-123',
        'testuser',
        'test-project'
      );
      expect(component['schema']()).toEqual(mockCharacterSchema);
      expect(component.getValue('name')).toBe('Realtime Name');
    });
  });

  describe('saving', () => {
    beforeEach(() => {
      component['buildFormFromSchema'](mockCharacterSchema);
    });

    it('should save form data to service', async () => {
      component.patchValue({ name: 'Test Name', age: 30 });

      await component['flushPendingSave']();

      expect(worldbuildingService.saveWorldbuildingData).toHaveBeenCalledWith(
        'test-element-123',
        expect.objectContaining({ name: 'Test Name', age: 30 }),
        'testuser',
        'test-project'
      );
    });
  });

  describe('unsaved edits', () => {
    const saves = () => worldbuildingService.saveWorldbuildingData.mock.calls;

    beforeEach(() => component.patchValue({ bio: 'Just typed' }));

    it('are saved when the editor closes', () => {
      component.ngOnDestroy();
      expect(saves()).toEqual([
        ['test-element-123', { bio: 'Just typed' }, 'testuser', 'test-project'],
      ]);
    });

    it('are saved to their own element when another one opens', async () => {
      fixture.componentRef.setInput('elementId', 'other-element');
      fixture.detectChanges();
      await fixture.whenStable();

      expect(saves()).toHaveLength(1);
      expect(saves()[0][0]).toBe('test-element-123');
      expect(saves()[0][1]).toEqual({ bio: 'Just typed' });
    });

    it('are saved when the page is hidden', () => {
      window.dispatchEvent(new Event('pagehide'));
      expect(saves()).toHaveLength(1);
    });

    it('are saved only once', async () => {
      await component['flushPendingSave']();
      await component['flushPendingSave']();
      expect(saves()).toHaveLength(1);
    });
  });

  it('should offer snapshots only with write access', async () => {
    const button = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="toolbar-snapshots"]'
      );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(button()).toBeTruthy();
    });

    mockProjectState.canWrite.set(false);
    fixture.detectChanges();
    expect(button()).toBeNull();
  });

  describe('list fields', () => {
    it('cannot be changed without write access', () => {
      component.patchValue({ aliases: ['Strider'] });
      mockProjectState.canWrite.set(false);

      component.addArrayItem('aliases');
      component.removeArrayItem('aliases', 0);

      expect(component.getValue('aliases')).toEqual(['Strider']);
    });
  });

  describe('relationship fields', () => {
    const schemaWithRelationship: ElementTypeSchema = {
      ...mockCharacterSchema,
      tabs: [
        {
          key: 'basic',
          label: 'Basic Info',
          fields: [
            { key: 'name', label: 'Name', type: 'text' },
            {
              key: 'mother',
              label: 'Mother',
              type: 'relationship',
              relationshipTypeId: 'fieldrel-mother',
            },
          ],
        },
      ],
    };

    it('should create a control for relationship fields', () => {
      component['buildFormFromSchema'](schemaWithRelationship);
      expect(component.getValue('mother')).toEqual([]);
    });

    it('should exclude relationship fields from saved data', async () => {
      component['schema'].set(schemaWithRelationship);
      component['buildFormFromSchema'](schemaWithRelationship);
      component.patchValue({ name: 'Hero', mother: ['mother-el'] });

      await component['flushPendingSave']();

      expect(worldbuildingService.saveWorldbuildingData).toHaveBeenCalledWith(
        'test-element-123',
        expect.objectContaining({ name: 'Hero' }),
        'testuser',
        'test-project'
      );
      const savedPayload =
        worldbuildingService.saveWorldbuildingData.mock.calls[0][1];
      expect(savedPayload).not.toHaveProperty('mother');
    });

    it('should exclude nested (dotted) relationship keys from saved data', async () => {
      const schemaWithNestedRel: ElementTypeSchema = {
        ...mockCharacterSchema,
        tabs: [
          {
            key: 'basic',
            label: 'Basic Info',
            fields: [
              { key: 'family.mother', label: 'Mother', type: 'relationship' },
              { key: 'family.notes', label: 'Notes', type: 'text' },
              { key: 'standalone', label: 'Standalone', type: 'text' },
            ],
          },
        ],
      };
      component['schema'].set(schemaWithNestedRel);
      component['buildFormFromSchema'](schemaWithNestedRel);
      component.patchValue({
        family: { mother: ['mother-el'], notes: 'kept' },
        standalone: 'also kept',
      });

      await component['flushPendingSave']();

      const payload =
        worldbuildingService.saveWorldbuildingData.mock.calls[0][1];
      const family = payload['family'] as Record<string, unknown> | undefined;
      expect(family).toEqual({ notes: 'kept' });
      expect(payload['standalone']).toBe('also kept');
    });

    it.each([
      [true, 1],
      [false, 0],
    ])(
      'should register the type of a relationship field on loading: %s',
      async (canWrite, times) => {
        const service = TestBed.inject(RelationshipFieldService);
        const register = vi.spyOn(service, 'ensureTypeForField');
        worldbuildingService.getElementSchemaState.mockResolvedValue({
          schema: schemaWithRelationship,
          baseHash: 'base',
          sharedSchema: schemaWithRelationship,
          isCustom: false,
          sharedUpdated: false,
        });
        mockProjectState.canWrite.set(canWrite);

        await component['loadElementData']('test-element-123');

        expect(register).toHaveBeenCalledTimes(times);
      }
    );

    it('should include relationship in the field type picker', () => {
      const types = component['getFieldTypes']();
      expect(types).toContainEqual({
        value: 'relationship',
        label: 'Relationship',
      });
    });

    it('should render a relationship field component for relationship fields', async () => {
      component['schema'].set(schemaWithRelationship);
      component.selectedSection.set('basic');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const wrapper = fixture.nativeElement.querySelector(
        '[data-testid="relationship-field-mother"]'
      );
      expect(wrapper).toBeTruthy();
      expect(wrapper.querySelector('app-relationship-field')).toBeTruthy();
    });
  });

  describe('section navigation', () => {
    beforeEach(() => {
      component['schema'].set(mockCharacterSchema);
    });

    describe('selectSection', () => {
      it('should set selectedSection to the given section', () => {
        component.selectSection('identity');
        expect(component.selectedSection()).toBe('identity');
      });

      it('should switch to a tab section', () => {
        component.selectSection('appearance');
        expect(component.selectedSection()).toBe('appearance');
      });

      it('should switch to relationships section', () => {
        component.selectSection('relationships');
        expect(component.selectedSection()).toBe('relationships');
      });
    });

    describe('isTabSection', () => {
      it.each([['identity'], ['relationships'], ['styling']])(
        'should return false for %s section',
        section => {
          component.selectedSection.set(section);
          expect(component.isTabSection()).toBe(false);
        }
      );

      it('should return true for a schema tab section', () => {
        component.selectedSection.set('basic');
        expect(component.isTabSection()).toBe(true);
      });
    });

    describe('getSectionLabel', () => {
      it('should return "Identity & Details" for identity section', () => {
        expect(component.getSectionLabel('identity')).toBe(
          'Identity & Details'
        );
      });

      it('should return "Relationships" for relationships section', () => {
        expect(component.getSectionLabel('relationships')).toBe(
          'Relationships'
        );
      });

      it('should return "Styling" for styling section', () => {
        expect(component.getSectionLabel('styling')).toBe('Styling');
      });

      it('should return tab label for a tab section', () => {
        expect(component.getSectionLabel('basic')).toBe('Basic Info');
      });

      it('should return section key as fallback for unknown tab', () => {
        expect(component.getSectionLabel('unknown')).toBe('unknown');
      });
    });

    describe('rendered tab section', () => {
      it('should show a desktop-only section title above a single fields card', async () => {
        component.selectedSection.set('basic');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const title = fixture.nativeElement.querySelector(
          '[data-testid="tab-section-title"]'
        );
        expect(title?.textContent).toContain('Basic Info');

        const card = fixture.nativeElement.querySelector(
          '[data-testid="tab-fields-card"]'
        );
        expect(card).toBeTruthy();
        // All fields live inside the single card.
        const fields = card.querySelectorAll('.field-container');
        expect(fields).toHaveLength(8);
      });
    });
    describe('layout mode', () => {
      let originalInnerWidth: number;
      let originalMatchMedia: typeof window.matchMedia;

      const recreateComponentForViewport = async (
        width: number,
        isLandscape: boolean
      ): Promise<void> => {
        fixture.destroy();

        Object.defineProperty(window, 'innerWidth', {
          configurable: true,
          value: width,
        });
        window.matchMedia = vi
          .fn()
          .mockImplementation((query: string): MediaQueryList => {
            const matches =
              query === '(orientation: landscape)' ? isLandscape : false;
            return {
              matches,
              media: query,
              onchange: null,
              addEventListener: vi.fn(),
              removeEventListener: vi.fn(),
              addListener: vi.fn(),
              removeListener: vi.fn(),
              dispatchEvent: vi.fn(),
            };
          });

        fixture = TestBed.createComponent(WorldbuildingEditorComponent);
        component = fixture.componentInstance;

        fixture.componentRef.setInput('elementId', 'test-element-123');
        fixture.componentRef.setInput('username', 'testuser');
        fixture.componentRef.setInput('slug', 'test-project');
        fixture.componentRef.setInput('elementType', ElementType.Worldbuilding);

        fixture.detectChanges();
        await fixture.whenStable();
      };

      beforeEach(() => {
        originalInnerWidth = window.innerWidth;
        originalMatchMedia = window.matchMedia;
      });

      afterEach(() => {
        Object.defineProperty(window, 'innerWidth', {
          configurable: true,
          value: originalInnerWidth,
        });
        window.matchMedia = originalMatchMedia;
      });

      it('should use sidenav for desktop viewport', async () => {
        await recreateComponentForViewport(1280, true);

        expect(component.useSidenav()).toBe(true);
        expect(component.selectedSection()).toBe('identity');
      });

      it('should use accordion for narrow portrait viewport', async () => {
        await recreateComponentForViewport(759, false);

        expect(component.useSidenav()).toBe(false);
        expect(component.selectedSection()).toBe('identity');
      });

      it('should show the styling nav item for editors', async () => {
        await recreateComponentForViewport(1280, true);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(
          fixture.nativeElement.querySelector('[data-testid="nav-styling"]')
        ).toBeTruthy();
      });

      it('should hide the styling nav item for read-only users', async () => {
        mockProjectState.canWrite.set(false);
        await recreateComponentForViewport(1280, true);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(
          fixture.nativeElement.querySelector('[data-testid="nav-styling"]')
        ).toBeNull();
      });

      it('should render a fields card in accordion mode', async () => {
        component['schema'].set(mockCharacterSchema);
        await recreateComponentForViewport(759, false);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const accordion = fixture.nativeElement.querySelector(
          '[data-testid="wb-accordion"]'
        );
        expect(accordion).toBeTruthy();
        expect(
          accordion.querySelector('[data-testid="tab-fields-card"]')
        ).toBeTruthy();
      });

      it('should mark the accordion with the custom menu background', async () => {
        await recreateComponentForViewport(759, false);
        fixture.detectChanges();
        await vi.waitFor(() => {
          fixture.detectChanges();
          expect(component.identityPanel()).toBeTruthy();
        });
        const panel = component.identityPanel();
        panel?.appearance.set({
          menu: { type: 'color', mode: 'auto', value: '#123456' },
        });
        fixture.detectChanges();

        await vi.waitFor(() => {
          fixture.detectChanges();
          const accordion = fixture.nativeElement.querySelector(
            '[data-testid="wb-accordion"]'
          );
          expect(accordion).toBeTruthy();
          expect(accordion.classList).toContain('has-custom-background');
        });
        // The picture is on the area that scrolls. On the panels themselves it
        // would be stretched over all of them, further with each one opened.
        const query = (id: string): HTMLElement =>
          fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
        expect(query('wb-content').style.getPropertyValue('--wb-bg')).toBe(
          component['backgroundCss'](component.menuBackground())
        );
        expect(query('wb-accordion').style.getPropertyValue('--wb-bg')).toBe(
          ''
        );
      });

      it('should add and remove tabs in accordion mode', async () => {
        await recreateComponentForViewport(390, false);
        fixture.componentRef.setInput('previewSchema', mockCharacterSchema);
        fixture.componentRef.setInput('editMode', true);
        const emit = vi.fn();
        component.schemaEdit.subscribe(emit);
        fixture.detectChanges();

        const query = (id: string): HTMLElement =>
          fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
        query('add-tab-button').click();
        expect(emit).toHaveBeenCalledWith({ type: 'add-tab' });

        // The page answers with the new schema, and the new tab opens.
        fixture.componentRef.setInput('previewSchema', {
          ...mockCharacterSchema,
          tabs: [
            ...mockCharacterSchema.tabs,
            { key: 'tab_new', label: 'New Tab', fields: [] },
          ],
        });
        fixture.detectChanges();
        expect(query('accordion-tab_new').classList).toContain('mat-expanded');
        expect(query('accordion-basic').classList).not.toContain(
          'mat-expanded'
        );

        query('remove-tab-button-tab_new').click();
        await vi.waitFor(() =>
          expect(emit).toHaveBeenCalledWith({
            type: 'remove-tab',
            tabKey: 'tab_new',
          })
        );
      });
    });

    describe('getTabIcon', () => {
      it('should return tab icon when defined', () => {
        const tab: TabSchema = {
          key: 'test',
          label: 'Test',
          icon: 'star',
          order: 1,
          fields: [],
        };
        expect(component.getTabIcon(tab)).toBe('star');
      });

      it('should return "article" fallback when no icon', () => {
        const tab: TabSchema = {
          key: 'test',
          label: 'Test',
          order: 1,
          fields: [],
        };
        expect(component.getTabIcon(tab)).toBe('article');
      });
    });

    describe('field helpers', () => {
      it('should resolve group and control names for nested fields', () => {
        const nestedField = mockCharacterSchema.tabs[1].fields[0];

        expect(component.getFieldGroupName(nestedField)).toBe('appearance');
        expect(component.getFieldControlName(nestedField)).toBe('height');
      });

      it('should return null group name and full control name for top-level fields', () => {
        const field = mockCharacterSchema.tabs[0].fields[0];

        expect(component.getFieldGroupName(field)).toBeNull();
        expect(component.getFieldControlName(field)).toBe('name');
      });

      it('should expose field options and labels for string and object options', () => {
        const selectField = mockCharacterSchema.tabs[0].fields[4];
        const multiselectField = mockCharacterSchema.tabs[0].fields[5];

        expect(component.getFieldOptions(selectField)).toEqual([
          'Male',
          'Female',
          'Other',
        ]);
        expect(component.getFieldOptions(multiselectField)).toEqual([
          { value: 'brave', label: 'Brave' },
          { value: 'curious', label: 'Curious' },
        ]);
        expect(component.getOptionValue('Male')).toBe('Male');
        expect(
          component.getOptionValue({ value: 'brave', label: 'Brave' })
        ).toBe('brave');
        expect(component.getOptionLabel('Male')).toBe('Male');
        expect(
          component.getOptionLabel({ value: 'brave', label: 'Brave' })
        ).toBe('Brave');
      });
    });

    describe('dialogs', () => {
      it('should open the tags dialog with element context', () => {
        component.openTagsDialog();

        expect(dialogGatewayMock.openTagEditorDialog).toHaveBeenCalledWith({
          elementId: 'test-element-123',
          elementName: 'Test Character',
        });
      });

      it('should open the snapshots dialog for the active element', () => {
        component.openSnapshotsDialog();

        expect(dialogGatewayMock.openSnapshotsDialog).toHaveBeenCalledWith({
          documentId: 'test-element-123',
        });
      });
    });

    describe('rename flow', () => {
      it('should rename the active element when the dialog returns a new name', async () => {
        dialogGatewayMock.openRenameDialog.mockResolvedValue(
          'Renamed Character'
        );

        await component.onRenameRequested();

        expect(dialogGatewayMock.openRenameDialog).toHaveBeenCalledWith({
          currentName: 'Test Character',
          title: 'Rename Element',
        });
        expect(mockProjectState.renameNode).toHaveBeenCalledWith(
          mockElement,
          'Renamed Character'
        );
      });

      it('should not rename when the dialog is cancelled', async () => {
        dialogGatewayMock.openRenameDialog.mockResolvedValue(null);

        await component.onRenameRequested();

        expect(mockProjectState.renameNode).not.toHaveBeenCalled();
      });

      it('should skip rename when the active element cannot be found', async () => {
        mockProjectState.elements.set([]);

        await component.onRenameRequested();

        expect(dialogGatewayMock.openRenameDialog).not.toHaveBeenCalled();
        expect(mockProjectState.renameNode).not.toHaveBeenCalled();
      });
    });

    describe('resize cleanup', () => {
      it('should clean up resize listener on destroy', () => {
        const mockResizeCleanup = vi.fn();
        const mutableComponent = component as unknown as {
          resizeCleanup: (() => void) | null;
        };
        mutableComponent.resizeCleanup = mockResizeCleanup;

        component.ngOnDestroy();

        expect(mockResizeCleanup).toHaveBeenCalled();
      });

      it('should handle destroy when no resize cleanup exists', () => {
        const mutableComponent = component as unknown as {
          resizeCleanup: (() => void) | null;
        };
        mutableComponent.resizeCleanup = null;
        expect(() => component.ngOnDestroy()).not.toThrow();
      });
    });

    it('should not revoke cached blob URLs on destroy', () => {
      // Blob URLs are owned by LocalStorageService's cache and must survive
      // this component: revoking them here poisons the shared cache and the
      // next consumer receives a dead URL.
      const revokeSpy = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {});
      component['resolvedImageUrls'].set({
        'media://bg.png': 'blob:abc',
        'https://x/y.png': 'https://x/y.png',
      });

      component.ngOnDestroy();

      expect(revokeSpy).not.toHaveBeenCalled();
      revokeSpy.mockRestore();
    });
  });

  describe('background resolution', () => {
    it('should expose null backgrounds when the identity panel has no appearance', () => {
      fixture.detectChanges();
      const panel = component.identityPanel();
      panel?.appearance.set(undefined);
      expect(component.menuBackground()).toBeNull();
      expect(component.contentBackground()).toBeNull();
    });

    it('should resolve the menu background from the identity appearance', () => {
      fixture.detectChanges();
      const panel = component.identityPanel();
      panel?.appearance.set({
        menu: {
          type: 'color',
          mode: 'manual',
          light: '#123456',
          dark: '#000000',
        },
      });
      expect(component.menuBackground()?.background).toBe('#123456');
      expect(component.contentBackground()).toBeNull();
    });

    it('should substitute a resolved blob URL for a media:// background', () => {
      fixture.detectChanges();
      component['resolvedImageUrls'].set({ 'media://bg.png': 'blob:abc' });
      const bg = {
        type: 'image' as const,
        background: "url('media://bg.png')",
      };
      expect(component['backgroundCss'](bg)).toBe("url('blob:abc')");
    });

    it('should drop an unresolved media:// background instead of leaking it into CSS', () => {
      fixture.detectChanges();
      const bg = {
        type: 'image' as const,
        background: "url('media://bg.png')",
      };
      // The browser would try to load `media://` and the deployed CSP blocks
      // it; returning null avoids the console error until resolve completes.
      expect(component['backgroundCss'](bg)).toBeNull();
    });

    it('should pass through a non-media image background unchanged', () => {
      fixture.detectChanges();
      const bg = {
        type: 'image' as const,
        background: "url('https://example.com/bg.png')",
      };
      expect(component['backgroundCss'](bg)).toBe(
        "url('https://example.com/bg.png')"
      );
    });
  });

  describe('initializeIfNeeded', () => {
    it('should return null when write access is unavailable', async () => {
      mockProjectState.canWrite.set(false);

      await expect(
        component['initializeIfNeeded'](
          'test-element-123',
          'testuser',
          'test-project'
        )
      ).resolves.toBeNull();
    });

    it('should return null when the active element cannot be found', async () => {
      mockProjectState.elements.set([]);

      await expect(
        component['initializeIfNeeded'](
          'test-element-123',
          'testuser',
          'test-project'
        )
      ).resolves.toBeNull();
    });

    it('should initialize the element and return the resolved schema', async () => {
      worldbuildingService.getSchemaForElement.mockClear();
      worldbuildingService.getSchemaForElement.mockResolvedValue(
        mockCharacterSchema
      );

      const result = await component['initializeIfNeeded'](
        'test-element-123',
        'testuser',
        'test-project'
      );

      expect(
        worldbuildingService.initializeWorldbuildingElement
      ).toHaveBeenCalledWith(mockElement, 'testuser', 'test-project');
      expect(result).toEqual(mockCharacterSchema);
    });
  });

  describe('schema edit mode', () => {
    beforeEach(async () => {
      fixture.componentRef.setInput('previewSchema', mockCharacterSchema);
      fixture.componentRef.setInput('editMode', true);
      fixture.detectChanges();
      await fixture.whenStable();
    });

    it('should enable schema editing only in preview + edit mode', () => {
      expect(component['schemaEditingEnabled']()).toBe(true);
    });

    it('should land on the Schema Details section when the editor opens', () => {
      expect(component.selectedSection()).toBe('schema-details');
    });

    it('should offer icons used by built-in element types', () => {
      const icons = component['getAvailableIcons']();
      for (const icon of [
        'person',
        'place',
        'category',
        'map',
        'diversity_1',
        'auto_stories',
        'groups',
        'pets',
        'settings',
        'description',
        'folder',
        'hub',
        'dashboard',
        'timeline',
      ]) {
        expect(icons).toContain(icon);
      }
    });

    it('should offer the icons used by the default Character tabs', () => {
      const icons = component['getAvailableIcons']();
      for (const icon of [
        'info',
        'visibility',
        'psychology',
        'history_edu',
        'stars',
        'ac_unit',
      ]) {
        expect(icons).toContain(icon);
      }
    });

    it('should always include the currently selected icon in the choices', () => {
      const icons = component['getIconChoices']('campfire');
      expect(icons).toContain('campfire');
    });

    it('should not duplicate an icon already in the curated list', () => {
      const icons = component['getIconChoices']('person');
      expect(icons.filter(i => i === 'person')).toHaveLength(1);
    });

    it('should apply the chosen tab icon from the picker dialog', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      dialogGatewayMock.openIconPickerDialog.mockResolvedValue('star');
      const tab = mockCharacterSchema.tabs[0];
      await component['pickTabIcon'](tab);
      expect(emit).toHaveBeenCalledWith({
        type: 'update-tab',
        tabKey: tab.key,
        patch: { icon: 'star' },
      });
    });

    it('should not emit a tab icon when the picker is cancelled', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      dialogGatewayMock.openIconPickerDialog.mockResolvedValue(undefined);
      await component['pickTabIcon'](mockCharacterSchema.tabs[0]);
      expect(emit).not.toHaveBeenCalled();
    });

    it('should apply the chosen schema icon from the picker dialog', async () => {
      const emit = vi.fn();
      component.schemaInfoChange.subscribe(emit);
      dialogGatewayMock.openIconPickerDialog.mockResolvedValue('map');
      await component['pickSchemaIcon']();
      expect(emit).toHaveBeenCalledWith({ icon: 'map' });
    });

    it('should open the template snapshots dialog in schema edit mode', () => {
      component.openSnapshotsDialog();
      expect(
        dialogGatewayMock.openTemplateSnapshotsDialog
      ).toHaveBeenCalledWith(mockCharacterSchema.id);
      expect(dialogGatewayMock.openSnapshotsDialog).not.toHaveBeenCalled();
    });

    it('should be disabled outside edit mode', async () => {
      fixture.componentRef.setInput('editMode', false);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(component['schemaEditingEnabled']()).toBe(false);
    });

    describe('field toolbar', () => {
      const query = <T extends HTMLElement>(
        root: ParentNode,
        testId: string
      ): T | null => root.querySelector<T>(`[data-testid="${testId}"]`);

      async function renderBasicTab(): Promise<HTMLElement> {
        component.selectSection('basic');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const card = query<HTMLElement>(host, 'field-name');
        expect(card).toBeTruthy();
        return card!;
      }

      afterEach(() => {
        // Close any menu opened by a test so its overlay doesn't leak.
        document
          .querySelectorAll('.cdk-overlay-container')
          .forEach(el => (el.innerHTML = ''));
      });

      it('should label every field action', async () => {
        const card = await renderBasicTab();
        const label = (id: string) =>
          query(card, id)?.getAttribute('aria-label');

        expect(label('field-edit')).toBe('Edit field');
        expect(label('field-move-up')).toBe('Move field up');
        expect(label('field-move-down')).toBe('Move field down');
        expect(label('field-remove')).toBe('Remove field');
        expect(label('field-more-actions')).toBe('More actions for field 1');
      });

      it('should mark the move/remove buttons as collapsible into the overflow menu', async () => {
        const card = await renderBasicTab();
        for (const id of ['field-move-up', 'field-move-down', 'field-remove']) {
          expect(query(card, id)?.classList).toContain('field-inline-action');
        }
        // "Edit field" stays inline at every width.
        expect(query(card, 'field-edit')?.classList).not.toContain(
          'field-inline-action'
        );
        expect(query(card, 'field-more-actions')?.classList).toContain(
          'field-overflow-trigger'
        );
      });

      it('should remove a field from the overflow menu', async () => {
        const emit = vi.fn();
        component.schemaEdit.subscribe(emit);
        const card = await renderBasicTab();

        query<HTMLButtonElement>(card, 'field-more-actions')!.click();
        fixture.detectChanges();
        await fixture.whenStable();

        const moveUp = query<HTMLButtonElement>(document, 'field-menu-move-up');
        expect(moveUp?.disabled).toBe(true);
        expect(
          query<HTMLButtonElement>(document, 'field-menu-move-down')?.disabled
        ).toBe(false);

        query<HTMLButtonElement>(document, 'field-menu-remove')!.click();
        await fixture.whenStable();
        expect(emit).toHaveBeenCalledWith({
          type: 'remove-field',
          tabKey: 'basic',
          fieldKey: 'name',
        });
      });

      it('should move a field down from the overflow menu', async () => {
        const emit = vi.fn();
        component.schemaEdit.subscribe(emit);
        const card = await renderBasicTab();

        query<HTMLButtonElement>(card, 'field-more-actions')!.click();
        fixture.detectChanges();
        await fixture.whenStable();

        query<HTMLButtonElement>(document, 'field-menu-move-down')!.click();
        expect(emit).toHaveBeenCalledWith({
          type: 'move-field',
          tabKey: 'basic',
          fieldKey: 'name',
          delta: 1,
        });
      });
    });

    it('should emit an add-field event', () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onAddField']('basic');
      expect(emit).toHaveBeenCalledWith({ type: 'add-field', tabKey: 'basic' });
    });

    it('should emit a remove-field event', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      await component['onRemoveField']('basic', 'name');
      expect(emit).toHaveBeenCalledWith({
        type: 'remove-field',
        tabKey: 'basic',
        fieldKey: 'name',
      });
    });

    it('asks before removing a field that holds links', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      vi.spyOn(
        component['relationshipFieldService'],
        'countLinks'
      ).mockReturnValue(3);
      dialogGatewayMock.openConfirmationDialog.mockResolvedValue(false);

      await component['onRemoveField']('basic', 'name');

      const [dialog] = dialogGatewayMock.openConfirmationDialog.mock
        .lastCall as [{ details: string[] }];
      expect(dialog.details[0]).toContain('3');
      expect(emit).not.toHaveBeenCalled();
    });

    it('should emit a move-field event', () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onMoveField']('basic', 'age', 1);
      expect(emit).toHaveBeenCalledWith({
        type: 'move-field',
        tabKey: 'basic',
        fieldKey: 'age',
        delta: 1,
      });
    });

    it('should emit an update-field event', () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onUpdateField']('basic', 'name', { label: 'Full name' });
      expect(emit).toHaveBeenCalledWith({
        type: 'update-field',
        tabKey: 'basic',
        fieldKey: 'name',
        patch: { label: 'Full name' },
      });
    });

    it('should emit an update-tab event', () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onUpdateTab']('basic', { label: 'Core', icon: 'star' });
      expect(emit).toHaveBeenCalledWith({
        type: 'update-tab',
        tabKey: 'basic',
        patch: { label: 'Core', icon: 'star' },
      });
    });

    it('should apply the returned patch from the field config dialog', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      dialogGatewayMock.openFieldConfigDialog.mockResolvedValue({
        label: 'Full name',
        key: 'fullName',
      });
      const nameField = mockCharacterSchema.tabs[0].fields.find(
        f => f.key === 'name'
      ) as FieldSchema;
      await component['openFieldConfig']('basic', nameField);
      expect(emit).toHaveBeenCalledWith({
        type: 'update-field',
        tabKey: 'basic',
        fieldKey: 'name',
        patch: { label: 'Full name', key: 'fullName' },
      });
    });

    it('should not emit when the field config dialog is cancelled', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      dialogGatewayMock.openFieldConfigDialog.mockResolvedValue(undefined);
      const nameField = mockCharacterSchema.tabs[0].fields.find(
        f => f.key === 'name'
      ) as FieldSchema;
      await component['openFieldConfig']('basic', nameField);
      expect(emit).not.toHaveBeenCalled();
    });

    it('should emit add/remove tab events', async () => {
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onAddTab']();
      await component['onRemoveTab']('appearance');
      expect(emit).toHaveBeenNthCalledWith(1, { type: 'add-tab' });
      expect(emit).toHaveBeenNthCalledWith(2, {
        type: 'remove-tab',
        tabKey: 'appearance',
      });
    });

    it('should not emit a remove-tab event when the user cancels', async () => {
      dialogGatewayMock.openConfirmationDialog.mockResolvedValue(false);
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      await component['onRemoveTab']('appearance');
      expect(emit).not.toHaveBeenCalled();
    });

    it('should not emit events when schema editing is disabled', () => {
      fixture.componentRef.setInput('editMode', false);
      fixture.detectChanges();
      const emit = vi.fn();
      component.schemaEdit.subscribe(emit);
      component['onAddField']('basic');
      expect(emit).not.toHaveBeenCalled();
    });

    it('should emit a schema info change', () => {
      const emit = vi.fn();
      component.schemaInfoChange.subscribe(emit);
      component['onSchemaInfoChange']({ name: 'Hero' });
      expect(emit).toHaveBeenCalledWith({ name: 'Hero' });
    });

    it('should emit a default appearance change', () => {
      const emit = vi.fn();
      component.defaultAppearanceChange.subscribe(emit);
      component['onDefaultAppearanceChange']({
        menu: { type: 'color', mode: 'auto', value: '#123456' },
      });
      expect(emit).toHaveBeenCalledWith({
        menu: { type: 'color', mode: 'auto', value: '#123456' },
      });
    });

    it('should gate schema info/appearance emission behind edit mode', () => {
      fixture.componentRef.setInput('editMode', false);
      fixture.detectChanges();
      const infoEmit = vi.fn();
      const appEmit = vi.fn();
      component.schemaInfoChange.subscribe(infoEmit);
      component.defaultAppearanceChange.subscribe(appEmit);
      component['onSchemaInfoChange']({ name: 'Hero' });
      component['onDefaultAppearanceChange']({});
      expect(infoEmit).not.toHaveBeenCalled();
      expect(appEmit).not.toHaveBeenCalled();
    });
  });
  describe('per-element schema', () => {
    const customSchema: ElementTypeSchema = {
      ...mockCharacterSchema,
      tabs: [
        {
          ...mockCharacterSchema.tabs[0],
          fields: [
            ...mockCharacterSchema.tabs[0].fields,
            { key: 'eyes', label: 'Eye colour', type: 'text' },
          ],
        },
      ],
    };

    it('renders the shared-schema chip and hides template-only sections', async () => {
      await fixture.whenStable();
      fixture.detectChanges();
      const chip = fixture.nativeElement.querySelector(
        '[data-testid="schema-source-chip"]'
      ) as HTMLElement | null;
      expect(chip).toBeTruthy();
      expect(chip?.textContent).toContain('Shared schema');
      expect(component['templateEditingEnabled']()).toBe(false);
      expect(component['schemaEditingEnabled']()).toBe(false);
    });

    it('toggles element schema editing and shows the banner', async () => {
      component.toggleElementSchemaEditing();
      expect(component.elementSchemaEditing()).toBe(true);
      expect(component['schemaEditingEnabled']()).toBe(true);
      expect(component['templateEditingEnabled']()).toBe(false);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="element-schema-banner"]'
        )
      ).toBeTruthy();

      component.toggleElementSchemaEditing();
      expect(component.elementSchemaEditing()).toBe(false);
    });

    it('does not allow schema editing without write access', () => {
      mockProjectState.canWrite.set(false);
      component.toggleElementSchemaEditing();
      expect(component.elementSchemaEditing()).toBe(false);
    });

    it('applies an element schema edit locally and persists the copy', async () => {
      component.toggleElementSchemaEditing();
      component['emitSchemaEdit']({ type: 'add-field', tabKey: 'basic' });
      await vi.waitFor(() =>
        expect(worldbuildingService.saveElementSchema).toHaveBeenCalled()
      );

      expect(worldbuildingService.saveElementSchema).toHaveBeenCalledWith(
        'test-element-123',
        expect.objectContaining({ id: mockCharacterSchema.id }),
        'testuser',
        'test-project'
      );
      const saved = worldbuildingService.saveElementSchema.mock.calls[0][1];
      expect(saved.tabs[0].fields).toHaveLength(
        mockCharacterSchema.tabs[0].fields.length + 1
      );
      expect(component.schemaState()?.isCustom).toBe(true);
      expect(component.isCustomSchema()).toBe(true);
    });

    it('carries a value over when its field key is renamed', async () => {
      component.patchValue({ bio: 'Born in the north' });
      component['toggleElementSchemaEditing']();

      await component['applyElementSchemaEdit']({
        type: 'update-field',
        tabKey: 'basic',
        fieldKey: 'bio',
        patch: { key: 'biography' },
      });

      expect(component.getValue('biography')).toBe('Born in the north');
      // Stored before the schema that names the new key
      expect(
        worldbuildingService.saveWorldbuildingData.mock.invocationCallOrder.at(
          -1
        )
      ).toBeLessThan(
        worldbuildingService.saveElementSchema.mock.invocationCallOrder[0]
      );
      expect(
        worldbuildingService.saveWorldbuildingData
      ).toHaveBeenLastCalledWith(
        'test-element-123',
        { biography: 'Born in the north' },
        'testuser',
        'test-project'
      );
    });

    it('goes to Identity when the open section is removed', async () => {
      component.selectSection('appearance');
      component['toggleElementSchemaEditing']();

      await component['applyElementSchemaEdit']({
        type: 'remove-tab',
        tabKey: 'appearance',
      });

      expect(component.selectedSection()).toBe('identity');
    });

    it('surfaces a validation error and does not persist an invalid edit', async () => {
      component.toggleElementSchemaEditing();
      component['emitSchemaEdit']({
        type: 'update-field',
        tabKey: 'basic',
        fieldKey: 'age',
        patch: { key: 'name' },
      });
      await fixture.whenStable();
      expect(component.schemaEditError()).toContain('unique');
      expect(worldbuildingService.saveElementSchema).not.toHaveBeenCalled();
    });

    it('ignores schema edits when not in element edit mode', async () => {
      component['emitSchemaEdit']({ type: 'add-tab' });
      await fixture.whenStable();
      expect(worldbuildingService.saveElementSchema).not.toHaveBeenCalled();
    });

    it('syncs from the shared schema after confirmation', async () => {
      component.schemaState.set({
        schema: customSchema,
        baseHash: 'old',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: true,
      });
      await component.syncSchemaFromShared();

      expect(dialogGatewayMock.openConfirmationDialog).toHaveBeenCalled();
      const args = dialogGatewayMock.openConfirmationDialog.mock.calls[0][0];
      expect(args.message).toContain('Eye colour');
      expect(worldbuildingService.syncElementSchema).toHaveBeenCalledWith(
        'test-element-123',
        'testuser',
        'test-project'
      );
      expect(component.sharedSchemaUpdated()).toBe(false);
    });

    it('says what an update removes when the template dropped it', async () => {
      const [dropped, ...tabs] = mockCharacterSchema.tabs;
      component.schemaState.set({
        schema: mockCharacterSchema,
        baseHash: 'old',
        sharedSchema: { ...mockCharacterSchema, tabs },
        isCustom: false,
        sharedUpdated: true,
      });
      await component.syncSchemaFromShared();

      const args = dialogGatewayMock.openConfirmationDialog.mock.calls[0][0];
      expect(args.message).toContain('no longer be shown');
      expect(args.message).toContain(dropped.label);
      expect(args.message).not.toContain('are kept');
    });

    it('says what an update hides when a tab holds something else now', async () => {
      const [first, ...others] = mockCharacterSchema.tabs;
      component.schemaState.set({
        schema: {
          ...mockCharacterSchema,
          tabs: [{ ...first, type: 'prose', fields: [] }, ...others],
        },
        baseHash: 'old',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: true,
      });
      await component.syncSchemaFromShared();

      const args = dialogGatewayMock.openConfirmationDialog.mock.calls[0][0];
      expect(args.message).toContain(
        `will no longer be shown: ${first.label}.`
      );
    });

    it('does not sync when the confirmation is declined', async () => {
      dialogGatewayMock.openConfirmationDialog.mockResolvedValueOnce(false);
      component.schemaState.set({
        schema: customSchema,
        baseHash: 'old',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: true,
      });
      await component.syncSchemaFromShared();
      expect(worldbuildingService.syncElementSchema).not.toHaveBeenCalled();
    });

    it('reverts to the shared schema and leaves edit mode', async () => {
      component.toggleElementSchemaEditing();
      component.schemaState.set({
        schema: customSchema,
        baseHash: 'base',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: false,
      });
      await component.revertSchemaToShared();

      expect(worldbuildingService.revertElementSchema).toHaveBeenCalled();
      expect(component.elementSchemaEditing()).toBe(false);
      expect(component.isCustomSchema()).toBe(false);
    });

    it('does not revert when the shared schema has been deleted', async () => {
      component.schemaState.set({
        schema: customSchema,
        baseHash: 'base',
        sharedSchema: null,
        isCustom: true,
        sharedUpdated: false,
      });
      await component.revertSchemaToShared();

      expect(dialogGatewayMock.openConfirmationDialog).not.toHaveBeenCalled();
      expect(worldbuildingService.revertElementSchema).not.toHaveBeenCalled();
      expect(component.schemaState()?.schema).toBe(customSchema);
    });

    it('does nothing on revert when the schema is not custom', async () => {
      await component.revertSchemaToShared();
      expect(dialogGatewayMock.openConfirmationDialog).not.toHaveBeenCalled();
      expect(worldbuildingService.revertElementSchema).not.toHaveBeenCalled();
    });

    it('rebuilds the form when the schema copy changes remotely', async () => {
      worldbuildingService.getElementSchemaState.mockResolvedValueOnce({
        schema: customSchema,
        baseHash: 'base',
        sharedSchema: mockCharacterSchema,
        isCustom: true,
        sharedUpdated: false,
      });
      await component['refreshSchemaState']();
      expect(component.schema()?.tabs[0].fields.map(f => f.key)).toContain(
        'eyes'
      );
      expect(component.getValue('eyes')).toBeDefined();
      expect(component.getValue('name')).toBe('Test Character');
    });

    it('opens element snapshots, not template snapshots, in element edit mode', () => {
      component.toggleElementSchemaEditing();
      component.openSnapshotsDialog();
      expect(dialogGatewayMock.openSnapshotsDialog).toHaveBeenCalled();
      expect(
        dialogGatewayMock.openTemplateSnapshotsDialog
      ).not.toHaveBeenCalled();
    });
  });

  describe('prose and canvas tabs', () => {
    const schema: ElementTypeSchema = {
      ...mockCharacterSchema,
      tabs: [
        ...mockCharacterSchema.tabs,
        { key: 'story', label: 'Story', type: 'prose', order: 3, fields: [] },
        { key: 'map', label: 'Map', type: 'canvas', order: 4, fields: [] },
      ],
    };
    const host = () => fixture.nativeElement as HTMLElement;
    const find = (id: string) =>
      host().querySelector<HTMLElement>(`[data-testid="${id}"]`);

    async function settle(): Promise<void> {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    async function select(section: string): Promise<void> {
      component.selectSection(section);
      await settle();
    }

    beforeEach(async () => {
      component.useSidenav.set(true);
      component['schema'].set(schema);
      await settle();
    });

    it("address the tab's own document or canvas", async () => {
      await select('story');
      expect(component['openContentTabs']()).toEqual([
        expect.objectContaining({
          type: 'prose',
          contentId: 'testuser:test-project:test-element-123#story',
        }),
      ]);
      expect(find('content-tab-story')).not.toBeNull();
      expect(find('tab-fields-card')).toBeNull();

      await select('map');
      expect(component['openContentTabs']()).toEqual([
        expect.objectContaining({
          type: 'canvas',
          contentId: 'test-element-123#map',
        }),
      ]);
      expect(find('content-tab-story')).toBeNull();
      expect(find('content-tab-map')).not.toBeNull();
    });

    it('leave a fields tab as it was', async () => {
      await select('basic');
      expect(component['openContentTabs']()).toEqual([]);
      expect(find('tab-fields-card')).not.toBeNull();
    });

    it('keep the open editor when the schema is loaded again', async () => {
      await select('story');
      const open = find('content-tab-story');
      component['schema'].set({ ...schema, tabs: [...schema.tabs] });
      await settle();
      expect(find('content-tab-story')).toBe(open);
    });

    it('report closing, but not a change from one to the other', async () => {
      const closed = vi.fn();
      component.contentTabClosed.subscribe(closed);
      await select('story');
      await select('map');
      expect(closed).not.toHaveBeenCalled();
      await select('basic');
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it('close one editor before opening the next, in any order', async () => {
      component.useSidenav.set(false);
      await settle();
      component['expandedContentTab'].set('map');
      await settle();
      const shown: (string | undefined)[] = [];
      TestBed.runInInjectionContext(() =>
        effect(() => shown.push(component['openContentTabs']()[0]?.tabKey))
      );
      await settle();
      component['expandedContentTab'].set('story');
      await settle();

      expect(find('content-tab-story')).not.toBeNull();
      expect(shown).toEqual(['map', undefined, 'story']);
    });

    it('open one at a time in the accordion', async () => {
      component.useSidenav.set(false);
      await settle();
      const toggle = async (key: string) => {
        find(`accordion-${key}`)!
          .querySelector<HTMLElement>('mat-expansion-panel-header')!
          .click();
        await settle();
      };
      expect(component['openContentTabs']()).toEqual([]);

      await toggle('story');
      expect(find('content-tab-story')).not.toBeNull();
      await toggle('map');
      expect(find('content-tab-story')).toBeNull();
      expect(find('content-tab-map')).not.toBeNull();
      await toggle('map');
      expect(component['openContentTabs']()).toEqual([]);
    });

    it('come to the top of a phone once their panel is drawn open', async () => {
      component.useSidenav.set(false);
      await settle();
      const [story, map] = ['story', 'map'].map(key => {
        const panel = find(`accordion-${key}`)!;
        panel.scrollIntoView = vi.fn();
        return panel;
      });

      const { componentInstance } = fixture.debugElement.query(
        By.css('[data-testid="accordion-map"]')
      );
      (componentInstance as MatExpansionPanel).afterExpand.emit();
      expect(map.scrollIntoView).not.toHaveBeenCalled();

      await settle();
      expect(map.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
        block: 'start',
        behavior: 'smooth',
      });
      expect(story.scrollIntoView).not.toHaveBeenCalled();
    });

    describe('in the template editor', () => {
      beforeEach(async () => {
        fixture.componentRef.setInput('previewSchema', schema);
        fixture.componentRef.setInput('editMode', true);
        await settle();
      });

      it('show a note instead of an editor', async () => {
        await select('story');
        expect(find('content-tab-note')).not.toBeNull();
        expect(find('content-tab-story')).toBeNull();
        expect(find('add-field-story')).toBeNull();
      });

      it('change what a tab holds, with an icon to match', () => {
        const emit = vi.fn();
        component.schemaEdit.subscribe(emit);
        const tab = (icon: string): TabSchema => ({
          key: 'story',
          label: 'Story',
          icon,
          fields: [],
        });
        component['onTabTypeChange'](tab('article'), 'canvas');
        component['onTabTypeChange'](tab('dashboard'), 'fields');
        component['onTabTypeChange'](tab('star'), 'canvas');

        expect(emit.mock.calls.map(([event]) => event.patch)).toEqual([
          { type: 'canvas', icon: 'dashboard' },
          { type: 'fields', icon: 'article' },
          { type: 'canvas' },
        ]);
      });

      it('cannot change what a tab with fields holds', async () => {
        await select('basic');
        expect(find('tab-type-locked-hint')).not.toBeNull();
        expect(
          find('tab-type-select-basic')?.getAttribute('aria-disabled')
        ).toBe('true');
        await select('story');
        expect(find('tab-type-locked-hint')).toBeNull();
      });
    });
  });
});
