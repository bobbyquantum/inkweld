/**
 * Canonical Inkweld ProseMirror XML format — entry point.
 *
 * This module is the **single source of truth** for converting
 * between Inkweld's ProseMirror XML wire format and Y.XmlFragment
 * structures. Both runtimes (Bun + Cloudflare Workers backend, Angular
 * frontend) import from here so that all conversions stay byte-for-byte
 * compatible.
 */

export {
  decodeXmlEntities,
  escapeXmlAttr,
  escapeXmlText,
  skipTopLevelWhitespace,
} from './entities';
export {
  BLOCK_NODE_NAMES,
  LINK_ATTR_NAMES,
  MARK_TO_TAG,
  NODE_TAG_ALIASES,
  TAG_TO_MARK,
} from './tags';
export {
  parseAttrValue,
  parseXmlToYjsNodes,
  type MarkMap,
  type YxmlNode,
} from './parser';
export {
  applyXmlToYjsFragment,
  serializeYjsFragmentToXml,
  serializeYjsNodeToXml,
} from './serializer';
export { xmlContentToText } from './text';
export { type ProseMirrorJson, yjsFragmentToJson } from './json';
export {
  SECTION_OPERATIONS,
  describeSection,
  findSection,
  outlineSections,
  readSectionBlocks,
  sectionEditRange,
  sectionXml,
  type DocumentSection,
  type SectionAddress,
  type SectionBlock,
  type SectionLookup,
  type SectionOperation,
} from './sections';
export {
  parseXmlToAst,
  parseAttrValue as parseAstAttrValue,
  type AstElement,
  type AstNode,
  type AstText,
} from './ast';
export { typedMarkAttrs, typedNodeAttrs } from './typed-attrs';
export {
  MARK_NAMES,
  NODE_CHILDREN,
  describeMarkdownLoss,
  describeUnreadableXml,
  describeWrongChildren,
} from './content-check';
