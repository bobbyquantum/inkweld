import { type Slice } from 'prosemirror-model';
import {
  type EditorState,
  PluginKey,
  type SelectionBookmark,
  type StateField,
  type Transaction,
} from 'prosemirror-state';
import { type Mappable, type MapResult } from 'prosemirror-transform';
import { type EditorView } from 'prosemirror-view';

/** Where something goes as soon as it is stored. */
interface Place {
  id: string;
  bookmark: SelectionBookmark;
}

interface PlacesChange {
  add?: readonly Place[];
  remove?: string;
}

/** Key of the image paste plugin, whose state these places are. */
export const imagePastePluginKey = new PluginKey<readonly Place[]>(
  'imagePaste'
);

/**
 * Remembers places in the text while images are stored. They move along when
 * the writer or somebody else changes the text in the meantime.
 */
export const placesState: StateField<readonly Place[]> = {
  init: () => [],
  apply(tr, places) {
    const change = tr.getMeta(imagePastePluginKey) as PlacesChange | undefined;
    // What arrives at a place comes before what still waits there. What the
    // writer types there comes behind it.
    const moves = new Moves(tr, change?.remove ? 1 : -1);
    const left = places
      .filter(({ id }) => id !== change?.remove)
      .map(({ id, bookmark }) => ({ id, bookmark: bookmark.map(moves) }));
    return [...left, ...(change?.add ?? [])];
  },
};

/** Remember places in the text as it is after the transaction. */
export function rememberPlaces(tr: Transaction, places: Place[]): Transaction {
  const change: PlacesChange = { add: places };
  return tr.setMeta(imagePastePluginKey, change);
}

/**
 * Paste something at a remembered place, or only forget the place if it is
 * null or the text can't be changed any more. The writer's selection stays,
 * unless it is that place.
 */
export function pasteAt(
  view: EditorView,
  id: string,
  slice: Slice | null
): void {
  if (view.isDestroyed) return;
  const change: PlacesChange = { remove: id };
  const tr = view.state.tr.setMeta(imagePastePluginKey, change);
  const place = placeOf(view.state, id);
  if (slice && place && view.editable) {
    const { selection } = view.state;
    const target = place.bookmark.resolve(tr.doc);
    tr.setSelection(target).replaceSelection(slice);
    if (selection.eq(target)) tr.scrollIntoView();
    else tr.setSelection(selection.map(tr.doc, tr.mapping));
  }
  view.dispatch(tr);
}

function placeOf(state: EditorState, id: string): Place | undefined {
  return imagePastePluginKey.getState(state)?.find(place => place.id === id);
}

/**
 * Where positions are after a transaction. What somebody else has written
 * comes as a new text in place of the whole old one. Then the first and the
 * last difference between the two say what has moved.
 */
class Moves implements Mappable {
  constructor(
    private readonly tr: Transaction,
    private readonly side: 1 | -1
  ) {}

  map(position: number): number {
    return this.mapResult(position).pos;
  }

  mapResult(position: number): MapResult {
    const { before, doc, mapping } = this.tr;
    const result = mapping.mapResult(position, this.side);
    if (!result.deleted) return result;
    const start = before.content.findDiffStart(doc.content);
    const end = before.content.findDiffEnd(doc.content);
    if (start === null || !end) return unmoved(position);
    // "aa" in place of "a" differs from both ends, and those overlap.
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    if (position <= start) return unmoved(position);
    if (position < end.a + overlap) return gone(start);
    return unmoved(position + end.b - end.a);
  }
}

const unmoved = (pos: number) => ({ pos, deleted: false }) as MapResult;
const gone = (pos: number) => ({ pos, deleted: true }) as MapResult;
