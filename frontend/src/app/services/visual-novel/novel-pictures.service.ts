import { inject, Injectable } from '@angular/core';
import { extractMediaId } from '@editor';
import { mapConcurrent } from '@inkweld/async';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { IdentityImageService } from '@services/worldbuilding/identity-image.service';
import {
  buildMediaReference,
  mediaIdFromReference,
} from '@utils/media-reference';

import { StoryEditorService } from './story-editor.service';

/** Longest side, in pixels, of a picture inside an exported novel. */
const MAX_SIDE = 1600;
const WEBP_QUALITY = 0.84;
const CONCURRENCY = 4;

/** Loads the pictures a story refers to, to show them or to pack them. */
@Injectable({ providedIn: 'root' })
export class NovelPicturesService {
  private readonly story = inject(StoryEditorService);
  private readonly projectState = inject(ProjectStateService);
  private readonly dialogs = inject(DialogGatewayService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly identityImages = inject(IdentityImageService);
  private readonly logger = inject(LoggerService);

  /**
   * Let the writer choose a picture of the project, or make one. Returns its
   * reference, or null when they change their mind.
   */
  async pick(title: string): Promise<string | null> {
    const project = this.projectState.project();
    if (!project) return null;
    const { username, slug } = project;
    const result = await this.dialogs.openMediaSelectorDialog({
      username,
      slug,
      filterType: 'image',
      title,
      allowUpload: true,
    });
    if (!result?.selected) return null;
    return (
      (await this.identityImages.referenceExisting(
        `${username}/${slug}`,
        result.selected.mediaId
      )) ?? buildMediaReference(result.selected)
    );
  }

  /** References → URLs that work in the app. Leaves out what can't be found. */
  urls(references: readonly string[]): Promise<Record<string, string>> {
    return this.resolve(references, reference =>
      this.story.imageUrl(reference)
    );
  }

  /** References → data URIs, for a page that has to work by itself. */
  dataUris(references: readonly string[]): Promise<Record<string, string>> {
    return this.resolve(references, async reference => {
      const blob = await this.load(reference);
      return blob ? toDataUri((await shrinkPicture(blob)) ?? blob) : null;
    });
  }

  private async resolve(
    references: readonly string[],
    find: (reference: string) => Promise<string | null>
  ): Promise<Record<string, string>> {
    const found = await mapConcurrent(
      references,
      CONCURRENCY,
      async (reference): Promise<[string, string][]> => {
        try {
          const url = await find(reference);
          return url ? [[reference, url]] : [];
        } catch (error) {
          this.logger.warn('VisualNovel', `No picture ${reference}`, error);
          return [];
        }
      }
    );
    return Object.fromEntries(found.flat());
  }

  private async load(reference: string): Promise<Blob | null> {
    // This also downloads media that this device doesn't have yet.
    const url = await this.story.imageUrl(reference);
    const project = this.projectState.project();
    if (!url || !project) return null;
    const mediaId = reference.startsWith('media://')
      ? mediaIdFromReference(reference)
      : extractMediaId(reference);
    if (mediaId) {
      return this.localStorage.getMedia(
        `${project.username}/${project.slug}`,
        mediaId
      );
    }
    const response = await fetch(url);
    const blob = response.ok ? await response.blob() : null;
    return blob?.type.startsWith('image/') ? blob : null;
  }
}

/**
 * A smaller copy of a picture. Unlike the JPEGs of published books it keeps
 * its transparency, which portraits need. Null when the browser can't, or
 * when the copy would not be smaller.
 */
export async function shrinkPicture(blob: Blob): Promise<Blob | null> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas === 'undefined' ||
    // Drawings scale by themselves, and animations would lose their frames.
    ['image/svg+xml', 'image/gif'].includes(blob.type)
  ) {
    return null;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale))
    );
    canvas
      .getContext('2d')
      ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const copy = await canvas.convertToBlob({
      type: 'image/webp',
      quality: WEBP_QUALITY,
    });
    return copy.size < blob.size ? copy : null;
  } catch {
    return null;
  }
}

export function toDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error('Could not read the picture'));
    reader.readAsDataURL(blob);
  });
}
