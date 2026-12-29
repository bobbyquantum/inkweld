/**
 * Auto-Review Plugin for ProseMirror
 *
 * Handles click detection on auto-review-highlighted text and emits events
 * so the editor component can show an accept/reject popover.
 */

import {
  AUTO_REVIEW_MARK_NAME,
  type AutoReviewMarkAttrs,
} from '@inkweld/prosemirror/schema';
import { type Mark, type ResolvedPos } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

export interface AutoReviewPluginState {
  activeSuggestionId: string | null;
}

export const autoReviewPluginKey = new PluginKey<AutoReviewPluginState>(
  'autoReview'
);

export interface AutoReviewPluginCallbacks {
  onSuggestionClick?: (
    attrs: AutoReviewMarkAttrs,
    coords: { x: number; y: number }
  ) => void;
}

/**
 * The suggestion on the text that was clicked, if any. A click on the outer
 * half of its first or last letter falls next to that letter, where the mark
 * has ended, so the highlight under the pointer decides.
 */
function clickedSuggestion(
  $pos: ResolvedPos,
  event: MouseEvent
): Mark | undefined {
  const highlight =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-auto-review-id]')
      : null;
  const id = highlight?.dataset['autoReviewId'];
  const marks = id
    ? [$pos.nodeBefore, $pos.nodeAfter].flatMap(node => node?.marks ?? [])
    : $pos.marks();
  return marks.find(
    mark =>
      mark.type.name === AUTO_REVIEW_MARK_NAME &&
      (!id || mark.attrs['id'] === id)
  );
}

export function createAutoReviewPlugin(
  callbacks: AutoReviewPluginCallbacks = {}
): Plugin<AutoReviewPluginState> {
  return new Plugin<AutoReviewPluginState>({
    key: autoReviewPluginKey,

    state: {
      init(): AutoReviewPluginState {
        return { activeSuggestionId: null };
      },
      apply(tr, value): AutoReviewPluginState {
        const meta = tr.getMeta(autoReviewPluginKey) as
          Partial<AutoReviewPluginState> | undefined;
        if (meta !== undefined) {
          return { ...value, ...meta };
        }
        return value;
      },
    },

    props: {
      handleClick(view: EditorView, pos: number, event: MouseEvent): boolean {
        const { state } = view;
        const reviewMark = clickedSuggestion(state.doc.resolve(pos), event);

        if (reviewMark) {
          const attrs = reviewMark.attrs as AutoReviewMarkAttrs;
          if (attrs.id) {
            view.dispatch(
              state.tr.setMeta(autoReviewPluginKey, {
                activeSuggestionId: attrs.id,
              })
            );
            callbacks.onSuggestionClick?.(attrs, {
              x: event.clientX,
              y: event.clientY,
            });
            return true;
          }
        } else {
          const current = autoReviewPluginKey.getState(state);
          if (current?.activeSuggestionId) {
            view.dispatch(
              state.tr.setMeta(autoReviewPluginKey, {
                activeSuggestionId: null,
              })
            );
          }
        }

        return false;
      },
    },
  });
}
