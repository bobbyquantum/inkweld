import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { ProfilePictureService } from '@services/user/profile-picture.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { type ImageCroppedEvent } from 'ngx-image-cropper';
import { vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { EditAvatarDialogComponent } from './edit-avatar-dialog.component';

describe('EditAvatarDialogComponent', () => {
  let component: EditAvatarDialogComponent;
  let fixture: ComponentFixture<EditAvatarDialogComponent>;
  const address = signal<string | null | undefined>(null);
  const addressOf = vi.fn<ProfilePictureService['addressOf']>();
  const look = vi.fn<ProfilePictureService['look']>();
  const change = vi.fn<ProfilePictureService['change']>();
  let dialogRefMock: { close: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.resetAllMocks();
    address.set(null);
    addressOf.mockReturnValue(address);
    look.mockResolvedValue();
    change.mockResolvedValue();
    dialogRefMock = { close: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), EditAvatarDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ProfilePictureService,
          useValue: { addressOf, look, change },
        },
        { provide: MatDialogRef, useValue: dialogRefMock },
        {
          provide: UnifiedUserService,
          useValue: { currentUser: signal({ username: 'testuser' }) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EditAvatarDialogComponent);
    component = fixture.componentInstance;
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

  /** What the window says went wrong. */
  const error = () =>
    (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="edit-avatar-error"]'
    )?.textContent;

  describe('submit', () => {
    const blob = new Blob(['x'], { type: 'image/png' });

    it('should return early when no blob or fileName', async () => {
      await component.submit();
      expect(change).not.toHaveBeenCalled();
    });

    it('should save the cropped picture and close', async () => {
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      await component.submit();

      const [file] = change.mock.calls[0];
      expect(file?.name).toBe('test.png');
      expect(file?.type).toBe('image/png');
      expect(file?.size).toBe(1);
      expect(dialogRefMock.close).toHaveBeenCalledWith(true);
    });

    it('should show an error and not close dialog on error', async () => {
      component.croppedBlob.set(blob);
      component.fileName.set('test.png');
      change.mockRejectedValue(new Error('err'));
      await component.submit();

      expect(component.errorKey()).toBe('settings.avatarDialog.uploadFailed');
      fixture.detectChanges();
      expect(error()).toContain('Failed to upload the avatar.');
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    const button = () =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        '[data-testid="edit-avatar-remove"]'
      );
    /** "Cancel" and "Save" */
    const actions = () =>
      Array.from(
        (
          fixture.nativeElement as HTMLElement
        ).querySelectorAll<HTMLButtonElement>('[mat-dialog-actions] button')
      );

    it('is only offered to somebody who has a picture', () => {
      fixture.detectChanges();
      expect(look).toHaveBeenCalledWith('testuser');
      expect(addressOf).toHaveBeenCalledWith('testuser');
      expect(button()).toBeNull();

      address.set('blob:me');
      fixture.detectChanges();
      expect(button()?.textContent).toContain('Remove Image');
    });

    it('removes the picture and closes', async () => {
      let finish = (): void => {};
      change.mockReturnValue(
        new Promise(resolve => {
          finish = () => resolve();
        })
      );
      address.set('blob:me');
      component.croppedBlob.set(new Blob(['x'], { type: 'image/png' }));
      fixture.detectChanges();
      button()!.click();
      fixture.detectChanges();
      expect(change).toHaveBeenCalledWith(null);
      expect(button()?.disabled).toBe(true);
      expect(button()?.textContent).toContain('Removing...');
      expect(actions().map(action => action.disabled)).toEqual([true, true]);
      expect(dialogRefMock.close).not.toHaveBeenCalled();

      finish();
      await vi.waitFor(() =>
        expect(dialogRefMock.close).toHaveBeenCalledWith(true)
      );
    });

    it('says when that failed', async () => {
      address.set('blob:me');
      change.mockRejectedValue(new Error('err'));
      await component.remove();
      fixture.detectChanges();

      expect(error()).toContain('Failed to remove the avatar.');
      expect(button()?.disabled).toBe(false);
      expect(dialogRefMock.close).not.toHaveBeenCalled();

      // Gone as soon as it is tried again
      change.mockReturnValue(new Promise(() => {}));
      button()!.click();
      fixture.detectChanges();
      expect(error()).toBeUndefined();
    });
  });
});
