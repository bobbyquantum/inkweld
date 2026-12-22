/**
 * Y.XmlFragment → ProseMirror JSON, for code that reads a document without an
 * editor or a schema (the server, on both runtimes). It returns what the
 * document stores: attributes left at their default are absent, not filled in.
 */

import type * as YModule from 'yjs';

export interface ProseMirrorJson {
  type: string;
  attrs?: Record<string, unknown>;
  content?: ProseMirrorJson[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

/**
 * y-prosemirror stores a mark that may overlap another of its type (a
 * comment) under its name and a hash: `comment--x1y2z3a=`.
 */
const HASHED_MARK_NAME = /^(.+)--[a-zA-Z0-9+/=]{8}$/;

function markToJson(key: string, value: unknown): { type: string; attrs?: Record<string, unknown> } {
  const type = HASHED_MARK_NAME.exec(key)?.[1] ?? key;
  const hasAttrs = typeof value === 'object' && value !== null && Object.keys(value).length > 0;
  return hasAttrs ? { type, attrs: { ...value } } : { type };
}

interface DeltaOp {
  insert?: unknown;
  attributes?: Record<string, unknown>;
}

function textToJson(text: YModule.XmlText): ProseMirrorJson[] {
  return (text.toDelta() as DeltaOp[]).flatMap(({ insert, attributes }) => {
    if (typeof insert !== 'string' || !insert) return [];
    const marks = Object.entries(attributes ?? {}).map(([key, value]) => markToJson(key, value));
    return [{ type: 'text', text: insert, ...(marks.length > 0 ? { marks } : {}) }];
  });
}

function childrenToJson(
  Y: typeof YModule,
  parent: YModule.XmlFragment | YModule.XmlElement,
): ProseMirrorJson[] {
  return parent.toArray().flatMap((child): ProseMirrorJson[] => {
    if (child instanceof Y.XmlElement) return [elementToJson(Y, child)];
    return child instanceof Y.XmlText ? textToJson(child) : [];
  });
}

function elementToJson(Y: typeof YModule, element: YModule.XmlElement): ProseMirrorJson {
  const attrs: Record<string, unknown> = element.getAttributes();
  const content = childrenToJson(Y, element);
  return {
    type: element.nodeName,
    ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
    ...(content.length > 0 ? { content } : {}),
  };
}

/** The top-level blocks of `fragment` as ProseMirror JSON. */
export function yjsFragmentToJson(
  Y: typeof YModule,
  fragment: YModule.XmlFragment,
): ProseMirrorJson[] {
  return childrenToJson(Y, fragment);
}
