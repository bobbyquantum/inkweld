/**
 * Reads the images of worldbuilding elements that go along with a prompt.
 *
 * It happens on the server, so that a client needn't send large images. One
 * that can't go along stops the request, before it costs anything: made
 * without it, the picture would show somebody else.
 */

import { mapSequential } from '@inkweld/async';
import { BadRequestError } from '../errors';
import { uprightCopy } from '../services/canvas-render/raster-image';
import { readImageSize, readJpegOrientation, sniffImageType } from '../services/image.service';
import type { StorageService } from '../services/storage.service';
import { type DocumentRuntime, openEditableDocument } from '../services/yjs-document-access';
import {
  type ReferenceImage,
  type ReferenceImageRules,
  type WorldbuildingContext,
  referenceLimitMessage,
} from '../types/image-generation';
import { isProjectMediaName } from './storage-segment';

/** The project whose elements are asked for, and where its data lives. */
export interface ReferenceProject {
  storage: StorageService;
  runtime: DocumentRuntime;
  username: string;
  slug: string;
}

/** What every service reads. */
const SENDABLE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** The longest side of an image that is sent, in pixels. More only costs time. */
const SENT_EDGE = 2048;

/** The largest file that is sent as it is, when no smaller copy can be made of it. */
const MAX_UNSCALED_BYTES = 10 * 1024 * 1024;

const MEDIA_SCHEME = 'media://';

interface ImageFile {
  data: Uint8Array;
  contentType: string;
}

/** Make of an image what a service takes, or null when that isn't possible here. */
async function fitForService(file: Buffer, maxEdge?: number): Promise<ImageFile | null> {
  const contentType = sniffImageType(file);
  if (!contentType) return null;
  const asItIs = { data: file, contentType };
  const sendable = SENDABLE_TYPES.has(contentType);
  const upright = contentType !== 'image/jpeg' || readJpegOrientation(file) === 1;
  const size = readImageSize(file, contentType);
  const edge = maxEdge ?? SENT_EDGE;
  if (sendable && upright && size && Math.max(size.width, size.height) <= edge) return asItIs;

  const copy = await uprightCopy(file, edge);
  if (copy) return copy;
  const goesUnscaled = sendable && !maxEdge && file.byteLength <= MAX_UNSCALED_BYTES;
  return goesUnscaled ? asItIs : null;
}

/** The file that a media reference names, whatever its ending. */
async function readMediaFile(
  { storage, username, slug }: ReferenceProject,
  name: string
): Promise<Buffer | null> {
  if (!isProjectMediaName(name)) return null;
  let filename: string | undefined = name;
  if (!(await storage.projectFileExists(username, slug, name))) {
    // The demo project's elements name an image without its ending
    const [file] = await storage.listProjectFiles(username, slug, `${name}.`);
    filename = file?.filename;
  }
  const data = filename ? await storage.readProjectFile(username, slug, filename) : null;
  if (!data) return null;
  return Buffer.isBuffer(data) ? data : Buffer.from(data);
}

/** An image that is written into its element, as an older version did. */
function readInlineImage(address: string): Buffer | null {
  const header = /^data:[^,]*;base64,/.exec(address);
  return header && Buffer.from(address.substring(header[0].length), 'base64');
}

/** The image that an element keeps at `address`. */
async function readImage(project: ReferenceProject, name: string, address: string) {
  let file: Buffer | null = null;
  if (address.startsWith('data:')) {
    file = readInlineImage(address);
  } else if (address.startsWith(MEDIA_SCHEME)) {
    file = await readMediaFile(project, address.substring(MEDIA_SCHEME.length));
  } else if (address) {
    // The server fetches nothing on an element's say-so: that would let anyone
    // who can edit it make the server request any address it can reach.
    throw new BadRequestError(
      `The image of "${name}" is on another website, so it can't go along. Add it to the project's media, or switch its reference image off.`
    );
  }
  if (file) return file;
  throw new BadRequestError(
    `The image of "${name}" isn't on the server. If it was added just now, try again in a moment. Otherwise switch its reference image off.`
  );
}

async function loadReferenceImage(
  project: ReferenceProject,
  { elementId, name, type }: WorldbuildingContext,
  { maxEdge }: ReferenceImageRules
): Promise<ReferenceImage> {
  // The document's name ends with a slash, because y-websocket adds one.
  const { doc } = await openEditableDocument(
    `${project.username}:${project.slug}:${elementId}/`,
    project.runtime
  );
  const image = doc.getMap('identity').get('image');
  const address = typeof image === 'string' ? image : '';

  const fitted = await fitForService(await readImage(project, name, address), maxEdge);
  if (!fitted) {
    throw new BadRequestError(
      `The image of "${name}" can't be sent to this model, because of its size or its format. Use a smaller PNG or JPEG image, or switch its reference image off.`
    );
  }
  const { data, contentType } = fitted;
  return {
    name,
    type,
    data: Buffer.from(data).toString('base64'),
    mimeType: contentType,
    source: address.startsWith('data:') ? `data:${contentType};base64,[inline-image]` : address,
  };
}

/**
 * Load the images of these elements, in the same order, as a model accepts
 * them. One that it can't have throws a {@link BadRequestError} that says why.
 */
export async function loadReferenceImages(
  project: ReferenceProject,
  elements: readonly WorldbuildingContext[],
  rules: ReferenceImageRules
): Promise<ReferenceImage[]> {
  if (elements.length > rules.count) {
    throw new BadRequestError(referenceLimitMessage(rules.count));
  }
  // One at a time: a photo takes a lot of memory while it is made smaller.
  return mapSequential(elements, (element) => loadReferenceImage(project, element, rules));
}
