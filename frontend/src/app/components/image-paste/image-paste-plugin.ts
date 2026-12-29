/**
 * Image Paste Plugin for ProseMirror
 *
 * This plugin intercepts image pastes and drops, saves them to the media library,
 * and stores persistent media references (media:mediaId) in the document.
 *
 * This prevents bloating Yjs documents with large base64 strings and ensures
 * images persist across page refreshes.
 *
 * The plugin uses a "media:" URL scheme for persistent storage:
 * - On paste/drop: Save image to media library, insert `media:img-xxx` as src
 * - On render: Use resolveMediaUrl() to get a blob URL for display
 */

import { type Node as ProseMirrorNode, type Slice } from 'prosemirror-model';
import { Plugin, PluginKey, Selection } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

import { extractMediaId, isMediaUrl } from './media-url';
import {
  imageFilesOf,
  type ImagePasteHost,
  pasteFiles,
  pasteHtml,
} from './pasted-images';

export * from './media-url';

/**
 * Maximum clipboard text size (in bytes) allowed for a single paste.
 * A paste larger than this would produce a Yjs sync frame approaching the
 * Durable Object's 2 MB per-value storage cap, risking a silent persist
 * failure. 512 KB of UTF-8 text (~250 K characters) is far beyond any
 * reasonable paste while keeping the sync frame well under 1 MB.
 */
export const MAX_PASTE_BYTES = 512 * 1024;

/**
 * Plugin key for accessing image paste plugin
 */
export const imagePastePluginKey = new PluginKey('imagePaste');

// ─────────────────────────────────────────────────────────────────────────────
// Utility Functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check if a string is a base64 data URL for an image
 */
export function isBase64ImageUrl(src: string): boolean {
  return /^data:image\/[^;]+;base64,/.test(src);
}

/**
 * Extract MIME type from a base64 data URL
 */
export function extractMimeType(dataUrl: string): string {
  const match = /^data:(image\/[^;]+);base64,/.exec(dataUrl);
  return match?.[1] ?? 'image/png';
}

/**
 * Convert a base64 data URL to a Blob
 */
export { base64ToBlob } from '@utils/base64-utils';

// ─────────────────────────────────────────────────────────────────────────────
// Paste and drop
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Creates the plugin that stores pasted and dropped images in the project. The
 * text only gets their addresses, and arrives once all of them are stored.
 */
