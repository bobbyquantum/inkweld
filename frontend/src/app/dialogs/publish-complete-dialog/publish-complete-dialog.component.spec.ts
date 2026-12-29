/**
 * Tests for Publish Complete Dialog Component
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { PublishFormat } from '../../models/publish-plan';
import {
  type PublishedFile,
  SharePermission,
} from '../../models/published-file';
import { SetupService } from '../../services/core/setup.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { PublishedFilesService } from '../../services/publish/published-files.service';
import {
  PublishCompleteDialogComponent,
  type PublishCompleteDialogData,
} from './publish-complete-dialog.component';

describe('PublishCompleteDialogComponent', () => {
  let component: PublishCompleteDialogComponent;
  let mockDialogRef: { close: Mock; disableClose?: boolean };
  let mockSnackBar: { open: Mock };
  let mockPublishedFilesService: {
    getShareUrl: Mock;
    updateSharePermission: Mock;
    lastUploadRefusedForQuota: ReturnType<typeof signal<boolean>>;
    lastUploadError: ReturnType<typeof signal<string | null>>;
    retryUpload: Mock;
    getFileBlob: Mock;
    isKept: Mock;
    isDeviceOnly: Mock;
  };
  let isOwner: ReturnType<typeof signal<boolean>>;
  let mockSetupService: { getMode: Mock };

  const mockFile: PublishedFile = {
    id: 'file-123',
    projectId: 'project-456',
    filename: 'My Novel.epub',
    format: PublishFormat.EPUB,
    mimeType: 'application/epub+zip',
    size: 1024 * 512, // 512 KB
    planName: 'Full Novel',
    sharePermission: SharePermission.Private,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    metadata: {
      title: 'My Novel',
      author: 'Test Author',
      itemCount: 10,
      wordCount: 50000,
    },
  };

  const mockDialogData: PublishCompleteDialogData = {
    file: mockFile,
    projectKey: 'testuser/my-novel',
    blob: new Blob(['test content'], { type: 'application/epub+zip' }),
  };

  function configure(data: PublishCompleteDialogData): void {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatSnackBar, useValue: mockSnackBar },
        { provide: PublishedFilesService, useValue: mockPublishedFilesService },
        { provide: SetupService, useValue: mockSetupService },
        { provide: ProjectStateService, useValue: { isOwner } },
      ],
    });
  }

  beforeEach(() => {
    mockDialogRef = { close: vi.fn() };
    mockSnackBar = { open: vi.fn() };
    mockPublishedFilesService = {
      getShareUrl: vi.fn().mockReturnValue('https://example.com/share/abc123'),
      updateSharePermission: vi.fn(),
      lastUploadRefusedForQuota: signal(false),
      lastUploadError: signal<string | null>(null),
      retryUpload: vi.fn(),
      getFileBlob: vi.fn().mockResolvedValue(null),
      isKept: vi.fn().mockReturnValue(true),
      isDeviceOnly: vi.fn().mockReturnValue(false),
    };
    isOwner = signal(true);
    mockSetupService = {
      getMode: vi.fn().mockReturnValue('server'),
    };

    configure(mockDialogData);

    component = TestBed.runInInjectionContext(
      () => new PublishCompleteDialogComponent()
    );
  });

  describe('sync capacity', () => {
    it('exposes the quota refusal from the last upload', () => {
      expect(component.quotaRefused()).toBe(false);
      mockPublishedFilesService.lastUploadRefusedForQuota.set(true);
      expect(component.quotaRefused()).toBe(true);
    });
  });

  describe('upload failure', () => {
    it('exposes the failure reason from the last upload', () => {
      expect(component.uploadError()).toBeNull();
      mockPublishedFilesService.lastUploadError.set('400 Bad Request');
      expect(component.uploadError()).toBe('400 Bad Request');
    });

    it('retries the upload and adopts the server record', async () => {
      const serverFile = { ...mockFile, shareToken: 'tok' };
      mockPublishedFilesService.retryUpload.mockResolvedValue(serverFile);

      await component.retryUpload();

      expect(mockPublishedFilesService.retryUpload).toHaveBeenCalledWith(
        'testuser/my-novel',
        mockFile,
        mockDialogData.blob
      );
      expect(component.file()).toBe(serverFile);
      expect(component.retrying()).toBe(false);
    });

    it('keeps the local file when the retry fails', async () => {
      mockPublishedFilesService.retryUpload.mockResolvedValue(null);

      await component.retryUpload();

      expect(component.file()).toBe(mockFile);
      expect(component.retrying()).toBe(false);
    });
  });

  describe('what the dialog shows', () => {
    const render = (data: Partial<PublishCompleteDialogData>) => {
      TestBed.resetTestingModule();
      configure({ ...mockDialogData, ...data });
      const fixture = TestBed.createComponent(PublishCompleteDialogComponent);
      fixture.detectChanges();
      return {
        root: fixture.nativeElement as HTMLElement,
        component: fixture.componentInstance,
        fixture,
      };
    };
    const find = (root: HTMLElement, id: string) =>
      root.querySelector(`[data-testid="${id}"]`);

    it('stays open until a file that the browser did not store is downloaded', async () => {
      mockPublishedFilesService.isKept.mockReturnValue(false);
      const { root, component: dialog } = render({});

      expect(
        find(root, 'publish-complete-dialog-title')?.textContent
      ).toContain('Download this file now');
      expect(find(root, 'publish-not-kept')?.textContent).toContain(
        "couldn't save a copy"
      );
      expect(find(root, 'publish-retry-upload')).toBeNull();
      expect(find(root, 'done-button')).toBeNull();
      expect(find(root, 'close-button')).toBeTruthy();
      expect(mockDialogRef.disableClose).toBe(true);

      await dialog.download();
      expect(mockDialogRef.disableClose).toBe(false);
    });

    it('uploads a file once more that neither side has stored', async () => {
      mockPublishedFilesService.isKept.mockImplementation(
        (_projectKey: string, file: PublishedFile) => file.id === 'on-server'
      );
      mockPublishedFilesService.isDeviceOnly.mockReturnValue(true);
      mockPublishedFilesService.lastUploadRefusedForQuota.set(true);
      mockPublishedFilesService.lastUploadError.set('403 No room left');
      mockPublishedFilesService.retryUpload.mockResolvedValue({
        ...mockFile,
        id: 'on-server',
      });
      const { root, component: dialog, fixture } = render({});

      expect(find(root, 'publish-not-kept')?.textContent).toContain(
        'to the server failed (403 No room left)'
      );
      expect(find(root, 'publish-quota-refused')).toBeNull();

      mockPublishedFilesService.isDeviceOnly.mockReturnValue(false);
      await dialog.retryUpload();
      fixture.detectChanges();
      expect(find(root, 'publish-not-kept')).toBeNull();
      expect(find(root, 'done-button')).toBeTruthy();
      expect(mockDialogRef.disableClose).toBe(false);
    });

    it('lists what was left out of the output', () => {
      const { root } = render({ warnings: ['“Glossary” has no text'] });
      expect(find(root, 'publish-warnings')?.textContent).toContain(
        '“Glossary” has no text'
      );
    });

    it('tells a collaborator the file stays on this device', () => {
      isOwner.set(false);
      mockPublishedFilesService.isDeviceOnly.mockReturnValue(true);
      const { root } = render({});
      expect(find(root, 'publish-owner-only')).toBeTruthy();
      expect(find(root, 'publish-retry-upload')).toBeNull();
      expect(root.querySelector('mat-select')).toBeNull();
    });

    it('offers sharing settings to the owner only', () => {
      const shared = { ...mockFile, sharePermission: SharePermission.Link };
      expect(
        render({ file: shared }).root.querySelector('mat-select')
      ).toBeTruthy();

      isOwner.set(false);
      const { root } = render({ file: shared });
      expect(root.querySelector('mat-select')).toBeNull();
      expect(root.querySelector('#publish-share-url-input')).toBeTruthy();
      expect(find(root, 'copy-link-button')).toBeTruthy();
      expect(render({}).root.querySelector('.sharing-section')).toBeNull();
    });

    it('says so when a file can no longer be read', async () => {
      mockPublishedFilesService.getFileBlob.mockRejectedValue(
        new Error('offline')
      );
      const { component: dialog } = render({ existing: true, blob: undefined });

      const open = vi.spyOn(dialog['snackBar'], 'open').mockReturnValue(null!);

      await dialog.download();
      expect(open.mock.lastCall?.[0]).toBe('Download failed');

      mockPublishedFilesService.lastUploadError.set('400 for another file');
      await dialog.retryUpload();
      expect(open.mock.lastCall?.[0]).toContain('no longer on this device');
      expect(mockPublishedFilesService.retryUpload).not.toHaveBeenCalled();
      expect(dialog.uploadError()).toBeNull();
      expect(dialog.retrying()).toBe(false);
    });

    it('does not blame an earlier version for the last failed upload', () => {
      mockPublishedFilesService.lastUploadError.set('400 Bad Request');
      mockPublishedFilesService.isDeviceOnly.mockReturnValue(true);
      const { root } = render({ existing: true });
      const notice = find(root, 'publish-upload-failed');
      expect(notice?.textContent).not.toContain('400');
      expect(notice).toBeTruthy();
    });

    it('reads an earlier version from storage to download it', async () => {
      const { component: dialog } = render({
        existing: true,
        blob: undefined,
      });
      await dialog.download();
      expect(mockPublishedFilesService.getFileBlob).toHaveBeenCalledWith(
        'testuser/my-novel',
        'file-123'
      );
    });

    it('keeps a way to finish once the file is shared', () => {
      const { root } = render({
        file: { ...mockFile, sharePermission: SharePermission.Link },
      });
      expect(find(root, 'close-button')).toBeTruthy();
      expect(find(root, 'copy-link-button')).toBeTruthy();
    });
  });

  describe('Component Initialization', () => {
    it('should set isOnline to true when in server mode', () => {
      expect(component.isOnline).toBe(true);
    });

    it('should set isOnline to false when in offline mode', () => {
      mockSetupService.getMode.mockReturnValue('local');
      component = TestBed.runInInjectionContext(
        () => new PublishCompleteDialogComponent()
      );
      expect(component.isOnline).toBe(false);
    });
  });

  describe('File Info Display', () => {
    it('should format file size in KB', () => {
      expect(component.fileSizeFormatted).toBe('512.0 KB');
    });

    it('should format file size in bytes for small files', () => {
      component.file.set({ ...mockFile, size: 500 });
      expect(component.fileSizeFormatted).toBe('500 B');
    });

    it('should format file size in MB for large files', () => {
      component.file.set({ ...mockFile, size: 1024 * 1024 * 2.5 });
      expect(component.fileSizeFormatted).toBe('2.50 MB');
    });
  });

  describe('Sharing', () => {
    it('should return false for canShare when private', () => {
      expect(component.canShare).toBe(false);
    });

    it('should return true for canShare when Link permission', () => {
      component.sharePermission.set(SharePermission.Link);
      expect(component.canShare).toBe(true);
    });

    it('should return true for canShare when Public permission', () => {
      component.sharePermission.set(SharePermission.Public);
      expect(component.canShare).toBe(true);
    });

    it('should get share URL from service', () => {
      expect(component.shareUrl).toBe('https://example.com/share/abc123');
      expect(mockPublishedFilesService.getShareUrl).toHaveBeenCalledWith(
        mockFile
      );
    });
  });

  describe('Download', () => {
    it('should trigger file download', async () => {
      // Mock document methods
      const createElementSpy = vi.spyOn(document, 'createElement');
      const appendChildSpy = vi
        .spyOn(document.body, 'appendChild')
        .mockImplementation(() => document.body);
      const revokeObjectURLSpy = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {});
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');

      const removeSpy = vi.fn();
      const mockAnchor = {
        href: '',
        download: '',
        click: vi.fn(),
        remove: removeSpy,
      } as unknown as HTMLAnchorElement;
      createElementSpy.mockReturnValue(mockAnchor);

      await component.download();

      expect(mockAnchor.href).toBe('blob:test');
      expect(mockAnchor.download).toBe('My Novel.epub');
      expect(mockAnchor.click).toHaveBeenCalled();
      expect(appendChildSpy).toHaveBeenCalled();
      expect(removeSpy).toHaveBeenCalled();
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:test');
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'File downloaded',
        'Dismiss',
        { duration: 2000 }
      );

      // Cleanup
      createElementSpy.mockRestore();
      appendChildSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    });
  });

  describe('Copy Share Link', () => {
    it('should copy link to clipboard when sharing enabled', async () => {
      component.sharePermission.set(SharePermission.Link);

      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextSpy } });

      await component.copyShareLink();

      expect(writeTextSpy).toHaveBeenCalledWith(
        'https://example.com/share/abc123'
      );
      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Link copied to clipboard',
        'Dismiss',
        {
          duration: 2000,
        }
      );
    });

    it('should show error when no share URL', async () => {
      mockPublishedFilesService.getShareUrl.mockReturnValue(null);

      await component.copyShareLink();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Enable sharing first',
        'Dismiss',
        { duration: 2000 }
      );
    });

    it('should show error when clipboard copy fails', async () => {
      component.sharePermission.set(SharePermission.Link);

      const writeTextSpy = vi.fn().mockRejectedValue(new Error('Copy failed'));
      Object.assign(navigator, { clipboard: { writeText: writeTextSpy } });

      await component.copyShareLink();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Failed to copy link',
        'Dismiss',
        { duration: 2000 }
      );
    });
  });

  describe('Permission Change', () => {
    it('should update share permission on selection change', async () => {
      const updatedFile = {
        ...mockFile,
        sharePermission: SharePermission.Link,
      };
      mockPublishedFilesService.updateSharePermission.mockResolvedValue(
        updatedFile
      );

      await component.onPermissionChange(SharePermission.Link);

      expect(component.sharePermission()).toBe(SharePermission.Link);
      expect(
        mockPublishedFilesService.updateSharePermission
      ).toHaveBeenCalledWith(
        'testuser/my-novel',
        'file-123',
        SharePermission.Link
      );
      expect(component.file()).toEqual(updatedFile);
    });

    it('should show error when permission update fails', async () => {
      mockPublishedFilesService.updateSharePermission.mockRejectedValue(
        new Error('Update failed')
      );
      const before = component.sharePermission();

      await component.onPermissionChange(SharePermission.Link);

      // The server kept the old setting, so the dialog must show it again
      expect(component.sharePermission()).toBe(before);
      expect(component.canShare).toBe(false);

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        'Failed to update sharing',
        'Dismiss',
        {
          duration: 3000,
        }
      );
    });

    it('should set updating state during permission change', async () => {
      let updateResolved = false;
      mockPublishedFilesService.updateSharePermission.mockImplementation(() => {
        expect(component.updating()).toBe(true);
        updateResolved = true;
        return Promise.resolve(mockFile);
      });

      await component.onPermissionChange(SharePermission.Link);

      expect(updateResolved).toBe(true);
      expect(component.updating()).toBe(false);
    });

    it('should ignore Collaborators permission (not implemented)', async () => {
      await component.onPermissionChange(SharePermission.Collaborators);

      expect(
        mockPublishedFilesService.updateSharePermission
      ).not.toHaveBeenCalled();
    });

    it('should not update file if updateSharePermission returns null', async () => {
      mockPublishedFilesService.updateSharePermission.mockResolvedValue(null);
      const originalFile = component.file();

      await component.onPermissionChange(SharePermission.Link);

      expect(component.file()).toEqual(originalFile);
    });
  });

  describe('Dialog Actions', () => {
    it('should close dialog with close action', () => {
      component.close();

      expect(mockDialogRef.close).toHaveBeenCalledWith({
        action: 'close',
        file: mockFile,
      });
    });
  });

  describe('Share Options', () => {
    it('should have Collaborators option disabled', () => {
      const collaboratorsOption = component.shareOptions.find(
        o => o.value === SharePermission.Collaborators
      );
      expect(collaboratorsOption?.disabled).toBe(true);
    });
  });
});
