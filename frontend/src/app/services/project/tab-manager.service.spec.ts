import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type ElementTypeSchema } from '../../models/schema-types';
import { LoggerService } from '../core/logger.service';
import { type AppTab, TabManagerService } from './tab-manager.service';

describe('TabManagerService', () => {
  let service: TabManagerService;
  let mockLogger: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };

  // Helper to create test elements
  const createElement = (
    id: string,
    name: string,
    type: ElementType = ElementType.Item
  ): Element => ({
    id,
    name,
    type,
    level: 0,
    order: 0,
    parentId: null,
    expandable: type === ElementType.Folder,
    version: 1,
    metadata: {},
  });

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        TabManagerService,
        { provide: LoggerService, useValue: mockLogger },
      ],
    });

    service = TestBed.inject(TabManagerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getTabTypeForElement', () => {
    it('should return "folder" for Folder type', () => {
      expect(service.getTabTypeForElement(ElementType.Folder)).toBe('folder');
    });

    it('should return "document" for Item type', () => {
      expect(service.getTabTypeForElement(ElementType.Item)).toBe('document');
    });

    it('should return "worldbuilding" for Character type', () => {
      expect(service.getTabTypeForElement(ElementType.Worldbuilding)).toBe(
        'worldbuilding'
      );
    });

    it('should return "worldbuilding" for Location type', () => {
      expect(service.getTabTypeForElement(ElementType.Worldbuilding)).toBe(
        'worldbuilding'
      );
    });

    it('should return "worldbuilding" for custom types', () => {
      expect(service.getTabTypeForElement('CUSTOM_MY_TYPE')).toBe(
        'worldbuilding'
      );
    });
  });

  describe('openDocument', () => {
    it('should create a new tab for a document element', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);

      const result = service.openDocument(element);

      expect(result.wasCreated).toBe(true);
      expect(result.tab.id).toBe('doc-1');
      expect(result.tab.name).toBe('Chapter 1');
      expect(result.tab.type).toBe('document');
      expect(service.openTabs()).toHaveLength(1);
      expect(service.openDocuments()).toHaveLength(1);
    });

    it('should create a folder tab for folder element', () => {
      const element = createElement('folder-1', 'Act 1', ElementType.Folder);

      const result = service.openDocument(element);

      expect(result.tab.type).toBe('folder');
    });

    it('should create a worldbuilding tab for character element', () => {
      const element = createElement(
        'char-1',
        'John Doe',
        ElementType.Worldbuilding
      );

      const result = service.openDocument(element);

      expect(result.tab.type).toBe('worldbuilding');
    });

    it('should select existing tab instead of creating duplicate', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);

      const result1 = service.openDocument(element);
      const result2 = service.openDocument(element);

      expect(result1.wasCreated).toBe(true);
      expect(result2.wasCreated).toBe(false);
      expect(service.openTabs()).toHaveLength(1);
    });

    it('should set selected tab index for opened document', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);

      service.openDocument(element);

      // Index should be 0 (first tab in the array)
      expect(service.selectedTabIndex()).toBe(0);
    });

    it('should add element to openDocuments', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);

      service.openDocument(element);

      expect(service.openDocuments()).toContainEqual(element);
    });
  });

  describe('openSystemTab', () => {
    it('should create settings system tab', () => {
      const result = service.openSystemTab('settings');

      expect(result.wasCreated).toBe(true);
      expect(result.tab.id).toBe('system-settings');
      expect(result.tab.name).toBe('Settings');
      expect(result.tab.type).toBe('system');
      expect(result.tab.systemType).toBe('settings');
    });

    it('should create media system tab', () => {
      const result = service.openSystemTab('media');

      expect(result.tab.name).toBe('Media');
      expect(result.tab.systemType).toBe('media');
    });

    it('should create templates-list system tab', () => {
      const result = service.openSystemTab('templates-list');

      expect(result.tab.name).toBe('Templates');
      expect(result.tab.systemType).toBe('templates-list');
    });

    it('should select existing system tab instead of creating duplicate', () => {
      const result1 = service.openSystemTab('media');
      const result2 = service.openSystemTab('media');

      expect(result1.wasCreated).toBe(true);
      expect(result2.wasCreated).toBe(false);
      expect(service.openTabs()).toHaveLength(1);
    });
  });

  describe('openSchemaEditor', () => {
    const createSchema = (
      id: string,
      name = 'Template'
    ): ElementTypeSchema => ({
      id,
      name,
      icon: 'article',
      description: '',
      version: 1,
      tabs: [],
    });

    it('should create a schema-editor tab with the schema', () => {
      const schema = createSchema('schema-1');
      const result = service.openSchemaEditor(schema);

      expect(result.wasCreated).toBe(true);
      expect(result.tab.type).toBe('schema-editor');
      expect(result.tab.id).toBe('schema-schema-1');
      expect(result.tab.schema).toBe(schema);
      expect(service.selectedTabIndex()).toBe(result.index);
    });

    it('should select an existing schema-editor tab (dedupe by id)', () => {
      const schema = createSchema('schema-1');
      const r1 = service.openSchemaEditor(schema);
      const r2 = service.openSchemaEditor(createSchema('schema-1', 'Renamed'));

      expect(r1.wasCreated).toBe(true);
      expect(r2.wasCreated).toBe(false);
      expect(r2.tab.id).toBe('schema-schema-1');
      expect(service.openTabs()).toHaveLength(1);
      expect(r2.tab.name).toBe('Renamed');
    });
  });

  describe('closeTab', () => {
    beforeEach(() => {
      // Set up some tabs
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );
      service.openDocument(
        createElement('doc-2', 'Chapter 2', ElementType.Item)
      );
      service.openSystemTab('media');
    });

    it('should close tab at specified index', () => {
      const initialCount = service.openTabs().length;

      const result = service.closeTab(0);

      expect(result).toBe(true);
      expect(service.openTabs()).toHaveLength(initialCount - 1);
    });

    it('should return false for invalid index', () => {
      const result = service.closeTab(99);

      expect(result).toBe(false);
    });

    it('should remove element from openDocuments when closing document tab', () => {
      const initialDocCount = service.openDocuments().length;

      service.closeTab(0);

      expect(service.openDocuments()).toHaveLength(initialDocCount - 1);
    });

    it('should select home tab when closing currently selected tab', () => {
      // Select the first document tab (index 1 with home offset)
      service.selectTab(1);
      expect(service.selectedTabIndex()).toBe(1);

      // Close the first tab (index 0 in tabs array)
      service.closeTab(0);

      // Should go back to home tab
      expect(service.selectedTabIndex()).toBe(0);
    });

    it('should adjust selected index when closing tab before selected one', () => {
      // Select the third tab (index 3 with home offset)
      service.selectTab(3);
      expect(service.selectedTabIndex()).toBe(3);

      // Close the first tab
      service.closeTab(0);

      // Selected index should decrease by 1
      expect(service.selectedTabIndex()).toBe(2);
    });

    it('should not adjust selected index when closing tab after selected one', () => {
      // Select the first tab (index 1 with home offset)
      service.selectTab(1);

      // Close the last tab
      service.closeTab(2);

      // Selected index should remain the same
      expect(service.selectedTabIndex()).toBe(1);
    });

    it('should emit on tabClosed$ when a tab is closed', () => {
      const closedTabs: import('./tab-manager.service').AppTab[] = [];
      const sub = service.tabClosed$.subscribe(tab => closedTabs.push(tab));

      service.closeTab(0);

      expect(closedTabs).toHaveLength(1);
      expect(closedTabs[0].name).toBe('Chapter 1');
      expect(closedTabs[0].type).toBe('document');

      sub.unsubscribe();
    });

    it('should not emit on tabClosed$ for invalid index', () => {
      const closedTabs: import('./tab-manager.service').AppTab[] = [];
      const sub = service.tabClosed$.subscribe(tab => closedTabs.push(tab));

      service.closeTab(99);

      expect(closedTabs).toHaveLength(0);

      sub.unsubscribe();
    });
  });

  describe('closeTabByElementId', () => {
    it('should close tab matching element ID', () => {
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );
      service.openDocument(
        createElement('doc-2', 'Chapter 2', ElementType.Item)
      );

      const result = service.closeTabByElementId('doc-1');

      expect(result).toBe(true);
      expect(service.openTabs()).toHaveLength(1);
      expect(service.openTabs()[0].id).toBe('doc-2');
    });

    it('should return false if element ID not found', () => {
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );

      const result = service.closeTabByElementId('nonexistent');

      expect(result).toBe(false);
    });
  });

  describe('closeTabById', () => {
    it('should close tab by tab ID', () => {
      service.openSystemTab('media');

      const result = service.closeTabById('system-media');

      expect(result).toBe(true);
      expect(service.openTabs()).toHaveLength(0);
    });

    it('should return false when tab ID is not found', () => {
      const result = service.closeTabById('non-existent-tab-id');

      expect(result).toBe(false);
    });
  });

  describe('clearAllTabs', () => {
    it('should clear all tabs and reset state', () => {
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );
      service.openSystemTab('media');
      service.selectTab(2);

      service.clearAllTabs();

      expect(service.openTabs()).toHaveLength(0);
      expect(service.openDocuments()).toHaveLength(0);
      expect(service.selectedTabIndex()).toBe(0);
    });
  });

  describe('setTabs', () => {
    it('should set tabs directly', () => {
      const tabs: AppTab[] = [
        { id: 'doc-1', name: 'Chapter 1', type: 'document' },
        {
          id: 'system-media',
          name: 'Media',
          type: 'system',
          systemType: 'media',
        },
      ];

      service.setTabs(tabs, 1);

      expect(service.openTabs()).toEqual(tabs);
      expect(service.selectedTabIndex()).toBe(1);
    });

    it('should update openDocuments from tabs with elements', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);
      const tabs: AppTab[] = [
        { id: 'doc-1', name: 'Chapter 1', type: 'document', element },
      ];

      service.setTabs(tabs);

      expect(service.openDocuments()).toContainEqual(element);
    });
  });

  describe('validateAndFilterTabs', () => {
    it('should keep system tabs regardless of elements', () => {
      service.openSystemTab('media');

      const validTabs = service.validateAndFilterTabs([]);

      expect(validTabs).toHaveLength(1);
      expect(validTabs[0].type).toBe('system');
    });

    it('should keep schema-editor tabs regardless of elements', () => {
      service.openSchemaEditor({
        id: 'schema-1',
        name: 'Character',
        icon: 'person',
        description: '',
        version: 1,
        tabs: [],
      });

      const validTabs = service.validateAndFilterTabs([]);

      expect(validTabs).toHaveLength(1);
      expect(validTabs[0].type).toBe('schema-editor');
    });

    it('should remove document tabs for missing elements', () => {
      const element1 = createElement('doc-1', 'Chapter 1', ElementType.Item);
      const element2 = createElement('doc-2', 'Chapter 2', ElementType.Item);
      service.openDocument(element1);
      service.openDocument(element2);

      // Only element1 exists now
      const validTabs = service.validateAndFilterTabs([element1]);

      expect(validTabs).toHaveLength(1);
      expect(validTabs[0].id).toBe('doc-1');
    });

    it('should update openDocuments when filtering', () => {
      const element1 = createElement('doc-1', 'Chapter 1', ElementType.Item);
      const element2 = createElement('doc-2', 'Chapter 2', ElementType.Item);
      service.openDocument(element1);
      service.openDocument(element2);

      service.validateAndFilterTabs([element1]);

      expect(service.openDocuments()).toHaveLength(1);
    });
  });

  describe('getTabByElementId', () => {
    it('should return tab for matching element ID', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);
      service.openDocument(element);

      const tab = service.getTabByElementId('doc-1');

      expect(tab).toBeDefined();
      expect(tab?.id).toBe('doc-1');
    });

    it('should return undefined for non-matching ID', () => {
      const tab = service.getTabByElementId('nonexistent');

      expect(tab).toBeUndefined();
    });
  });

  describe('updateTabElement', () => {
    it('should update tab element reference', () => {
      const element = createElement('doc-1', 'Chapter 1', ElementType.Item);
      service.openDocument(element);

      const updatedElement = { ...element, name: 'Updated Chapter' };
      service.updateTabElement('doc-1', updatedElement);

      const tab = service.getTabByElementId('doc-1');
      expect(tab?.name).toBe('Updated Chapter');
      expect(tab?.element?.name).toBe('Updated Chapter');
    });
  });

  describe('findSystemTabIndex', () => {
    it('should return index for existing system tab', () => {
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );
      service.openSystemTab('templates-list');

      const index = service.findSystemTabIndex('templates-list');

      // Should be 1 (second tab in array after doc-1)
      expect(index).toBe(1);
    });

    it('should return -1 for non-existing system tab', () => {
      const index = service.findSystemTabIndex('templates-list');

      expect(index).toBe(-1);
    });
  });

  describe('findTabIndexByElementId', () => {
    it('should return index for existing tab', () => {
      service.openDocument(
        createElement('doc-1', 'Chapter 1', ElementType.Item)
      );
      service.openDocument(
        createElement('doc-2', 'Chapter 2', ElementType.Item)
      );

      const index = service.findTabIndexByElementId('doc-2');

      expect(index).toBe(1); // Second tab in array
    });

    it('should return -1 for non-existing element', () => {
      const index = service.findTabIndexByElementId('nonexistent');

      expect(index).toBe(-1);
    });
  });

  describe('renameSchemaEditorTab', () => {
    it('retitles the open tab without selecting it', () => {
      service.openSchemaEditor({
        id: 'hero',
        name: 'New Template',
      } as ElementTypeSchema);
      service.selectTab(0);

      expect(service.renameSchemaEditorTab('hero', 'Hero')).toBe(true);
      expect(service.openTabs().find(t => t.id === 'schema-hero')?.name).toBe(
        'Hero'
      );
      expect(service.selectedTabIndex()).toBe(0);
      expect(service.renameSchemaEditorTab('hero', 'Hero')).toBe(false);
      expect(service.renameSchemaEditorTab('gone', 'Hero')).toBe(false);
    });
  });
});
