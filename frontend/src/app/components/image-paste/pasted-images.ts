import { mapSequential } from '@inkweld/async';
import { nanoid } from 'nanoid';
import {
  Fragment,
  type Node,
  type NodeType,
  type Slice,
} from 'prosemirror-model';

import { wasCopied } from './copied-images';
import { createMediaUrl, extractMediaId, isMediaUrl } from './media-url';

/** Says on a copied image which project has its file. */
export const PROJECT_ATTRIBUTE = 'data-project';

/** The key of the copy that an image belongs to. */
export const COPY_ATTRIBUTE = 'data-inkweld-copy';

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

/** An image of a pasted text that the project has to store first. */
export interface NewImage {
  address: string;
  /** The project that it was copied from, and the key of that copy. */
  project: string | null;
  copyKey: string | null;
}

/** Stands for the address of a new image until it is stored. */
const NEW_IMAGE = 'inkweld-new-image:';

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
export function holdsMore({ content }: Slice): boolean {
  const leafText = ({ type }: Node) => (type.name === 'elementRef' ? '@' : '');
  return /\S/.test(content.textBetween(0, content.size, '', leafText));
}

/** Store image files. Resolves with what to paste, in their order. */
export async function storeFiles(
  files: File[],
  { content }: Slice,
  type: NodeType,
  projectKey: string,
  host: ImagePasteHost
): Promise<Node[]> {
  const ids = await mapSequential(files, file =>
    host.saveImage(projectKey, file, file.name)
  );
  // The text beside a copied image has its description.
  const described = imagesIn(content);
  return ids.flatMap((id, index) =>
    id === null
      ? []
      : type.create({ ...described[index]?.attrs, src: createMediaUrl(id) })
  );
}

/**
 * Mark the images that the project has to store first. Images on the web and
 * in this project stay as they are. Returns the HTML, and the marked images by
 * the addresses that they have in it.
 */
export function markNewImages(
  html: string,
  projectKey: string
): { html: string; images: Map<string, NewImage> } {
  const images = new Map<string, NewImage>();
  if (!html.includes('<')) return { html, images };
  const page = document.createElement('template');
  page.innerHTML = html;
  for (const image of page.content.querySelectorAll('img[src]')) {
    const address = image.getAttribute('src')!;
    const project = image.getAttribute(PROJECT_ATTRIBUTE);
    if (isAtHand(address, project, projectKey)) continue;
    const mark = `${NEW_IMAGE}${nanoid()}`;
    const copyKey = image.getAttribute(COPY_ATTRIBUTE);
    images.set(mark, { address, project, copyKey });
    image.setAttribute('src', mark);
  }
  return { html: images.size > 0 ? page.innerHTML : html, images };
}

/** The address of an image, which may be the mark of a new one. */
export function addressOf(image: Node): string {
  return image.attrs['src'] as string;
}

export function imagesIn(content: Fragment): Node[] {
  const images: Node[] = [];
  content.descendants(node => {
    if (node.type.name === 'image') images.push(node);
  });
  return images;
}

/** The same with other images, or without some of them. */
export function withImages(
  content: Fragment,
  change: (image: Node) => Node | null
): Fragment {
  return Fragment.from(
    content.content.flatMap(node => {
      if (node.type.name === 'image') return change(node) ?? [];
      return node.isLeaf ? node : node.copy(withImages(node.content, change));
    })
  );
}

function isAtHand(
  address: string,
  project: string | null,
  projectKey: string
): boolean {
  if (!isMediaUrl(address)) return ON_THE_WEB.test(address);
  return !project || project === projectKey;
}

/**
 * Stores the images of one pasted text, each one once: an ornament may stand
 * between all scenes.
 */
export class ImageStore {
  private readonly ids = new Map<string, string | null>();

  /** How many images only the other program can open. */
  leftOut = 0;

  constructor(
    private readonly projectKey: string,
    private readonly host: ImagePasteHost
  ) {}

  /** Resolves with the image's new address, or with null if there is none. */
  async store(image: NewImage): Promise<string | null> {
    const { address } = image;
    try {
      if (!this.ids.has(address)) {
        this.ids.set(address, await this.storeImage(image));
      }
      const mediaId = this.ids.get(address);
      return mediaId ? createMediaUrl(mediaId) : null;
    } catch (error) {
      console.warn('[ImagePaste] An image was left out:', error);
      this.leftOut++;
      return null;
    }
  }

  /** Resolves with the image's id, or with null if there is nothing to show. */
  private async storeImage(image: NewImage): Promise<string | null> {
    const { address, project, copyKey } = image;
    const mediaId = extractMediaId(address);
    if (project && mediaId) {
      if (!wasCopied(copyKey, project, mediaId)) {
        throw new Error(`Nobody has copied it in ${project}`);
      }
      return this.host.copyImage(this.projectKey, project, mediaId);
    }
    if (!COMES_ALONG.test(address)) {
      throw new Error('Only the other program can open it');
    }
    const response = await fetch(address);
    const file = await response.blob();
    if (file.size < EMPTY_IMAGE_BYTES) return null;
    if (!file.type.startsWith('image/')) throw new Error(`It is ${file.type}`);
    return this.host.saveImage(this.projectKey, file);
  }
}
