/**
 * Server-side auto-review service.
 *
 * Loads a Yjs document, extracts paragraph text with position mapping,
 * calls the OpenAI-compatible LLM for corrections, finds the words they
 * are about in the document as it is by then (`auto-review-placement`),
 * and surgically applies `auto_review` marks to them via
 * `Y.XmlText.format()`. Documents are opened with `openEditableDocument`:
 * on Bun the live Y.Doc (its `update` listener broadcasts to connected
 * clients), on Workers a copy whose changes are sent to the project's
 * Durable Object, which broadcasts them. Every method takes an optional
 * `DocumentRuntime`; without one it uses the Bun path.
 *
 * Re-running a review clears all existing `auto_review` marks first.
 */

import type * as YModule from 'yjs';
import {
  asString,
  findAgain,
  placeCorrections,
  textOf,
  type LintSuggestion,
  type ParagraphInfo,
  type TextPlace,
} from './auto-review-placement';
import { openAILintService } from './openai-lint.service';
import { openEditableDocument, type DocumentRuntime } from './yjs-document-access';
import { YjsWorkerService } from './yjs-worker.service';
import { logger } from './logger.service';
import { autoReviewRejectionService, type RejectionContext } from './auto-review-rejection.service';
import { projectService } from './project.service';
import type { DatabaseInstance } from '../types/context';

/** ProseMirror/Yjs mark name for lint errors — must match `AUTO_REVIEW_MARK_NAME` in @inkweld/prosemirror/schema. */
const AUTO_REVIEW_MARK_NAME = 'auto_review';

const autoReviewLog = logger.child('AutoReviewDoc');

/** What became of a suggestion that was accepted. */
export type AcceptOutcome = 'accepted' | 'changed' | 'missing';

export interface LintReviewResult {
  suggestions: LintSuggestion[];
  /** Number of existing marks that were cleared. */
  clearedMarks: number;
}

interface DeltaOp {
  insert: string;
  attributes?: Record<string, Record<string, unknown>>;
}

/**
 * y-prosemirror stores "overlapping" marks (marks whose `excludes` spec is
 * `''`, like `auto_review`) under a hashed attribute key
 * `auto_review--<8charhash>` instead of the bare mark name. Marks written
 * directly by the backend via `Y.XmlText.format()` use the bare key
 * `auto_review`. This helper finds the mark key + attrs under either form
 * so lookups work regardless of who wrote the mark.
 *
 * @returns `{ key, attrs }` or `undefined` if no auto_review mark is
 *          present on this delta op.
 */
function getAutoReviewMarkKeyAndAttrs(
  op: DeltaOp
): { key: string; attrs: Record<string, unknown> } | undefined {
  const attrs = op.attributes;
  if (!attrs) return undefined;
  // Bare key (backend-written).
  if (attrs[AUTO_REVIEW_MARK_NAME]) {
    return { key: AUTO_REVIEW_MARK_NAME, attrs: attrs[AUTO_REVIEW_MARK_NAME] };
  }
  // Hashed key (y-prosemirror-written): auto_review--<8chars>
  for (const key of Object.keys(attrs)) {
    if (key.startsWith(`${AUTO_REVIEW_MARK_NAME}--`)) {
      return { key, attrs: attrs[key] };
    }
  }
  return undefined;
}

/** Convenience wrapper — returns just the attrs (or undefined). */
function getAutoReviewMarkAttrs(op: DeltaOp): Record<string, unknown> | undefined {
  return getAutoReviewMarkKeyAndAttrs(op)?.attrs;
}

/**
 * The blocks that hold text; all others hold blocks (lists, quotes, tables,
 * conversations). Preformatted text (`code_block`) is missing on purpose: it
 * takes no marks, and the editor deletes a block whose content it can't show.
 */
const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'dialogue', 'parenthetical']);

