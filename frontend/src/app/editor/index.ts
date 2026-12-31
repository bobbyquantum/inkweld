/**
 * Editor plugins re-export barrel.
 *
 * document.service.ts imports ProseMirror plugin factories from here instead
 * of reaching directly into components/. The plugins themselves still live
 * alongside their UI siblings in components/ (where they share types and
 * services) — this barrel is purely a layering adapter so the service layer
 * has a stable, non-component import path.
 */

export { createAutoReviewPlugin } from '@components/auto-review-panel/auto-review-plugin';
export { createCommentPlugin } from '@components/comment-mark/comment-plugin';
export {
  castOf,
  type ConversationPluginOptions,
  createConversationPlugin,
  type Speaker,
  type SpeakerClickEvent,
} from '@components/conversation';
export { createClipboardPlugin } from '@components/editor-clipboard/clipboard-plugin';
export { createCopyPlugin } from '@components/editor-clipboard/copy-plugin';
export { createHistoryPlugin } from '@components/editor-history';
export { createUndoInputRulePlugin } from '@components/editor-input-rules/undo-input-rule-plugin';
export { nextCellOrNewRow } from '@components/editor-shortcuts/editor-commands';
export { createKeyboardShortcutsPlugin } from '@components/editor-shortcuts/editor-shortcuts-plugin';
export { createOpenLinkPlugin } from '@components/editor-shortcuts/open-link-plugin';
export { createPasteColorPlugin } from '@components/editor-shortcuts/paste-color-plugin';
export { ElementRefService } from '@components/element-ref/element-ref.service';
export {
  cancelElementRef,
  createElementRefPlugin,
  deleteElementRef,
  type ElementRefPluginCallbacks,
  elementRefPluginKey,
  type ElementRefPluginState,
  getElementRefState,
  hasElementRef,
  insertElementRef,
  isElementRefActive,
  removeElementRefTrigger,
  updateElementRefText,
} from '@components/element-ref/element-ref-plugin';
export { createFindPlugin } from '@components/find-in-document/find-plugin';
export {
  createImagePastePlugin,
  extractMediaId,
  generateMediaId,
  isMediaUrl,
} from '@components/image-paste/image-paste-plugin';
export { type ImagePasteHost } from '@components/image-paste/pasted-images';
export {
  createWritingModesPlugin,
  getWritingModes,
  setWritingModes,
  type WritingModes,
} from '@components/writing-modes';
