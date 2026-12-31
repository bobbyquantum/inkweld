import { type Schema } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

import { CopySerializer, type Note, readCopiedHtml } from './copied-html';
import { copiedText, type CopyHost } from './copied-text';

/**
 * The format in which this editor finds the notes of a copied text. Other
 * programs don't look for it.
 */
export const NOTES_FORMAT = 'application/x-inkweld-notes';

/** Begin to take something out of the text. */
const COPY_EVENTS = ['copy', 'cut', 'dragstart'];

const ATTRIBUTE = /^data-[a-z-]+$/;

/**
 * Writes what is copied or dragged out of a chapter, so that it reads in other
 * programs as it does here, and reads it again when it is pasted.
 */
export function createCopyPlugin(schema: Schema, host: CopyHost): Plugin {
  const serializer = new CopySerializer(schema, host);
  /** Of everything that was pasted so far: images may take a while to store. */
  const notes = new Map<string, Note>();

  function writeNotes(event: Event): void {
    if (Object.keys(serializer.notes).length === 0) return;
    dataOf(event)?.setData(NOTES_FORMAT, JSON.stringify(serializer.notes));
    serializer.notes = {};
  }

  function readNotes(_view: EditorView, event: Event): boolean {
    const written = dataOf(event)?.getData(NOTES_FORMAT);
    if (written)
      parseNotes(written).forEach(([key, note]) => notes.set(key, note));
    return false;
  }

  return new Plugin({
    view({ dom }) {
      // ProseMirror was here first. It clears the clipboard before it writes.
      for (const type of COPY_EVENTS) dom.addEventListener(type, writeNotes);
      return {};
    },
    props: {
      clipboardSerializer: serializer,
      clipboardTextSerializer: slice => copiedText(slice, host),
      handleDOMEvents: { paste: readNotes, drop: readNotes },
      transformPastedHTML: html => readCopiedHtml(html, notes),
    },
  });
}

function dataOf(event: Event): DataTransfer | null | undefined {
  return (
    (event as ClipboardEvent).clipboardData ?? (event as DragEvent).dataTransfer
  );
}

/** Any page can put this format on the clipboard. */
function parseNotes(written: string): [string, Note][] {
  try {
    const notes = JSON.parse(written) as Record<string, Note>;
    return Object.entries(notes).map(([key, note]) => [
      key,
      Object.fromEntries(
        Object.entries(note).filter(
          ([name, value]) => ATTRIBUTE.test(name) && typeof value === 'string'
        )
      ),
    ]);
  } catch {
    return [];
  }
}
