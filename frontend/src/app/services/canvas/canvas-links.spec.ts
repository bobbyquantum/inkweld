import type { CanvasObject } from '@models/canvas.model';
import type { ElementRelationship } from '@models/element-ref.model';
import type { RelationshipService } from '@services/relationship/relationship.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CanvasLinks } from './canvas-links';

const pin = (id: string, relationshipId?: string) =>
  ({ id, type: 'pin', relationshipId }) as CanvasObject;

const region = (id: string, relationshipId?: string) =>
  ({ id, type: 'shape', relationshipId }) as CanvasObject;

const text = { id: 'title', type: 'text' } as CanvasObject;

const relationship = (id: string, note?: string): ElementRelationship => ({
  id,
  sourceElementId: 'map',
  targetElementId: 'harbour',
  relationshipTypeId: 'canvas-pin',
  note,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
});

describe('CanvasLinks', () => {
  /** The relationships of the project. */
  let stored: ElementRelationship[];
  const service = {
    getAllRelationships: vi.fn(() => stored),
    removeRelationships: vi.fn((ids: readonly string[]) => {
      stored = stored.filter(r => !ids.includes(r.id));
    }),
    restoreRelationships: vi.fn((back: readonly ElementRelationship[]) => {
      stored = [...stored, ...back];
    }),
  };
  const relationships = vi.fn(() => service as unknown as RelationshipService);
  let links: CanvasLinks;

  const ids = () => stored.map(r => r.id);

  beforeEach(() => {
    vi.clearAllMocks();
    links = new CanvasLinks(relationships);
    stored = [
      relationship('r1', 'The old harbour'),
      relationship('r2'),
      relationship('friends'),
    ];
  });

  it('takes away what belongs to the links that go, and brings it back', () => {
    const before = [pin('a', 'r1'), text, region('b', 'r2')];
    links.follow(before, [text]);
    expect(ids()).toEqual(['friends']);
    expect(service.removeRelationships).toHaveBeenCalledTimes(1);

    links.follow([text], before);
    expect(stored).toEqual([
      relationship('friends'),
      relationship('r1', 'The old harbour'),
      relationship('r2'),
    ]);
    expect(service.restoreRelationships).toHaveBeenCalledTimes(1);
  });

  it('follows a link that is changed on an object that stays', () => {
    const [before, after] = [[pin('a', 'r1')], [pin('a', 'r2')]];
    links.follow(before, after);
    expect(ids()).toEqual(['r2', 'friends']);

    links.follow(after, before);
    expect(ids()).toEqual(['friends', 'r1']);

    links.follow(before, [pin('a')]);
    expect(ids()).toEqual(['friends']);
  });

  it('keeps a relationship while any object has it', () => {
    links.follow([pin('a', 'r1'), pin('b', 'r1')], [pin('b', 'r1')]);
    expect(ids()).toEqual(['r1', 'r2', 'friends']);
  });

  it('asks for nothing while no link comes or goes', () => {
    const objects = [pin('a', 'r1'), text];
    links.follow(objects, objects);
    links.follow(objects, [pin('a', 'r1')]);
    links.follow([text], [text, pin('new', 'just-made')]);
    expect(relationships).not.toHaveBeenCalled();
  });

  it('brings back nothing that somebody has removed by hand', () => {
    // Before the pin went
    stored = [];
    links.follow([pin('a', 'r1')], []);
    links.follow([], [pin('a', 'r1')]);
    expect(stored).toEqual([]);

    // After the pin was brought back
    stored = [relationship('r2')];
    links.follow([pin('b', 'r2')], []);
    links.follow([], [pin('b', 'r2')]);
    expect(ids()).toEqual(['r2']);
    stored = [];
    links.follow([pin('b', 'r2')], []);
    links.follow([], [pin('b', 'r2')]);
    expect(stored).toEqual([]);
  });

  it('forgets what cannot come back any more', () => {
    links.follow([pin('a', 'r1')], []);
    links.forget();
    links.follow([], [pin('a', 'r1')]);
    expect(ids()).toEqual(['r2', 'friends']);
  });
});
