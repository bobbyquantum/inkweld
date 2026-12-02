import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type Element, ElementType } from '@inkweld/index';
import { type TrashEntry } from '@models/trash';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { TrashTabComponent } from './trash-tab.component';

function element(
  id: string,
  type: ElementType,
  level = 0,
  parentId: string | null = null
): Element {
  return {
    id,
    name: `${id} name`,
    type,
    parentId,
    level,
    order: 0,
    expandable: type === ElementType.Folder,
    version: 0,
    metadata: {},
  };
}

const folderEntry: TrashEntry = {
  id: 'folder',
  trashedAt: '2026-03-01T10:00:00.000Z',
  trashedBy: 'ann',
  elements: [
    element('folder', ElementType.Folder),
    element('a', ElementType.Item, 1, 'folder'),
    element('b', ElementType.Item, 1, 'folder'),
  ],
  parentId: null,
  previousSiblingId: null,
  siblingIndex: 0,
};

const docEntry: TrashEntry = {
  id: 'doc',
  trashedAt: '2026-02-01T10:00:00.000Z',
  elements: [element('doc', ElementType.Item)],
  parentId: 'gone',
  previousSiblingId: null,
  siblingIndex: 0,
};

describe('TrashTabComponent', () => {
  let fixture: ComponentFixture<TrashTabComponent>;
  let entries: ReturnType<typeof signal<TrashEntry[]>>;
  let canWrite: ReturnType<typeof signal<boolean>>;
  let project: ReturnType<typeof signal<{ username: string; slug: string }>>;
  let projectState: {
    project: typeof project;
    trashEntries: typeof entries;
    elements: ReturnType<typeof signal<Element[]>>;
    canWrite: typeof canWrite;
    restoreFromTrash: ReturnType<typeof vi.fn>;
    deleteFromTrash: ReturnType<typeof vi.fn>;
    emptyTrash: ReturnType<typeof vi.fn>;
  };
  let dialogGateway: { openConfirmationDialog: Mock<() => Promise<boolean>> };
  let snackBar: { open: ReturnType<typeof vi.fn> };

  const query = (testId: string): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${testId}"]`
    );
  const queryAll = (testId: string): HTMLElement[] => [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
      `[data-testid="${testId}"]`
    ),
  ];

  beforeEach(async () => {
    entries = signal<TrashEntry[]>([folderEntry, docEntry]);
    canWrite = signal(true);
    project = signal({ username: 'ann', slug: 'novel' });
    projectState = {
      project,
      trashEntries: entries,
      elements: signal<Element[]>([]),
      canWrite,
      restoreFromTrash: vi.fn().mockResolvedValue({ status: 'nothing' }),
      deleteFromTrash: vi.fn().mockResolvedValue(true),
      emptyTrash: vi.fn().mockResolvedValue(true),
    };
    dialogGateway = {
      openConfirmationDialog: vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValue(true),
    };
    snackBar = { open: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TrashTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: projectState },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: MatSnackBar, useValue: snackBar },
        {
          provide: WorldbuildingService,
          useValue: { getSchemaById: vi.fn() },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TrashTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('lists trashed items with their name, date, author and contents', () => {
    const names = queryAll('trash-item-name').map(e => e.textContent?.trim());
    expect(names).toEqual(['folder name', 'doc name']);

    const folder = query('trash-item-folder')!;
    expect(folder.textContent).toContain('by ann');
    expect(folder.textContent).toContain('2 items inside');
    expect(query('trash-item-doc')!.textContent).not.toContain('inside');
    expect(query('trash-empty-state')).toBeNull();
  });

  it('says so when one item is inside', () => {
    entries.set([
      { ...folderEntry, elements: folderEntry.elements.slice(0, 2) },
    ]);
    fixture.detectChanges();

    expect(query('trash-item-count')!.textContent?.trim()).toBe(
      '1 item inside'
    );
  });

  it('counts only what is still missing when the folder came back without it', () => {
    // An older build wrote the folder and one of its documents back
    projectState.elements.set(folderEntry.elements.slice(0, 2));
    fixture.detectChanges();

    expect(
      query('trash-item-folder')!
        .querySelector('[data-testid="trash-item-count"]')!
        .textContent?.trim()
    ).toBe('1 item inside');
  });

  it('shows an empty state without the Empty Trash button', () => {
    entries.set([]);
    fixture.detectChanges();

    expect(query('trash-empty-state')).not.toBeNull();
    expect(query('trash-empty-button')).toBeNull();
  });

  it('restores an item and says where it went', async () => {
    projectState.restoreFromTrash.mockResolvedValue({
      status: 'restored',
      plan: { root: docEntry.elements[0], movedToRoot: true, elements: [] },
    });

    query('trash-item-doc')!
      .querySelector<HTMLElement>('[data-testid="trash-restore-button"]')!
      .click();
    await fixture.whenStable();

    expect(projectState.restoreFromTrash).toHaveBeenCalledWith('doc');
    expect(snackBar.open).toHaveBeenCalledWith(
      expect.stringContaining('restored to the top of the project'),
      'Close',
      expect.anything()
    );
  });

  it('says nothing when a restore did nothing', async () => {
    query('trash-item-doc')!
      .querySelector<HTMLElement>('[data-testid="trash-restore-button"]')!
      .click();
    await fixture.whenStable();

    expect(snackBar.open).not.toHaveBeenCalled();
  });

  it('says so when a restore could not be stored', async () => {
    projectState.restoreFromTrash.mockResolvedValue({ status: 'failed' });

    query('trash-item-doc')!
      .querySelector<HTMLElement>('[data-testid="trash-restore-button"]')!
      .click();
    await fixture.whenStable();

    expect(snackBar.open).toHaveBeenCalledTimes(1);
    expect(snackBar.open.mock.calls[0][0]).toContain('still there');
  });

  it('deletes an item permanently after confirming', async () => {
    query('trash-item-folder')!
      .querySelector<HTMLElement>('[data-testid="trash-delete-button"]')!
      .click();
    await fixture.whenStable();

    expect(dialogGateway.openConfirmationDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('cannot be undone') as string,
      })
    );
    expect(projectState.deleteFromTrash).toHaveBeenCalledWith(['folder']);
  });

  it('keeps the item when the confirmation is cancelled', async () => {
    dialogGateway.openConfirmationDialog.mockResolvedValue(false);

    query('trash-item-folder')!
      .querySelector<HTMLElement>('[data-testid="trash-delete-button"]')!
      .click();
    await fixture.whenStable();

    expect(projectState.deleteFromTrash).not.toHaveBeenCalled();
  });

  it('empties the Trash after confirming', async () => {
    query('trash-empty-button')!.click();
    await fixture.whenStable();

    expect(projectState.emptyTrash).toHaveBeenCalled();
    expect(snackBar.open).toHaveBeenCalledWith(
      'Trash emptied',
      'Close',
      expect.anything()
    );
  });

  it('does not empty the Trash when cancelled', async () => {
    dialogGateway.openConfirmationDialog.mockResolvedValue(false);

    query('trash-empty-button')!.click();
    await fixture.whenStable();

    expect(projectState.emptyTrash).not.toHaveBeenCalled();
  });

  it('does not empty another project’s Trash after a switch during the confirmation', async () => {
    dialogGateway.openConfirmationDialog.mockImplementation(
      (): Promise<boolean> => {
        project.set({ username: 'ann', slug: 'other' });
        return Promise.resolve(true);
      }
    );

    query('trash-empty-button')!.click();
    await fixture.whenStable();

    expect(projectState.emptyTrash).not.toHaveBeenCalled();
  });

  it('does not delete in another project after a switch during the confirmation', async () => {
    dialogGateway.openConfirmationDialog.mockImplementation(
      (): Promise<boolean> => {
        project.set({ username: 'bob', slug: 'novel' });
        return Promise.resolve(true);
      }
    );

    query('trash-item-folder')!
      .querySelector<HTMLElement>('[data-testid="trash-delete-button"]')!
      .click();
    await fixture.whenStable();

    expect(projectState.deleteFromTrash).not.toHaveBeenCalled();
  });

  it('says so when deleting could not be stored', async () => {
    projectState.deleteFromTrash.mockResolvedValue(false);
    projectState.emptyTrash.mockResolvedValue(false);

    query('trash-item-folder')!
      .querySelector<HTMLElement>('[data-testid="trash-delete-button"]')!
      .click();
    await fixture.whenStable();
    query('trash-empty-button')!.click();
    await fixture.whenStable();

    const messages = snackBar.open.mock.calls.map(call => call[0] as string);
    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message).toContain('Nothing was deleted');
    }
  });

  it('only lists the Trash for readers who cannot edit', () => {
    canWrite.set(false);
    fixture.detectChanges();

    expect(query('trash-read-only')).not.toBeNull();
    expect(query('trash-restore-button')).toBeNull();
    expect(query('trash-delete-button')).toBeNull();
    expect(query('trash-empty-button')).toBeNull();
  });
});
