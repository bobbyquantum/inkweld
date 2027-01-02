import { parseProseAddress } from '@inkweld/project-library';
import type { ProjectActivityEvent } from '@models/activity-event';
import { snapshotElementId } from '@services/local/local-snapshot.service';

import { isAutoSnapshotName } from './auto-snapshot-name';

/**
 * Translate function shape expected by {@link describeActivityEvent}.
 *
 * Mirrors `TranslocoService.translate(key, params)` so this helper stays
 * UI-framework-agnostic and unit-testable without Transloco plumbing.
 */
export type ActivityTranslateFn = (
  key: string,
  params?: Record<string, unknown>
) => string;

/** Key under which each event type's description is stored. */
const KEY_PREFIX = 'project.activity.events';

/**
 * A single piece of an activity description. `text` is the localized string.
 * When `kind` is `'entity'` the piece is the referenced entity's name and may
 * be rendered as an interactive link (see the project activity tab); the other
 * kinds are plain prose.
 */
export interface ActivityDescriptionSegment {
  text: string;
  kind: 'who' | 'entity' | 'text';
}

/** The parts of an event its description depends on. */
type DescribedEvent = Pick<ProjectActivityEvent, 'eventType' | 'entityName'> &
  Partial<Pick<ProjectActivityEvent, 'metadata'>>;

/**
 * The element that `event` is about. A comment and a snapshot have ids of
 * their own; the text that they belong to stands in their metadata, as
 * `username:slug:elementId`.
 */
export function elementIdOf(
  event: Pick<ProjectActivityEvent, 'entityId' | 'metadata'>
): string | null {
  const text = event.metadata?.['documentId'];
  if (typeof text !== 'string') return event.entityId;
  return snapshotElementId(parseProseAddress(text).documentId);
}

/**
 * The names that the sentence about `event` holds. A comment is stored without
 * one and a snapshot with its own, so with the `element` whose text they
 * belong to the sentence names that. The name that the app gives its automatic
 * snapshots says no more.
 */
function resolveNames(
  event: DescribedEvent,
  element?: { name: string }
): { entity: string; snapshot: string } {
  const stored = event.entityName ?? '';
  if (!element) return { entity: stored, snapshot: '' };
  switch (event.eventType) {
    case 'comment_thread_created':
    case 'comment_reply_added':
      return { entity: element.name, snapshot: '' };
    case 'snapshot_created':
      return {
        entity: element.name,
        snapshot: isAutoSnapshotName(stored) ? '' : stored,
      };
    default:
      return { entity: stored, snapshot: '' };
  }
}

/** Resolve the "who" display label shared by every description. */
function resolveWho(
  event: Pick<ProjectActivityEvent, 'username' | 'actorLabel'>,
  t: ActivityTranslateFn
): string {
  return event.username ?? event.actorLabel ?? t('someone');
}

/**
 * Determine which translation key describes `event`. Each event type has a
 * "named" variant (used when the entity's name is known) and a `*_generic`
 * fallback (used when it isn't). Events that don't reference a specific
 * entity (collaborator_joined, elements_reorganized) use a single key.
 */
