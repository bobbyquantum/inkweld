import { TestBed } from '@angular/core/testing';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { IdentityImageService } from '@services/worldbuilding/identity-image.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { FakeProjectState } from '../../../testing/visual-novel-testing';
import {
  NovelPicturesService,
  shrinkPicture,
  toDataUri,
} from './novel-pictures.service';
import { StoryEditorService } from './story-editor.service';

describe('NovelPicturesService', () => {
  let project: FakeProjectState;
  let story: MockProxy<StoryEditorService>;
  let dialogs: MockProxy<DialogGatewayService>;
  let localStorage: MockProxy<LocalStorageService>;
  let identityImages: MockProxy<IdentityImageService>;
  let logger: MockProxy<LoggerService>;
  let service: NovelPicturesService;

  const picture = (text: string, type = 'image/png') =>
    new Blob([text], { type });

  beforeEach(() => {
    project = new FakeProjectState();
    story = mock<StoryEditorService>();
    story.imageUrl.mockImplementation(reference =>
      Promise.resolve(`blob:${reference}`)
    );
    dialogs = mock<DialogGatewayService>();
    localStorage = mock<LocalStorageService>();
    identityImages = mock<IdentityImageService>();
    logger = mock<LoggerService>();
    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectStateService, useValue: project },
        { provide: StoryEditorService, useValue: story },
        { provide: DialogGatewayService, useValue: dialogs },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: IdentityImageService, useValue: identityImages },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(NovelPicturesService);
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('choosing', () => {
    const selected = { mediaId: 'sky', filename: 'sky.png' };

    it('gives the reference of the picture as the server names it', async () => {
      dialogs.openMediaSelectorDialog.mockResolvedValue({
        selected: { mediaId: 'sky', filename: 'Sky at night.JPEG' },
        blob: picture('sky', 'image/jpeg'),
      } as never);
      identityImages.referenceExisting.mockResolvedValue('media://sky.jpg');
      expect(await service.pick('A picture')).toBe('media://sky.jpg');
      expect(identityImages.referenceExisting).toHaveBeenCalledWith(
        'mira/harbour',
        'sky'
      );
      expect(dialogs.openMediaSelectorDialog).toHaveBeenCalledWith(
        expect.objectContaining({ filterType: 'image', title: 'A picture' })
      );
      // It is stored already, with what is known about it.
      expect(localStorage.saveMedia).not.toHaveBeenCalled();
    });

    it('makes a reference when the library does not list the picture', async () => {
      dialogs.openMediaSelectorDialog.mockResolvedValue({ selected } as never);
      identityImages.referenceExisting.mockResolvedValue(null);
      expect(await service.pick('A picture')).toBe('media://sky.png');
    });

    it('gives nothing when none is chosen or no project is open', async () => {
      dialogs.openMediaSelectorDialog.mockResolvedValue(undefined);
      expect(await service.pick('A picture')).toBeNull();
      project.project.set(null);
      dialogs.openMediaSelectorDialog.mockClear();
      expect(await service.pick('A picture')).toBeNull();
      expect(dialogs.openMediaSelectorDialog).not.toHaveBeenCalled();
    });
  });

  it('leaves out pictures that cannot be found', async () => {
    story.imageUrl.mockImplementation(reference => {
      if (reference === 'broken') return Promise.reject(new Error('offline'));
      return Promise.resolve(reference === 'gone' ? null : `blob:${reference}`);
    });
    expect(await service.urls(['a', 'gone', 'broken'])).toEqual({
      a: 'blob:a',
    });
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  describe('packing', () => {
    it('reads media of the project from this device', async () => {
      localStorage.getMedia.mockImplementation((_project, id) =>
        Promise.resolve(id === 'sky' ? picture('sky') : null)
      );
      expect(
        await service.dataUris(['media://sky.png', 'media://lost.png'])
      ).toEqual({
        'media://sky.png': `data:image/png;base64,${btoa('sky')}`,
      });
      expect(localStorage.getMedia).toHaveBeenCalledWith('mira/harbour', 'sky');
    });

    it('fetches other pictures, but only pictures', async () => {
      const answer = (blob: Blob, ok = true) => ({
        ok,
        blob: () => Promise.resolve(blob),
      });
      const answers: Record<string, unknown> = {
        'blob:https://a.test/ok.png': answer(picture('ok')),
        'blob:https://a.test/page.png': answer(picture('<html>', 'text/html')),
        'blob:https://a.test/gone.png': answer(picture('gone'), false),
      };
      vi.stubGlobal('fetch', (url: string) => Promise.resolve(answers[url]));
      const found = await service.dataUris([
        'https://a.test/ok.png',
        'https://a.test/page.png',
        'https://a.test/gone.png',
      ]);
      expect(Object.keys(found)).toEqual(['https://a.test/ok.png']);
    });

    it('needs a project', async () => {
      project.project.set(null);
      expect(await service.dataUris(['media://sky.png'])).toEqual({});
    });
  });
});

describe('shrinkPicture', () => {
  const big = new Blob(['x'.repeat(100)], { type: 'image/png' });
  let drawn: number[];

  function stubCanvas(size: { width: number; height: number }, bytes: number) {
    drawn = [];
    vi.stubGlobal('createImageBitmap', () =>
      Promise.resolve({ ...size, close: () => undefined })
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          readonly width: number,
          readonly height: number
        ) {
          drawn = [width, height];
        }
        getContext() {
          return { drawImage: () => undefined };
        }
        convertToBlob({ type }: { type: string }) {
          return Promise.resolve(new Blob(['y'.repeat(bytes)], { type }));
        }
      }
    );
  }

  afterEach(() => vi.unstubAllGlobals());

  it('scales down to a WebP, which can be see-through', async () => {
    stubCanvas({ width: 3200, height: 1000 }, 10);
    const small = await shrinkPicture(big);
    expect(small?.type).toBe('image/webp');
    expect(drawn).toEqual([1600, 500]);
  });

  it('keeps the size of small pictures', async () => {
    stubCanvas({ width: 300, height: 200 }, 10);
    await shrinkPicture(big);
    expect(drawn).toEqual([300, 200]);
  });

  it('leaves the picture alone when that is better', async () => {
    stubCanvas({ width: 300, height: 200 }, 500);
    expect(await shrinkPicture(big)).toBeNull();
    const drawing = new Blob(['<svg/>'], { type: 'image/svg+xml' });
    expect(await shrinkPicture(drawing)).toBeNull();
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad')));
    expect(await shrinkPicture(big)).toBeNull();
    vi.stubGlobal('createImageBitmap', undefined);
    expect(await shrinkPicture(big)).toBeNull();
  });
});

describe('toDataUri', () => {
  it('writes a blob out', async () => {
    expect(await toDataUri(new Blob(['hi'], { type: 'image/gif' }))).toBe(
      `data:image/gif;base64,${btoa('hi')}`
    );
  });
});