/** Collect the text of every block in document order, leaving out blank ones. */
function extractParagraphs(
  Y: typeof YModule,
  node: YModule.XmlElement | YModule.XmlFragment
): ParagraphInfo[] {
  const paragraphs: ParagraphInfo[] = [];
  for (let i = 0; i < node.length; i++) {
    const child = node.get(i);
    if (!(child instanceof Y.XmlElement)) continue;
    if (!TEXT_BLOCKS.has(child.nodeName)) {
      paragraphs.push(...extractParagraphs(Y, child));
      continue;
    }
    const paragraph = readParagraph(Y, child);
    if (paragraph.text.trim()) paragraphs.push(paragraph);
  }
  return paragraphs;
}

/** The inline content of a block as text, with the place of each character. */
function readParagraph(Y: typeof YModule, block: YModule.XmlElement): ParagraphInfo {
  const paragraph: ParagraphInfo = { text: '', places: [] };
  const append = (text: string, placeOf: (offset: number) => TextPlace | null) => {
    paragraph.text += text;
    for (let offset = 0; offset < text.length; offset++) paragraph.places.push(placeOf(offset));
  };

  for (let i = 0; i < block.length; i++) {
    const child = block.get(i);
    if (child instanceof Y.XmlText) {
      append(textOf(child), (offset) => ({ textNode: child, offset }));
    } else if (child instanceof Y.XmlElement) {
      // An elementRef chip reads as its name. A line break ends the line, and
      // so does a picture.
      const isChip = child.nodeName === 'elementRef';
      append(isChip ? asString(child.getAttribute('displayText')) : '\n', () => null);
    }
  }
  return paragraph;
}

/**
 * Walk every `Y.XmlText` in the fragment once (de-duplicated via a
 * visited-set) and call `fn` on each. Returns the first non-null `fn`
 * result, or `null` if none matched. Extracted to deduplicate the
 * near-identical find/info/replace/remove walks that SonarCloud flagged.
 */
function walkXmlTexts<T>(
  Y: typeof YModule,
  fragment: YModule.XmlFragment,
  fn: (text: YModule.XmlText) => T | null
): T | null {
  const visited = new Set<YModule.XmlText>();
  const walk = (node: YModule.XmlElement | YModule.XmlFragment): T | null => {
    for (let i = 0; i < node.length; i++) {
      const child = node.get(i);
      if (child instanceof Y.XmlText) {
        if (visited.has(child)) continue;
        visited.add(child);
        const result = fn(child);
        if (result !== null) return result;
      } else if (child instanceof Y.XmlElement) {
        const result = walk(child);
        if (result !== null) return result;
      }
    }
    return null;
  };
  return walk(fragment);
}

/**
 * Remove all `auto_review` marks from every XmlText in the fragment.
 * Returns the count of marks removed (approximate — based on delta scan).
 */
function clearLintMarks(Y: typeof YModule, fragment: YModule.XmlFragment): number {
  let cleared = 0;
  const visited = new Set<YModule.XmlText>();

  const walk = (node: YModule.XmlElement | YModule.XmlFragment) => {
    for (let i = 0; i < node.length; i++) {
      const child = node.get(i);
      if (child instanceof Y.XmlText) {
        if (visited.has(child)) continue;
        visited.add(child);
        cleared += clearMarksFromText(Y, child);
      } else if (child instanceof Y.XmlElement) {
        walk(child);
      }
    }
  };
  walk(fragment);
  return cleared;
}

function clearMarksFromText(Y: typeof YModule, text: YModule.XmlText): number {
  const delta = text.toDelta() as DeltaOp[];
  let cleared = 0;
  let offset = 0;

  for (const op of delta) {
    const len = op.insert?.length ?? 0;
    // Clear ALL auto_review marks on this run — both the bare key
    // (backend-written) and any hashed keys (y-prosemirror-written).
    // Both can coexist on the same op after a client re-serialisation.
    const attrs = op.attributes;
    if (attrs) {
      const keysToRemove: Record<string, null> = {};
      for (const key of Object.keys(attrs)) {
        if (key === AUTO_REVIEW_MARK_NAME || key.startsWith(`${AUTO_REVIEW_MARK_NAME}--`)) {
          keysToRemove[key] = null;
        }
      }
      if (Object.keys(keysToRemove).length > 0) {
        text.format(offset, len, keysToRemove);
        cleared++;
      }
    }
    offset += len;
  }
  return cleared;
}

