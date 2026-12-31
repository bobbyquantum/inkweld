import { rememberCopy } from '@components/image-paste/copied-images';
import { extractMediaId } from '@components/image-paste/media-url';
import {
  COPY_ATTRIBUTE,
  PROJECT_ATTRIBUTE,
} from '@components/image-paste/pasted-images';
import { nanoid } from 'nanoid';
import { DOMSerializer, type Fragment, type Schema } from 'prosemirror-model';

import { type CopyHost, speakerCue } from './copied-text';

/**
 * What the project knows about a text and its words don't say: a comment, a
 * suggestion, who "the stranger" really is. The attributes of its element.
 */
export type Note = Record<string, string>;

/** Says in a copy which of the notes belongs to an element. */
const NOTE_KEY = 'data-inkweld-note';

/** On what stands in a copy for other programs only. */
const FOR_OTHERS = 'data-inkweld-speaker';

/** Comments, suggestions of Auto-Review, and names that stand for an element. */
const MAY_HAVE_NOTE =
  '[data-comment-id], [data-auto-review-id], [data-element-ref]';

/** What a copy may say about them. This editor needs it to find them again. */
const OPEN_ATTRIBUTES: ReadonlySet<string> = new Set([
  'data-comment-id',
  'data-comment-local-only',
  'data-auto-review-id',
  'data-element-ref',
  'data-element-id',
  'data-element-type',
  'data-relationship-id',
  'data-relationship-type',
]);

/** Comments and suggestions of which nothing but the id has arrived. */
const WITHOUT_WORDS =
  '[data-comment-local-only]:not([data-comment-messages]), ' +
  '[data-auto-review-id]:not([data-auto-review-message])';

/**
 * Writes a copied text for other programs. The names of those who speak stand
 * in it, and notes don't: web sites keep them in the source of the page.
 */
export class CopySerializer extends DOMSerializer {
  /** The notes of the last copy, by their keys. */
  notes: Record<string, Note> = {};

  constructor(
    schema: Schema,
    private readonly host: CopyHost
  ) {
    super(
      DOMSerializer.nodesFromSchema(schema),
      DOMSerializer.marksFromSchema(schema)
    );
  }

  override serializeFragment(
    fragment: Fragment,
    options?: { document?: Document },
    target?: HTMLElement | DocumentFragment
  ): HTMLElement | DocumentFragment {
    const copy = super.serializeFragment(fragment, options, target);
    // With a target it is the content of an element inside the copy.
    if (!target) {
      this.notes = takeNotes(copy);
      this.nameSpeakers(copy);
      this.nameProject(copy);
    }
    return copy;
  }

  private nameSpeakers(copy: ParentNode): void {
    for (const speech of copy.querySelectorAll<HTMLElement>('[data-speech]')) {
      const { speakerId = null, speakerName = '', extension } = speech.dataset;
      const how = speech.querySelector('[data-parenthetical]');
      if (how?.hasChildNodes()) {
        how.prepend(forOthers('span', '('));
        how.append(forOthers('span', ')'));
      }
      const speaker = { id: speakerId, name: speakerName };
      const cue = speakerCue(this.host, speaker, extension);
      speech.firstElementChild?.prepend(forOthers('strong', cue));
    }
  }

  /** Another project needs to know where the file of an image is. */
  private nameProject(copy: ParentNode): void {
    const project = this.host.projectKey();
    if (!project) return;
    const images = [...copy.querySelectorAll('img[src]')].flatMap(image => {
      const mediaId = extractMediaId(image.getAttribute('src')!);
      return mediaId ? [{ image, mediaId }] : [];
    });
    if (images.length === 0) return;
    const key = rememberCopy(
      project,
      images.map(({ mediaId }) => mediaId)
    );
    for (const { image } of images) {
      image.setAttribute(PROJECT_ATTRIBUTE, project);
      image.setAttribute(COPY_ATTRIBUTE, key);
    }
  }
}

function forOthers(tag: string, text: string): HTMLElement {
  const element = document.createElement(tag);
  element.setAttribute(FOR_OTHERS, '');
  element.textContent = text;
  return element;
}

function takeNotes(copy: ParentNode): Record<string, Note> {
  const notes: Record<string, Note> = {};
  /** The keys by the notes: a comment may cover many pieces of a text. */
  const keys = new Map<string, string>();
  const copyId = nanoid(8);
  for (const element of copy.querySelectorAll(MAY_HAVE_NOTE)) {
    const note = takeNote(element);
    const words = JSON.stringify(note);
    if (words === '{}') continue;
    const key = keys.get(words) ?? `${copyId}-${keys.size}`;
    keys.set(words, key);
    notes[key] = note;
    element.setAttribute(NOTE_KEY, key);
  }
  return notes;
}

/** Take off what an element says beside its text, and how it looks here. */
function takeNote(element: Element): Note {
  const note: Note = {};
  for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name)!;
    if (OPEN_ATTRIBUTES.has(name) || value === element.textContent) continue;
    element.removeAttribute(name);
    const isPartOfNote = name.startsWith('data-') && name !== 'data-testid';
    if (isPartOfNote && value) note[name] = value;
  }
  return note;
}

/**
 * Prepare the HTML of a copy for this editor: with the notes, and without what
 * other programs got instead. A comment that is stored on the server is found
 * by its id. Others that have lost their words go.
 */
export function readCopiedHtml(
  html: string,
  notes: ReadonlyMap<string, Note>
): string {
  if (!html.includes(NOTE_KEY) && !html.includes(FOR_OTHERS)) return html;
  const page = document.createElement('template');
  page.innerHTML = html;
  const { content } = page;
  for (const name of content.querySelectorAll(`[${FOR_OTHERS}]`)) name.remove();
  for (const element of content.querySelectorAll(`[${NOTE_KEY}]`)) {
    const note = notes.get(element.getAttribute(NOTE_KEY)!) ?? {};
    for (const [name, value] of Object.entries(note)) {
      element.setAttribute(name, value);
    }
  }
  for (const mark of content.querySelectorAll(WITHOUT_WORDS)) {
    mark.replaceWith(...mark.childNodes);
  }
  return page.innerHTML;
}
