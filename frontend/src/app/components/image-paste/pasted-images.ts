import { forEachSequential, mapSequential } from '@inkweld/async';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { type EditorView } from 'prosemirror-view';

import { createMediaUrl, extractMediaId, isMediaUrl } from './media-url';

/** Says on a copied image which project has its file. */
export const PROJECT_ATTRIBUTE = 'data-project';

/** What the editor needs to add images to a project, and to say what it can't. */
export interface ImagePasteHost {
  /**
   * Store an image. Resolves with its id, or with null when the browser has
   * refused it and the person knows.
   */
  saveImage(
    projectKey: string,
    image: Blob,
    filename?: string
  ): Promise<string | null>;

  /** The same for an image of another project. Rejects if it isn't here. */
  copyImage(
    projectKey: string,
    fromProject: string,
    mediaId: string
  ): Promise<string | null>;

  /** Say that images of a pasted text had to be left out. */
  sayImagesLeftOut(count: number): void;

  /** Say that a text is too large to paste at once. */
  sayTooLarge(byteLength: number, limit: number): void;
}

/** Where something is pasted. */
export interface PastePlace {
  view: EditorView;
  /** The project that the text belongs to, as "username/slug". */
  projectKey: string;
  host: ImagePasteHost;
}

/** Addresses that every reader of the text can open. */
const ON_THE_WEB = /^(?:https?:)?\/\//i;

/** Images that come along: inside the text, or as Safari hands them over. */
const COMES_ALONG = /^(?:data:image\/|blob:)/i;

/**
 * Web pages show an empty image of one pixel until the real one has loaded.
 * Every image that shows something is larger than this.
 */
const EMPTY_IMAGE_BYTES = 100;

/**
 * The image files that something brings along, unless the text beside them says
 * more. Word on a Mac and Excel add an image of the copied text. A browser adds
 * the address to the file of a copied image.
 */
export function imageFilesOf(data: DataTransfer, slice: Slice): File[] {
  const files = [...data.files].filter(file => file.type.startsWith('image/'));
  const isImageOfText = data.getData('text/html') !== '' && holdsMore(slice);
  return isImageOfText ? [] : files;
}

/** Whether a copied text has more than line breaks and images. */
function holdsMore({ content }: Slice): boolean {
  const leafText = ({ type }: Node) => (type.name === 'elementRef' ? '@' : '');
  return /\S/.test(content.textBetween(0, content.size, '', leafText));
}

/** Paste image files in their order, at the cursor. */
export async function pasteFiles(
  { view, projectKey, host }: PastePlace,
  files: File[],
  slice: Slice
): Promise<void> {
  const ids = await mapSequential(files, file =>
    host.saveImage(projectKey, file, file.name)
  );
  const { image } = view.state.schema.nodes;
  // The text beside a copied image has its description.
  const described = imagesIn(slice);
  const images = ids.flatMap((id, index) =>
    id === null
      ? []
      : image.create({ ...described[index]?.attrs, src: createMediaUrl(id) })
  );
  if (images.length === 0 || !canEdit(view)) return;
  view.dispatch(
    view.state.tr
      .replaceSelection(new Slice(Fragment.from(images), 0, 0))
      .scrollIntoView()
  );
}

/**
 * How to paste HTML whose images the project has to store first. Returns null
 * if there are none: images on the web and in this project stay where they are.
 */
export function pasteHtml(
  place: PastePlace,
  html: string,
  slice: Slice
): (() => Promise<void>) | null {
  if (imagesIn(slice).length === 0) return null;
  const page = document.createElement('template');
  page.innerHTML = html;
  const images = [...page.content.querySelectorAll('img[src]')].filter(
    image => !isAtHand(image, place.projectKey)
  );
  if (images.length === 0) return null;

  return async () => {
    const leftOut = await storeImages(images, place);
    if (leftOut > 0) place.host.sayImagesLeftOut(leftOut);
    const isEmpty = !holdsMore(slice) && !page.content.querySelector('img');
    if (isEmpty || !canEdit(place.view)) return;
    // The other plugins get their turn. An event without a clipboard is
    // nothing for this one.
    const event = new Event('paste') as ClipboardEvent;
    place.view.pasteHTML(page.innerHTML, event);
  };
}

function imagesIn({ content }: Slice): Node[] {
  const images: Node[] = [];
  content.descendants(node => {
    if (node.type.name === 'image') images.push(node);
  });
  return images;
}

function isAtHand(image: Element, projectKey: string): boolean {
  const address = image.getAttribute('src')!;
  if (!isMediaUrl(address)) return ON_THE_WEB.test(address);
  const project = image.getAttribute(PROJECT_ATTRIBUTE);
  return !project || project === projectKey;
}

/** The chapter may be closed or read-only by the time the images are stored. */
function canEdit(view: EditorView): boolean {
  return !view.isDestroyed && view.editable;
}

/**
 * Store images and put their new addresses in the text. An image that only the
 * other program can open is taken out. Resolves with the number of these.
 */
async function storeImages(
  images: Element[],
  place: PastePlace
): Promise<number> {
  /** New addresses by the old ones: an ornament may stand between all scenes. */
  const stored = new Map<string, string | null>();
  let leftOut = 0;
  await forEachSequential(images, async image => {
    const address = image.getAttribute('src')!;
    try {
      if (!stored.has(address)) {
        stored.set(address, await storeImage(image, address, place));
      }
      const mediaId = stored.get(address);
      if (mediaId) image.setAttribute('src', createMediaUrl(mediaId));
      else image.remove();
    } catch (error) {
      console.warn('[ImagePaste] An image was left out:', error);
      image.remove();
      leftOut++;
    }
  });
  return leftOut;
}

/** Resolves with the image's id, or with null if there is nothing to show. */
async function storeImage(
  image: Element,
  address: string,
  { projectKey, host }: PastePlace
): Promise<string | null> {
  const project = image.getAttribute(PROJECT_ATTRIBUTE);
  const mediaId = extractMediaId(address);
  if (project && mediaId) return host.copyImage(projectKey, project, mediaId);
  if (!COMES_ALONG.test(address)) {
    throw new Error('Only the other program can open it');
  }
  const response = await fetch(address);
  const file = await response.blob();
  if (file.size < EMPTY_IMAGE_BYTES) return null;
  if (!file.type.startsWith('image/')) throw new Error(`It is ${file.type}`);
  return host.saveImage(projectKey, file);
}
