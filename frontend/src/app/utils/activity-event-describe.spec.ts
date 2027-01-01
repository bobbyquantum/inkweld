import type { ProjectActivityEvent } from '@models/activity-event';
import { describe, expect, it } from 'vitest';

import project from '../../../public/assets/i18n/en/project.json';
import {
  describeActivityEvent,
  describeActivityEventSegments,
  elementIdOf,
} from './activity-event-describe';
import { AUTO_SNAPSHOT_NAME_PREFIX } from './auto-snapshot-name';

/**
 * Minimal fake translate function: returns the key verbatim with `{{params}}`
 * interpolated, so tests can assert on the resolved key + params without
 * pulling in Transloco. This mirrors how the production code calls
 * `TranslocoService.translate(key, params)`.
 */
function fakeT(key: string, params?: Record<string, unknown>): string {
  let out = key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      out = out.replaceAll(`{{${k}}}`, String(v));
    }
  }
  return out;
}

const sentences: Record<string, string> = project.activity.events;

/** The English sentences, with their placeholders filled in. */
const english = (key: string, params?: Record<string, unknown>): string =>
  Object.entries(params ?? {}).reduce(
    (sentence, [name, value]) =>
      sentence.replaceAll(`{{${name}}}`, String(value)),
    sentences[key.split('.').at(-1)!]
  );

/** Translates every event to its resolved `who`, and plain keys to themselves. */
const whoT = (key: string, params?: Record<string, unknown>): string =>
  params ? String(params['who']) : key;

const makeEvent = (
  overrides: Partial<ProjectActivityEvent> = {}
): ProjectActivityEvent => ({
  id: 'e-1',
  projectId: 'p-1',
  userId: 'u-1',
  username: 'alice',
  actorLabel: null,
  eventType: 'document_edit',
  entityId: 'el-1',
  entityName: 'Chapter 1',
  metadata: null,
  createdAt: 1_700_000_000_000,
  ...overrides,
});

describe('describeActivityEvent', () => {
  it('uses the named variant when entityName is present', () => {
    const out = describeActivityEvent(
      makeEvent({ eventType: 'element_created', entityName: 'Hero' }),
      fakeT
    );
    expect(out).toBe('project.activity.events.element_created');
  });

  it('uses the *_generic variant when entityName is empty', () => {
    const out = describeActivityEvent(
      makeEvent({ eventType: 'element_created', entityName: null }),
      fakeT
    );
    expect(out).toBe('project.activity.events.element_created_generic');
  });

  it('resolves the who fallback to the "someone" key when both username and actorLabel are null', () => {
    const out = describeActivityEvent(
      makeEvent({
        eventType: 'document_edit',
        username: null,
        actorLabel: null,
        entityName: null,
      }),
      whoT
    );
    // who is resolved via t('someone') with no params → returns the key.
    expect(out).toBe('someone');
  });

  it('prefers actorLabel over the "someone" fallback when username is null', () => {
    const out = describeActivityEvent(
      makeEvent({
        eventType: 'document_edit',
        username: null,
        actorLabel: 'MCP Key',
        entityName: 'Doc',
      }),
      whoT
    );
    expect(out).toBe('MCP Key');
  });

  it('tells a move to or from the Trash apart from delete and create', () => {
    const describeWith = (overrides: Partial<ProjectActivityEvent>) =>
      describeActivityEvent(makeEvent(overrides), fakeT);

    expect(
      describeWith({
        eventType: 'element_deleted',
        metadata: { trashed: true },
      })
    ).toBe('project.activity.events.element_trashed');
    expect(
      describeWith({
        eventType: 'element_created',
        metadata: { restored: true },
      })
    ).toBe('project.activity.events.element_restored');
    expect(
      describeWith({
        eventType: 'element_created',
        entityName: null,
        metadata: { restored: true },
      })
    ).toBe('project.activity.events.element_restored_generic');
    expect(
      describeWith({
        eventType: 'element_deleted',
        metadata: { elementType: 'ITEM' },
      })
    ).toBe('project.activity.events.element_deleted');
  });

  it('handles every known event type with a name (named variant)', () => {
    const types: ProjectActivityEvent['eventType'][] = [
      'document_edit',
      'snapshot_created',
      'comment_thread_created',
      'comment_reply_added',
      'file_published',
      'collaborator_invited',
      'collaborator_joined',
      'collaborator_role_changed',
      'collaborator_removed',
      'element_created',
      'element_renamed',
      'element_deleted',
      'elements_reorganized',
      'element_tagged',
      'worldbuilding_updated',
      'relationship_created',
      'relationship_deleted',
    ];
    for (const eventType of types) {
      const out = describeActivityEvent(
        makeEvent({ eventType, entityName: 'X' }),
        fakeT
      );
      expect(out.startsWith('project.activity.events.')).toBe(true);
      // collaborator_joined and elements_reorganized have no *_generic variant
      expect(out).not.toContain('_generic');
    }
  });

  it('handles every known event type without a name (generic variant, where applicable)', () => {
    const types: ProjectActivityEvent['eventType'][] = [
      'document_edit',
      'snapshot_created',
      'comment_thread_created',
      'comment_reply_added',
      'file_published',
      'collaborator_invited',
      'collaborator_role_changed',
      'collaborator_removed',
      'element_created',
      'element_renamed',
      'element_deleted',
      'element_tagged',
      'worldbuilding_updated',
      'relationship_created',
      'relationship_deleted',
    ];
    for (const eventType of types) {
      const out = describeActivityEvent(
        makeEvent({ eventType, entityName: null }),
        fakeT
      );
      expect(out.endsWith('_generic')).toBe(true);
    }
  });

  it('throws on an unrecognized event type (exhaustiveness guard)', () => {
    expect(() =>
      describeActivityEvent(
        makeEvent({ eventType: 'totally_made_up' as any, entityName: null }),
        fakeT
      )
    ).toThrow(/Unhandled activity event type/);
  });
});