export function createImagePastePlugin(
  host: ImagePasteHost,
  getProjectKey: () => string | null
): Plugin {
  /** One after the other: what was pasted first comes first. */
  let lastPaste = Promise.resolve();

  /** Returns false for what the editor can paste by itself. */
  function takeOver(
    view: EditorView,
    data: DataTransfer,
    slice: Slice
  ): boolean {
    const files = imageFilesOf(data, slice);
    if (files.length === 0 && isTooLarge(data)) return true;

    const projectKey = getProjectKey();
    if (!projectKey) return false;
    const place = { view, projectKey, host };
    const paste =
      files.length > 0
        ? () => pasteFiles(place, files, slice)
        : pasteHtml(place, data.getData('text/html'), slice);
    if (!paste) return false;
    lastPaste = lastPaste.then(paste).catch(error => {
      console.error('[ImagePaste] The images could not be pasted:', error);
    });
    return true;
  }

  function isTooLarge(data: DataTransfer): boolean {
    const text = new TextEncoder().encode(data.getData('text/plain'));
    if (text.byteLength <= MAX_PASTE_BYTES) return false;
    host.sayTooLarge(text.byteLength, MAX_PASTE_BYTES);
    return true;
  }

  return new Plugin({
    key: imagePastePluginKey,

    props: {
      handlePaste: (view, { clipboardData }, slice) =>
        !!clipboardData && takeOver(view, clipboardData, slice),

      handleDrop(view, { dataTransfer, clientX, clientY }, slice) {
        // An image that is dragged inside the text only moves, although the
        // browser hands over its file as well.
        if (view.dragging || !dataTransfer) return false;
        const place = view.posAtCoords({ left: clientX, top: clientY });
        if (!place || !takeOver(view, dataTransfer, slice)) return false;
        const { doc, tr } = view.state;
        view.focus();
        view.dispatch(tr.setSelection(Selection.near(doc.resolve(place.pos))));
        return true;
      },
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Media Image NodeView
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Options for the media image NodeView
 */
export interface MediaImageNodeViewOptions {
  /**
   * Get a blob URL for a stored media item.
   */
  getImageUrl: (mediaId: string) => Promise<string | null>;
}

/**
 * A simple NodeView that resolves media: URLs to blob URLs for display.
 *
 * This NodeView intercepts rendering of image nodes, checks if the src
 * is a media: URL, and if so, resolves it to a blob URL asynchronously.
 *
 * Note: This is a read-only NodeView that doesn't handle editing or
 * selection. For full editing support with resize handles, ngx-editor's
 * built-in ImageViewComponent should be used.
 */
export class MediaImageNodeView {
  dom: HTMLElement;
  private readonly img: HTMLImageElement;
  private node: ProseMirrorNode;
  private readonly options: MediaImageNodeViewOptions;
  private destroyed = false;

  constructor(
    node: ProseMirrorNode,
    _view: EditorView,
    _getPos: () => number | undefined,
    options: MediaImageNodeViewOptions
  ) {
    this.node = node;
    this.options = options;

    // Create the DOM structure
    this.dom = document.createElement('span');
    this.dom.className = 'media-image-container';

    this.img = document.createElement('img');
    this.img.className = 'media-image';

    // Copy all attributes from the node
    const attrs: Record<string, unknown> = node.attrs;
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null && key !== 'src') {
        this.img.setAttribute(key, value as string);
      }
    }

    this.dom.appendChild(this.img);
  }

  /**
   * Triggers async image source resolution.
   * Called after construction to keep async operations outside the constructor.
   */
  init(src: string | undefined | null): void {
    void this.resolveImageSrc(src);
  }

  private async resolveImageSrc(src: string | undefined | null): Promise<void> {
    if (this.destroyed) return;

    if (!src) {
      this.img.src = '';
      return;
    }

    // Non-media URLs (http://, data:, etc.) — use directly
    if (!isMediaUrl(src)) {
      this.img.src = src;
      return;
    }

    const mediaId = extractMediaId(src);
    if (!mediaId) return;

    await this.resolveMediaImage(mediaId);
  }

  private async resolveMediaImage(mediaId: string): Promise<void> {
    try {
      const blobUrl = await this.options.getImageUrl(mediaId);
      if (this.destroyed) return;
      if (blobUrl) {
        this.img.src = blobUrl;
        this.img.style.opacity = '';
        if (
          this.img.alt === 'Image not found' ||
          this.img.alt === 'Failed to load image'
        ) {
          this.img.alt = '';
        }
      } else {
        this.img.alt = 'Image not found';
        this.img.style.opacity = '0.5';
      }
    } catch (error) {
      console.error('[MediaImageNodeView] Failed to resolve media URL:', error);
      if (!this.destroyed) {
        this.img.alt = 'Failed to load image';
        this.img.style.opacity = '0.5';
      }
    }
  }

  update(node: ProseMirrorNode): boolean {
    // Only update if the node type is the same
    if (node.type !== this.node.type) {
      return false;
    }

    this.node = node;
    const attrs: Record<string, unknown> = node.attrs;

    // Update attributes
    for (const [key, value] of Object.entries(attrs)) {
      if (key !== 'src' && value != null) {
        this.img.setAttribute(key, value as string);
      }
    }

    // Re-resolve the source if it changed
    void this.resolveImageSrc(attrs['src'] as string | undefined | null);

    return true;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/**
 * Create a nodeViews object for ProseMirror that handles media: URL resolution.
 *
 * @param options - Options including the getImageUrl callback
 * @returns An object with the 'image' key mapped to a NodeView factory
 *
 * @example
 * ```typescript
 * const nodeViews = createMediaImageNodeViews({
 *   getImageUrl: async (mediaId) => {
 *     return await localStorage.getMediaUrl(projectKey, mediaId);
 *   },
 * });
 *
 * const editor = new Editor({
 *   // ... other options
 *   nodeViews,
 * });
 * ```
 */
export function createMediaImageNodeViews(
  options: MediaImageNodeViewOptions
): Record<
  string,
  (
    node: ProseMirrorNode,
    view: EditorView,
    getPos: () => number | undefined
  ) => MediaImageNodeView
> {
  return {
    image: (node, view, getPos) => {
      const nodeView = new MediaImageNodeView(node, view, getPos, options);
      const attrs: Record<string, unknown> = node.attrs;
      nodeView.init(attrs['src'] as string | undefined | null);
      return nodeView;
    },
  };
}
