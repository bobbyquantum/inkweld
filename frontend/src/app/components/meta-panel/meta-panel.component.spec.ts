import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  computed,
  provideZonelessChangeDetection,
  type Signal,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  type ElementRelationship,
  RelationshipCategory,
  type RelationshipTypeDefinition,
} from '@models/element-ref.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ElementRefService } from '../element-ref/element-ref.service';
import { MetaPanelComponent } from './meta-panel.component';

describe('MetaPanelComponent', () => {
  let component: MetaPanelComponent;
  let fixture: ComponentFixture<MetaPanelComponent>;
  let dialogGatewayMock: {
    openAddRelationshipDialog: ReturnType<typeof vi.fn>;
  };
  let projectStateMock: {
    elements: ReturnType<typeof signal>;
    project: ReturnType<typeof signal>;
    canWrite: ReturnType<typeof signal<boolean>>;
    trashedElements: ReturnType<typeof signal<Map<string, object>>>;
    trashedElementIds: Signal<Set<string>>;
  };
  const elementNavigation = { openElement: vi.fn() };
  let relationshipServiceMock: {
    relationships: ReturnType<typeof signal>;
    customRelationshipTypes: ReturnType<typeof signal>;
    allTypes: ReturnType<typeof signal>;
    deleteRelationship: ReturnType<typeof vi.fn>;
    addRelationship: ReturnType<typeof vi.fn>;
    removeRelationship: ReturnType<typeof vi.fn>;
    isTargetFull: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    relationshipServiceMock = {
      relationships: signal([]),
      customRelationshipTypes: signal([]),
      allTypes: signal<RelationshipTypeDefinition[]>([]),
      deleteRelationship: vi.fn(),
      addRelationship: vi.fn(),
      removeRelationship: vi.fn(),
      isTargetFull: vi.fn().mockReturnValue(false),
    };

    const trashedElements = signal(new Map<string, object>());
    projectStateMock = {
      elements: signal([]),
      project: signal(null),
      canWrite: signal(true),
      trashedElements,
      trashedElementIds: computed(() => new Set(trashedElements().keys())),
    };
    elementNavigation.openElement.mockClear();

    dialogGatewayMock = {
      openAddRelationshipDialog: vi.fn().mockResolvedValue(undefined),
    };

    const elementRefServiceMock = {
      showTooltip: vi.fn(),
      hideTooltip: vi.fn(),
    };

    // Mock WorldbuildingService to return schema icons
    const worldbuildingServiceMock = {
      getSchemaById: vi.fn().mockImplementation((schemaId: string) => {
        if (schemaId === 'character-v1') {
          return { id: 'character-v1', name: 'Character', icon: 'person' };
        }
        if (schemaId === 'location-v1') {
          return { id: 'location-v1', name: 'Location', icon: 'place' };
        }
        return null;
      }),
    };

    // Mock SystemConfigService to prevent real API calls
    const systemConfigMock = {
      systemFeatures: signal({
        aiAutoReview: false,
        aiImageGeneration: false,
        userApprovalRequired: false,
        appMode: 'local',
      }),
      isAiAutoReviewEnabled: signal(false),
      isUserApprovalRequired: signal(false),
      isConfigLoaded: signal(true),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), MetaPanelComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        { provide: SystemConfigService, useValue: systemConfigMock },
        { provide: RelationshipService, useValue: relationshipServiceMock },
        { provide: ProjectStateService, useValue: projectStateMock },
        { provide: ElementNavigationService, useValue: elementNavigation },
        { provide: DialogGatewayService, useValue: dialogGatewayMock },
        { provide: ElementRefService, useValue: elementRefServiceMock },
        { provide: WorldbuildingService, useValue: worldbuildingServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MetaPanelComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('documentId', 'test-doc-id');
    await fixture.whenStable();
  });

  describe('toggle', () => {
    it('should emit openChange with true when panel is closed', async () => {
      fixture.componentRef.setInput('isOpen', false);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.toggle();

      expect(openChangeSpy).toHaveBeenCalledWith(true);
    });

    it('should emit openChange with false when panel is open', async () => {
      fixture.componentRef.setInput('isOpen', true);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.toggle();

      expect(openChangeSpy).toHaveBeenCalledWith(false);
    });
  });

  describe('open', () => {
    it('should emit openChange with true when closed', async () => {
      fixture.componentRef.setInput('isOpen', false);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.open();

      expect(openChangeSpy).toHaveBeenCalledWith(true);
    });

    it('should not emit when already open', async () => {
      fixture.componentRef.setInput('isOpen', true);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.open();

      expect(openChangeSpy).not.toHaveBeenCalled();
    });
  });

  describe('close', () => {
    it('should emit openChange with false when open', async () => {
      fixture.componentRef.setInput('isOpen', true);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.close();

      expect(openChangeSpy).toHaveBeenCalledWith(false);
    });

    it('should not emit when already closed', async () => {
      fixture.componentRef.setInput('isOpen', false);
      await fixture.whenStable();

      const openChangeSpy = vi.fn();
      component.openChange.subscribe(openChangeSpy);

      component.close();

      expect(openChangeSpy).not.toHaveBeenCalled();
    });
  });

  describe('relationship grouping', () => {
    it('should say so when the open panel has nothing to list', async () => {
      if (!component.isExpanded()) component.toggleExpanded();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="no-relationships"]'
        )?.textContent
      ).toContain('No relationships');
    });

    it('should have no relationships when service returns empty', () => {
      expect(component.hasRelationships()).toBe(false);
      expect(component.groupedRelationships()).toHaveLength(0);
    });

    it('should group outgoing relationships by type', () => {
      // Set up relationships
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'test-doc-id',
          targetElementId: 'char-1',
          relationshipTypeId: 'parent',
        },
        {
          id: 'rel-2',
          sourceElementId: 'test-doc-id',
          targetElementId: 'char-2',
          relationshipTypeId: 'parent',
        },
      ]);
      relationshipServiceMock.allTypes.set([
        {
          id: 'parent',
          name: 'Parent',
          inverseLabel: 'Child of',
          showInverse: true,
          category: RelationshipCategory.Familial,
          isBuiltIn: true,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ]);

      fixture.detectChanges();

      const groups = component.groupedRelationships();
      expect(groups).toHaveLength(1);
      expect(groups[0].displayLabel).toBe('Parent');
      expect(groups[0].relationships).toHaveLength(2);
      expect(groups[0].isIncoming).toBe(false);
    });

    it("names the mentions in the element's own text from its side", () => {
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'test-doc-id',
          targetElementId: 'char-1',
          relationshipTypeId: 'referenced-in',
        },
        {
          id: 'rel-2',
          sourceElementId: 'char-2',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'referenced-in',
        },
      ]);
      relationshipServiceMock.allTypes.set([
        {
          id: 'referenced-in',
          name: 'Referenced in',
          inverseLabel: 'Referenced in',
          showInverse: true,
          category: RelationshipCategory.Reference,
          isBuiltIn: true,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ]);

      expect(
        component
          .groupedRelationships()
          .map(g => [g.isIncoming, g.displayLabel])
      ).toEqual([
        [false, 'Mentions'],
        [true, 'Referenced in'],
      ]);
    });

    it('should group incoming relationships separately', () => {
      // Set up relationships
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'other-char',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'parent',
        },
      ]);
      relationshipServiceMock.allTypes.set([
        {
          id: 'parent',
          name: 'Parent',
          inverseLabel: 'Child of',
          showInverse: true,
          category: RelationshipCategory.Familial,
          isBuiltIn: true,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ]);

      fixture.detectChanges();

      const groups = component.groupedRelationships();
      expect(groups).toHaveLength(1);
      expect(groups[0].displayLabel).toBe('Child of');
      expect(groups[0].isIncoming).toBe(true);
    });

    it('should not show incoming relationships when showInverse is false', () => {
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'other-char',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'brother',
        },
      ]);
      relationshipServiceMock.allTypes.set([
        {
          id: 'brother',
          name: 'Brother',
          inverseLabel: 'Brother of',
          showInverse: false,
          category: RelationshipCategory.Familial,
          isBuiltIn: true,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ]);

      fixture.detectChanges();

      const groups = component.groupedRelationships();
      expect(groups).toHaveLength(0);
    });
  });

  describe('element helpers', () => {
    it('should get element name', () => {
      projectStateMock.elements.set([{ id: 'char-1', name: 'Test Character' }]);
      fixture.detectChanges();

      expect(component.getElementName('char-1')).toBe('Test Character');
    });

    it('should return Unknown for missing element', () => {
      expect(component.getElementName('non-existent')).toBe('Unknown');
    });

    it('says that an element is in the Trash', () => {
      projectStateMock.trashedElements.set(
        new Map([['theron', { id: 'theron', name: 'Theron' }]])
      );

      expect(component.getElementName('theron')).toBe('Theron (in the Trash)');
      expect(component.getElementName('user:novel:theron')).toBe(
        'Theron (in the Trash)'
      );

      projectStateMock.elements.set([{ id: 'theron', name: 'Theron' }]);
      expect(component.getElementName('theron')).toBe('Theron');
    });

    it('should get element icon based on type', () => {
      projectStateMock.elements.set([
        { id: 'folder-1', name: 'Test Folder', type: 'FOLDER' },
        {
          id: 'wb-1',
          name: 'Test Worldbuilding',
          type: 'WORLDBUILDING',
          schemaId: 'character-v1',
        },
        { id: 'item-1', name: 'Test Item', type: 'ITEM' },
      ]);
      fixture.detectChanges();

      expect(component.getElementIcon('folder-1')).toBe('folder');
      expect(component.getElementIcon('item-1')).toBe('description');
      // Worldbuilding elements should get their icon from the schema
      expect(component.getElementIcon('wb-1')).toBe('person');
      expect(component.getElementIcon('non-existent')).toBe('link');
    });

    it('should return category for worldbuilding elements without schema', () => {
      projectStateMock.elements.set([
        {
          id: 'wb-no-schema',
          name: 'No Schema Worldbuilding',
          type: 'WORLDBUILDING',
          schemaId: 'unknown-schema',
        },
      ]);
      fixture.detectChanges();

      expect(component.getElementIcon('wb-no-schema')).toBe('category');
    });
  });

  describe('getGroupKey', () => {
    it('should generate unique key for relationship groups', () => {
      const mockType: RelationshipTypeDefinition = {
        id: 'parent',
        name: 'Parent',
        inverseLabel: 'Child of',
        showInverse: true,
        category: RelationshipCategory.Familial,
        isBuiltIn: true,
        sourceEndpoint: { allowedSchemas: [] },
        targetEndpoint: { allowedSchemas: [] },
      };

      const outgoingGroup = {
        type: mockType,
        isIncoming: false,
        relationships: [],
        displayLabel: 'Parent',
      };
      const incomingGroup = {
        type: mockType,
        isIncoming: true,
        relationships: [],
        displayLabel: 'Child of',
      };

      expect(component.getGroupKey(outgoingGroup)).toBe('parent-out');
      expect(component.getGroupKey(incomingGroup)).toBe('parent-in');
    });
  });

  describe('navigateToElement', () => {
    let elementRefServiceMock: {
      showTooltip: ReturnType<typeof vi.fn>;
      hideTooltip: ReturnType<typeof vi.fn>;
    };

    it('should open source element for incoming relationship', () => {
      const sourceElement = {
        id: 'char-1',
        name: 'Source Char',
        type: 'Character',
      };
      projectStateMock.elements.set([sourceElement]);
      fixture.detectChanges();

      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'char-1',
        targetElementId: 'test-doc-id',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      component.navigateToElement(relationship, true);

      expect(elementNavigation.openElement).toHaveBeenCalledWith(sourceElement);
    });

    it('should not navigate if element not found', () => {
      projectStateMock.elements.set([]);
      fixture.detectChanges();

      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'test-doc-id',
        targetElementId: 'non-existent',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      component.navigateToElement(relationship, false);

      expect(elementNavigation.openElement).not.toHaveBeenCalled();
    });

    it('should hide the hover tooltip before navigating', () => {
      elementRefServiceMock = TestBed.inject(
        ElementRefService
      ) as unknown as typeof elementRefServiceMock;
      const targetElement = {
        id: 'char-2',
        name: 'Target Char',
        type: 'Character',
      };
      projectStateMock.elements.set([targetElement]);
      fixture.detectChanges();

      const relationship: ElementRelationship = {
        id: 'rel-1',
        sourceElementId: 'test-doc-id',
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      component.navigateToElement(relationship, false);

      expect(elementRefServiceMock.hideTooltip).toHaveBeenCalled();
      expect(elementNavigation.openElement).toHaveBeenCalledWith(targetElement);
    });
  });

  describe('deleteRelationship', () => {
    it('should call removeRelationship and stop event propagation', () => {
      relationshipServiceMock.removeRelationship = vi.fn();
      fixture.detectChanges();

      const mockEvent = {
        stopPropagation: vi.fn(),
      } as unknown as MouseEvent;

      const relationship: ElementRelationship = {
        id: 'rel-123',
        sourceElementId: 'test-doc-id',
        targetElementId: 'char-1',
        relationshipTypeId: 'parent',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      component.deleteRelationship(relationship, mockEvent);

      expect(mockEvent.stopPropagation).toHaveBeenCalled();
      expect(relationshipServiceMock.removeRelationship).toHaveBeenCalledWith(
        'rel-123'
      );
    });
  });

  describe('openAddRelationshipDialog', () => {
    it('should add relationship when dialog returns result', async () => {
      const dialogResult = {
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
        note: 'A note',
      };
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue(
        dialogResult
      );
      relationshipServiceMock.allTypes.set([]);
      fixture.detectChanges();

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.addRelationship).toHaveBeenCalledWith(
        'test-doc-id',
        'char-2',
        'parent',
        { note: 'A note' }
      );
    });

    it('does not add a link to a target that filled up meanwhile', async () => {
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue({
        targetElementId: 'char-2',
        relationshipTypeId: 'parent',
      });
      relationshipServiceMock.isTargetFull.mockReturnValue(true);
      fixture.detectChanges();

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.addRelationship).not.toHaveBeenCalled();
      expect(relationshipServiceMock.removeRelationship).not.toHaveBeenCalled();
    });

    it('should not add relationship when dialog is cancelled', async () => {
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue(undefined);
      relationshipServiceMock.allTypes.set([]);
      fixture.detectChanges();

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.addRelationship).not.toHaveBeenCalled();
    });

    it('should replace an existing relationship when the type maxCount is 1', async () => {
      relationshipServiceMock.allTypes.set([
        {
          id: 'fieldrel-mother',
          name: 'Mother',
          inverseLabel: 'Child of',
          showInverse: true,
          category: RelationshipCategory.Custom,
          isBuiltIn: false,
          sourceEndpoint: { allowedSchemas: [], maxCount: 1 },
          targetEndpoint: { allowedSchemas: [], maxCount: null },
        },
      ]);
      const existing: ElementRelationship = {
        id: 'rel-existing',
        sourceElementId: 'test-doc-id',
        targetElementId: 'old-mother',
        relationshipTypeId: 'fieldrel-mother',
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      };
      relationshipServiceMock.relationships.set([existing]);
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue({
        targetElementId: 'new-mother',
        relationshipTypeId: 'fieldrel-mother',
      });
      fixture.detectChanges();

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.removeRelationship).toHaveBeenCalledWith(
        'rel-existing'
      );
      expect(relationshipServiceMock.addRelationship).toHaveBeenCalledWith(
        'test-doc-id',
        'new-mother',
        'fieldrel-mother',
        { note: undefined }
      );
    });

    it('should not remove relationships for types without maxCount', async () => {
      relationshipServiceMock.allTypes.set([
        {
          id: 'friend',
          name: 'Friend',
          inverseLabel: 'Friend of',
          showInverse: true,
          category: RelationshipCategory.Social,
          isBuiltIn: false,
          sourceEndpoint: { allowedSchemas: [], maxCount: null },
          targetEndpoint: { allowedSchemas: [], maxCount: null },
        },
      ]);
      const existing: ElementRelationship = {
        id: 'rel-existing',
        sourceElementId: 'test-doc-id',
        targetElementId: 'friend-1',
        relationshipTypeId: 'friend',
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      };
      relationshipServiceMock.relationships.set([existing]);
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue({
        targetElementId: 'friend-2',
        relationshipTypeId: 'friend',
      });
      fixture.detectChanges();

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.removeRelationship).not.toHaveBeenCalled();
      expect(relationshipServiceMock.addRelationship).toHaveBeenCalled();
    });
  });

  describe('tooltip methods', () => {
    let elementRefServiceMock: {
      showTooltip: ReturnType<typeof vi.fn>;
      hideTooltip: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
      elementRefServiceMock = TestBed.inject(ElementRefService) as any;
      vi.spyOn(elementRefServiceMock, 'showTooltip');
      vi.spyOn(elementRefServiceMock, 'hideTooltip');
    });

    it('should call hideTooltip', () => {
      component.hideTooltip();
      expect(elementRefServiceMock.hideTooltip).toHaveBeenCalled();
    });

    it('should call showTooltip with element data', () => {
      const testElement = {
        id: 'char-1',
        name: 'Test Char',
        type: 'CHARACTER',
      };
      projectStateMock.elements.set([testElement]);
      fixture.detectChanges();

      const mockEvent = {
        currentTarget: {
          getBoundingClientRect: () => ({ left: 100, bottom: 200 }),
        },
      } as unknown as MouseEvent;

      component.showTooltipForElement('char-1', mockEvent);

      expect(elementRefServiceMock.showTooltip).toHaveBeenCalledWith({
        elementId: 'char-1',
        elementType: 'CHARACTER',
        displayText: 'Test Char',
        originalName: 'Test Char',
        position: { x: 100, y: 204 },
      });
    });

    it('should not call showTooltip for unknown element', () => {
      projectStateMock.elements.set([]);
      fixture.detectChanges();

      const mockEvent = {
        currentTarget: {
          getBoundingClientRect: () => ({ left: 100, bottom: 200 }),
        },
      } as unknown as MouseEvent;

      component.showTooltipForElement('non-existent', mockEvent);

      expect(elementRefServiceMock.showTooltip).not.toHaveBeenCalled();
    });
  });

  describe('collapsed/expanded state', () => {
    it('should toggle expanded state', () => {
      component.toggleExpanded();
      expect(component.isExpanded()).toBe(true);

      component.toggleExpanded();
      expect(component.isExpanded()).toBe(false);
    });

    it('should provide total relationships count', () => {
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'test-doc-id',
          targetElementId: 'other-1',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'rel-2',
          sourceElementId: 'test-doc-id',
          targetElementId: 'other-2',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'rel-3',
          sourceElementId: 'other-3',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
      ]);
      fixture.detectChanges();

      expect(component.outgoingCount()).toBe(2);
      expect(component.incomingCount()).toBe(1);
      expect(component.totalRelationshipsCount()).toBe(3);
    });

    it('should provide relationships summary', () => {
      relationshipServiceMock.relationships.set([]);
      fixture.detectChanges();
      expect(component.getRelationshipsSummary()).toBe('No relationships');

      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'test-doc-id',
          targetElementId: 'other-1',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
      ]);
      fixture.detectChanges();
      expect(component.getRelationshipsSummary()).toBe('1 outgoing');

      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'other-1',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
      ]);
      fixture.detectChanges();
      expect(component.getRelationshipsSummary()).toBe('1 incoming');

      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId: 'test-doc-id',
          targetElementId: 'other-1',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'rel-2',
          sourceElementId: 'other-2',
          targetElementId: 'test-doc-id',
          relationshipTypeId: 'related_to',
          createdAt: new Date().toISOString(),
        },
      ]);
      fixture.detectChanges();
      expect(component.getRelationshipsSummary()).toBe(
        '1 outgoing, 1 incoming'
      );
    });
  });

  describe('a linked element that is in the Trash', () => {
    const inPanel = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        selector
      );
    const inMenu = (testId: string) =>
      document.querySelector(`.mat-mdc-menu-panel [data-testid="${testId}"]`);

    const showLinkFrom = async (
      sourceElementId: string,
      targetElementId: string
    ) => {
      relationshipServiceMock.allTypes.set([
        {
          id: 'friend',
          name: 'Friend of',
          inverseLabel: 'Friend of',
          showInverse: true,
          category: RelationshipCategory.Social,
          isBuiltIn: true,
          sourceEndpoint: { allowedSchemas: [] },
          targetEndpoint: { allowedSchemas: [] },
        },
      ]);
      relationshipServiceMock.relationships.set([
        {
          id: 'rel-1',
          sourceElementId,
          targetElementId,
          relationshipTypeId: 'friend',
        },
      ]);
      projectStateMock.trashedElements.set(
        new Map([['theron', { id: 'theron', name: 'Theron' }]])
      );
      component.isExpanded.set(true);
      await fixture.whenStable();
    };

    it('can be unlinked, but not opened', async () => {
      await showLinkFrom('test-doc-id', 'theron');

      expect(inPanel('.item-button')?.textContent).toContain(
        'Theron (in the Trash)'
      );
      expect(inPanel('.item-button')?.disabled).toBe(true);
      inPanel('[data-testid="relationship-menu-button"]')?.click();
      await fixture.whenStable();
      expect(inMenu('delete-relationship-button')).not.toBeNull();
      expect(inMenu('go-to-element-button')).toBeNull();
    });

    it('has no menu when the link is its own', async () => {
      await showLinkFrom('theron', 'test-doc-id');

      expect(inPanel('.item-button')?.disabled).toBe(true);
      expect(inPanel('[data-testid="relationship-menu-button"]')).toBeNull();
    });
  });

  describe('adding and removing', () => {
    const link = {
      id: 'rel-1',
      sourceElementId: 'test-doc-id',
      targetElementId: 'other',
      relationshipTypeId: 'friend',
    } as ElementRelationship;

    it('does not add the same relationship twice', async () => {
      relationshipServiceMock.relationships.set([link]);
      dialogGatewayMock.openAddRelationshipDialog.mockResolvedValue({
        targetElementId: 'other',
        relationshipTypeId: 'friend',
      });

      await component.openAddRelationshipDialog();

      expect(relationshipServiceMock.addRelationship).not.toHaveBeenCalled();
    });

    it('does not open the dialog without write access', async () => {
      projectStateMock.canWrite.set(false);
      await component.openAddRelationshipDialog();
      expect(
        dialogGatewayMock.openAddRelationshipDialog
      ).not.toHaveBeenCalled();
      expect(component['canRemove'](link, false)).toBe(false);
    });

    it('removes a backlink only when its element is gone', () => {
      const backlink = { ...link, sourceElementId: 'author' };
      expect(component['canRemove'](backlink, true)).toBe(true);

      projectStateMock.trashedElements.set(new Map([['author', {}]]));
      expect(component['canRemove'](backlink, true)).toBe(false);
      const mention = { ...link, sourceElementId: 'user:novel:author' };
      expect(component['canRemove'](mention, true)).toBe(false);
    });
  });
});
