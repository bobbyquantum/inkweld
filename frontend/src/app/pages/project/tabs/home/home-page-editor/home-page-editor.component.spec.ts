import { type CdkDragDrop } from '@angular/cdk/drag-drop';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import {
  defaultHomeBlocks,
  type HomeBlock,
  type HomePage,
} from '@models/home-page';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { HomePageDraftService } from '@services/project/home-page-draft.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../../testing/transloco-test-provider';
import { HomePageEditorComponent } from './home-page-editor.component';

describe('HomePageEditorComponent', () => {
  const homePage = signal<HomePage | undefined>(undefined);
  const setHomePage = vi.fn();
  const dialogs = {
    openElementPickerDialog: vi.fn(),
    openMediaSelectorDialog: vi.fn(),
    openConfirmationDialog: vi.fn(),
  };
  let draft: HomePageDraftService;
  let fixture: ComponentFixture<HomePageEditorComponent>;

  beforeEach(() => {
    vi.resetAllMocks();
    homePage.set(undefined);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), HomePageEditorComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ProjectStateService,
          useValue: {
            project: signal({ username: 'ann', slug: 'novel' }),
            elements: signal([
              { id: 'cast', name: 'Cast', type: ElementType.Folder },
              { id: 'start', name: 'Start', type: ElementType.Item },
            ] as Element[]),
            canWrite: signal(true),
            homePage,
            setHomePage,
          },
        },
        { provide: DialogGatewayService, useValue: dialogs },
        { provide: ElementNavigationService, useValue: {} },
        {
          provide: AppearanceService,
          useValue: { resolveImageReference: () => Promise.resolve(null) },
        },
        {
          provide: MediaSyncService,
          useValue: { mediaSyncVersion: signal(0) },
        },
      ],
    });
    draft = TestBed.inject(HomePageDraftService);
    draft.start();
    fixture = TestBed.createComponent(HomePageEditorComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  });

  const query = <T extends HTMLElement>(testId: string): T => {
    const found = document.querySelector<T>(`[data-testid="${testId}"]`);
    if (!found) throw new Error(`${testId} is not shown`);
    return found;
  };
  const click = async (testId: string) => {
    query(testId).click();
    await fixture.whenStable();
  };
  const type = (testId: string, value: string) => {
    const field = query<HTMLInputElement>(testId);
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };
  const edit = (...blocks: HomeBlock[]) => {
    draft.update(() => blocks);
    fixture.detectChanges();
  };
  const types = () => draft.blocks()?.map(block => block.type);

  it('adds a block from the menu and focuses it', async () => {
    await click('home-editor-add');
    expect(
      document.querySelector('[data-testid="home-editor-add-header"]')
    ).toBeNull();
    await click('home-editor-add-text');

    expect(types()).toEqual(['header', 'pinned', 'recent', 'text']);
    expect(query('home-editor-block-text')).toBeTruthy();
  });

  it('edits the text and heading of a block', () => {
    edit({ id: 'a', type: 'text', width: 'full', markdown: '' });
    type('home-block-title', 'Welcome');
    type('home-block-markdown', '# Hi');
    query('home-block-half').querySelector('button')?.click();

    expect(draft.blocks()).toEqual([
      {
        id: 'a',
        type: 'text',
        width: 'half',
        title: 'Welcome',
        markdown: '# Hi',
      },
    ]);
  });

  it('moves, drags and removes blocks', async () => {
    await click('home-block-down');
    expect(types()).toEqual(['pinned', 'header', 'recent']);

    fixture.componentInstance['drop']({
      previousIndex: 2,
      currentIndex: 0,
    } as CdkDragDrop<unknown>);
    expect(types()).toEqual(['recent', 'pinned', 'header']);

    fixture.detectChanges();
    await click('home-block-remove');
    expect(types()).toEqual(['pinned', 'header']);
    expect(document.activeElement).toBe(query('home-editor-block-pinned'));
  });

  it('keeps focus on the block that was moved', async () => {
    const press = async (button: string) => {
      query('home-editor-block-header')
        .querySelector<HTMLElement>(button)
        ?.click();
      await fixture.whenStable();
    };
    const focused = () => {
      const button = document.activeElement;
      return [
        button?.closest<HTMLElement>('article')?.dataset['testid'],
        button instanceof HTMLElement && button.dataset['testid'],
      ];
    };

    await press('.move-down');
    expect(focused()).toEqual(['home-editor-block-header', 'home-block-down']);
    // At the end that button is off.
    await press('.move-down');
    expect(focused()).toEqual(['home-editor-block-header', 'home-block-up']);
  });

  it('adds and removes links', async () => {
    edit({ id: 'a', type: 'links', width: 'full', elementIds: ['gone'] });
    dialogs.openElementPickerDialog.mockResolvedValue({
      elements: [{ id: 'cast' }, { id: 'start' }],
    });

    await click('home-block-add-links');
    expect(dialogs.openElementPickerDialog).toHaveBeenCalledWith(
      expect.objectContaining({ excludeIds: ['gone'] })
    );
    expect(draft.blocks()?.[0]).toMatchObject({
      elementIds: ['gone', 'cast', 'start'],
    });

    fixture.detectChanges();
    const rows = document.querySelectorAll('.chosen-list li');
    expect(rows[0].querySelector('.missing')).toBeTruthy();
    expect(rows[1].textContent).toContain('Cast');
    rows[0].querySelector('button')?.click();
    expect(draft.blocks()?.[0]).toMatchObject({
      elementIds: ['cast', 'start'],
    });
  });

  it.each([
    ['folder', ElementType.Folder],
    ['document', ElementType.Item],
    ['image', undefined],
  ] as const)('chooses an element for a %s block', async (kind, filterType) => {
    edit({ id: 'a', type: kind, width: 'full' });
    dialogs.openElementPickerDialog.mockResolvedValueOnce(undefined);
    await click('home-block-choose');
    expect(draft.blocks()?.[0]).not.toHaveProperty('elementId');

    dialogs.openElementPickerDialog.mockResolvedValue({
      elements: [{ id: 'cast' }],
    });
    await click('home-block-choose');
    expect(dialogs.openElementPickerDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({ filterType, maxSelections: 1 })
    );
    expect(draft.blocks()?.[0]).toMatchObject({ elementId: 'cast' });
    fixture.detectChanges();
    expect(query('home-block-chosen').textContent).toContain('Cast');
  });

  it('chooses an image from the media library', async () => {
    edit({ id: 'a', type: 'image', width: 'full' });
    dialogs.openMediaSelectorDialog.mockResolvedValue({
      selected: {
        mediaId: 'img-1',
        filename: 'map.png',
        mimeType: 'image/png',
      },
    });
    await click('home-block-choose-image');
    type('home-block-alt', 'A map');
    type('home-block-caption', 'The coast');

    expect(draft.blocks()?.[0]).toMatchObject({
      image: expect.stringMatching(/^media:\/\//) as string,
      alt: 'A map',
      caption: 'The coast',
    });
  });

  it('goes back to the default page', async () => {
    edit({ id: 'a', type: 'text', width: 'full', markdown: 'Hi' });
    await click('home-editor-reset');
    expect(types()).toEqual(['header', 'pinned', 'recent']);
  });

  it('saves, unless there are no blocks', async () => {
    edit();
    expect(query<HTMLButtonElement>('home-editor-save').disabled).toBe(true);

    edit({ id: 'a', type: 'text', width: 'full', markdown: 'Hi' });
    await click('home-editor-save');
    expect(setHomePage).toHaveBeenCalledWith({
      blocks: [{ id: 'a', type: 'text', width: 'full', markdown: 'Hi' }],
    });
    expect(draft.blocks()).toBeNull();
  });

  it("asks before replacing someone else's change", async () => {
    const pinned = { id: 'pinned', type: 'pinned', width: 'full' } as const;
    edit({ ...pinned, title: 'Mine' });
    homePage.set({ blocks: [{ ...pinned, title: 'Theirs' }] });
    dialogs.openConfirmationDialog.mockResolvedValueOnce(false);
    await click('home-editor-save');
    expect(setHomePage).not.toHaveBeenCalled();
    expect(draft.blocks()).not.toBeNull();

    dialogs.openConfirmationDialog.mockResolvedValueOnce(true);
    await click('home-editor-save');
    expect(setHomePage).toHaveBeenCalledWith({
      blocks: [{ ...pinned, title: 'Mine' }],
    });
  });

  it('asks nothing when someone else changed another block', async () => {
    edit(...defaultHomeBlocks().slice(0, 2));
    homePage.set({
      blocks: [
        ...defaultHomeBlocks(),
        { id: 'x', type: 'text', width: 'full', markdown: 'Theirs' },
      ],
    });
    await click('home-editor-save');

    expect(dialogs.openConfirmationDialog).not.toHaveBeenCalled();
    expect(setHomePage.mock.lastCall?.[0]).toMatchObject({
      blocks: [{ id: 'header' }, { id: 'pinned' }, { id: 'x' }],
    });
  });

  it('cancels without saving', async () => {
    await click('home-editor-cancel');
    expect(draft.blocks()).toBeNull();
    expect(setHomePage).not.toHaveBeenCalled();
  });
});