/**
 * Apply a single suggestion as a `auto_review` mark on the Y.XmlText.
 * Uses `format()` to surgically add the mark without disturbing
 * surrounding text or CRDT object identity.
 */
function applySuggestionMark({ textNode, offset }: TextPlace, suggestion: LintSuggestion): void {
  textNode.format(offset, suggestion.originalText.length, {
    [AUTO_REVIEW_MARK_NAME]: {
      id: suggestion.id,
      message: suggestion.message,
      suggestion: suggestion.suggestion,
      category: suggestion.category,
      severity: suggestion.severity,
      original: suggestion.originalText,
    },
  });
}

export interface ElementRefInfo {
  elementId: string;
  elementType: string;
  displayText: string;
  originalName: string;
}

/**
 * Walk a Y.XmlFragment collecting all elementRef nodes (inline references
 * to characters, locations, worldbuilding entries, etc.). These are passed
 * to the LLM as context so it doesn't flag proper nouns as errors and can
 * check consistency with referenced elements.
 */
function extractElementRefs(Y: typeof YModule, fragment: YModule.XmlFragment): ElementRefInfo[] {
  const refs: ElementRefInfo[] = [];
  const walk = (node: YModule.XmlElement | YModule.XmlFragment) => {
    for (let i = 0; i < node.length; i++) {
      const child = node.get(i);
      if (child instanceof Y.XmlElement) {
        if (child.nodeName === 'elementRef') {
          const attrs = child.getAttributes();
          refs.push({
            elementId: String(attrs.elementId ?? ''),
            elementType: String(attrs.elementType ?? ''),
            displayText: String(attrs.displayText ?? ''),
            originalName: String(attrs.originalName ?? ''),
          });
        }
        walk(child);
      }
    }
  };
  walk(fragment);
  return refs;
}

export class AutoReviewService {
  /**
   * Run an auto-review on a document: ask the LLM about its text, clear the
   * existing auto-review marks and apply new ones.
   */
  async reviewDocument(
    db: DatabaseInstance,
    documentId: string,
    style: string,
    level: string,
    runtime?: DocumentRuntime
  ): Promise<LintReviewResult> {
    const Y = await import('yjs');

    if (!(await openAILintService.isAiEnabled(db))) {
      throw new Error('AI auto-review is not configured');
    }

    // The model reads a copy. It takes up to two minutes, and meanwhile people
    // go on writing in the document, or leave it, and the server drops it.
    const seen = new Y.Doc();
    const { doc } = await openEditableDocument(documentId, runtime);
    Y.applyUpdate(seen, Y.encodeStateAsUpdate(doc));
    const fragment = seen.getXmlFragment('prosemirror');

    const paragraphs = extractParagraphs(Y, fragment);
    autoReviewLog.info(`Reviewing ${paragraphs.length} paragraphs for ${documentId}`);
    // Providers refuse an empty message.
    if (paragraphs.length === 0) return { suggestions: [], clearedMarks: 0 };

    // Extract element references for LLM context (characters, locations, etc.)
    const elementRefs = extractElementRefs(Y, fragment);

    // Fetch previously rejected suggestions for this document so the LLM
    // doesn't repeat them.
    const parts = documentId.split(':');
    const [username, projectSlug] = parts;
    const bareElementId = parts[2]?.replace(/\/$/, '') ?? '';
    const project = await projectService.findByUsernameAndSlug(db, username, projectSlug);
    let rejections: RejectionContext[] = [];
    if (project) {
      rejections = await autoReviewRejectionService.getRejections(db, project.id, bareElementId);
      if (rejections.length > 0) {
        autoReviewLog.info(`Found ${rejections.length} prior rejections for ${documentId}`);
      }
    }

    // Single LLM call with the full document for coherent context. When it
    // fails, so does the review: the marks of the last one stay, and the
    // writer is told, instead of reading that there is nothing to improve.
    const { corrections } = await openAILintService.processDocument(
      db,
      paragraphs.map((p) => p.text),
      style,
      level,
      { rejections, elementRefs }
    );
    const placed = placeCorrections(corrections, paragraphs);

    // Now mutate: clear old marks + apply new ones in a single transaction.
    const editable = await openEditableDocument(documentId, runtime);
    const suggestions: LintSuggestion[] = [];
    let cleared = 0;
    editable.doc.transact(() => {
      cleared = clearLintMarks(Y, editable.doc.getXmlFragment('prosemirror'));
      for (const one of placed) {
        const place = findAgain(Y, one, editable.doc);
        if (!place) continue;
        applySuggestionMark(place, one.suggestion);
        suggestions.push(one.suggestion);
      }
    });
    await editable.commit();

    autoReviewLog.info(
      `Review complete: ${suggestions.length} of ${corrections.length} corrections marked, ${cleared} cleared`
    );

    return { suggestions, clearedMarks: cleared };
  }

