import { nanoid } from 'nanoid';

/**
 * Which images were copied in which project, with a key for each copy. Only
 * this app can write it down. The clipboard can hold what any web page wants,
 * and a page must not get at the images of a project by naming them there.
 */
interface CopiedImages {
  key: string;
  project: string;
  mediaIds: string[];
}

const STORAGE_KEY = 'inkweld-copied-images';

/** Who pastes something later than that copies it again. */
const KEPT_COPIES = 20;

/** For browsers that refuse to store anything. */
let lastCopies: readonly CopiedImages[] = [];

/** Remember what is copied. Returns the key that the copy has to carry. */
export function rememberCopy(project: string, mediaIds: string[]): string {
  const key = nanoid();
  lastCopies = [{ key, project, mediaIds }, ...readCopies()].slice(
    0,
    KEPT_COPIES
  );
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lastCopies));
  } catch {
    // It can still be pasted in this window.
  }
  return key;
}

/** Whether an image was copied in that project, in any window of this app. */
export function wasCopied(
  key: string | null,
  project: string,
  mediaId: string
): boolean {
  return readCopies().some(
    copy =>
      copy.key === key &&
      copy.project === project &&
      copy.mediaIds.includes(mediaId)
  );
}

function readCopies(): readonly CopiedImages[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? (JSON.parse(stored) as CopiedImages[]) : lastCopies;
  } catch {
    return lastCopies;
  }
}
