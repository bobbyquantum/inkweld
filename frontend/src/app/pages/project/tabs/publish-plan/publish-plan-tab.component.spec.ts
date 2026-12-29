import { type CdkDrag, type CdkDragDrop } from '@angular/cdk/drag-drop';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { PublishStyleEditorComponent } from '@components/publish-style-editor/publish-style-editor.component';
import { type Element, ElementType } from '@inkweld/index';
import { type PublishStyles } from '@models/publish-style';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createCoverSourceMock } from '../../../../../testing/cover-source.mock';
import { overrideComponentOnce } from '../../../../../testing/override-component-once';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { novelWith } from '../../../../../testing/visual-novel-testing';
import {
  type BackmatterItem,
  BackmatterType,
  createDefaultPublishPlan,
  type ElementItem,
  type FrontmatterItem,
  FrontmatterType,
  PublishFormat,
  type PublishPlan,
  type PublishPlanItem,
  PublishPlanItemType,
  type SeparatorItem,
  SeparatorStyle,
  type TableOfContentsItem,
  type WorldbuildingItem,
} from '../../../../models/publish-plan';
import { type PublishedFile } from '../../../../models/published-file';
import { DialogGatewayService } from '../../../../services/core/dialog-gateway.service';
import { ProjectStateService } from '../../../../services/project/project-state.service';
import { PublishService } from '../../../../services/publish/publish.service';
import {
  type PlanItemStats,
  PublishPlanStatsService,
  type WordCountEntry,
} from '../../../../services/publish/publish-plan-stats.service';
import { PublishedFilesService } from '../../../../services/publish/published-files.service';
import { WorldbuildingService } from '../../../../services/worldbuilding/worldbuilding.service';
import { PublishPlanTabComponent } from './publish-plan-tab.component';

/** The real one renders dozens of form fields and has its own spec. */
@Component({ selector: 'app-publish-style-editor', template: '' })
class StubPublishStyleEditorComponent {
  @Input() styles?: PublishStyles;
  @Input() reflowable = false;
  @Input() readOnly = false;
  @Output() readonly stylesChange = new EventEmitter<PublishStyles>();
}

