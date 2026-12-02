/**
 * Groups used by the command palette (as the command's category) and by the
 * keyboard shortcut sheet (as its sections). Their order here is the order of
 * the sheet's sections.
 */
export const SHORTCUT_GROUPS = [
  'general',
  'navigation',
  'find',
  'create',
  'document',
  'view',
  'formatting',
  'blocks',
  'insert',
  'history',
  'help',
] as const;

export type ShortcutGroupId = (typeof SHORTCUT_GROUPS)[number];

/** Translation key of a group's title. */
export function shortcutGroupTitleKey(group: ShortcutGroupId): string {
  return `app.commands.categories.${group}`;
}
