# Undo and Redo in a document: agent notes

ProseMirror's own history isn't used (ngx-editor's `history` option is off). A
change by a co-author, by another window or by Undo reaches an editor as a whole
new text, and that history takes nothing back any more after one.

The `UndoManager` of Yjs isn't used either, and with it the `yUndoPlugin` of
y-prosemirror. Once a paragraph was deleted and brought back, it no longer finds
all letters of the earlier steps and mixes up their order.

Each shared text (`Y.XmlFragment`) has one `DocumentHistory` instead, and every
editor of the window that shows the text uses it: a tab and Zen Mode take back
each other's steps. It lives as long as the shared text does.

## Around it

- `createHistoryPlugin(text)` stands **directly before** `ySyncPlugin(text)`.
  Views of plugins are updated in the order of the list: the history says who
  has made a change, then the sync plugin stores it.
- It holds only what the writer has done. A transaction that is no work of the
  writer gets `tr.setMeta('addToHistory', false)`, such as the counts of replies
  in the marks of comments.
- A change of the shared text outside an editor is no step, just like the ones
  of a co-author. If Undo shall take it back, give its Yjs transaction the
  origin `RESTORED_TEXT` (`utils/restored-text.ts`), as restoring a snapshot
  does.
- Everything that takes a step calls `undo(view)` or `redo(view)`, and a button
  is greyed out by `canUndo(state)` and `canRedo(state)`.
- `WriterSteps` divides what is typed into steps by the rules of
  prosemirror-history.

## How a step is taken back

- An `UndoStep` holds the ids of all that it has added to the shared text and
  deleted from it. `reverseStep` takes the one away and brings the other back.
- Yjs never revives a deleted item. What comes back is a new one, and `redone`
  of the old one says where it is. Steps find their letters by following these
  notes (`newestIds`), so whoever puts letters in another place without a step
  has to write them, too, as `joinTexts` does.
- A node that comes back also holds the words that were missing in it already,
  as deleted items, because an earlier step may bring them back (`Renewal`).
- `completeNodes` fills in what the schema asks for when a co-author has written
  into a list item, a row or a column that is taken back.
- `reverse-step.spec.ts` has the short sequences that have gone wrong before.
  The random ones in `document-history.spec.ts` find new faults: run them after
  an update of Yjs or y-prosemirror, with more numbers than the usual 30.
- Specs open editors with `OpenChapter` (`src/testing/open-chapter.ts`), also
  several on one text and one beside a co-author.
