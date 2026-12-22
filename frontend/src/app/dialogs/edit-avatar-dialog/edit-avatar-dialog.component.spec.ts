import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import { type ImageCroppedEvent } from 'ngx-image-cropper';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { EditAvatarDialogComponent } from './edit-avatar-dialog.component';

describe('EditAvatarDialogComponent', () => {
  let component: EditAvatarDialogComponent;
  let fixture: ComponentFixture<EditAvatarDialogComponent>;
  let userServiceMock: {
    uploadAvatar: ReturnType<typeof vi.fn>;
    setCurrentUser: ReturnType<typeof vi.fn>;
  };
  let dialogRefMock: { close: ReturnType<typeof vi.fn> };
  let setupServiceMock: { getMode: ReturnType<typeof vi.fn> };
  let localStorageMock: { saveUserAvatar: ReturnType<typeof vi.fn> };
  let unifiedUserServiceMock: {
    currentUser: ReturnType<typeof vi.fn>;
    updateUser: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    userServiceMock = {
      uploadAvatar: vi.fn(),
      setCurrentUser: vi.fn().mockResolvedValue(undefined),
    };
    dialogRefMock = { close: vi.fn() };
    setupServiceMock = { getMode: vi.fn().mockReturnValue('server') };
    localStorageMock = {
      saveUserAvatar: vi.fn().mockResolvedValue(undefined),
    };
    unifiedUserServiceMock = {
      currentUser: vi
        .fn()
        .mockReturnValue({ username: 'testuser', hasAvatar: false }),
      updateUser: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), EditAvatarDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: UserService, useValue: userServiceMock },
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: SetupService, useValue: setupServiceMock },
        { provide: LocalStorageService, useValue: localStorageMock },
        { provide: UnifiedUserService, useValue: unifiedUserServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EditAvatarDialogComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('fileChangeEvent should set imageChangedEvent and fileName', () => {
    const file = new File([''], 'test.png', { type: 'image/png' });
    const input = document.createElement('input');
    input.type = 'file';
    Object.defineProperty(input, 'files', { value: [file] });
    const event = { target: input } as unknown as Event;
    component.fileChangeEvent(event);
    expect(component.imageChangedEvent()).toBe(event);
    expect(component.fileName()).toBe('test.png');
  });

  it('resetState should clear state', () => {
    component.imageChangedEvent.set({} as Event);
    component.croppedImage.set('url');
    component.croppedBlob.set(new Blob());
    component.hasImageLoaded.set(true);
    component.isCropperReady.set(true);
    component.hasLoadFailed.set(true);
    component.resetState();
    expect(component.imageChangedEvent()).toBeNull();
    expect(component.croppedImage()).toBeNull();
    expect(component.croppedBlob()).toBeNull();
    expect(component.hasImageLoaded()).toBeFalsy();
    expect(component.isCropperReady()).toBeFalsy();
    expect(component.hasLoadFailed()).toBeFalsy();
  });

  it('imageCropped should set croppedImage and croppedBlob', () => {
    const blob = new Blob([''], { type: 'image/png' });
    const event = { objectUrl: 'url', blob } as unknown as ImageCroppedEvent;
    component.imageCropped(event);
    expect(component.croppedBlob()).toBe(blob);
    // sanitized URL has based string
    const sanitized = component.croppedImage() as {
      changingThisBreaksApplicationSecurity: string;
    };
    expect(sanitized.changingThisBreaksApplicationSecurity).toContain('url');
  });

  it('onImageLoaded should set hasImageLoaded', () => {
    component.onImageLoaded();
    expect(component.hasImageLoaded()).toBeTruthy();
  });

  it('onCropperReady should set isCropperReady', () => {
    component.onCropperReady();
    expect(component.isCropperReady()).toBeTruthy();
  });

  it('onLoadImageFailed should set hasLoadFailed to true and say so', () => {
    component.onLoadImageFailed();
    expect(component.hasLoadFailed()).toBeTruthy();
    expect(component.errorKey()).toBe('dialogs.baseImage.loadFailed');
  });

  describe('submit', () => {
    it('should return early when no blob or fileName', async () => {
      await component.submit();
      expect(userServiceMock.uploadAvatar).not.toHaveBeenCalled();
    });

    it('should upload avatar and close dialog on success in server mode', async () => {
      const blob = new Blob([''], { type: 'image/png' });
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      setupServiceMock.getMode.mockReturnValue('server');
      userServiceMock.uploadAvatar.mockReturnValue(of(null));

      await component.submit();

      expect(userServiceMock.uploadAvatar).toHaveBeenCalledWith(
        expect.any(File)
      );
      expect(localStorageMock.saveUserAvatar).toHaveBeenCalledWith(
        'testuser',
        blob
      );
      expect(dialogRefMock.close).toHaveBeenCalledWith(true);
    });

    it('should save to offline storage only in offline mode', async () => {
      const blob = new Blob([''], { type: 'image/png' });
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      setupServiceMock.getMode.mockReturnValue('local');

      await component.submit();

      expect(userServiceMock.uploadAvatar).not.toHaveBeenCalled();
      expect(localStorageMock.saveUserAvatar).toHaveBeenCalledWith(
        'testuser',
        blob
      );
      // The local user gets the avatar; the server user is left alone.
      expect(unifiedUserServiceMock.updateUser).toHaveBeenCalledWith({
        hasAvatar: true,
      });
      expect(userServiceMock.setCurrentUser).not.toHaveBeenCalled();
      expect(dialogRefMock.close).toHaveBeenCalledWith(true);
    });

    it('should show an error and not close dialog on error', async () => {
      const blob = new Blob([''], { type: 'image/png' });
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      setupServiceMock.getMode.mockReturnValue('server');
      userServiceMock.uploadAvatar.mockReturnValue(
        throwError(() => new Error('err'))
      );

      await component.submit();

      expect(component.errorKey()).toBe('settings.avatarDialog.uploadFailed');
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="edit-avatar-error"]')
          .textContent
      ).toContain('Failed to upload the avatar.');
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });

    it('should show an error when no user is logged in', async () => {
      const blob = new Blob([''], { type: 'image/png' });
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      setupServiceMock.getMode.mockReturnValue('server');
      unifiedUserServiceMock.currentUser.mockReturnValue(null);

      await component.submit();

      expect(component.errorKey()).toBe('settings.avatarDialog.uploadFailed');
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="edit-avatar-error"]')
          .textContent
      ).toContain('Failed to upload the avatar.');
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });
});
