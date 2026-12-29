import { linkTarget, typedHref } from '@utils/web-addresses';
import { Plugin } from 'prosemirror-state';

/**
 * Opens a link with Ctrl+click, or Cmd+click on a Mac. A click alone puts the
 * cursor into its text. In a document that can only be read the browser opens
 * links by itself.
 */
export function createOpenLinkPlugin(): Plugin {
  return new Plugin({
    props: {
      handleClick: (view, _pos, event) => {
        if (!view.editable || !(event.ctrlKey || event.metaKey)) return false;
        const link = (event.target as Element).closest('a[href]');
        const target = linkTarget(typedHref(link?.getAttribute('href')));
        if (!target) return false;
        window.open(target, '_blank', 'noopener,noreferrer');
        return true;
      },
    },
  });
}