function resolveKey(
  event: DescribedEvent,
  names: { entity: string; snapshot: string }
): string {
  const named = (n: string, g: string) =>
    names.entity ? `${KEY_PREFIX}.${n}` : `${KEY_PREFIX}.${g}`;
  const single = (k: string) => `${KEY_PREFIX}.${k}`;

  switch (event.eventType) {
    case 'document_edit':
      return named('document_edit', 'document_edit_generic');
    case 'snapshot_created':
      return names.snapshot
        ? single('snapshot_created_named')
        : named('snapshot_created', 'snapshot_created_generic');
    case 'comment_thread_created':
      return named('comment_thread_created', 'comment_thread_created_generic');
    case 'comment_reply_added':
      return named('comment_reply_added', 'comment_reply_added_generic');
    case 'file_published':
      return named('file_published', 'file_published_generic');
    case 'collaborator_invited':
      return named('collaborator_invited', 'collaborator_invited_generic');
    case 'collaborator_joined':
      return single('collaborator_joined');
    case 'collaborator_role_changed':
      return named(
        'collaborator_role_changed',
        'collaborator_role_changed_generic'
      );
    case 'collaborator_removed':
      return named('collaborator_removed', 'collaborator_removed_generic');
    case 'element_created':
      return event.metadata?.['restored']
        ? named('element_restored', 'element_restored_generic')
        : named('element_created', 'element_created_generic');
    case 'element_renamed':
      return named('element_renamed', 'element_renamed_generic');
    case 'element_deleted':
      return event.metadata?.['trashed']
        ? named('element_trashed', 'element_trashed_generic')
        : named('element_deleted', 'element_deleted_generic');
    case 'elements_reorganized':
      return single('elements_reorganized');
    case 'element_tagged':
      return named('element_tagged', 'element_tagged_generic');
    case 'worldbuilding_updated':
      return named('worldbuilding_updated', 'worldbuilding_updated_generic');
    case 'relationship_created':
      return named('relationship_created', 'relationship_created_generic');
    case 'relationship_deleted':
      return named('relationship_deleted', 'relationship_deleted_generic');
    default: {
      // Compile-time exhaustiveness guard: the `never` assignment fails to
      // type-check if a new ActivityEventType is added without a
      // corresponding case above. We throw at runtime so an unexpected
      // event type (e.g. a newer backend talking to an older frontend)
      // surfaces loudly instead of silently rendering the "unknown" key.
      const _exhaustive: never = event.eventType;
      throw new Error(`Unhandled activity event type: ${String(_exhaustive)}`);
    }
  }
}

/**
 * Build a human-readable, localized description for a single activity event as
 * a list of segments. A renderer can turn the `'entity'` segment into an
 * interactive element link without parsing free-form prose.
 *
 * Used by both the project-scoped activity tab and the cross-project home
 * "what's new" widget so the two renderers never drift apart. The `who`
 * placeholder is the resolved username, the MCP key display name, or the
 * localized "Someone" fallback (looked up via the bare `someone` key).
 *
 * @param event - The activity event to describe.
 * @param t - Transloco-style translate function.
 * @param element - The element that it is about (see {@link elementIdOf}),
 *   when the caller knows it and it is still in the project.
 */
export function describeActivityEventSegments(
  event: Pick<ProjectActivityEvent, 'username' | 'actorLabel'> & DescribedEvent,
  t: ActivityTranslateFn,
  element?: { name: string }
): ActivityDescriptionSegment[] {
  const names = resolveNames(event, element);
  const placeholders: Record<string, ActivityDescriptionSegment> = {
    who: { text: resolveWho(event, t), kind: 'who' },
    name: { text: names.entity, kind: 'entity' },
    snapshot: { text: names.snapshot, kind: 'text' },
  };

  // Each placeholder is translated as its own key between two marks, so that
  // the sentence falls apart again into who, entity and text wherever the
  // translation has put them: every second piece is a placeholder.
  const sentence = t(
    resolveKey(event, names),
    Object.fromEntries(
      Object.keys(placeholders).map(key => [key, `${MARK}${key}${MARK}`])
    )
  );
  return sentence
    .split(MARK)
    .map((piece, index): ActivityDescriptionSegment =>
      index % 2 === 1 ? placeholders[piece] : { text: piece, kind: 'text' }
    )
    .filter(({ text }) => text !== '');
}

/** Stands around a placeholder's key; no translation has it. */
const MARK = '\u0000';

/**
 * Build a human-readable, localized description for a single activity event as
 * a plain string (the joined segments). Kept in sync with
 * {@link describeActivityEventSegments} so callers can switch between a flat
 * string and the segmented form without changing keys or translations.
 *
 * @param event - The activity event to describe.
 * @param t - Transloco-style translate function.
 */
export function describeActivityEvent(
  event: Pick<ProjectActivityEvent, 'username' | 'actorLabel'> & DescribedEvent,
  t: ActivityTranslateFn
): string {
  return describeActivityEventSegments(event, t)
    .map(s => s.text)
    .join('');
}
