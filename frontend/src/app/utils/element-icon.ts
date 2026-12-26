import { ElementType } from '@inkweld/index';

/**
 * Material icon for an element in a list, the same one the project tree
 * shows. `schemaIcon` is the live icon of a worldbuilding element's schema.
 */
export function elementIcon(
  element: { type: ElementType; metadata?: Readonly<Record<string, string>> },
  schemaIcon?: string | null
): string {
  switch (element.type) {
    case ElementType.Folder:
      return 'folder';
    case ElementType.Worldbuilding:
      return schemaIcon || 'category';
  }
  // Scenes, conversations and maps carry their own icon
  const own = element.metadata?.['icon'];
  if (own) return own;
  switch (element.type) {
    case ElementType.RelationshipChart:
      return 'hub';
    case ElementType.Canvas:
      return 'dashboard';
    case ElementType.Timeline:
      return 'timeline';
    case ElementType.VisualNovel:
      return 'theater_comedy';
    default:
      return 'description';
  }
}
