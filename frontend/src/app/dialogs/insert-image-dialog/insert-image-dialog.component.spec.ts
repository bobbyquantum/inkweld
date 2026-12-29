import { ElementRef, provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type LoadedImage } from 'ngx-image-cropper';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { photoFile } from '../../../testing/photo';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { SystemConfigService } from '../../services/core/system-config.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import {
  InsertImageDialogComponent,
  type InsertImageDialogData,
  type InsertImageDialogResult,
} from './insert-image-dialog.component';

describe('InsertImageDialogComponent', () => {
  let component: InsertImageDialogComponent;
  let fixture: ComponentFixture<InsertImageDialogComponent>;
  let dialogRefMock: { close: Mock };
  let snackBarMock: { open: Mock };
  let dialogGatewayMock: {
    openMediaSelectorDialog: Mock;
    openImageGenerationDialog: Mock;
  };
  let systemConfigMock: { getAiImageGenerationStatus: Mock };
  let projectStateMock: { getSyncState: Mock };

  const mockDialogData: InsertImageDialogData = {
    username: 'testuser',
    slug: 'test-project',
    description: 'Test description',
  };

  beforeEach(async () => {
    dialogRefMock = { close: vi.fn() };
    snackBarMock = { open: vi.fn() };
    dialogGatewayMock = {
      openMediaSelectorDialog: vi.fn(),
      openImageGenerationDialog: vi.fn(),
    };
    systemConfigMock = {
      getAiImageGenerationStatus: vi.fn().mockReturnValue({ available: true }),
    };
    projectStateMock = {
      getSyncState: vi.fn().mockReturnValue('synced'),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), InsertImageDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: MAT_DIALOG_DATA, useValue: mockDialogData },
        { provide: MatSnackBar, useValue: snackBarMock },
        { provide: DialogGatewayService, useValue: dialogGatewayMock },
        { provide: SystemConfigService, useValue: systemConfigMock },
        { provide: ProjectStateService, useValue: projectStateMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InsertImageDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('initialization', () => {
    it('should initialize with dialog data', () => {
      expect(component.username).toBe('testuser');
      expect(component.slug).toBe('test-project');
      expect(component.description).toBe('Test description');
    });

    it('should initialize with empty description if not provided', async () => {
      const dataWithoutDescription: InsertImageDialogData = {
        username: 'testuser',
        slug: 'test-project',
      };

      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), InsertImageDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: dialogRefMock },
          { provide: MAT_DIALOG_DATA, useValue: dataWithoutDescription },
          { provide: MatSnackBar, useValue: snackBarMock },
          { provide: DialogGatewayService, useValue: dialogGatewayMock },
          { provide: SystemConfigService, useValue: systemConfigMock },
          { provide: ProjectStateService, useValue: projectStateMock },
        ],
      }).compileComponents();

      const newFixture = TestBed.createComponent(InsertImageDialogComponent);
      const newComponent = newFixture.componentInstance;
      newFixture.detectChanges();

      expect(newComponent.description).toBe('');
    });
  });

  describe('the image that is inserted', () => {
    /** How wide the cropper shows every image, in pixels of the screen. */
    const SHOWN_WIDTH = 400;
    const context = { drawImage: vi.fn() };
    const picture = document.createElement('img');
    let drawn: { width: number; height: number; type: string }[];

    beforeEach(() => {
      drawn = [];
      context.drawImage.mockReset();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        context as never
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        function (this: HTMLCanvasElement, done, type = '') {
          drawn.push({ width: this.width, height: this.height, type });
          done(new Blob(['drawn'], { type }));
        }
      );
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** What the cropper reports once the browser has read the image. */
    const load = (width: number, height: number) =>
      component.onImageLoaded({
        transformed: { image: picture, size: { width, height } },
      } as LoadedImage);

    const pick = (file: File) =>
      component.onFileSelected({
        target: { files: [file] },
      } as unknown as Event);

    const upload = (file: File, width: number, height: number) => {
      pick(file);
      load(width, height);
    };

    const pickFromLibrary = async (
      mediaId: string,
      width: number,
      height: number
    ) => {
      const blob = new Blob(['photo'], { type: 'image/jpeg' });
      dialogGatewayMock.openMediaSelectorDialog.mockResolvedValue({
        blob,
        selected: { mediaId, filename: 'map.jpg' },
      });
      await component.openMediaLibrary();
      load(width, height);
    };

    /** Pull the frame to a place on the screen. */
    const select = (x1: number, y1: number, x2: number, y2: number) => {
      const shown = document.createElement('div');
      shown.style.width = `${SHOWN_WIDTH}px`;
      document.body.append(shown);
      component.onFrameChange(
        { x1, y1, x2, y2 },
        { sourceImage: new ElementRef(shown) }
      );
      shown.remove();
    };

    const inserted = async (): Promise<InsertImageDialogResult> => {
      await component.applyCroppedImage();
      expect(dialogRefMock.close).toHaveBeenCalledOnce();
      return dialogRefMock.close.mock.calls[0][0];
    };

    const map = new File(['map'], 'Harbour map.png', { type: 'image/png' });

    it('is the file itself when nothing is cut off', async () => {
      upload(map, 2048, 1536);

      expect(await inserted()).toEqual({
        mediaId: expect.stringMatching(/^img-/),
        imageBlob: map,
        filename: 'Harbour map.png',
      });
      expect(drawn).toEqual([]);
    });

    it('is a photo itself, however the phone was held', async () => {
      const photo = photoFile('IMG_1.JPG', { orientation: 6 });
      upload(photo, 60, 80);

      expect((await inserted()).imageBlob).toBe(photo);
      expect(drawn).toEqual([]);
    });

    it('has the pixels of the original where the frame is', async () => {
      upload(map, 2000, 1500);
      select(100, 50, 300, 250);

      const { imageBlob, filename } = await inserted();
      expect(await imageBlob.text()).toBe('drawn');
      expect(filename).toBe('Harbour map.png');
      expect(drawn).toEqual([{ width: 1000, height: 1000, type: 'image/png' }]);
      expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(
        picture,
        ...[500, 250, 1000, 1000],
        ...[0, 0, 1000, 1000]
      );
    });

    it('is the file itself after the frame was pulled back', async () => {
      upload(map, 2000, 1501);
      select(100, 50, 300, 250);
      // The cropper rounds the height at which it shows the image
      select(0, 0, 400, 300.1);

      expect((await inserted()).imageBlob).toBe(map);
    });

    it('never reaches over the edge of the original', async () => {
      upload(map, 2000, 1500);
      select(-0.4, 150, 400.4, 300.4);
      await inserted();

      expect(context.drawImage.mock.calls[0].slice(1, 5)).toEqual([
        0, 750, 2000, 750,
      ]);
    });

    it('is as wide as a page needs it', async () => {
      upload(map, 4000, 3000);
      expect(component.savedSize()).toEqual({ width: 2048, height: 1536 });
      await inserted();

      expect(drawn).toEqual([{ width: 2048, height: 1536, type: 'image/png' }]);
      expect(context.drawImage.mock.calls[0].slice(1, 5)).toEqual([
        0, 0, 4000, 3000,
      ]);
    });

    it('stays readable when it is long', async () => {
      upload(map, 1000, 12000);

      expect(component.isLarge()).toBe(false);
      expect((await inserted()).imageBlob).toBe(map);
    });

    it('is made smaller also when only its height gives it away', async () => {
      const dialogData = TestBed.inject<InsertImageDialogData>(MAT_DIALOG_DATA);
      dialogData.maxSize = { width: 4096, height: 4096 };
      component = TestBed.createComponent(
        InsertImageDialogComponent
      ).componentInstance;
      delete dialogData.maxSize;
      upload(map, 100, 4100);

      expect(component.isLarge()).toBe(true);
      await inserted();
      expect(drawn).toEqual([{ width: 100, height: 4096, type: 'image/png' }]);
    });

    it('keeps the full size on request', async () => {
      upload(map, 4000, 3000);
      component.keepFullSize.set(true);

      expect(component.savedSize()).toEqual({ width: 4000, height: 3000 });
      expect((await inserted()).imageBlob).toBe(map);
    });

    it('keeps the full size of a part on request', async () => {
      upload(map, 8000, 6000);
      select(0, 0, 200, 300);
      component.keepFullSize.set(true);
      await inserted();

      expect(drawn).toEqual([{ width: 4000, height: 6000, type: 'image/png' }]);
    });

    it('is an uncropped library image itself rather than a copy', async () => {
      await pickFromLibrary('upload-1', 4000, 3000);
      expect(component.savedSize()).toEqual({ width: 4000, height: 3000 });

      expect(await inserted()).toEqual({
        mediaId: 'upload-1',
        imageBlob: component.pickedFile(),
        filename: 'map.jpg',
        reused: true,
      });
      expect(drawn).toEqual([]);
    });

    it('is a new image after a library image was cropped', async () => {
      await pickFromLibrary('upload-1', 2000, 1500);
      select(0, 0, 200, 300);

      const result = await inserted();
      expect(result.mediaId).toMatch(/^img-/);
      expect(result.reused).toBeUndefined();
      expect(drawn).toEqual([
        { width: 1000, height: 1500, type: 'image/jpeg' },
      ]);
    });

    it('is a copy of a cover, whose file goes when the cover is removed', async () => {
      await pickFromLibrary('cover-1798146768432', 80, 60);

      const result = await inserted();
      expect(result.mediaId).toMatch(/^img-/);
      expect(result.reused).toBeUndefined();
    });

    it('is the generated image that the library holds already', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue({
        saved: true,
        imageData: `data:image/webp;base64,${btoa('generated')}`,
        mediaId: 'generated-1',
      });
      await component.openGenerateDialog();
      load(1536, 1024);

      const result = await inserted();
      expect(result).toMatchObject({ mediaId: 'generated-1', reused: true });
      expect(result.imageBlob.type).toBe('image/webp');
      expect(await result.imageBlob.text()).toBe('generated');
    });

    it('is stored when the generator could not store it', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue({
        saved: true,
        imageData: `data:image/png;base64,${btoa('generated')}`,
      });
      await component.openGenerateDialog();
      load(1536, 1024);

      const result = await inserted();
      expect(result.mediaId).toMatch(/^img-/);
      expect(result.reused).toBeUndefined();
    });

    it('is named after its format', async () => {
      // Safari can't write WebP and makes a PNG
      vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(done =>
        done(new Blob(['drawn'], { type: 'image/png' }))
      );
      upload(new File(['x'], 'v1.2 map.jpg', { type: 'image/jpeg' }), 80, 60);
      select(0, 0, 200, 300);

      expect((await inserted()).filename).toBe('v1.2 map.png');
    });

    it('stays in the window when the browser has no room for it', async () => {
      const toBlob = vi.mocked(HTMLCanvasElement.prototype.toBlob);
      toBlob.mockImplementationOnce(done => done(null));
      upload(map, 4000, 3000);
      await component.applyCroppedImage();

      expect(dialogRefMock.close).not.toHaveBeenCalled();
      expect(snackBarMock.open).toHaveBeenCalledWith(
        expect.stringContaining('Select a smaller part'),
        'Close',
        { duration: 5000 }
      );
      expect(component.showCropper()).toBe(true);

      expect(await inserted()).toMatchObject({ filename: 'Harbour map.png' });
    });

    describe('in the window', () => {
      const byTestId = (id: string) =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
          `[data-testid="${id}"]`
        );
      const button = (id: string) => byTestId(id) as HTMLButtonElement;
      const fullSize = () =>
        byTestId('insert-image-full-size')?.querySelector('input');
      const size = () => byTestId('insert-image-size')?.textContent.trim();

      beforeEach(() => {
        // The browser of the tests loads no images: the tests say when
        URL.createObjectURL ??= () => '';
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:map');
      });

      it('says how large it is going to be', () => {
        pick(map);
        fixture.detectChanges();
        expect(size()).toBeUndefined();
        expect(button('insert-image-apply').disabled).toBe(true);

        load(4000, 3000);
        fixture.detectChanges();
        expect(size()).toBe('Size: 2048 × 1536 pixels');
        expect(button('insert-image-apply').disabled).toBe(false);

        select(0, 0, 100, 300);
        fixture.detectChanges();
        expect(size()).toBe('Size: 1000 × 3000 pixels');
      });

      it('says nothing about the next image before that one has loaded', () => {
        upload(map, 4000, 3000);
        component.cancelCropping();
        pick(map);
        fixture.detectChanges();

        expect(size()).toBeUndefined();
        expect(button('insert-image-apply').disabled).toBe(true);
      });

      it('offers the full size of a large image', () => {
        upload(map, 4000, 3000);
        fixture.detectChanges();
        expect(fullSize()?.checked).toBe(false);

        fullSize()?.click();
        fixture.detectChanges();
        expect(size()).toBe('Size: 4000 × 3000 pixels');
      });

      it('offers nothing for an image that keeps its size anyway', () => {
        upload(map, 2048, 1536);
        fixture.detectChanges();

        expect(fullSize()).toBeUndefined();
      });

      it('shows that a library image keeps its size until it is cropped', async () => {
        await pickFromLibrary('upload-1', 4000, 3000);
        fixture.detectChanges();
        expect(fullSize()).toMatchObject({ checked: true, disabled: true });

        select(0, 0, 300, 300);
        fixture.detectChanges();
        expect(fullSize()).toMatchObject({ checked: false, disabled: false });
        expect(size()).toBe('Size: 2048 × 2048 pixels');
      });

      it('makes it once, however often Insert is clicked', async () => {
        let finish: BlobCallback = () => {};
        vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(
          done => {
            finish = done;
          }
        );
        upload(map, 4000, 3000);
        fixture.detectChanges();
        const first = component.applyCroppedImage();
        const second = component.applyCroppedImage();
        fixture.detectChanges();
        expect(button('insert-image-apply').disabled).toBe(true);
        expect(button('insert-image-back').disabled).toBe(true);

        await vi.waitFor(() =>
          expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledOnce()
        );
        finish(new Blob(['drawn'], { type: 'image/png' }));
        await Promise.all([first, second]);
        expect(dialogRefMock.close).toHaveBeenCalledOnce();
      });
    });
  });

  it('cannot insert anything before an image is there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await component.applyCroppedImage();

    expect(dialogRefMock.close).not.toHaveBeenCalled();
  });

  describe('openGenerateDialog', () => {
    it('should do nothing when dialog is cancelled', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue(undefined);

      await component.openGenerateDialog();

      expect(component.showCropper()).toBe(false);
    });

    it('should do nothing when result is not saved', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue({
        saved: false,
      });

      await component.openGenerateDialog();

      expect(component.showCropper()).toBe(false);
    });
  });
});
