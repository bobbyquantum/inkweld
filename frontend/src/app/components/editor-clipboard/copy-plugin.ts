import { isMediaUrl } from '@components/image-paste/media-url';
import { PROJECT_ATTRIBUTE } from '@components/image-paste/pasted-images';
import { DOMSerializer, type Schema } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';

/**
 * Writes what is copied for the clipboard. An image of the project says where
 * its file is, so that another project can take it over.
 */
export function createCopyPlugin(
  schema: Schema,
  getProjectKey: () => string | null
): Plugin {
  const nodes = DOMSerializer.nodesFromSchema(schema);
  const image = nodes['image'];
  nodes['image'] = node => {
    const [tag, attrs] = image(node) as [string, Record<string, unknown>];
    const isStored = isMediaUrl(node.attrs['src'] as string);
    return [
      tag,
      { ...attrs, [PROJECT_ATTRIBUTE]: isStored ? getProjectKey() : null },
    ];
  };
  return new Plugin({
    props: {
      clipboardSerializer: new DOMSerializer(
        nodes,
        DOMSerializer.marksFromSchema(schema)
      ),
    },
  });
}
