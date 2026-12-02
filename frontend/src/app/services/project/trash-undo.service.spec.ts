import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  MatSnackBar,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { type TrashEntry } from '@models/trash';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type MoveToTrashOutcome,
  ProjectStateService,
  type RestoreOutcome,
} from './project-state.service';
import { TrashUndoService } from './trash-undo.service';

const PROJECT = 'ann/novel';

describe('TrashUndoService', () => {
  let service: TrashUndoService;
  let openProjectKey: ReturnType<typeof signal<string | null>>;
  let connectionSession: ReturnType<typeof signal<number>>;
  let projectState: {
    openProjectKey: typeof openProjectKey;
    connectionSession: typeof connectionSession;
    moveToTrash: Mock<(id: string) => Promise<MoveToTrashOutcome>>;
    restoreFromTrash: Mock<(id: string) => Promise<RestoreOutcome>>;
  };
  let open: Mock;
  let undo: Subject<void>;
  let dismissed: Subject<void>;
  let dismiss: Mock;

  const moved = (id: string): MoveToTrashOutcome => ({
    status: 'moved',
    entry: { id } as TrashEntry,
  });

  beforeEach(() => {
    openProjectKey = signal<string | null>(PROJECT);
    connectionSession = signal(1);
    projectState = {
      openProjectKey,
      connectionSession,
      moveToTrash: vi.fn((id: string) => Promise.resolve(moved(id))),
      restoreFromTrash: vi.fn(() =>
        Promise.resolve<RestoreOutcome>({ status: 'nothing' })
      ),
    };
    undo = new Subject<void>();
    dismissed = new Subject<void>();
    dismiss = vi.fn(() => dismissed.next());
    open = vi.fn(
      () =>
        ({
          onAction: () => undo.asObservable(),
          afterDismissed: () => dismissed.asObservable(),
          dismiss,
        }) as unknown as MatSnackBarRef<TextOnlySnackBar>
    );

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: projectState },
        { provide: MatSnackBar, useValue: { open } },
      ],
    });
    service = TestBed.inject(TrashUndoService);
  });

  it('moves to the Trash and offers Undo', async () => {
    await service.moveToTrash('doc', 'Chapter');

    expect(projectState.moveToTrash).toHaveBeenCalledWith('doc');
    expect(open).toHaveBeenCalledWith(
      '“Chapter” moved to Trash',
      'Undo',
      expect.objectContaining({ duration: expect.any(Number) as number })
    );
  });

  it('restores when Undo is clicked', async () => {
    await service.moveToTrash('doc', 'Chapter');

    undo.next();
    await Promise.resolve();

    expect(projectState.restoreFromTrash).toHaveBeenCalledWith('doc');
  });

  it('says so, without Undo, when the move could not be stored', async () => {
    projectState.moveToTrash.mockResolvedValue({ status: 'failed' });

    await service.moveToTrash('doc', 'Chapter');

    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(
      'Couldn’t move “Chapter” to the Trash. Nothing was deleted; try again.'
    );
    expect(open.mock.calls[0][1]).toBe('Close');
  });

  it('shows nothing when the element is no longer in the tree', async () => {
    projectState.moveToTrash.mockResolvedValue({ status: 'nothing' });

    await service.moveToTrash('doc', 'Chapter');

    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    ['another project was opened', 'ann/other'],
    ['the project was closed', null],
  ])('says nothing when %s during the move', async (_case, next) => {
    projectState.moveToTrash.mockImplementation(id => {
      openProjectKey.set(next);
      return Promise.resolve(moved(id));
    });

    await service.moveToTrash('doc', 'Chapter');

    expect(open).not.toHaveBeenCalled();
  });

  /** Close the project and open it again: same key, new session. */
  const reopen = () => {
    openProjectKey.set(null);
    connectionSession.update(n => n + 1);
    openProjectKey.set(PROJECT);
    connectionSession.update(n => n + 1);
  };

  it('says nothing when the same project was closed and reopened during the move', async () => {
    projectState.moveToTrash.mockImplementation(id => {
      reopen();
      return Promise.resolve(moved(id));
    });

    await service.moveToTrash('doc', 'Chapter');

    expect(open).not.toHaveBeenCalled();
  });

  it('dismisses and ignores the Undo after the same project is reopened', async () => {
    await service.moveToTrash('doc', 'Chapter');

    reopen();
    TestBed.tick();
    expect(dismiss).toHaveBeenCalled();

    undo.next();
    await Promise.resolve();
    expect(projectState.restoreFromTrash).not.toHaveBeenCalled();
  });

  it('says so when Undo could not be stored', async () => {
    projectState.restoreFromTrash.mockResolvedValue({ status: 'failed' });
    await service.moveToTrash('doc', 'Chapter');

    undo.next();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));

    expect(open.mock.calls[1][0]).toContain('still there');
  });

  it.each([
    ['another project opens', 'ann/other'],
    ['the project is left or closed', null],
  ])('dismisses the Undo and ignores it when %s', async (_case, next) => {
    await service.moveToTrash('doc', 'Chapter');

    openProjectKey.set(next);
    TestBed.tick();
    expect(dismiss).toHaveBeenCalled();

    undo.next();
    await Promise.resolve();
    expect(projectState.restoreFromTrash).not.toHaveBeenCalled();
  });

  it('keeps the Undo while the same project stays open', async () => {
    await service.moveToTrash('doc', 'Chapter');

    openProjectKey.set(PROJECT);
    TestBed.tick();

    expect(dismiss).not.toHaveBeenCalled();
  });

  it('says nothing about a failed Undo once the project changed', async () => {
    projectState.restoreFromTrash.mockImplementation(() => {
      openProjectKey.set('ann/other');
      return Promise.resolve({ status: 'failed' });
    });
    await service.moveToTrash('doc', 'Chapter');

    undo.next();
    await Promise.resolve();
    await Promise.resolve();

    expect(projectState.restoreFromTrash).toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