  /**
   * Clear all auto_review marks from a document (used by "dismiss all").
   */
  async clearAllMarks(documentId: string, runtime?: DocumentRuntime): Promise<number> {
    const Y = await import('yjs');
    const editable = await openEditableDocument(documentId, runtime);
    const fragment = editable.doc.getXmlFragment('prosemirror');

    let cleared = 0;
    editable.doc.transact(() => {
      cleared = clearLintMarks(Y, fragment);
    });
    await editable.commit();
    return cleared;
  }

  /**
   * Accept a suggestion: replace the marked text with the suggestion
   * and remove the mark. Nothing happens to text that has changed since it
   * was reviewed ('changed'): whoever wrote it would lose it.
   */
  async acceptSuggestion(
    documentId: string,
    suggestionId: string,
    replacement: string,
    runtime?: DocumentRuntime
  ): Promise<AcceptOutcome> {
    const namespace = runtime?.env?.YJS_PROJECTS;
    if (namespace) {
      // On a copy, a change that someone makes meanwhile would go unnoticed
      const worker = new YjsWorkerService({
        env: { YJS_PROJECTS: namespace },
        authToken: runtime?.authToken ?? '',
      });
      return worker.acceptSuggestion(documentId, suggestionId, replacement);
    }
    const Y = await import('yjs');
    const { doc } = await openEditableDocument(documentId);
    return acceptInDocument(Y, doc, suggestionId, replacement);
  }

  /**
   * Reject a suggestion: remove just this auto_review mark (keep text).
   */
  async rejectSuggestion(
    documentId: string,
    suggestionId: string,
    runtime?: DocumentRuntime
  ): Promise<boolean> {
    const Y = await import('yjs');
    const editable = await openEditableDocument(documentId, runtime);
    const fragment = editable.doc.getXmlFragment('prosemirror');

    let success = false;
    editable.doc.transact(() => {
      success = this.findAndRemoveMark(Y, fragment, suggestionId);
    });
    await editable.commit();
    return success;
  }

  /**
   * Read the mark attrs + covered text for a suggestion by ID. Used by the
   * reject route to store the rejection with full metadata.
   */
  async getSuggestionInfo(
    documentId: string,
    suggestionId: string,
    runtime?: DocumentRuntime
  ): Promise<{
    message: string;
    suggestion: string;
    category: string;
    originalText: string;
  } | null> {
    const Y = await import('yjs');
    const editable = await openEditableDocument(documentId, runtime);
    const fragment = editable.doc.getXmlFragment('prosemirror');
    return this.findMarkInfo(Y, fragment, suggestionId);
  }

  /**
   * Walk the fragment, find the auto_review mark with matching id, and
   * return its attrs + the covered text.
   */
  private findMarkInfo(
    Y: typeof YModule,
    fragment: YModule.XmlFragment,
    suggestionId: string
  ): {
    message: string;
    suggestion: string;
    category: string;
    originalText: string;
  } | null {
    return walkXmlTexts(Y, fragment, (text) => readMarkInfoFromText(text, suggestionId));
  }

  private findAndRemoveMark(
    Y: typeof YModule,
    fragment: YModule.XmlFragment,
    suggestionId: string
  ): boolean {
    return walkXmlTexts(Y, fragment, (text) => removeFromText(text, suggestionId)) !== null;
  }
}

/**
 * Find the auto_review mark with the given id, replace the text that it covers
 * with `replacement` and strip the mark. `doc` must be the document that
 * everyone writes in, not a copy: whether the text is still the one that was
 * reviewed is looked at in the same step.
 */
