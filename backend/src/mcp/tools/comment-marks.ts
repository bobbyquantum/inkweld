/**
 * Comment marks in a document's Yjs fragment, for the MCP comment tools.
 *
 * A comment thread lives in two places: its messages and resolved state in
 * the `comment_threads` / `comment_messages` tables, and a `comment` mark on
 * the text it is attached to. The mark only caches a short preview, the
 * message count and the resolved flag so the editor can draw it offline; the
 * app refreshes that cache after every reply or resolve, and the MCP tools
 * do the same here.
 *
 * Comment marks may overlap (`excludes: ''`), so y-prosemirror stores each
 * one under `comment--<hash>` rather than `comment`. Both forms are matched.
 */
import * as Y from 'yjs';

/** The attributes of a comment mark, as y-prosemirror stores them. */
export type CommentMarkAttrs = Record<string, unknown> & { commentId?: unknown };

/** Length of the preview the app caches on a mark (see the frontend comment service). */
const PREVIEW_LENGTH = 100;

interface DeltaOp {
  insert: unknown;
  attributes?: Record<string, unknown>;
}

/** True for a Yjs text attribute that holds a comment mark. */
export function isCommentMarkName(name: string): boolean {
  return name === 'comment' || name.startsWith('comment--');
}

/** The preview the app would cache for a message: its first 100 characters. */
export function commentPreview(text: string): string {
  return text.length > PREVIEW_LENGTH ? text.substring(0, PREVIEW_LENGTH) + '…' : text;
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

/**
 * Find every comment mark in `fragment`, keyed by commentId, with the text
 * each one covers.
 */
export function findCommentAnchors(fragment: Y.XmlFragment): Map<string, CommentAnchor> {
  const parts = new Map<string, { runs: string[]; attrs: CommentMarkAttrs }>();
  const flush = (open: Map<string, string>, id: string) => {
    const run = open.get(id);
    if (run !== undefined) parts.get(id)?.runs.push(run);
    open.delete(id);
  };

  for (const text of collectTexts(fragment)) {
    // The stretch of text each comment covers so far in this text node.
    const open = new Map<string, string>();
    for (const op of text.toDelta() as DeltaOp[]) {
      const here = new Set<string>();
      if (typeof op.insert === 'string') {
        for (const [, attrs] of commentMarksOf(op)) {
          if (typeof attrs.commentId !== 'string' || !attrs.commentId) continue;
          const id = attrs.commentId;
          here.add(id);
          if (!parts.has(id)) parts.set(id, { runs: [], attrs });
          open.set(id, (open.get(id) ?? '') + op.insert);
        }
      }
      for (const id of [...open.keys()]) if (!here.has(id)) flush(open, id);
    }
    for (const id of [...open.keys()]) flush(open, id);
  }

  const anchors = new Map<string, CommentAnchor>();
  for (const [id, { runs, attrs }] of parts) {
    anchors.set(id, { text: runs.join(' ').replaceAll(/\s+/g, ' ').trim(), attrs });
  }
  return anchors;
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
  // Collect first: formatting a run changes the delta being walked.
  const edits: { text: Y.XmlText; index: number; length: number; name: string; attrs: object }[] =
    [];
  for (const text of collectTexts(fragment)) {
    let index = 0;
    for (const op of text.toDelta() as DeltaOp[]) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1;
      for (const [name, attrs] of commentMarksOf(op)) {
        if (attrs.commentId === commentId) {
          edits.push({ text, index, length, name, attrs: { ...attrs, ...updates } });
        }
      }
      index += length;
    }
  }

  if (edits.length > 0) {
    doc.transact(() => {
      for (const edit of edits) {
        edit.text.format(edit.index, edit.length, { [edit.name]: edit.attrs });
      }
    });
  }
  return edits.length;
}
