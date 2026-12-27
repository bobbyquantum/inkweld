/**
 * Comment marks in a document's Yjs fragment, for the MCP comment tools.
 *
 * A comment thread lives in two places: its messages and resolved state in
 * the `comment_threads` / `comment_messages` tables, and a `comment` mark on
 * the text it is attached to. The mark only caches the message count and the
 * resolved flag so the editor can draw it offline; the app refreshes that
 * cache after every reply or resolve, and the MCP tools do the same here.
 *
 * Everyone who can open a document receives its marks, including readers of a
 * public project whose owner hides comments. So a stored thread's mark holds
 * no author name or message text. Older versions put them there:
 * {@link clearCommentMarkText} removes them. A comment that exists only in
 * its mark (`localOnly`) keeps them, as it has no other store.
 *
 * Comment marks may overlap (`excludes: ''`), so y-prosemirror stores each
 * one under `comment--<hash>` rather than `comment`. Both forms are matched.
 */
import * as Y from 'yjs';
import { proseTabFragmentNames } from '../../utils/prose-tabs';

/** The attributes of a comment mark, as y-prosemirror stores them. */
export type CommentMarkAttrs = Record<string, unknown> & { commentId?: unknown };

interface DeltaOp {
  insert: unknown;
  attributes?: Record<string, unknown>;
}

/** True for a Yjs text attribute that holds a comment mark. */
export function isCommentMarkName(name: string): boolean {
  return name === 'comment' || name.startsWith('comment--');
}

/** Every Y.XmlText under `node`, in document order. */
function collectTexts(node: Y.XmlFragment | Y.XmlElement, out: Y.XmlText[] = []): Y.XmlText[] {
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) out.push(child);
    else if (child instanceof Y.XmlElement) collectTexts(child, out);
  }
  return out;
}

/** The comment marks on one delta op, as [attribute name, mark attrs] pairs. */
function commentMarksOf(op: DeltaOp): [string, CommentMarkAttrs][] {
  if (!op.attributes) return [];
  return Object.entries(op.attributes).filter(
    (entry): entry is [string, CommentMarkAttrs] =>
      isCommentMarkName(entry[0]) && typeof entry[1] === 'object' && entry[1] !== null
  );
}

/** A comment as the document shows it. */
export interface CommentAnchor {
  /**
   * The text the comment is attached to. Adjacent runs (a formatting change
   * inside the comment) join as they read; separate stretches, such as two
   * paragraphs, are joined by a space.
   */
  text: string;
  /** The mark's cached attributes (from its first run). */
  attrs: CommentMarkAttrs;
}

/** The stretches of text a comment covers, and its mark's attributes. */
interface CommentParts {
  runs: string[];
  attrs: CommentMarkAttrs;
}

/** The comments on one delta op, as [commentId, mark attrs] pairs; none on an embed. */
function commentsOn(op: DeltaOp): [string, CommentMarkAttrs][] {
  if (typeof op.insert !== 'string') return [];
  return commentMarksOf(op).flatMap(([, attrs]): [string, CommentMarkAttrs][] =>
    typeof attrs.commentId === 'string' && attrs.commentId ? [[attrs.commentId, attrs]] : []
  );
}

/** Add each stretch of text a comment covers in one text node to `parts`. */
function collectCommentRuns(text: Y.XmlText, parts: Map<string, CommentParts>): void {
  // The stretch each comment covers up to the current op.
  let open = new Map<string, string>();
  const close = (id: string, run: string) => parts.get(id)?.runs.push(run);

  for (const op of text.toDelta() as DeltaOp[]) {
    const next = new Map<string, string>();
    for (const [id, attrs] of commentsOn(op)) {
      if (!parts.has(id)) parts.set(id, { runs: [], attrs });
      next.set(id, (next.get(id) ?? open.get(id) ?? '') + String(op.insert));
    }
    for (const [id, run] of open) if (!next.has(id)) close(id, run);
    open = next;
  }
  for (const [id, run] of open) close(id, run);
}

/**
 * Find every comment mark in `fragment`, keyed by commentId, with the text
 * each one covers.
 */
