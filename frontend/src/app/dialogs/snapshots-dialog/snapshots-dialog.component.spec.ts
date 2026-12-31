import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  type UnifiedSnapshot,
  UnifiedSnapshotService,
} from '@services/project/unified-snapshot.service';
import { of } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { RestoreSnapshotDialogComponent } from '../restore-snapshot-dialog/restore-snapshot-dialog.component';
import {
  SnapshotsDialogComponent,
  type SnapshotsDialogData,
} from './snapshots-dialog.component';

describe('SnapshotsDialogComponent', () => {
  let component: SnapshotsDialogComponent;
  let fixture: ComponentFixture<SnapshotsDialogComponent>;
  let snapshotServiceMock: MockedObject<UnifiedSnapshotService>;
  let dialogMock: MockedObject<MatDialog>;
  let dialogRefMock: MockedObject<MatDialogRef<SnapshotsDialogComponent>>;
  let snackBarMock: MockedObject<MatSnackBar>;

  const mockSnapshots: UnifiedSnapshot[] = [
    {
      id: 'snap-2',
      documentId: 'doc-1',
      name: 'Snapshot 2',
      description: 'Second snapshot (newest)',
      wordCount: 200,
      createdAt: '2024-01-02T00:00:00Z',
      isLocal: true,
      isSynced: true,
    },
    {
      id: 'snap-1',
      documentId: 'doc-1',
      name: 'Snapshot 1',
      description: 'First snapshot (older)',
      wordCount: 100,
      createdAt: '2024-01-01T00:00:00Z',
      isLocal: true,
      isSynced: false,
    },
  ];

  const mockDialogData: SnapshotsDialogData = {
    documentId: 'doc-1',
    currentWordCount: 150,
  };

  beforeEach(async () => {
    snapshotServiceMock = {
      listSnapshots: vi
        .fn()
        .mockResolvedValue({ snapshots: [...mockSnapshots], isComplete: true }),
      createSnapshot: vi.fn().mockResolvedValue(mockSnapshots[0]),
      restoreFromSnapshot: vi.fn().mockResolvedValue(true),
      canUndoRestore: vi.fn().mockReturnValue(true),
      deleteSnapshot: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<UnifiedSnapshotService>;

    dialogMock = {
      open: vi.fn().mockReturnValue({
        afterClosed: vi.fn().mockReturnValue(of(null)),
      }),
    } as unknown as MockedObject<MatDialog>;

    dialogRefMock = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<SnapshotsDialogComponent>>;

    snackBarMock = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), SnapshotsDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: UnifiedSnapshotService, useValue: snapshotServiceMock },
        { provide: MatDialog, useValue: dialogMock },
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: MAT_DIALOG_DATA, useValue: mockDialogData },
        { provide: MatSnackBar, useValue: snackBarMock },
      ],
    })
      .overrideProvider(MatDialog, { useValue: dialogMock })
      .compileComponents();

    fixture = TestBed.createComponent(SnapshotsDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should load snapshots on init', async () => {
    await fixture.whenStable();
    expect(snapshotServiceMock.listSnapshots).toHaveBeenCalledWith('doc-1');
    expect(component.snapshots()).toHaveLength(2);
  });

  it('should sort snapshots by date descending', async () => {
    snapshotServiceMock.listSnapshots.mockResolvedValue({
      snapshots: [...mockSnapshots].reverse(),
      isComplete: true,
    });
    await component.loadSnapshots();
    const snapshots = component.snapshots();
    expect(snapshots[0].id).toBe('snap-2'); // Newer first
    expect(snapshots[1].id).toBe('snap-1'); // Older second
  });

  it('should format date correctly', () => {
    const date = '2024-01-01T12:00:00Z';
    // In the machine's locale and time zone.
    expect(component.formatDate(date)).toBe(new Date(date).toLocaleString());
  });

  it('should format word count correctly', () => {
    expect(component.formatWordCount(1000)).toBe((1000).toLocaleString());
    expect(component.formatWordCount(null)).toBe('0');
    expect(component.formatWordCount(undefined)).toBe('0');
  });

  it('should close dialog when close is called', () => {
    component.close();
    expect(dialogRefMock.close).toHaveBeenCalled();
  });

  it('should show loading state', () => {
    component.loading.set(true);
    fixture.detectChanges();
    const compiled = fixture.nativeElement;
    expect(compiled.querySelector('.loading-container')).toBeTruthy();
  });

  it('should show error state', () => {
    component.loading.set(false);
    component.error.set('Test error');
    fixture.detectChanges();
    const compiled = fixture.nativeElement;
    expect(compiled.querySelector('.error-container')).toBeTruthy();
  });

  it('should show empty state when no snapshots', async () => {
    snapshotServiceMock.listSnapshots.mockResolvedValue({
      snapshots: [],
      isComplete: true,
    });
    await component.loadSnapshots();
    fixture.detectChanges();
    const compiled = fixture.nativeElement;
    expect(compiled.querySelector('.empty-state')).toBeTruthy();
    expect(compiled.querySelector('app-retry-notice')).toBeNull();
  });

  it("should say that the server's snapshots may be missing, and ask again", async () => {
    const window = fixture.nativeElement as HTMLElement;
    const load = async (snapshots: UnifiedSnapshot[], isComplete: boolean) => {
      snapshotServiceMock.listSnapshots.mockResolvedValue({
        snapshots,
        isComplete,
      });
      await component.loadSnapshots();
      fixture.detectChanges();
    };

    await load([], false);
    const notice = window.querySelector('app-retry-notice');
    expect(notice?.textContent).toContain('may be missing here');
    expect(window.querySelector('.empty-state')).toBeNull();

    snapshotServiceMock.listSnapshots.mockClear();
    notice?.querySelector('button')?.click();
    expect(snapshotServiceMock.listSnapshots).toHaveBeenCalledOnce();

    await load([mockSnapshots[0]], false);
    expect(window.querySelector('app-retry-notice')).not.toBeNull();
    expect(window.querySelectorAll('.snapshot-item')).toHaveLength(1);

    await load([mockSnapshots[0]], true);
    expect(window.querySelector('app-retry-notice')).toBeNull();
  });

  it('should delete snapshot and show success message', async () => {
    // Mock dialog to return true (user confirms)
    dialogMock.open.mockReturnValue({
      afterClosed: vi.fn().mockReturnValue(of(true)),
    } as unknown as MatDialogRef<unknown>);

    await component.deleteSnapshot(mockSnapshots[0]);

    expect(snapshotServiceMock.deleteSnapshot).toHaveBeenCalledWith('snap-2');
    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Snapshot deleted successfully',
      'OK',
      { duration: 3000 }
    );
  });

  it('should not delete snapshot if user cancels', async () => {
    // Mock dialog to return false (user cancels)
    dialogMock.open.mockReturnValue({
      afterClosed: vi.fn().mockReturnValue(of(false)),
    } as unknown as MatDialogRef<unknown>);

    await component.deleteSnapshot(mockSnapshots[0]);

    expect(snapshotServiceMock.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('should handle delete snapshot error', async () => {
    // Mock dialog to return true (user confirms)
    dialogMock.open.mockReturnValue({
      afterClosed: vi.fn().mockReturnValue(of(true)),
    } as unknown as MatDialogRef<unknown>);
    snapshotServiceMock.deleteSnapshot.mockRejectedValue(
      new Error('Delete failed')
    );

    await component.deleteSnapshot(mockSnapshots[0]);

    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Failed to delete snapshot',
      'OK',
      { duration: 3000 }
    );
    expect(component.loading()).toBe(false);
  });

  it('should handle load snapshots error', async () => {
    snapshotServiceMock.listSnapshots.mockRejectedValue(
      new Error('Load failed')
    );

    await component.loadSnapshots();

    expect(component.error()).toBe(
      'Failed to load snapshots. Please try again.'
    );
    expect(component.loading()).toBe(false);
  });

  it('should not ask for a new snapshot on open by default', () => {
    expect(dialogMock.open).not.toHaveBeenCalled();
  });

  it('should ask for a new snapshot straight away when opened to take one', () => {
    // The injected data is this same object.
    mockDialogData.startWithCreate = true;
    try {
      const created = TestBed.createComponent(SnapshotsDialogComponent);
      created.detectChanges();
      expect(dialogMock.open).toHaveBeenCalledTimes(1);
    } finally {
      delete mockDialogData.startWithCreate;
    }
  });

  it('should open create snapshot dialog and handle cancel', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(null),
    } as unknown as MatDialogRef<unknown>);

    await component.createSnapshot();

    expect(dialogMock.open).toHaveBeenCalled();
    expect(snapshotServiceMock.createSnapshot).not.toHaveBeenCalled();
  });

  it('should create snapshot when dialog returns result', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of({ name: 'New Snapshot', description: 'Test' }),
    } as unknown as MatDialogRef<unknown>);

    await component.createSnapshot();

    expect(snapshotServiceMock.createSnapshot).toHaveBeenCalledWith(
      'doc-1',
      'New Snapshot',
      'Test'
    );
    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Snapshot "Snapshot 2" created successfully',
      'OK',
      { duration: 3000 }
    );
  });

  it('should handle create snapshot error', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of({ name: 'New Snapshot', description: 'Test' }),
    } as unknown as MatDialogRef<unknown>);
    snapshotServiceMock.createSnapshot.mockRejectedValue(
      new Error('Create failed')
    );

    await component.createSnapshot();

    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Failed to create snapshot',
      'OK',
      { duration: 3000 }
    );
    expect(component.loading()).toBe(false);
  });

  it('should restore snapshot when confirmed', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    } as unknown as MatDialogRef<unknown>);

    await component.restoreSnapshot(mockSnapshots[0]);

    expect(snapshotServiceMock.restoreFromSnapshot).toHaveBeenCalledWith(
      'doc-1',
      'snap-2'
    );
    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Document restored to "Snapshot 2"',
      'OK',
      { duration: 3000 }
    );
    expect(dialogRefMock.close).toHaveBeenCalledWith(true);
  });

  it.each([true, false])(
    'says before a restore whether it can be undone: %s',
    async canUndo => {
      snapshotServiceMock.canUndoRestore.mockReturnValue(canUndo);

      await component.restoreSnapshot(mockSnapshots[0]);

      expect(snapshotServiceMock.canUndoRestore).toHaveBeenCalledWith('doc-1');
      expect(dialogMock.open).toHaveBeenCalledWith(
        RestoreSnapshotDialogComponent,
        expect.objectContaining({
          data: { snapshot: mockSnapshots[0], currentWordCount: 150, canUndo },
        })
      );
    }
  );

  it('should not restore snapshot when cancelled', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(false),
    } as unknown as MatDialogRef<unknown>);

    await component.restoreSnapshot(mockSnapshots[0]);

    expect(snapshotServiceMock.restoreFromSnapshot).not.toHaveBeenCalled();
  });

  it('should handle restore snapshot error', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    } as unknown as MatDialogRef<unknown>);
    snapshotServiceMock.restoreFromSnapshot.mockRejectedValue(
      new Error('Restore failed')
    );

    await component.restoreSnapshot(mockSnapshots[0]);

    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Failed to restore snapshot',
      'OK',
      { duration: 3000 }
    );
    expect(component.loading()).toBe(false);
  });

  it('should name the snapshot when asking to delete it', async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(false),
    } as unknown as MatDialogRef<unknown>);

    await component.deleteSnapshot(mockSnapshots[0]);

    const { data } = dialogMock.open.mock.calls[0][1] as {
      data: { title: string; message: string };
    };
    expect(data.title).toBe('Delete Snapshot');
    expect(data.message).toContain(`"${mockSnapshots[0].name}"`);
  });
});
