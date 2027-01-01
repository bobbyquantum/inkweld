import { taggedElementId } from '@inkweld/project-library';
import type { ElementTag, TagDefinition } from '@models/tag.model';

/**
 * Tag lists as the app reads them from the project elements doc.
 *
 * Copies of the doc edited apart (two devices, an MCP agent on a Worker)
 * merge as CRDTs, so `customTags` can end up with two entries for one id
 * and `elementTags` with two assignments of one tag to one element. `readRows`
 * joins the entries of one definition, and of the assignments readers keep the
 * first; the next write of the list stores the cleaned copy. Assignments from
 * older builds that name a document instead of its element (see
 * `taggedElementId`) are put right the same way. So do the MCP tools
 * (`backend/src/mcp/tools/tag-store.ts`).
 */

/** One definition per tag id, the first. */
export function uniqueTagDefinitions(tags: TagDefinition[]): TagDefinition[] {
  const seen = new Set<string>();
  return tags.filter(tag => {
    if (!tag || typeof tag.id !== 'string' || seen.has(tag.id)) return false;
    seen.add(tag.id);
    return true;
  });
}

/** What identifies an assignment: its element and tag, not its own id. */
export function elementTagKey(assignment: ElementTag): string | undefined {
  return assignment
    ? `${taggedElementId(assignment.elementId)}\u0000${assignment.tagId}`
    : undefined;
}

/** One assignment per element and tag, the first, with bare element ids. */
export function uniqueElementTags(assignments: ElementTag[]): ElementTag[] {
  const seen = new Set<string>();
  return assignments
    .filter(assignment => {
      const key = elementTagKey(assignment);
      if (key === undefined || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(assignment => ({
      ...assignment,
      elementId: taggedElementId(assignment.elementId),
    }));
}
