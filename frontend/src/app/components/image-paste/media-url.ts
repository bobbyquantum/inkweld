import { mediaIdFromReference } from '@utils/media-reference';

/**
 * Generate a unique media ID for an image
 */
export function generateMediaId(): string {
  return `img-${crypto.randomUUID()}`;
}

/**
 * Prefix for media URLs stored in the document.
 * Format: media:{mediaId}
 * Example: media:img-abc123
 */
export const MEDIA_URL_PREFIX = 'media:';

/**
 * Check if a URL is a media reference URL
 */
export function isMediaUrl(url: string): boolean {
  return url?.startsWith(MEDIA_URL_PREFIX) ?? false;
}

/**
 * Extract the media ID from a media URL.
 *
 * Accepts both schemes used in project data: `media:<id>` (written by the
 * editor's paste and insert-image paths) and `media://<id>.<ext>` (written by
 * worldbuilding, the Media tab and the MCP tools). Both resolve to the id the
 * local media library is keyed by.
 */
export function extractMediaId(mediaUrl: string): string | null {
  if (!isMediaUrl(mediaUrl)) return null;
  if (mediaUrl.startsWith('media://')) {
    return mediaIdFromReference(mediaUrl) || null;
  }
  return mediaUrl.slice(MEDIA_URL_PREFIX.length);
}

/**
 * Create a media URL from a media ID
 */
export function createMediaUrl(mediaId: string): string {
  return `${MEDIA_URL_PREFIX}${mediaId}`;
}
