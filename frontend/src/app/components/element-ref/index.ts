/**
 * Element Reference Module - Public API
 *
 * Re-exports all public types, services, and components for the
 * element reference and relationship system.
 */

// Models (includes utility functions) — now in models/ to prevent upward deps
export * from '../../models/element-ref.model';

// ProseMirror schema
export {
  ELEMENT_REF_NODE_NAME,
  elementRefNodeSpec,
  elementRefSchemaExtension,
  elementRefStyles,
} from './element-ref-schema';

// Extended schema for ngx-editor
export {
  buildInkweldSchema,
  extendedSchema,
  ngxEditorSchema,
} from './extended-schema';

// ProseMirror plugin
export type {
  ElementRefPluginCallbacks,
  ElementRefPluginState,
} from './element-ref-plugin';
export {
  cancelElementRef,
  createElementRefPlugin,
  deleteElementRef,
  elementRefPluginKey,
  getElementRefState,
  hasElementRef,
  insertElementRef,
  isElementRefActive,
  removeElementRefTrigger,
  resumeAfterElementRef,
  updateElementRefText,
} from './element-ref-plugin';

// Services
export { ElementRefService } from './element-ref.service';

// Components
export {
  type ElementRefAction,
  type ElementRefContextData,
  ElementRefContextMenuComponent,
} from './element-ref-context-menu/element-ref-context-menu.component';
export { ElementRefPopupComponent } from './element-ref-popup/element-ref-popup.component';
export {
  type ElementPreviewContent,
  ElementRefTooltipComponent,
  type ElementRefTooltipData,
} from './element-ref-tooltip/element-ref-tooltip.component';
