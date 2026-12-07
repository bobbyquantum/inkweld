/**
 * Backend XML utility re-exports.
 *
 * The canonical implementation now lives in `@inkweld/prosemirror/xml`
 * so that backend (Bun + Cloudflare Workers) and frontend (browser)
 * share a single byte-for-byte compatible parser/serializer pair.
 */

import * as Y from 'yjs';
import { serializeYjsFragmentToXml, serializeYjsNodeToXml } from '@inkweld/prosemirror/xml';

export {
  decodeXmlEntities,
  skipTopLevelWhitespace,
  xmlContentToText,
} from '@inkweld/prosemirror/xml';

/**
 * Serialize a document's `prosemirror` fragment to Inkweld XML.
 *
 * Never use `fragment.toString()` for this: Yjs writes mark attributes
 * unescaped, so a comment whose cached preview holds a `"` and a `<` yields
 * broken XML, and the markdown conversion then drops the rest of the
 * document. The canonical serializer escapes every attribute and is the
 * round-trip pair of `parseXmlToYjsNodes`.
 *
 * On Workers the MCP runtime hands out a wrapper whose `toString()` returns
 * the XML the Durable Object already serialized this way, so anything that
 * is not a real `Y.XmlFragment` is passed through.
 */
export function yjsFragmentToXml(fragment: { toString(): string }): string {
  return fragment instanceof Y.XmlFragment
    ? serializeYjsFragmentToXml(Y, fragment)
    : fragment.toString();
}

/** One top-level child of a fragment, serialized like `yjsFragmentToXml`. */
export function yjsNodeToXml(node: unknown): string {
  return serializeYjsNodeToXml(Y, node);
}