export function acceptInDocument(
  Y: typeof YModule,
  doc: YModule.Doc,
  suggestionId: string,
  replacement: string
): AcceptOutcome {
  return doc.transact(
    () =>
      walkXmlTexts(Y, doc.getXmlFragment('prosemirror'), (text) =>
        replaceInText(text, suggestionId, replacement)
      ) ?? 'missing'
  );
}

/**
 * Build a `null`-valued map for every auto_review attribute key on `attrs`
 * (both the bare key written by the backend and any hashed keys written by
 * y-prosemirror). Used to strip marks via `Y.XmlText.format()`/`insert()`.
 */
function buildAutoReviewNullMap(attrs: Record<string, unknown> | undefined): Record<string, null> {
  const nullMap: Record<string, null> = {};
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      if (key === AUTO_REVIEW_MARK_NAME || key.startsWith(`${AUTO_REVIEW_MARK_NAME}--`)) {
        nullMap[key] = null;
      }
    }
  }
  return nullMap;
}

/** A stretch of text that a suggestion's mark covers. */
interface MarkedRun {
  offset: number;
  text: string;
  attributes: DeltaOp['attributes'];
  mark: Record<string, unknown>;
}

/**
 * Everything the auto_review mark with the given id covers, in order. Text
 * whose formatting changes halfway (part of it bold) comes in several runs.
 */
function markedRuns(text: YModule.XmlText, suggestionId: string): MarkedRun[] {
  const runs: MarkedRun[] = [];
  let offset = 0;
  for (const op of text.toDelta() as DeltaOp[]) {
    const mark = getAutoReviewMarkAttrs(op);
    if (mark?.id === suggestionId) {
      runs.push({ offset, text: asString(op.insert), attributes: op.attributes, mark });
    }
    offset += op.insert?.length ?? 0;
  }
  return runs;
}

/**
 * Whether the text covered by a mark is what was reviewed. Someone may have
 * written in the middle of it since, or mended its end by hand. A mark made by
 * an earlier version doesn't say what it was, so it can't be checked.
 */
function isAsReviewed(runs: MarkedRun[]): boolean {
  const { original } = runs[0].mark;
  return typeof original !== 'string' || runs.map((run) => run.text).join('') === original;
}

/**
 * Replace the text covered by a auto_review mark with the given id and
 * remove the mark, unless the text has changed since it was reviewed. The
 * replacement looks like the start of what it replaces. Returns `null` if the
 * mark isn't in this text (so callers can short-circuit the shared walk
 * helper).
 */
function replaceInText(
  text: YModule.XmlText,
  suggestionId: string,
  replacement: string
): 'accepted' | 'changed' | null {
  const runs = markedRuns(text, suggestionId);
  if (runs.length === 0) return null;
  if (!isAsReviewed(runs)) return 'changed';
  // From the last on, so that the offsets before it still hold
  for (const run of runs.toReversed()) {
    text.delete(run.offset, run.text.length);
  }
  const { offset, attributes } = runs[0];
  text.insert(offset, replacement, { ...attributes, ...buildAutoReviewNullMap(attributes) });
  return 'accepted';
}

/** Remove a auto_review mark with the given id from a single XmlText. */
function removeFromText(text: YModule.XmlText, suggestionId: string): true | null {
  const runs = markedRuns(text, suggestionId);
  for (const run of runs) {
    text.format(run.offset, run.text.length, buildAutoReviewNullMap(run.attributes));
  }
  return runs.length > 0 ? true : null;
}

/** Read mark attrs + covered text for a suggestion by ID (no mutation). */
function readMarkInfoFromText(
  text: YModule.XmlText,
  suggestionId: string
): { message: string; suggestion: string; category: string; originalText: string } | null {
  const runs = markedRuns(text, suggestionId);
  if (runs.length === 0) return null;
  const { mark } = runs[0];
  return {
    message: asString(mark.message),
    suggestion: asString(mark.suggestion),
    category: asString(mark.category),
    originalText: runs.map((run) => run.text).join(''),
  };
}

export const autoReviewService = new AutoReviewService();