describe('PublishPlanTabComponent', () => {
  overrideComponentOnce(PublishPlanTabComponent, {
    remove: { imports: [PublishStyleEditorComponent] },
    add: { imports: [StubPublishStyleEditorComponent] },
  });

  let component: PublishPlanTabComponent;
  let fixture: ComponentFixture<PublishPlanTabComponent>;
  let currentPlan: ReturnType<typeof signal<PublishPlan | null>>;
  let mockProjectState: {
    canWrite: ReturnType<typeof signal<boolean>>;
    elements: ReturnType<typeof signal<any[]>>;
    project: ReturnType<typeof signal<any>>;
    projectKey: () => string;
    getPublishPlan: ReturnType<typeof vi.fn>;
    updatePublishPlan: ReturnType<typeof vi.fn>;
    setDocumentRole: ReturnType<typeof vi.fn>;
    isLoading: ReturnType<typeof signal<boolean>>;
    coverMediaId: ReturnType<typeof signal<string | null>>;
  };
  let mockPublishService: {
    publish: ReturnType<typeof vi.fn>;
  };
  let mockSnackBar: {
    open: ReturnType<typeof vi.fn>;
  };
  let mockPublishedFilesService: {
    files$: BehaviorSubject<any[]>;
    loadFiles: ReturnType<typeof vi.fn>;
    downloadFile: ReturnType<typeof vi.fn>;
    deleteFile: ReturnType<typeof vi.fn>;
    getShareUrl: ReturnType<typeof vi.fn>;
  };
  let testPlan: PublishPlan;
  let navigation: { openElement: ReturnType<typeof vi.fn> };
  let wordCounts: ReturnType<
    typeof signal<ReadonlyMap<string, WordCountEntry>>
  >;
  let mockStatsService: {
    wordCounts: ReturnType<typeof signal<ReadonlyMap<string, WordCountEntry>>>;
    ensureCounted: ReturnType<typeof vi.fn>;
    recount: ReturnType<typeof vi.fn>;
    invalidate: ReturnType<typeof vi.fn>;
    itemStats: ReturnType<typeof vi.fn>;
    summary: ReturnType<typeof vi.fn>;
    publishedDocumentIds: ReturnType<typeof vi.fn>;
    skippedNotes: ReturnType<typeof vi.fn>;
  };
  let mockDialogGateway: {
    openElementPickerDialog: ReturnType<typeof vi.fn>;
    openConfirmationDialog: ReturnType<typeof vi.fn>;
  };

  const emptyItemStats: PlanItemStats = {
    words: null,
    documents: 0,
    entries: 0,
    images: 0,
    loading: false,
    unavailable: false,
    loadingDocuments: 0,
    unavailableDocuments: 0,
    skippedNotes: 0,
  };

  beforeEach(async () => {
    testPlan = createDefaultPublishPlan('Test Project', 'Test Author');
    currentPlan = signal<PublishPlan | null>(testPlan);
    wordCounts = signal<ReadonlyMap<string, WordCountEntry>>(new Map());
    mockStatsService = {
      wordCounts,
      ensureCounted: vi.fn(),
      recount: vi.fn(),
      invalidate: vi.fn(),
      itemStats: vi.fn().mockReturnValue(emptyItemStats),
      // Every listed element stands in for one published document.
      publishedDocumentIds: vi.fn((plan: PublishPlan) =>
        plan.items
          .filter(
            (item): item is ElementItem =>
              item.type === PublishPlanItemType.Element
          )
          .map(item => item.elementId)
      ),
      skippedNotes: vi.fn().mockReturnValue([]),
      summary: vi.fn().mockReturnValue({
        items: 0,
        chapters: 0,
        documents: 0,
        entries: 0,
        images: 0,
        words: 0,
        loading: 0,
        unavailable: 0,
        skippedNotes: 0,
        estimatedPages: 0,
        readingMinutes: 0,
      }),
    };
    mockDialogGateway = {
      openElementPickerDialog: vi.fn().mockResolvedValue(undefined),
      openConfirmationDialog: vi.fn().mockResolvedValue(true),
    };

    mockProjectState = {
      canWrite: signal(true),
      elements: signal([
        { id: 'elem-1', name: 'Chapter 1', type: ElementType.Item },
        { id: 'elem-2', name: 'Chapter 2', type: ElementType.Item },
        { id: 'folder-1', name: 'Folder', type: ElementType.Folder },
      ]),
      project: signal({
        username: 'testuser',
        slug: 'test-project',
        title: 'Test Project',
        coverImage: null,
      }),
      projectKey: () => {
        const project = mockProjectState.project();
        return `${project?.username}/${project?.slug}`;
      },
      getPublishPlan: vi.fn().mockImplementation(() => currentPlan()),
      updatePublishPlan: vi.fn().mockImplementation((plan: PublishPlan) => {
        currentPlan.set(plan);
      }),
      setDocumentRole: vi.fn(),
      isLoading: signal(false),
      coverMediaId: signal(null),
    };

    mockPublishService = {
      publish: vi.fn().mockResolvedValue({
        success: true,
        stats: { wordCount: 1000, chapterCount: 5 },
      }),
    };

    navigation = { openElement: vi.fn() };

    mockSnackBar = {
      open: vi.fn(),
    };

    mockPublishedFilesService = {
      files$: new BehaviorSubject<any[]>([]),
      loadFiles: vi.fn().mockResolvedValue([]),
      downloadFile: vi.fn().mockResolvedValue(undefined),
      deleteFile: vi.fn().mockResolvedValue(undefined),
      getShareUrl: vi.fn().mockReturnValue(null),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), PublishPlanTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        { provide: PublishService, useValue: mockPublishService },
        { provide: ElementNavigationService, useValue: navigation },
        { provide: MatSnackBar, useValue: mockSnackBar },
        {
          provide: PublishedFilesService,
          useValue: mockPublishedFilesService,
        },
        {
          provide: WorldbuildingService,
          useValue: {
            getIconForType: vi.fn().mockReturnValue('auto_awesome'),
          },
        },
        { provide: PublishPlanStatsService, useValue: mockStatsService },
        { provide: DialogGatewayService, useValue: mockDialogGateway },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of({
              get: (key: string) => (key === 'tabId' ? testPlan.id : null),
            }),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PublishPlanTabComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    // The component is a heavy standalone (Material modules + drag-drop);
    // under full-suite parallel load the 10s default hookTimeout is too tight.
  }, 30000);

  it('should show a labelled plan name field in the metadata section', () => {
    const field = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLInputElement>('[data-testid="plan-name-field"]');
    expect(field?.value).toBe('Default Export');

    field!.value = 'Paperback';
    field!.dispatchEvent(new Event('input'));
    expect(currentPlan()?.name).toBe('Paperback');
  });

  it('should display plan name input', () => {
    const input = fixture.nativeElement.querySelector(
      '[data-testid="plan-name-input"]'
    );
    expect(input).toBeTruthy();
    expect(input.value).toContain('Default Export');
  });

  it('should switch sections via selectSection', () => {
    expect(component['selectedSection']()).toBe('metadata');
    component.selectSection('contents');
    expect(component['selectedSection']()).toBe('contents');
    component.selectSection('preview');
    expect(component['selectedSection']()).toBe('preview');
  });

  describe('updateName', () => {
    it('should auto-save plan name', () => {
      const event = { target: { value: 'New Name' } } as unknown as Event;
      component.updateName(event);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'New Name' })
      );
    });

    it('should not update if no plan', () => {
      currentPlan.set(null);
      const event = { target: { value: 'New Name' } } as unknown as Event;
      component.updateName(event);

      expect(mockProjectState.updatePublishPlan).not.toHaveBeenCalled();
    });
  });

  it('does not save a blank plan name, and puts the old one back', () => {
    const field = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLInputElement>('[data-testid="plan-name-field"]')!;
    field.value = '  ';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));

    expect(mockProjectState.updatePublishPlan).not.toHaveBeenCalled();
    expect(field.value).toBe('Default Export');
  });

  describe('updateStyles', () => {
    it('persists the new styles object on the plan', async () => {
      const { createDefaultPublishStyles } =
        await import('../../../../models/publish-style');
      const styles = createDefaultPublishStyles();
      styles.preset = undefined;
      styles.baseText.fontSize = 13;

      component.updateStyles(styles);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({ styles })
      );
    });

    it('marks the preview as outdated', async () => {
      const { createDefaultPublishStyles } =
        await import('../../../../models/publish-style');
      component['previewOutdated'].set(false);

      component.updateStyles(createDefaultPublishStyles());

      expect(component['previewOutdated']()).toBe(true);
    });

    it('is a no-op when no plan is loaded', async () => {
      const { createDefaultPublishStyles } =
        await import('../../../../models/publish-style');
      currentPlan.set(null);

      component.updateStyles(createDefaultPublishStyles());

      expect(mockProjectState.updatePublishPlan).not.toHaveBeenCalled();
    });
  });

  describe('updateFormat', () => {
    it('should auto-save plan format', () => {
      const event = {
        target: { value: PublishFormat.PDF_SIMPLE },
      } as unknown as Event;
      component.updateFormat(event);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({ format: PublishFormat.PDF_SIMPLE })
      );
    });
  });

  describe('updateFormatSelect', () => {
    it('should auto-save format from mat-select', () => {
      component.updateFormatSelect({ value: PublishFormat.HTML });

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({ format: PublishFormat.HTML })
      );
    });
  });

  describe('updateMetadata', () => {
    it('should auto-save metadata field', () => {
      const event = {
        target: { value: 'New Title' },
      } as unknown as Event;
      component.updateMetadata('title', event);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ title: 'New Title' }),
        })
      );
    });
  });

  describe('updateOption', () => {
    it('should auto-save boolean option from checkbox', () => {
      const event = {
        target: { type: 'checkbox', checked: true },
      } as unknown as Event;
      component.updateOption('includeToc', event);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({ includeToc: true }),
        })
      );
    });

    it('should auto-save string option from input', () => {
      const event = {
        target: { type: 'text', value: '---' },
      } as unknown as Event;
      component.updateOption('sceneBreakText', event);

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({ sceneBreakText: '---' }),
        })
      );
    });
  });

  describe('updateOptionCheckbox', () => {
    it('should auto-save option from mat-checkbox', () => {
      component.updateOptionCheckbox('includeCover', { checked: true });

      expect(mockProjectState.updatePublishPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({ includeCover: true }),
        })
      );
    });
  });

  describe('typographicQuotesOn', () => {
    it('follows the format default until the option is set', () => {
      const plan = currentPlan()!;
      expect(
        component.typographicQuotesOn({
          ...plan,
          format: PublishFormat.EPUB,
          options: { ...plan.options, typographicQuotes: undefined },
        })
      ).toBe(true);
      expect(
        component.typographicQuotesOn({
          ...plan,
          format: PublishFormat.MARKDOWN,
          options: { ...plan.options, typographicQuotes: undefined },
        })
      ).toBe(false);
      expect(
        component.typographicQuotesOn({
          ...plan,
          format: PublishFormat.EPUB,
          options: { ...plan.options, typographicQuotes: false },
        })
      ).toBe(false);
    });
  });

  describe('addElement', () => {
    it('should add element item to plan', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.addElement('elem-1');

      const updatedPlan = currentPlan();
      expect(updatedPlan?.items).toHaveLength(initialLength + 1);
      const lastItem = updatedPlan?.items[updatedPlan.items.length - 1];
      expect(lastItem?.type).toBe(PublishPlanItemType.Element);
      expect((lastItem as { elementId: string }).elementId).toBe('elem-1');
      expect(component['showAddItemMenu']()).toBe(false);
    });

    it('should insert element at specific index', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      component.addElement('elem-new', 1);

      const plan = currentPlan();
      expect(plan?.items).toHaveLength(3);
      expect((plan?.items[1] as { elementId: string }).elementId).toBe(
        'elem-new'
      );
    });

    it('should add a folder together with its contents', () => {
      component.addElement('folder-1');
      component.addElement('elem-1');

      const [folder, doc] = currentPlan()!.items as ElementItem[];
      expect(folder.includeChildren).toBe(true);
      expect(doc.includeChildren).toBe(false);
    });

    it('should refuse an element its folder already publishes', () => {
      mockProjectState.elements.set([
        { id: 'book', name: 'Book', type: ElementType.Folder, level: 0 },
        { id: 's1', name: 'One', type: ElementType.Item, level: 1 },
      ]);
      component.addElement('book');
      component.addElement('s1');

      expect(currentPlan()!.items).toHaveLength(1);
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('One'),
        undefined,
        expect.anything()
      );
    });

    it('should refuse a folder whose contents are already listed', () => {
      mockProjectState.elements.set([
        { id: 'book', name: 'Book', type: ElementType.Folder, level: 0 },
        { id: 's1', name: 'One', type: ElementType.Item, level: 1 },
      ]);
      component.addElement('s1');
      component.addElement('book');

      const ids = (currentPlan()!.items as ElementItem[]).map(i => i.elementId);
      expect(ids).toEqual(['s1']);
    });

    it('should append when index is out of range', () => {
      component.addElement('elem-1');
      component.addElement('elem-2', 999);

      const plan = currentPlan();
      expect(
        (plan?.items[plan.items.length - 1] as { elementId: string }).elementId
      ).toBe('elem-2');
    });
  });

  describe('addFrontmatter', () => {
    it('should insert ahead of the body, after existing front matter', () => {
      component.addElement('elem-1');
      component.addFrontmatter(FrontmatterType.TitlePage);
      component.addFrontmatter(FrontmatterType.Dedication);

      const items = currentPlan()?.items ?? [];
      expect(
        items.map(item =>
          item.type === PublishPlanItemType.Frontmatter
            ? item.contentType
            : item.type
        )
      ).toEqual([
        FrontmatterType.TitlePage,
        FrontmatterType.Dedication,
        PublishPlanItemType.Element,
      ]);
    });
  });

  describe('addBackmatter', () => {
    it('should add backmatter item', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.addBackmatter(BackmatterType.Acknowledgments);

      const plan = currentPlan();
      expect(plan?.items).toHaveLength(initialLength + 1);
      const lastItem = plan?.items[plan.items.length - 1];
      expect(lastItem?.type).toBe(PublishPlanItemType.Backmatter);
    });

    it('opens the title and text fields of the new page and saves them', () => {
      component.addBackmatter(BackmatterType.Acknowledgments);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const type = (testId: string, value: string): void => {
        const field = root.querySelector<HTMLInputElement>(
          `[data-testid="${testId}"]`
        )!;
        field.value = value;
        field.dispatchEvent(new Event('input'));
      };
      type('item-title-input', 'Thanks');
      type('item-text-input', 'To everyone.');
      fixture.detectChanges();

      expect(currentPlan()?.items.at(-1)).toMatchObject({
        customTitle: 'Thanks',
        customContent: 'To everyone.',
      });
      component.toggleItemEditor(currentPlan()!.items.at(-1)!.id);
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="item-no-text"]')).toBeNull();
    });

    it('marks a page without text, which publishing leaves out', () => {
      component.addBackmatter(BackmatterType.Glossary);
      component.toggleItemEditor(currentPlan()!.items.at(-1)!.id);
      fixture.detectChanges();

      const marker = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLElement>('[data-testid="item-no-text"]')!;
      expect(marker.textContent).toContain('No text, so left out');
      marker.click();
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="item-editor"]')
      ).toBeTruthy();
    });

    it('has no text fields for pages built from the metadata', () => {
      component.addFrontmatter(FrontmatterType.TitlePage);
      fixture.detectChanges();

      expect(component['editingItemId']()).toBeNull();
      expect(
        fixture.nativeElement.querySelector('[data-testid="edit-item-button"]')
      ).toBeNull();
    });
  });

  describe('addSeparator', () => {
    it('should add separator item', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.addSeparator(SeparatorStyle.PageBreak);

      const plan = currentPlan();
      expect(plan?.items).toHaveLength(initialLength + 1);
      const lastItem = plan?.items[plan.items.length - 1];
      expect(lastItem?.type).toBe(PublishPlanItemType.Separator);
    });

    it('keeps the back matter that closes the plan last', () => {
      component.addBackmatter(BackmatterType.Acknowledgments);
      component.addSeparator(SeparatorStyle.PageBreak);
      component.addElement('elem-1');

      expect(
        currentPlan()
          ?.items.slice(-3)
          .map(i => i.type)
      ).toEqual([
        PublishPlanItemType.Separator,
        PublishPlanItemType.Element,
        PublishPlanItemType.Backmatter,
      ]);
    });
  });

  describe('addTableOfContents', () => {
    it('should insert after front matter and before the body', () => {
      component.addElement('elem-1');
      component.addFrontmatter(FrontmatterType.TitlePage);
      component.addTableOfContents();

      expect(currentPlan()?.items.map(item => item.type)).toEqual([
        PublishPlanItemType.Frontmatter,
        PublishPlanItemType.TableOfContents,
        PublishPlanItemType.Element,
      ]);
    });
  });

  describe('addEverything', () => {
    it('should add all non-folder elements in order', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.addEverything();

      const plan = currentPlan();
      // Should add elem-1 and elem-2 (not folder-1)
      expect(plan?.items).toHaveLength(initialLength + 2);
      const addedItems = plan!.items.slice(initialLength);
      expect(addedItems[0].type).toBe(PublishPlanItemType.Element);
      expect((addedItems[0] as ElementItem).elementId).toBe('elem-1');
      expect((addedItems[1] as ElementItem).elementId).toBe('elem-2');
    });

    it('should skip notes but include scenes and legacy documents', () => {
      mockProjectState.elements.set([
        {
          id: 'scene-1',
          name: 'Scene',
          type: ElementType.Item,
          metadata: { role: 'scene' },
        },
        {
          id: 'note-1',
          name: 'Research',
          type: ElementType.Item,
          metadata: { role: 'note' },
        },
        {
          id: 'legacy-1',
          name: 'Legacy',
          type: ElementType.Item,
          metadata: {},
        },
      ]);

      const initialLength = currentPlan()?.items.length ?? 0;
      component.addEverything();

      const added = currentPlan()!.items.slice(initialLength) as ElementItem[];
      expect(added.map(i => i.elementId)).toEqual(['scene-1', 'legacy-1']);
    });

    it('should add a top-level folder whole instead of its contents', () => {
      mockProjectState.elements.set([
        { id: 'book', name: 'Book', type: ElementType.Folder, level: 0 },
        { id: 's1', name: 'One', type: ElementType.Item, level: 1 },
        { id: 's2', name: 'Two', type: ElementType.Item, level: 1 },
        { id: 'end', name: 'End', type: ElementType.Item, level: 0 },
      ]);

      component.addEverything();

      const added = currentPlan()!.items as ElementItem[];
      expect(added.map(i => [i.elementId, i.includeChildren])).toEqual([
        ['book', true],
        ['end', false],
      ]);
    });

    it('should not add items when no document elements exist', () => {
      mockProjectState.elements.set([
        { id: 'folder-1', name: 'Folder', type: ElementType.Folder },
      ]);

      const initialLength = currentPlan()?.items.length ?? 0;
      component.addEverything();

      expect(currentPlan()?.items).toHaveLength(initialLength);
    });
  });

  describe('removeItem', () => {
    it.each([true, false])(
      'asks before removing a page with typed text (confirmed: %s)',
      async confirmed => {
        mockDialogGateway.openConfirmationDialog.mockResolvedValue(confirmed);
        component.addBackmatter(BackmatterType.Acknowledgments);
        const { id } = currentPlan()!.items.at(-1)!;
        component.updateMatter(id, 'customContent', {
          target: { value: 'Thanks, Ann.' },
        } as unknown as Event);

        await component.removeItem(id);

        expect(mockDialogGateway.openConfirmationDialog).toHaveBeenCalledOnce();
        expect(currentPlan()!.items.some(item => item.id === id)).toBe(
          !confirmed
        );
      }
    );

    it('should remove item from plan', async () => {
      // First add an item
      component.addElement('elem-1');
      const plan = currentPlan();
      const addedItem = plan?.items[plan.items.length - 1];
      const lengthAfterAdd = plan?.items.length ?? 0;

      // Then remove it
      await component.removeItem(addedItem!.id);

      expect(mockDialogGateway.openConfirmationDialog).not.toHaveBeenCalled();
      expect(currentPlan()?.items).toHaveLength(lengthAfterAdd - 1);
    });
  });

  describe('moveItemUp', () => {
    it('should move item up in list', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const lastItemId = plan?.items[plan.items.length - 1].id;
      const lastIndex = (plan?.items.length ?? 1) - 1;

      component.moveItemUp(lastIndex);

      const updatedPlan = currentPlan();
      expect(updatedPlan?.items[lastIndex - 1].id).toBe(lastItemId);
    });

    it('should not move first item up', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const firstItemId = plan?.items[0]?.id;

      component.moveItemUp(0);

      expect(currentPlan()?.items[0]?.id).toBe(firstItemId);
    });
  });

  describe('moveItemDown', () => {
    it('should move item down in list', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const firstItemId = plan?.items[0].id;

      component.moveItemDown(0);

      expect(currentPlan()?.items[1].id).toBe(firstItemId);
    });

    it('should not move last item down', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const lastIndex = (plan?.items.length ?? 1) - 1;
      const lastItemId = plan?.items[lastIndex]?.id;

      component.moveItemDown(lastIndex);

      expect(currentPlan()?.items[lastIndex]?.id).toBe(lastItemId);
    });
  });

  describe('moveItemToTop', () => {
    it('should move item to the start of the list', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      component.addBackmatter(BackmatterType.Acknowledgments);
      const lastItemId = currentPlan()?.items[2].id;

      component.moveItemToTop(2);

      expect(currentPlan()?.items[0].id).toBe(lastItemId);
      expect(currentPlan()?.items).toHaveLength(3);
    });

    it('should not move the first item', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const before = currentPlan();

      component.moveItemToTop(0);

      expect(currentPlan()).toBe(before);
    });
  });

  describe('moveItemToBottom', () => {
    it('should move item to the end of the list', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      component.addBackmatter(BackmatterType.Acknowledgments);
      const firstItemId = currentPlan()?.items[0].id;

      component.moveItemToBottom(0);

      expect(currentPlan()?.items[2].id).toBe(firstItemId);
      expect(currentPlan()?.items).toHaveLength(3);
    });

    it('should not move the last item', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const before = currentPlan();

      component.moveItemToBottom(1);

      expect(currentPlan()).toBe(before);
    });
  });

  describe('getItemLabel', () => {
    it('should return element name for element items', () => {
      const item: ElementItem = {
        id: 'test',
        type: PublishPlanItemType.Element,
        elementId: 'elem-1',
        includeChildren: false,
      };
      expect(component.getItemLabel(item)).toBe('Chapter 1');
    });

    it('should return Unknown Element for missing element', () => {
      const item: ElementItem = {
        id: 'test',
        type: PublishPlanItemType.Element,
        elementId: 'non-existent',
        includeChildren: false,
      };
      expect(component.getItemLabel(item)).toBe('Unknown Element');
    });

    it('should return formatted label for frontmatter', () => {
      const item: FrontmatterItem = {
        id: 'test',
        type: PublishPlanItemType.Frontmatter,
        contentType: FrontmatterType.TitlePage,
      };
      expect(component.getItemLabel(item)).toBe('Title Page');
    });

    it('should prefer a custom title for custom frontmatter', () => {
      const item: FrontmatterItem = {
        id: 'test',
        type: PublishPlanItemType.Frontmatter,
        contentType: FrontmatterType.Custom,
        customTitle: 'Map of the Realm',
      };
      expect(component.getItemLabel(item)).toBe('Map of the Realm');
    });

    it('should prefer titleOverride for element items', () => {
      const item: ElementItem = {
        id: 'test',
        type: PublishPlanItemType.Element,
        elementId: 'elem-1',
        includeChildren: true,
        titleOverride: 'Part One',
      };
      expect(component.getItemLabel(item)).toBe('Part One');
    });

    it('should use a custom TOC title', () => {
      const item: TableOfContentsItem = {
        id: 'test',
        type: PublishPlanItemType.TableOfContents,
        title: 'Chapters',
        depth: 2,
        includePageNumbers: false,
      };
      expect(component.getItemLabel(item)).toBe('Chapters');
    });

    it('should return formatted label for backmatter', () => {
      const item: BackmatterItem = {
        id: 'test',
        type: PublishPlanItemType.Backmatter,
        contentType: BackmatterType.AboutAuthor,
      };
      expect(component.getItemLabel(item)).toBe('About the Author');
    });

    it('should return formatted label for separator', () => {
      const item: SeparatorItem = {
        id: 'test',
        type: PublishPlanItemType.Separator,
        style: SeparatorStyle.PageBreak,
      };
      expect(component.getItemLabel(item)).toContain('Separator');
    });

    it('should return Table of Contents for TOC', () => {
      const item: TableOfContentsItem = {
        id: 'test',
        type: PublishPlanItemType.TableOfContents,
        title: 'Contents',
        depth: 2,
        includePageNumbers: false,
      };
      expect(component.getItemLabel(item)).toBe('Table of Contents');
    });

    it('should return worldbuilding label', () => {
      const item: WorldbuildingItem = {
        id: 'test',
        type: PublishPlanItemType.Worldbuilding,
        title: 'Characters',
        categories: [],
        format: 'appendix',
      };
      expect(component.getItemLabel(item)).toContain('Worldbuilding');
    });
  });

  describe('getItemIcon', () => {
    it('should look up the listed element for its icon', () => {
      const item: ElementItem = {
        id: 'test',
        type: PublishPlanItemType.Element,
        elementId: 'folder-1',
        includeChildren: false,
      };
      expect(component.getItemIcon(item)).toBe('folder');
    });
  });

  describe('formatEnumLabel', () => {
    it('should format camelCase strings', () => {
      expect(component.formatEnumLabel('titlePage')).toBe('Title Page');
    });
  });

  describe('getElementIcon', () => {
    it('should take the icon of a worldbuilding element from its schema', () => {
      vi.mocked(
        TestBed.inject(WorldbuildingService).getIconForType
      ).mockReturnValue('person');
      expect(
        component.getElementIcon({
          type: ElementType.Worldbuilding,
          schemaId: 'character-v1',
        })
      ).toBe('person');
    });
  });

  describe('generatePublication', () => {
    it('should call publish service and show success message', async () => {
      component.addElement('elem-1');
      await component.generatePublication();

      expect(mockPublishService.publish).toHaveBeenCalled();
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining(`${(1000).toLocaleString()} words`),
        'OK',
        expect.any(Object)
      );
    });

    it('should show error message on failure', async () => {
      mockPublishService.publish.mockResolvedValue({
        success: false,
        error: 'Test error',
      });
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('Test error'),
        'Dismiss',
        expect.any(Object)
      );
    });

    it('should show cancelled message', async () => {
      mockPublishService.publish.mockResolvedValue({
        success: false,
        cancelled: true,
      });
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Generation cancelled',
        undefined,
        expect.any(Object)
      );
    });

    it('should not generate if no items', async () => {
      // Clear items
      currentPlan.set({ ...testPlan, items: [] });

      await component.generatePublication();

      expect(mockPublishService.publish).not.toHaveBeenCalled();
    });

    it('should prevent double-click', async () => {
      component.addElement('elem-1');
      component['isGenerating'].set(true);

      await component.generatePublication();

      expect(mockPublishService.publish).not.toHaveBeenCalled();
    });

    it('should handle thrown errors', async () => {
      mockPublishService.publish.mockRejectedValue(new Error('Network error'));
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('Network error'),
        'Dismiss',
        expect.any(Object)
      );
    });

    it('should use singular form for one word and one chapter', async () => {
      mockPublishService.publish.mockResolvedValue({
        success: true,
        stats: { wordCount: 1, chapterCount: 1 },
      });
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining(`${(1).toLocaleString()} word, 1 chapter`),
        'OK',
        expect.any(Object)
      );
    });

    it('should show success message without stats when no savedFile', async () => {
      mockPublishService.publish.mockResolvedValue({
        success: true,
      });
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('generated successfully'),
        'OK',
        expect.any(Object)
      );
    });

    it('opens the finished book as one of the project it was made in', async () => {
      let end!: (result: unknown) => void;
      mockPublishService.publish.mockReturnValue(new Promise(r => (end = r)));
      const open = vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
        afterClosed: () => of(undefined),
      } as MatDialogRef<unknown>);
      component.addElement('elem-1');

      const run = component.generatePublication();
      // Another project is opened while the book is being uploaded.
      mockProjectState.project.set({ username: 'testuser', slug: 'other' });
      end({ success: true, savedFile: { id: 'f' }, blob: new Blob(['x']) });
      await run;

      expect(open.mock.calls[0][1]?.data).toMatchObject({
        projectKey: 'testuser/test-project',
      });
    });

    it('should show generating format notification', async () => {
      mockPublishService.publish.mockResolvedValue({
        success: true,
        stats: { wordCount: 100, chapterCount: 3 },
      });
      component.addElement('elem-1');

      await component.generatePublication();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        expect.stringContaining('Generating'),
        undefined,
        expect.any(Object)
      );
    });
  });

  describe('section toggles', () => {
    it('should toggle metadata section', () => {
      const initial = component['metadataExpanded']();
      component.toggleMetadata();
      expect(component['metadataExpanded']()).toBe(!initial);
    });

    it('should toggle options section', () => {
      const initial = component['optionsExpanded']();
      component.toggleOptions();
      expect(component['optionsExpanded']()).toBe(!initial);
    });

    it('should toggle items section', () => {
      const initial = component['itemsExpanded']();
      component.toggleItems();
      expect(component['itemsExpanded']()).toBe(!initial);
    });

    it('should toggle add item menu', () => {
      const initial = component['showAddItemMenu']();
      component.toggleAddItemMenu();
      expect(component['showAddItemMenu']()).toBe(!initial);
    });
  });

  describe('published files', () => {
    const publishedFile = {
      id: 'f1',
      filename: 'test.epub',
    } as PublishedFile;

    it('should filter published files by planId', () => {
      const planId = testPlan.id;
      mockPublishedFilesService.files$.next([
        {
          id: 'f1',
          planId,
          planName: 'Other Name',
          format: 'EPUB',
          filename: 'test.epub',
          size: 1000,
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'f2',
          planId: 'other-plan',
          planName: 'Other',
          format: 'PDF_SIMPLE',
          filename: 'other.pdf',
          size: 2000,
          createdAt: '2026-01-02T00:00:00Z',
        },
      ]);

      const files = component['publishedFiles']();
      expect(files).toHaveLength(1);
      expect(files[0].id).toBe('f1');
    });

    it('should fall back to planName matching for legacy records', () => {
      mockPublishedFilesService.files$.next([
        {
          id: 'f1',
          planId: null,
          planName: testPlan.name,
          format: 'EPUB',
          filename: 'test.epub',
          size: 1000,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ]);

      const files = component['publishedFiles']();
      expect(files).toHaveLength(1);
    });

    it('should download published file', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      await component.downloadPublishedFile('f1');
      expect(mockPublishedFilesService.downloadFile).toHaveBeenCalledWith(
        'user/proj',
        'f1'
      );
    });

    it('should show snackbar on download failure', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      mockPublishedFilesService.downloadFile.mockRejectedValue(
        new Error('Network error')
      );
      await component.downloadPublishedFile('f1');
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Network error',
        'Dismiss',
        expect.any(Object)
      );
    });

    it('should show snackbar on download failure without Error message', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      mockPublishedFilesService.downloadFile.mockRejectedValue('oops');
      await component.downloadPublishedFile('f1');
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Download failed',
        'Dismiss',
        expect.any(Object)
      );
    });

    it('should delete published file', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      await component.deletePublishedFile(publishedFile);
      expect(mockPublishedFilesService.deleteFile).toHaveBeenCalledWith(
        'user/proj',
        'f1'
      );
    });

    it('keeps the file when the deletion is not confirmed', async () => {
      mockProjectState.project.set({ username: 'user', slug: 'proj' });
      mockDialogGateway.openConfirmationDialog.mockResolvedValue(false);

      await component.deletePublishedFile(publishedFile);

      expect(mockPublishedFilesService.deleteFile).not.toHaveBeenCalled();
    });

    it('says the share link stops working when deleting a shared file', async () => {
      mockProjectState.project.set({ username: 'user', slug: 'proj' });
      mockPublishedFilesService.getShareUrl.mockReturnValue('https://x/s/1');

      await component.deletePublishedFile(publishedFile);

      expect(mockDialogGateway.openConfirmationDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('share link will stop working'),
        })
      );
    });

    it('opens the sharing options of an earlier version', () => {
      mockProjectState.project.set({ username: 'user', slug: 'proj' });
      const open = vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
        afterClosed: () => of(undefined),
      } as MatDialogRef<unknown>);

      component.openPublishedFile(publishedFile);

      expect(open.mock.calls[0][1]?.data).toEqual({
        file: publishedFile,
        existing: true,
        projectKey: 'user/proj',
      });
    });

    it('should show snackbar on delete failure', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      mockPublishedFilesService.deleteFile.mockRejectedValue(
        new Error('Permission denied')
      );
      await component.deletePublishedFile(publishedFile);
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Permission denied',
        'Dismiss',
        expect.any(Object)
      );
    });

    it('should show snackbar on delete failure without Error message', async () => {
      mockProjectState.project.set({
        title: 'Test',
        username: 'user',
        slug: 'proj',
        coverImage: null,
      });
      mockPublishedFilesService.deleteFile.mockRejectedValue(null);
      await component.deletePublishedFile(publishedFile);
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Delete failed',
        'Dismiss',
        expect.any(Object)
      );
    });
  });

  describe('dropItem', () => {
    it('should reorder items on drop', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const items = plan?.items ?? [];

      const containerRef = { data: items };
      const event: CdkDragDrop<PublishPlanItem[]> = {
        previousIndex: 0,
        currentIndex: 1,
        container: containerRef,
        previousContainer: containerRef,
      } as CdkDragDrop<PublishPlanItem[]>;

      const firstItemId = items[0]?.id;
      component.dropItem(event);

      expect(currentPlan()?.items[1]?.id).toBe(firstItemId);
    });

    it('should add element at drop position on cross-container drop', () => {
      component.addElement('elem-1');
      component.addElement('elem-2');
      const plan = currentPlan();
      const items = plan?.items ?? [];

      const treeContainer = { data: [] };
      const planContainer = { data: items };
      const event: CdkDragDrop<PublishPlanItem[]> = {
        previousIndex: 0,
        currentIndex: 1,
        container: planContainer,
        previousContainer: treeContainer,
        item: { data: { id: 'elem-3', type: ElementType.Item } },
      } as unknown as CdkDragDrop<PublishPlanItem[]>;

      component.dropItem(event);

      const updatedPlan = currentPlan();
      expect(updatedPlan?.items).toHaveLength(3);
      expect((updatedPlan?.items[1] as { elementId: string }).elementId).toBe(
        'elem-3'
      );
    });

    it('should ignore cross-container drop with missing node id', () => {
      component.addElement('elem-1');
      const plan = currentPlan();
      const items = plan?.items ?? [];

      const treeContainer = { data: [] };
      const planContainer = { data: items };
      const event: CdkDragDrop<PublishPlanItem[]> = {
        previousIndex: 0,
        currentIndex: 0,
        container: planContainer,
        previousContainer: treeContainer,
        item: { data: { type: ElementType.Item } },
      } as unknown as CdkDragDrop<PublishPlanItem[]>;

      component.dropItem(event);

      expect(currentPlan()?.items).toHaveLength(1);
    });

    it('should do nothing when plan is null', () => {
      currentPlan.set(null);
      const event: CdkDragDrop<PublishPlanItem[]> = {
        previousIndex: 0,
        currentIndex: 0,
        container: { data: [] },
        previousContainer: { data: [] },
      } as unknown as CdkDragDrop<PublishPlanItem[]>;

      component.dropItem(event);

      expect(mockProjectState.updatePublishPlan).not.toHaveBeenCalled();
    });
  });

  describe('canEnterPublishList', () => {
    it('should allow document elements', () => {
      const drag = { data: { type: ElementType.Item } } as unknown as CdkDrag;
      expect(component.canEnterPublishList(drag)).toBe(true);
    });

    it('should allow folders', () => {
      const drag = {
        data: { type: ElementType.Folder },
      } as unknown as CdkDrag;
      expect(component.canEnterPublishList(drag)).toBe(true);
    });

    it('should reject canvases', () => {
      const drag = {
        data: { type: ElementType.Canvas },
      } as unknown as CdkDrag;
      expect(component.canEnterPublishList(drag)).toBe(false);
    });

    it('should reject items with no type', () => {
      const drag = { data: {} } as unknown as CdkDrag;
      expect(component.canEnterPublishList(drag)).toBe(false);
    });
  });

  describe('onElementSelected', () => {
    it('should add element when selected', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.onElementSelected({ value: 'elem-1' });

      expect(currentPlan()?.items).toHaveLength(initialLength + 1);
    });

    it('should not add element when value is null', () => {
      const initialLength = currentPlan()?.items.length ?? 0;
      component.onElementSelected({ value: null });

      expect(currentPlan()?.items).toHaveLength(initialLength);
    });
  });

  describe('computed properties', () => {
    it('should filter document elements', () => {
      const docs = component['documentElements']();
      expect(docs).toHaveLength(2);
      expect(docs.every(e => e.type !== ElementType.Folder)).toBe(true);
    });

    it('should return project cover image', () => {
      expect(component['projectCoverImage']()).toBeNull();

      mockProjectState.project.set({ title: 'Test', coverImage: 'cover.jpg' });
      expect(component['projectCoverImage']()).toBe('cover.jpg');
    });
  });

  describe('showPublishDialog', () => {
    it('should open dialog and handle close without navigation', () => {
      const afterClosed$ = new Subject<undefined>();
      const mockDialogRef = {
        afterClosed: () => afterClosed$.asObservable(),
      } as unknown as MatDialogRef<unknown>;
      const mockDialog = TestBed.inject(MatDialog);
      vi.spyOn(mockDialog, 'open').mockReturnValue(mockDialogRef);

      const mockFile = { id: 'file-1', name: 'test.docx' } as never;
      const mockBlob = new Blob(['test']);

      component['showPublishDialog']({
        file: mockFile,
        projectKey: 'testuser/test-project',
        blob: mockBlob,
      });
      afterClosed$.next(undefined);
      afterClosed$.complete();

      expect(mockDialog.open).toHaveBeenCalled();
    });
  });

  describe('statistics', () => {
    it('should re-read each published document once as it enters the plan', () => {
      component.addElement('elem-1');
      fixture.detectChanges();
      expect(mockStatsService.recount).toHaveBeenLastCalledWith(['elem-1']);

      component.addElement('elem-2');
      fixture.detectChanges();
      // Only the new document: elem-1 was already re-read by this editor.
      expect(mockStatsService.recount).toHaveBeenLastCalledWith(['elem-2']);

      mockStatsService.recount.mockClear();
      component.updateMetadata('title', {
        target: { value: 'New title' },
      } as unknown as Event);
      fixture.detectChanges();
      expect(mockStatsService.recount).not.toHaveBeenCalled();
    });

    it('should re-read documents that were counted before the editor opened', () => {
      // A document edited since its count was cached must not keep showing
      // the old number (or a stale "not synced" badge) when the plan opens.
      currentPlan.set({
        ...testPlan,
        items: [
          {
            id: 'row',
            type: PublishPlanItemType.Element,
            elementId: 'elem-1',
            includeChildren: false,
            isChapter: true,
          },
        ],
      });
      const fresh = TestBed.createComponent(PublishPlanTabComponent);
      mockStatsService.recount.mockClear();
      fresh.detectChanges();
      expect(mockStatsService.recount).toHaveBeenCalledWith(['elem-1']);
    });

    it('should show skipped notes on a folder row and convert them on request', () => {
      const notes = [
        { id: 'note-1', name: 'Research', type: ElementType.Item },
        { id: 'note-2', name: 'Ideas', type: ElementType.Item },
      ];
      mockStatsService.itemStats.mockReturnValue({
        ...emptyItemStats,
        skippedNotes: 2,
      });
      mockStatsService.skippedNotes.mockReturnValue(notes);
      component.addElement('folder-1');
      fixture.detectChanges();

      const chip = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="item-skipped-notes"]'
      );
      expect(chip?.textContent).toContain('2 notes not published');

      component.publishSkippedNotes(currentPlan()!.items[0]);

      expect(mockProjectState.setDocumentRole).toHaveBeenCalledWith(
        'note-1',
        'scene'
      );
      expect(mockProjectState.setDocumentRole).toHaveBeenCalledWith(
        'note-2',
        'scene'
      );
      expect(mockSnackBar.open).toHaveBeenLastCalledWith(
        'Converted 2 notes to scenes',
        undefined,
        expect.any(Object)
      );
      expect(component['previewOutdated']()).toBe(true);
    });

    it('should not show a skipped-notes chip when a folder has no notes', () => {
      component.addElement('folder-1');
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="item-skipped-notes"]'
        )
      ).toBeNull();
    });

    it('should total skipped notes in the plan statistics', () => {
      mockStatsService.summary.mockReturnValue({
        items: 1,
        chapters: 1,
        documents: 0,
        entries: 0,
        images: 0,
        words: 0,
        loading: 0,
        unavailable: 0,
        skippedNotes: 1,
        estimatedPages: 0,
        readingMinutes: 0,
      });
      component.addElement('folder-1');
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="plan-stat-skipped-notes"]'
        )?.textContent
      ).toContain('1 note not published');
    });

    it('should pick singular skipped-note keys for one note', () => {
      expect(component.notesKey('skipped', 1)).toBe(
        'publish.planEditor.notes.skippedOne'
      );
      expect(component.notesKey('convert', 3)).toBe(
        'publish.planEditor.notes.convert'
      );
    });

    it('should expose a plan summary from the stats service', () => {
      mockStatsService.summary.mockReturnValue({
        items: 3,
        chapters: 2,
        documents: 2,
        entries: 1,
        images: 0,
        words: 5500,
        loading: 0,
        unavailable: 0,
        skippedNotes: 0,
        estimatedPages: 20,
        readingMinutes: 24,
      });
      component.addElement('elem-1');
      fixture.detectChanges();

      expect(component['planSummary']()?.words).toBe(5500);
      const el = fixture.nativeElement as HTMLElement;
      expect(
        el.querySelector('[data-testid="plan-stat-words"]')?.textContent
      ).toContain('5,500');
      expect(
        el.querySelector('[data-testid="sidenav-summary-words"]')?.textContent
      ).toContain('5,500');
      expect(el.querySelector('[data-testid="plan-stat-pages"]')).toBeTruthy();
      expect(
        el.querySelector('[data-testid="plan-stat-reading"]')
      ).toBeTruthy();
    });

    it('shows the page estimate for a plan of worldbuilding entries alone', () => {
      mockStatsService.summary.mockReturnValue({
        items: 1,
        chapters: 0,
        documents: 0,
        entries: 3,
        images: 0,
        words: 0,
        loading: 0,
        unavailable: 0,
        skippedNotes: 0,
        estimatedPages: 6,
        readingMinutes: 0,
      });
      component.addElement('elem-1');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(
        el.querySelector('[data-testid="plan-stat-pages"]')?.textContent
      ).toContain('~6 pages');
      expect(el.querySelector('[data-testid="plan-stat-reading"]')).toBeFalsy();
    });

    it('should show an unsynced warning chip when documents are unavailable', () => {
      mockStatsService.summary.mockReturnValue({
        items: 1,
        chapters: 1,
        documents: 1,
        entries: 0,
        images: 0,
        words: 0,
        loading: 0,
        unavailable: 1,
        skippedNotes: 0,
        estimatedPages: 0,
        readingMinutes: 0,
      });
      component.addElement('elem-1');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(
        el.querySelector('[data-testid="plan-stat-unavailable"]')
      ).toBeTruthy();
      expect(el.querySelector('[data-testid="plan-stat-pages"]')).toBeFalsy();
    });

    it('should render per-item word counts', () => {
      mockStatsService.itemStats.mockReturnValue({
        ...emptyItemStats,
        words: 1200,
        documents: 1,
      });
      component.addElement('elem-1');
      fixture.detectChanges();
      const stats = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="item-stats"]'
      );
      expect(stats?.textContent).toContain('1,200');
    });

    it('should mark items still being counted', () => {
      mockStatsService.itemStats.mockReturnValue({
        ...emptyItemStats,
        documents: 1,
        loading: true,
      });
      component.addElement('elem-1');
      fixture.detectChanges();
      const stats = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="item-stats"]'
      );
      expect(stats?.classList.contains('pending')).toBe(true);
    });

    it('should recount by invalidating then re-requesting counts', () => {
      component.addElement('elem-1');
      mockStatsService.ensureCounted.mockClear();

      component.refreshStats();

      expect(mockStatsService.invalidate).toHaveBeenCalledWith(['elem-1']);
      expect(mockStatsService.ensureCounted).toHaveBeenCalledWith(['elem-1']);
    });

    it('should pick reading-time keys and params', () => {
      expect(component.readingTimeKey(12)).toBe(
        'publish.planEditor.stats.readMinutes'
      );
      expect(component.readingTimeParams(12)).toEqual({
        hours: 0,
        minutes: 12,
      });
      expect(component.readingTimeKey(125)).toBe(
        'publish.planEditor.stats.readHours'
      );
      expect(component.readingTimeParams(125)).toEqual({
        hours: 2,
        minutes: 5,
      });
    });
  });

  describe('adding items', () => {
    it('should render an add menu trigger even when the plan has items', () => {
      component.addElement('elem-1');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('[data-testid="add-items-button"]')).toBeTruthy();
      expect(
        el.querySelector('[data-testid="empty-content-state"]')
      ).toBeFalsy();
    });

    it('should append documents picked from the element picker', async () => {
      component.addElement('elem-1');
      mockDialogGateway.openElementPickerDialog.mockResolvedValue({
        elements: [{ id: 'elem-2', name: 'Chapter 2', type: ElementType.Item }],
      });

      await component.addDocuments();

      const items = currentPlan()!.items as ElementItem[];
      expect(items.map(i => i.elementId)).toEqual(['elem-1', 'elem-2']);
      expect(items[1].isChapter).toBe(true);
      expect(mockDialogGateway.openElementPickerDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          excludeIds: ['elem-1'],
          excludeTypes: expect.arrayContaining([
            ElementType.Canvas,
            ElementType.Timeline,
          ]),
        })
      );
    });

    it('should ignore picked elements that cannot be published', async () => {
      mockDialogGateway.openElementPickerDialog.mockResolvedValue({
        elements: [
          { id: 'canvas-1', name: 'Board', type: ElementType.Canvas },
          { id: 'wb-1', name: 'Hero', type: ElementType.Worldbuilding },
        ],
      });
      await component.addDocuments();
      const ids = (currentPlan()!.items as ElementItem[]).map(i => i.elementId);
      expect(ids).toEqual(['wb-1']);
    });

    it('should append to the current plan when it changed while picking', async () => {
      component.addElement('elem-1');
      let resolvePicker!: (value: unknown) => void;
      mockDialogGateway.openElementPickerDialog.mockReturnValue(
        new Promise(r => (resolvePicker = r))
      );
      const pending = component.addDocuments();
      // Another change lands while the picker is open
      component.addElement('elem-2');
      resolvePicker({
        elements: [{ id: 'elem-3', name: 'Chapter 3', type: ElementType.Item }],
      });
      await pending;
      const ids = (currentPlan()!.items as ElementItem[]).map(i => i.elementId);
      expect(ids).toEqual(['elem-1', 'elem-2', 'elem-3']);
    });

    it('should do nothing when the plan was swapped while picking', async () => {
      let resolvePicker!: (value: unknown) => void;
      mockDialogGateway.openElementPickerDialog.mockReturnValue(
        new Promise(r => (resolvePicker = r))
      );
      const pending = component.addDocuments();
      const other = createDefaultPublishPlan('Other', 'A');
      currentPlan.set(other);
      resolvePicker({
        elements: [{ id: 'elem-3', name: 'Chapter 3', type: ElementType.Item }],
      });
      await pending;
      expect(currentPlan()!.items).toHaveLength(0);
    });

    it('should leave the plan alone when the picker is cancelled', async () => {
      component.addElement('elem-1');
      mockDialogGateway.openElementPickerDialog.mockResolvedValue(undefined);
      await component.addDocuments();
      expect(currentPlan()!.items).toHaveLength(1);
    });

    it('should skip canvases and timelines when adding everything', () => {
      mockProjectState.elements.set([
        { id: 'elem-1', name: 'Chapter 1', type: ElementType.Item },
        { id: 'canvas-1', name: 'Board', type: ElementType.Canvas },
        { id: 'tl-1', name: 'Timeline', type: ElementType.Timeline },
        { id: 'wb-1', name: 'Hero', type: ElementType.Worldbuilding },
      ]);
      component.addEverything();
      const ids = (currentPlan()!.items as ElementItem[]).map(i => i.elementId);
      expect(ids).toEqual(['elem-1', 'wb-1']);
    });

    it('should pick singular and plural count keys', () => {
      expect(component.countKey('documents', 1)).toBe(
        'publish.planEditor.stats.documentsOne'
      );
      expect(component.countKey('documents', 3)).toBe(
        'publish.planEditor.stats.documents'
      );
      expect(component.countKey('entries', 1)).toBe(
        'publish.planEditor.stats.entriesOne'
      );
      expect(component.countKey('entries', 2)).toBe(
        'publish.planEditor.stats.entries'
      );
      expect(component.countKey('pages', 1)).toBe(
        'publish.planEditor.stats.pagesEstimateOne'
      );
      expect(component.countKey('pages', 4)).toBe(
        'publish.planEditor.stats.pagesEstimate'
      );
    });

    it('should render singular labels through the translation pipe', () => {
      mockStatsService.summary.mockReturnValue({
        items: 1,
        chapters: 1,
        documents: 1,
        entries: 1,
        images: 0,
        words: 10,
        loading: 0,
        unavailable: 0,
        estimatedPages: 1,
        readingMinutes: 1,
      });
      component.addElement('elem-1');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(
        el.querySelector('[data-testid="plan-stat-documents"]')?.textContent
      ).toContain('1 document');
      expect(
        el.querySelector('[data-testid="plan-stat-entries"]')?.textContent
      ).toContain('1 entry');
      expect(
        el.querySelector('[data-testid="plan-stat-reading"]')?.textContent
      ).toContain('1 min read');
      expect(
        el.querySelector('[data-testid="plan-stat-pages"]')?.textContent?.trim()
      ).toMatch(/^\S+\s*~1 page$/);
    });

    it('should skip documents already in the plan when adding everything', () => {
      component.addElement('elem-2');
      component.addEverything();
      const ids = (currentPlan()!.items as ElementItem[]).map(i => i.elementId);
      expect(ids).toEqual(['elem-2', 'elem-1']);
    });
  });

  describe('sidenav generate button', () => {
    it('should be disabled with no items and enabled once items exist', () => {
      const el = fixture.nativeElement as HTMLElement;
      const button = el.querySelector<HTMLButtonElement>(
        '[data-testid="sidenav-generate-button"]'
      );
      expect(button).toBeTruthy();
      expect(button!.disabled).toBe(true);

      component.addElement('elem-1');
      fixture.detectChanges();
      expect(button!.disabled).toBe(false);
    });

    it('should publish through the same path as the publish section', async () => {
      component.addElement('elem-1');
      fixture.detectChanges();
      const button = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="sidenav-generate-button"]'
      ) as HTMLButtonElement;
      button.click();
      await fixture.whenStable();
      expect(mockPublishService.publish).toHaveBeenCalledWith(
        testPlan.id,
        expect.objectContaining({ skipDownload: true })
      );
    });
  });

  describe('for a visual novel', () => {
    const query = (id: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        `[data-testid="${id}"]`
      );
    const other = (chapters: string[]) => ({
      ...novelWith({ chapters }),
      id: 'other',
      name: 'Low Water',
    });
    const show = (plan: Partial<PublishPlan>, elements: Element[]) => {
      mockProjectState.elements.set(elements);
      currentPlan.set({ ...testPlan, ...plan });
      fixture.detectChanges();
    };
    const asNovel = { format: PublishFormat.VISUAL_NOVEL, novelId: 'novel' };

    it('offers the format only when there is something to publish with it', () => {
      expect(component['formats']()).not.toContain(PublishFormat.VISUAL_NOVEL);
      show({}, [novelWith({})]);
      expect(component['formats']()).toContain(PublishFormat.VISUAL_NOVEL);
      // A plan keeps its format when its novel is gone.
      show(asNovel, []);
      expect(component['formats']()).toContain(PublishFormat.VISUAL_NOVEL);
    });

    it('remembers which novel when the format is chosen', () => {
      show({}, [novelWith({}), other([])]);
      component['updateFormatSelect']({ value: PublishFormat.VISUAL_NOVEL });
      expect(currentPlan()).toMatchObject(asNovel);
      // What was in the book is still there when switching back.
      expect(currentPlan()?.items).toEqual(testPlan.items);

      component['updateNovel']('other');
      expect(component['novel']()?.element.name).toBe('Low Water');
    });

    it('shows only the sections that apply', () => {
      component.selectSection('contents');
      show(asNovel, [novelWith({ chapters: ['c1'] })]);
      expect(component['sections']().map(({ key }) => key)).toEqual([
        'metadata',
        'preview',
        'publish',
      ]);
      expect(component['selectedSection']()).toBe('metadata');
      expect(query('novel-select')).toBeTruthy();
      expect(query('nav-contents')).toBeNull();
    });

    it('opens the novel', () => {
      show(asNovel, [novelWith({ chapters: ['c1'] })]);
      query('open-novel')!.click();
      expect(navigation.openElement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'novel' })
      );
    });

    it('generates once the novel has a chapter', async () => {
      show(asNovel, [novelWith({})]);
      await component.generatePublication();
      expect(mockPublishService.publish).not.toHaveBeenCalled();

      show(asNovel, [novelWith({ chapters: ['c1'] })]);
      await component.generatePublication();
      expect(mockPublishService.publish).toHaveBeenCalledOnce();
    });
  });
});

describe('PublishPlanTabComponent - no plan', () => {
  it('says so when the project has no such plan', async () => {
    const mockProjectState = {
      canWrite: signal(true),
      elements: signal([]),
      project: signal({ username: 'user', slug: 'proj' }),
      isLoading: signal(true),
      getPublishPlan: vi.fn().mockReturnValue(null),
      updatePublishPlan: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), PublishPlanTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        {
          provide: PublishService,
          useValue: { publish: vi.fn() },
        },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of({ get: () => 'non-existent' }),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(PublishPlanTabComponent);
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="publish-plan-container"]'
      )
    ).toBeNull();
    const notFound = (): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="plan-not-found"]'
      );
    expect(notFound()).toBeNull();

    mockProjectState.isLoading.set(false);
    fixture.detectChanges();
    expect(notFound()?.querySelector('a')?.getAttribute('href')).toBe(
      '/user/proj/publish-plans'
    );
  });
});