export function findCommentAnchors(fragment: Y.XmlFragment): Map<string, CommentAnchor> {
  const parts = new Map<string, CommentParts>();
  for (const text of collectTexts(fragment)) collectCommentRuns(text, parts);

  const anchors = new Map<string, CommentAnchor>();
  for (const [id, { runs, attrs }] of parts) {
    anchors.set(id, { text: runs.join(' ').replaceAll(/\s+/g, ' ').trim(), attrs });
  }
  return anchors;
}

/** `attrs` without the author name and message text a stored thread's mark must not hold. */
function withoutThreadText(attrs: CommentMarkAttrs): CommentMarkAttrs {
  return attrs.localOnly === true ? attrs : { ...attrs, authorName: '', preview: '' };
}

/**
 * Merge `updates` into the cached attributes of every run of the comment
 * mark for `commentId`, in one transaction. Returns how many runs changed;
 * 0 when the document has no mark for the comment.
 */
export function updateCommentMarks(
  doc: Y.Doc,
  fragment: Y.XmlFragment,
  commentId: string,
  updates: Record<string, unknown>
): number {
  return editCommentMarks(doc, fragment, (attrs) =>
    attrs.commentId === commentId ? withoutThreadText({ ...attrs, ...updates }) : null
  );
}

/** True for a stored thread's mark that holds an author name or message text. */
function hasThreadText(attrs: CommentMarkAttrs): boolean {
  return attrs.localOnly !== true && Boolean(attrs.authorName || attrs.preview);
}

/**
 * The live formatting items in `text` that hold a stored thread's author or
 * text. They are read from Yjs's item list, not from `toDelta()`: replacing
 * an attribute, or deleting the text it was on, can leave the old value in
 * the document where no delta shows it but every sync sends it.
 */
function threadTextItems(text: Y.XmlText): Y.Item[] {
  const found: Y.Item[] = [];
  for (let item = text._start; item; item = item.right) {
    if (item.deleted || !(item.content instanceof Y.ContentFormat)) continue;
    const { key, value } = item.content as { key: string; value: unknown };
    if (!isCommentMarkName(key) || typeof value !== 'object' || value === null) continue;
    if (hasThreadText(value as CommentMarkAttrs)) found.push(item);
  }
  return found;
}

/**
 * Remove the author names and message previews older versions cached on the
 * marks of stored threads, so that syncing the document sends none of them.
 * The text of a worldbuilding element's prose tabs is cleaned as well.
 * Returns whether the document changed; a clean one is not written to.
 */
export function clearCommentMarkText(doc: Y.Doc): boolean {
  const fragments = ['prosemirror', ...proseTabFragmentNames(doc)]
    .map((name) => doc.getXmlFragment(name))
    .filter((fragment) => collectTexts(fragment).some((text) => threadTextItems(text).length > 0));
  if (fragments.length === 0) return false;

  doc.transact((transaction) => {
    for (const fragment of fragments) {
      editCommentMarks(doc, fragment, (attrs) =>
        hasThreadText(attrs) ? withoutThreadText(attrs) : null
      );
      // No visible text carries what is left, so deleting it changes no text's
      // formatting.
      for (const text of collectTexts(fragment)) {
        for (const item of threadTextItems(text)) item.delete(transaction);
      }
    }
  });
  return true;
}

/**
 * Replace the attributes of every comment mark run for which `edit` returns
 * new ones, in one transaction. Returns how many runs changed.
 */
function editCommentMarks(
  doc: Y.Doc,
  fragment: Y.XmlFragment,
  edit: (attrs: CommentMarkAttrs) => CommentMarkAttrs | null
): number {
  // Collect first: formatting a run changes the delta being walked.
  const edits: { text: Y.XmlText; index: number; length: number; name: string; attrs: object }[] =
    [];
  for (const text of collectTexts(fragment)) {
    let index = 0;
    for (const op of text.toDelta() as DeltaOp[]) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1;
      for (const [name, attrs] of commentMarksOf(op)) {
        const changed = edit(attrs);
        if (changed) edits.push({ text, index, length, name, attrs: changed });
      }
      index += length;
    }
  }

  if (edits.length > 0) {
    doc.transact(() => {
      for (const { text, index, length, name, attrs } of edits) {
        text.format(index, length, { [name]: attrs });
      }
    });
  }
  return edits.length;
}