describe('describeActivityEventSegments', () => {
  it('recovers a who segment when the actor appears before the entity', () => {
    const t = (_key: string, params?: Record<string, unknown>) =>
      `${String(params?.['who'])} created ${String(params?.['name'])}`;
    const segments = describeActivityEventSegments(
      makeEvent({ eventType: 'element_created', entityName: 'Hero' }),
      t
    );
    expect(segments).toEqual([
      { text: 'alice', kind: 'who' },
      { text: ' created ', kind: 'text' },
      { text: 'Hero', kind: 'entity' },
    ]);
  });

  it('recovers a who segment when the actor appears after the entity', () => {
    const t = (_key: string, params?: Record<string, unknown>) =>
      `${String(params?.['name'])} was created by ${String(params?.['who'])}`;
    const segments = describeActivityEventSegments(
      makeEvent({ eventType: 'element_created', entityName: 'Hero' }),
      t
    );
    expect(segments).toEqual([
      { text: 'Hero', kind: 'entity' },
      { text: ' was created by ', kind: 'text' },
      { text: 'alice', kind: 'who' },
    ]);
  });

  it('keeps surrounding prose when both who and entity are present', () => {
    const t = (_key: string, params?: Record<string, unknown>) =>
      `[${String(params?.['who'])}] renamed [${String(params?.['name'])}] today`;
    const segments = describeActivityEventSegments(
      makeEvent({ eventType: 'element_renamed', entityName: 'Hero' }),
      t
    );
    expect(segments).toEqual([
      { text: '[', kind: 'text' },
      { text: 'alice', kind: 'who' },
      { text: '] renamed [', kind: 'text' },
      { text: 'Hero', kind: 'entity' },
      { text: '] today', kind: 'text' },
    ]);
  });

  it('emits a single text segment when the translation has no placeholders', () => {
    const t = () => 'no placeholders here';
    const segments = describeActivityEventSegments(
      makeEvent({ eventType: 'element_created', entityName: 'Hero' }),
      t
    );
    expect(segments).toEqual([{ text: 'no placeholders here', kind: 'text' }]);
  });

  describe('with the element that the event is about', () => {
    /** The sentence, with the entity in brackets. */
    const sentence = (overrides: Partial<ProjectActivityEvent>, name: string) =>
      describeActivityEventSegments(makeEvent(overrides), english, { name })
        .map(({ kind, text }) => (kind === 'entity' ? `[${text}]` : text))
        .join('');

    it.each([
      ['comment_thread_created', 'alice started a comment thread on [Two]'],
      ['comment_reply_added', 'alice replied to a comment on [Two]'],
    ] as const)('names the chapter of a %s', (eventType, expected) => {
      expect(sentence({ eventType, entityName: null }, 'Two')).toBe(expected);
    });

    it('names the chapter and the snapshot that somebody has named', () => {
      const event = {
        eventType: 'snapshot_created',
        entityName: 'Before the big cut',
      } as const;
      expect(sentence(event, 'Two')).toBe(
        'alice saved the snapshot "Before the big cut" of [Two]'
      );
    });

    it.each([`${AUTO_SNAPSHOT_NAME_PREFIX} Two — Dec 25, 2026`, null])(
      'names only the chapter of a snapshot called %s',
      entityName => {
        expect(
          sentence({ eventType: 'snapshot_created', entityName }, 'Two')
        ).toBe('alice saved a snapshot of [Two]');
      }
    );

    it('keeps the name that an item had at the time', () => {
      const event = {
        eventType: 'document_edit',
        entityName: 'Chapter 1',
      } as const;
      expect(sentence(event, 'Two')).toBe('alice edited [Chapter 1]');
    });
  });

  it('puts a snapshot name with braces into the sentence as it is', () => {
    const segments = describeActivityEventSegments(
      makeEvent({ eventType: 'snapshot_created', entityName: '{{who}}' }),
      english,
      { name: '{{snapshot}}' }
    );
    expect(segments.map(({ text }) => text).join('')).toBe(
      'alice saved the snapshot "{{who}}" of {{snapshot}}'
    );
  });
});

describe('elementIdOf', () => {
  it.each<[string, Partial<ProjectActivityEvent>, string | null]>([
    ['an edit', { entityId: 'el-1' }, 'el-1'],
    [
      'a comment',
      { entityId: 'thread-1', metadata: { documentId: 'ann:novel:el-2' } },
      'el-2',
    ],
    [
      'a comment on a text tab',
      {
        entityId: 'thread-1',
        metadata: { documentId: 'ann:novel:el-3#back%3Astory' },
      },
      'el-3',
    ],
    [
      'a snapshot taken by an assistant',
      { entityId: 'snapshot-1', metadata: { documentId: 'el-4' } },
      'el-4',
    ],
    [
      'a comment in an imported project, whose ids can hold colons',
      { entityId: 'thread-1', metadata: { documentId: 'ann:novel:scene:5' } },
      'scene:5',
    ],
    ['somebody who joined', { entityId: null }, null],
  ])('finds the element of %s', (_what, overrides, expected) => {
    expect(elementIdOf(makeEvent(overrides))).toBe(expected);
  });
});
