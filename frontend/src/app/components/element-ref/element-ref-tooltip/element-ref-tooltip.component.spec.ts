/**
 * Element Reference Tooltip Component Tests
 */

import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Element, ElementType } from '../../../../api-client';
import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { LoggerService } from '../../../services/core/logger.service';
import { StorageContextService } from '../../../services/core/storage-context.service';
import { LocalStorageService } from '../../../services/local/local-storage.service';
import { DocumentService } from '../../../services/project/document.service';
import { ProjectStateService } from '../../../services/project/project-state.service';
import { WorldbuildingService } from '../../../services/worldbuilding/worldbuilding.service';
import { ElementRefService } from '../element-ref.service';
import {
  ElementRefTooltipComponent,
  type ElementRefTooltipData,
} from './element-ref-tooltip.component';

describe('ElementRefTooltipComponent', () => {
  let component: ElementRefTooltipComponent;
  let fixture: ComponentFixture<ElementRefTooltipComponent>;
  let mockElements: Element[];
  let mockLocalStorage: {
    getMediaUrl: ReturnType<typeof vi.fn>;
    saveMedia: ReturnType<typeof vi.fn>;
  };
  let mockHttp: { get: ReturnType<typeof vi.fn> };
  let serverMode = true;

  beforeEach(async () => {
    serverMode = true;
    mockLocalStorage = {
      getMediaUrl: vi.fn().mockResolvedValue(null),
      saveMedia: vi.fn().mockResolvedValue(undefined),
    };
    mockHttp = { get: vi.fn().mockReturnValue(of(new Blob(['x']))) };

    mockElements = [
      {
        id: 'test-id',
        name: 'Test Element',
        type: ElementType.Item,
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      },
    ];

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ElementRefTooltipComponent],
      providers: [
        ElementRefService,
        {
          provide: LocalStorageService,
          useValue: mockLocalStorage,
        },
        {
          provide: StorageContextService,
          useValue: {
            getApiBaseUrl: () => 'https://api',
            isServerMode: () => serverMode,
          },
        },
        {
          provide: HttpClient,
          useValue: mockHttp,
        },
        {
          provide: DocumentService,
          useValue: {
            getDocumentContent: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: ProjectStateService,
          useValue: {
            elements: signal(mockElements),
            project: signal(null),
          },
        },
        {
          provide: WorldbuildingService,
          useValue: {
            getCustomSchemaTypes: vi.fn().mockReturnValue([]),
            getIdentityData: vi
              .fn()
              .mockResolvedValue({ description: undefined }),
            getSchemaFromLibrary: vi.fn().mockReturnValue(null),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ElementRefTooltipComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('without a preview', () => {
    const show = async (elementId: string) => {
      component.tooltipData = {
        elementId,
        elementType: ElementType.Item,
        displayText: 'Chapter 1',
        originalName: 'Chapter 1',
        position: { x: 100, y: 200 },
      };
      await fixture.whenStable();
      fixture.detectChanges();
    };

    it('shows no empty strip for an element with nothing to preview', async () => {
      await show('test-id');
      expect(
        fixture.nativeElement.querySelector('.tooltip-preview')
      ).toBeNull();
    });

    it('says when the element is gone', async () => {
      await show('deleted-id');
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="element-ref-deleted"]'
        )
      ).toBeTruthy();
    });
  });

  describe('visibility', () => {
    it('should be hidden when no tooltip data', () => {
      expect(component.isVisible()).toBe(false);
    });

    it('should be visible when tooltip data is set', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Chapter 1',
        originalName: 'Chapter 1',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.isVisible()).toBe(true);
    });

    it('should hide when tooltip data is set to null', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Chapter 1',
        originalName: 'Chapter 1',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();
      expect(component.isVisible()).toBe(true);

      component.tooltipData = null;
      fixture.detectChanges();
      expect(component.isVisible()).toBe(false);
    });
  });

  describe('display content', () => {
    const tooltipData: ElementRefTooltipData = {
      elementId: 'test-id',
      elementType: ElementType.Worldbuilding,
      displayText: 'Elena',
      originalName: 'Elena',
      position: { x: 100, y: 200 },
    };

    beforeEach(() => {
      // Mock element lookup for WORLDBUILDING type
      const elementRefService = TestBed.inject(ElementRefService);
      vi.spyOn(elementRefService, 'getElementById').mockReturnValue({
        id: 'test-id',
        name: 'Elena',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      });

      component.tooltipData = tooltipData;
      fixture.detectChanges();
    });

    it('should display the element name in header', () => {
      const header = fixture.nativeElement.querySelector('.element-name');
      expect(header).toBeTruthy();
      expect(header.textContent).toContain('Elena');
    });

    it('should display the element type badge', () => {
      const badge = fixture.nativeElement.querySelector('.tooltip-type-badge');
      expect(badge).toBeTruthy();
      expect(badge?.textContent?.trim()).toBe('Worldbuilding');
    });

    it('should show correct icon for element type', () => {
      expect(component.getTypeIcon()).toBe('category');
    });

    it('should format element type for display', () => {
      expect(component.formatElementType()).toBe('Worldbuilding');
    });

    it('should show display alias when displayText differs from originalName', () => {
      const aliasTooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Worldbuilding,
        displayText: 'The Hero', // Different from original name
        originalName: 'Elena',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = aliasTooltipData;
      fixture.detectChanges();

      const aliasElement =
        fixture.nativeElement.querySelector('.display-alias');
      expect(aliasElement).toBeTruthy();
      expect(aliasElement.textContent).toContain('The Hero');
    });

    it('should not show display alias when displayText equals originalName', () => {
      // Already set up with same names in beforeEach
      const aliasElement =
        fixture.nativeElement.querySelector('.display-alias');
      expect(aliasElement).toBeNull();
    });

    it('should show loading spinner when loading preview', () => {
      component.isLoadingPreview.set(true);
      fixture.detectChanges();

      const spinner = fixture.nativeElement.querySelector(
        '.tooltip-preview.loading mat-spinner'
      );
      expect(spinner).toBeTruthy();

      const loadingText = fixture.nativeElement.querySelector(
        '.tooltip-preview.loading'
      );
      expect(loadingText?.textContent).toContain('Loading preview...');
    });
  });

  describe('element type icons', () => {
    const testCases = [
      { type: ElementType.Item, icon: 'description' },
      { type: ElementType.Worldbuilding, icon: 'category' },
      { type: ElementType.Folder, icon: 'folder' },
    ];

    testCases.forEach(({ type, icon }) => {
      it(`should return '${icon}' icon for ${type} type`, () => {
        // Mock element of the specific type so the service can resolve it
        const elementRefService = TestBed.inject(ElementRefService);
        vi.spyOn(elementRefService, 'getElementById').mockReturnValue({
          id: 'test-id',
          name: 'Test Element',
          type: type,
          parentId: null,
          order: 0,
          level: 0,
          expandable: false,
          version: 1,
          metadata: {},
        });

        const tooltipData: ElementRefTooltipData = {
          elementId: 'test-id',
          elementType: type,
          displayText: 'Test',
          originalName: 'Test',
          position: { x: 100, y: 200 },
        };

        component.tooltipData = tooltipData;
        fixture.detectChanges();

        expect(component.getTypeIcon()).toBe(icon);
      });
    });

    it('should return default icon for unknown type when element not found', () => {
      // Ensure element is NOT found so it falls back to type-based icon
      const elementRefService = TestBed.inject(ElementRefService);
      vi.spyOn(elementRefService, 'getElementById').mockReturnValue(undefined);

      const tooltipData: ElementRefTooltipData = {
        elementId: 'nonexistent-id',
        elementType: 'UNKNOWN' as ElementType,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      // Default icon from getDefaultIconForType for unknown type is 'description'
      expect(component.getTypeIcon()).toBe('description');
    });
  });

  describe('type formatting', () => {
    it('should format Item as Document', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.formatElementType()).toBe('Document');
    });

    it('should format Worldbuilding as fallback when element not found', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'nonexistent-wb',
        elementType: ElementType.Worldbuilding,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.formatElementType()).toBe('Worldbuilding');
    });

    it('should format Folder as fallback when element not found', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'nonexistent-folder',
        elementType: ElementType.Folder,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.formatElementType()).toBe('Folder');
    });

    it('should return schema name for worldbuilding element with resolved schema', () => {
      const worldbuildingElement: Element = {
        id: 'wb-char-1',
        name: 'Elara',
        type: ElementType.Worldbuilding,
        schemaId: 'character-schema',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };

      // Set up elements and project in the mock state
      const projectState = TestBed.inject(ProjectStateService) as unknown as {
        elements: ReturnType<typeof signal<Element[]>>;
        project: ReturnType<typeof signal>;
      };
      projectState.elements.set([worldbuildingElement]);
      projectState.project.set({
        username: 'testuser',
        slug: 'testproject',
      });

      const worldbuildingService = TestBed.inject(WorldbuildingService);
      vi.spyOn(worldbuildingService, 'getSchemaFromLibrary').mockReturnValue({
        id: 'character-schema',
        name: 'Character',
        icon: 'person_pin',
      } as ReturnType<WorldbuildingService['getSchemaFromLibrary']>);

      const tooltipData: ElementRefTooltipData = {
        elementId: 'wb-char-1',
        elementType: ElementType.Worldbuilding,
        displayText: 'Elara',
        originalName: 'Elara',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.formatElementType()).toBe('Character');
    });
  });

  describe('positioning', () => {
    it('should calculate position based on tooltip data', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      const position = component.tooltipPosition();
      expect(position.x).toBeGreaterThanOrEqual(0);
      expect(position.y).toBeGreaterThanOrEqual(0);
    });

    it('should position above when near bottom of viewport', () => {
      // Simulate position near bottom of screen
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: window.innerHeight - 50 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.showAbove()).toBe(true);
    });

    it('should position below when plenty of space', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 100 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      expect(component.showAbove()).toBe(false);
    });

    it('should clamp x position to minimum padding when too far left', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: -100, y: 200 }, // Negative x to test left boundary
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      const position = component.tooltipPosition();
      // Position should be clamped to padding (12px)
      expect(position.x).toBeGreaterThanOrEqual(0);
    });

    it('should clamp y position to minimum padding when too far up', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: -100 }, // Negative y to test top boundary
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      const position = component.tooltipPosition();
      // Position should be clamped to padding (12px)
      expect(position.y).toBeGreaterThanOrEqual(0);
    });

    it('should clamp x position when too far right', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: window.innerWidth + 100, y: 200 }, // Beyond right edge
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      const position = component.tooltipPosition();
      // Position should be clamped within viewport
      expect(position.x).toBeLessThanOrEqual(window.innerWidth);
    });

    it('should clamp y position when too far down', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: window.innerHeight + 100 }, // Beyond bottom edge
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      const position = component.tooltipPosition();
      // Position should be clamped within viewport
      expect(position.y).toBeLessThanOrEqual(window.innerHeight);
    });
  });

  describe('keyboard handling', () => {
    it('should close on Escape key', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();
      expect(component.isVisible()).toBe(true);

      // Trigger the escape handler directly
      component.onEscape();
      fixture.detectChanges();

      expect(component.isVisible()).toBe(false);
    });
  });

  describe('preview content', () => {
    it('should reset preview content when data changes to null', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      fixture.detectChanges();

      component.tooltipData = null;
      fixture.detectChanges();

      expect(component.previewContent()).toBeNull();
      expect(component.isLoadingPreview()).toBe(false);
    });

    it('should display path when previewContent has path', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      component.previewContent.set({
        path: 'Act 1 / Chapter 1',
        excerpt: undefined,
        wordCount: undefined,
      });
      fixture.detectChanges();

      const pathElement =
        fixture.debugElement.nativeElement.querySelector('.preview-path');
      expect(pathElement).toBeTruthy();
      expect(pathElement.textContent).toContain('Act 1 / Chapter 1');
    });

    it('should display excerpt when previewContent has excerpt', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      component.previewContent.set({
        path: undefined,
        excerpt: 'This is a preview of the content...',
        wordCount: undefined,
      });
      fixture.detectChanges();

      const excerptElement =
        fixture.debugElement.nativeElement.querySelector('.preview-excerpt');
      expect(excerptElement).toBeTruthy();
      expect(excerptElement.textContent).toContain(
        'This is a preview of the content...'
      );
    });

    it('should display word count when previewContent has wordCount', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      component.previewContent.set({
        path: undefined,
        excerpt: undefined,
        wordCount: 1500,
      });
      fixture.detectChanges();

      const metaElement =
        fixture.debugElement.nativeElement.querySelector('.preview-meta');
      expect(metaElement).toBeTruthy();
      expect(metaElement.textContent).toContain('1500 words');
    });

    it('should display all preview content fields', () => {
      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test',
        originalName: 'Test',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      component.previewContent.set({
        path: 'Act 1 / Chapter 1',
        excerpt: 'Opening scene...',
        wordCount: 2500,
      });
      fixture.detectChanges();

      const pathElement =
        fixture.debugElement.nativeElement.querySelector('.preview-path');
      const excerptElement =
        fixture.debugElement.nativeElement.querySelector('.preview-excerpt');
      const metaElement =
        fixture.debugElement.nativeElement.querySelector('.preview-meta');

      expect(pathElement).toBeTruthy();
      expect(excerptElement).toBeTruthy();
      expect(metaElement).toBeTruthy();
    });
  });

  describe('worldbuilding element description', () => {
    it('should load description for worldbuilding elements', async () => {
      // Setup worldbuilding element
      const characterElement: Element = {
        id: 'character-1',
        name: 'Test Character',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };

      // Update mocks
      const projectStateService = TestBed.inject(ProjectStateService);
      const worldbuildingService = TestBed.inject(WorldbuildingService);

      (projectStateService.elements as any).set([characterElement]);
      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(worldbuildingService.getIdentityData).mockResolvedValue({
        description: 'A brave warrior from the north.',
      });

      const tooltipData: ElementRefTooltipData = {
        elementId: 'character-1',
        elementType: ElementType.Worldbuilding,
        displayText: 'Test Character',
        originalName: 'Test Character',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(worldbuildingService.getIdentityData).toHaveBeenCalledWith(
        'character-1',
        'testuser',
        'test-project'
      );
      expect(component.previewContent()?.excerpt).toBe(
        'A brave warrior from the north.'
      );
    });

    it('should resolve the worldbuilding identity image', async () => {
      const characterElement: Element = {
        id: 'character-2',
        name: 'Test Character',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };

      const projectStateService = TestBed.inject(ProjectStateService);
      const worldbuildingService = TestBed.inject(WorldbuildingService);

      (projectStateService.elements as any).set([characterElement]);
      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(worldbuildingService.getIdentityData).mockResolvedValue({
        description: 'Has a portrait.',
        image: 'https://example.com/portrait.png',
      });

      component.tooltipData = {
        elementId: 'character-2',
        elementType: ElementType.Worldbuilding,
        displayText: 'Test Character',
        originalName: 'Test Character',
        position: { x: 100, y: 200 },
      };
      await fixture.whenStable();

      expect(component.resolvedImageUrl()).toBe(
        'https://example.com/portrait.png'
      );
    });

    it('should show an empty preview when identity loading fails', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const characterElement: Element = {
        id: 'character-3',
        name: 'Test Character',
        type: ElementType.Worldbuilding,
        schemaId: 'character-v1',
        parentId: null,
        order: 0,
        level: 0,
        expandable: false,
        version: 1,
        metadata: {},
      };

      const projectStateService = TestBed.inject(ProjectStateService);
      const worldbuildingService = TestBed.inject(WorldbuildingService);

      (projectStateService.elements as any).set([characterElement]);
      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(worldbuildingService.getIdentityData).mockRejectedValue(
        new Error('boom')
      );

      component.tooltipData = {
        elementId: 'character-3',
        elementType: ElementType.Worldbuilding,
        displayText: 'Test Character',
        originalName: 'Test Character',
        position: { x: 100, y: 200 },
      };
      await fixture.whenStable();

      expect(component.previewContent()).toEqual({});
      consoleSpy.mockRestore();
    });
  });

  describe('image reference scheme validation', () => {
    it('should pass through safe http/blob/data image schemes', async () => {
      const generation = ++component['previewGeneration'];
      await component['resolveImageUrl'](
        'https://example.com/a.png',
        'u',
        'p',
        generation
      );
      expect(component.resolvedImageUrl()).toBe('https://example.com/a.png');
    });

    it('should drop a single-colon media: reference rather than leak it into an img src', async () => {
      // Legacy `media:img-...` (single colon) is neither a media:// reference
      // nor a browser-loadable scheme; binding it raw triggers a CSP img-src
      // violation on every tooltip render.
      const generation = ++component['previewGeneration'];
      await component['resolveImageUrl'](
        'media:img-legacy-id',
        'u',
        'p',
        generation
      );
      expect(component.resolvedImageUrl()).toBeNull();
    });

    it('should discard an image resolved for a previous tooltip target', async () => {
      const staleGeneration = component['previewGeneration'];

      // The tooltip moves to a different element while the first resolution is
      // still in flight.
      component.tooltipData = {
        elementId: 'other-id',
        elementType: ElementType.Item,
        displayText: 'Other',
        originalName: 'Other',
        position: { x: 0, y: 0 },
      };

      await component['resolveImageUrl'](
        'https://example.com/stale.png',
        'u',
        'p',
        staleGeneration
      );

      expect(component.resolvedImageUrl()).toBeNull();
    });

    it('should use a cached blob URL for a media:// reference', async () => {
      mockLocalStorage.getMediaUrl.mockResolvedValue('blob:cached');
      const generation = ++component['previewGeneration'];

      await component['resolveImageUrl'](
        'media://img-1.png',
        'u',
        'p',
        generation
      );

      expect(component.resolvedImageUrl()).toBe('blob:cached');
    });

    it('should download and cache a missing media:// reference', async () => {
      mockLocalStorage.getMediaUrl
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('blob:fresh');
      const generation = ++component['previewGeneration'];

      await component['resolveImageUrl'](
        'media://img-2.png',
        'u',
        'p',
        generation
      );

      expect(component.resolvedImageUrl()).toBe('blob:fresh');
      expect(mockLocalStorage.saveMedia).toHaveBeenCalled();
    });

    it('should never download media outside a server profile', async () => {
      serverMode = false;
      const generation = ++component['previewGeneration'];

      await component['resolveImageUrl'](
        'media://img-2.png',
        'u',
        'p',
        generation
      );

      expect(component.resolvedImageUrl()).toBeNull();
      expect(mockHttp.get).not.toHaveBeenCalled();
    });

    it('should download from the encoded project media URL', async () => {
      mockLocalStorage.getMediaUrl
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('blob:fresh');
      const generation = ++component['previewGeneration'];

      await component['resolveImageUrl'](
        'media://Map of the North.png',
        'alice',
        'novel',
        generation
      );

      expect(mockHttp.get).toHaveBeenCalledWith(
        'https://api/api/v1/media/alice/novel/Map%20of%20the%20North.png',
        { responseType: 'blob' }
      );
      expect(component.resolvedImageUrl()).toBe('blob:fresh');
    });

    it.each([
      'media://../x.png',
      'media://..%2fx.png',
      'media://%2E%2E/x.png',
      'media://img.png#x',
      'media://.',
    ])(
      'should show no image for %j without a lookup or request',
      async reference => {
        component.resolvedImageUrl.set('blob:previous');
        const generation = ++component['previewGeneration'];

        await component['resolveImageUrl'](
          reference,
          'alice',
          'novel',
          generation
        );

        expect(component.resolvedImageUrl()).toBeNull();
        expect(mockLocalStorage.getMediaUrl).not.toHaveBeenCalled();
        expect(mockHttp.get).not.toHaveBeenCalled();
      }
    );

    it('should clear the image when a media:// download fails', async () => {
      mockLocalStorage.getMediaUrl.mockRejectedValue(new Error('offline'));
      const generation = ++component['previewGeneration'];

      await component['resolveImageUrl'](
        'media://img-3.png',
        'u',
        'p',
        generation
      );

      expect(component.resolvedImageUrl()).toBeNull();
    });
  });

  describe('document excerpt loading for Item type', () => {
    it('should load document excerpt for Item elements', async () => {
      const projectStateService = TestBed.inject(ProjectStateService);
      const documentService = TestBed.inject(DocumentService);

      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(documentService.getDocumentContent).mockResolvedValue([
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] },
      ]);

      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test Element',
        originalName: 'Test Element',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(documentService.getDocumentContent).toHaveBeenCalledWith(
        'testuser:test-project:test-id'
      );
      expect(component.previewContent()?.excerpt).toBe('Hello world');
      expect(component.previewContent()?.wordCount).toBe(2);
    });

    it('should truncate excerpts longer than 200 characters', async () => {
      const projectStateService = TestBed.inject(ProjectStateService);
      const documentService = TestBed.inject(DocumentService);

      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      const longText = 'a'.repeat(250);
      vi.mocked(documentService.getDocumentContent).mockResolvedValue([
        { type: 'paragraph', content: [{ type: 'text', text: longText }] },
      ]);

      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test Element',
        originalName: 'Test Element',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(component.previewContent()?.excerpt).toBe('a'.repeat(200) + '…');
    });

    it('should fall through to empty preview when document content is empty', async () => {
      const projectStateService = TestBed.inject(ProjectStateService);
      const documentService = TestBed.inject(DocumentService);

      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(documentService.getDocumentContent).mockResolvedValue([]);

      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test Element',
        originalName: 'Test Element',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(component.previewContent()?.excerpt).toBeUndefined();
    });

    it('should handle DocumentService errors gracefully', async () => {
      const projectStateService = TestBed.inject(ProjectStateService);
      const documentService = TestBed.inject(DocumentService);

      (projectStateService.project as any).set({
        username: 'testuser',
        slug: 'test-project',
      });
      vi.mocked(documentService.getDocumentContent).mockRejectedValue(
        new Error('Failed to load')
      );

      const tooltipData: ElementRefTooltipData = {
        elementId: 'test-id',
        elementType: ElementType.Item,
        displayText: 'Test Element',
        originalName: 'Test Element',
        position: { x: 100, y: 200 },
      };

      component.tooltipData = tooltipData;
      await fixture.whenStable();
      fixture.detectChanges();

      // Should fall through to default empty preview
      expect(component.previewContent()?.excerpt).toBeUndefined();
      expect(component.previewContent()?.wordCount).toBeUndefined();
    });
  });
});
