import { describe, expect, it } from 'vitest';

import {
  addressesLike,
  addressKey,
  addressOf,
  asideKey,
  type CopyMove,
  findMisplaced,
  isAside,
  type ListedProject,
  planMoves,
  type ProjectCopy,
} from './copy-plan';

const EARLIER = '2026-12-30T00:00:00.000Z';
const ASKED = '2026-12-31T12:00:00.000Z';
const NOW = '2026-12-31T12:00:05.000Z';

const copy = (
  projectKey: string,
  projectId?: string,
  activatedAt = EARLIER
): ProjectCopy => ({ projectKey, projectId, activatedAt });

const project = (projectKey: string, id: string): ListedProject => ({
  id,
  ...addressOf(projectKey),
});

/** Plan the moves for a list of all of Alice's projects. */
function plan(
  copies: ProjectCopy[],
  projects: ListedProject[],
  owner: string | undefined = 'alice'
): CopyMove[] {
  return planMoves(copies, { projects, owner, askedAt: ASKED }, NOW);
}

const steps = (moves: CopyMove[]) => moves.map(m => `${m.from} > ${m.to}`);

describe('addresses', () => {
  it('are written as one key and read again', () => {
    const address = { username: 'alice', slug: 'novel' };

    expect(addressKey(address)).toBe('alice/novel');
    expect(addressOf('alice/novel')).toEqual(address);
  });

  it('of copies that are set aside are told from all others', () => {
    const key = asideKey('alice/novel', 'p1');

    expect(key).toBe('alice/~p1');
    expect(isAside(key)).toBe(true);
    expect(isAside('alice/novel')).toBe(false);
    expect(isAside('alice')).toBe(false);
    // Ids of devices without a server are not always random
    expect(asideKey('alice/novel', 'local-a:b/c d')).toBe(
      'alice/~local-a-b-c-d'
    );
  });
});

describe('addressesLike', () => {
  it('begins with the address itself, and counts from there', () => {
    const slugs = addressesLike('novel');

    expect(slugs.slice(0, 3)).toEqual(['novel', 'novel-2', 'novel-3']);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs.length).toBeGreaterThan(9);
  });
});

describe('planMoves', () => {
  it('leaves copies where their projects are', () => {
    expect(
      plan(
        [copy('alice/novel', 'p1'), copy('alice/essay', 'p2')],
        [project('alice/essay', 'p2'), project('alice/novel', 'p1')]
      )
    ).toEqual([]);
  });

  it('moves a copy to where its project is listed', () => {
    expect(
      plan([copy('alice/novel', 'p1')], [project('alice/my-novel', 'p1')])
    ).toEqual([
      {
        projectId: 'p1',
        from: 'alice/novel',
        to: 'alice/my-novel',
        reason: 'moved',
      },
    ]);
  });

  it('does so for a single project, also of somebody else', () => {
    const moves = planMoves(
      [copy('bob/novel', 'p1'), copy('bob/essay', 'p2')],
      { projects: [project('bob/my-novel', 'p1')], askedAt: ASKED },
      NOW
    );

    expect(steps(moves)).toEqual(['bob/novel > bob/my-novel']);
  });

  it('leaves a copy alone of which nobody knows what it is', () => {
    expect(
      plan([copy('alice/novel')], [project('alice/my-novel', 'p1')])
    ).toEqual([]);
  });

  describe('of a copy whose project is not listed', () => {
    it('makes room when another project has its address', () => {
      expect(
        planMoves(
          [copy('bob/novel', 'p1')],
          { projects: [project('bob/novel', 'p2')], askedAt: ASKED },
          NOW
        )
      ).toEqual([
        {
          projectId: 'p1',
          from: 'bob/novel',
          to: 'bob/~p1',
          reason: 'replaced',
        },
      ]);
    });

    it('sets it aside when all projects of its owner are listed', () => {
      expect(
        plan([copy('alice/novel', 'p1')], [project('alice/essay', 'p2')])
      ).toEqual([
        {
          projectId: 'p1',
          from: 'alice/novel',
          to: 'alice/~p1',
          reason: 'absent',
        },
      ]);
    });

    it('sets the last one aside as well', () => {
      expect(steps(plan([copy('alice/novel', 'p1')], []))).toEqual([
        'alice/novel > alice/~p1',
      ]);
    });

    it.each([
      ['it is of somebody else', 'bob/novel', 'alice', 'alice/essay'],
      ['not all are listed', 'alice/novel', undefined, 'alice/essay'],
      ['somebody else has signed in', 'alice/novel', 'alice', 'bob/essay'],
    ])('leaves it when %s', (_case, at, owner, listed) => {
      const moves = planMoves(
        [copy(at, 'p1')],
        { projects: [project(listed, 'p2')], owner, askedAt: ASKED },
        NOW
      );

      expect(moves).toEqual([]);
    });
  });

  describe('of a copy that is set aside', () => {
    it('leaves it as long as its project is not listed', () => {
      expect(
        plan([copy('alice/~p1', 'p1')], [project('alice/novel', 'p2')])
      ).toEqual([]);
    });

    it('brings it back when its project is listed again', () => {
      expect(
        steps(plan([copy('alice/~p1', 'p1')], [project('alice/novel', 'p1')]))
      ).toEqual(['alice/~p1 > alice/novel']);
    });
  });

  describe('when the list is older than a copy', () => {
    const listed = [project('alice/novel', 'p1')];

    it.each([ASKED, '2026-12-31T12:00:03.000Z', NOW])(
      'leaves one that came at %s',
      activatedAt => {
        const moved = copy('alice/my-novel', 'p1', activatedAt);

        expect(plan([moved], listed)).toEqual([]);
        expect(plan([copy('alice/new', 'p9', activatedAt)], listed)).toEqual(
          []
        );
      }
    );

    it('goes by the list when the clock was ahead', () => {
      const moved = copy('alice/my-novel', 'p1', '2027-06-01T00:00:00.000Z');

      expect(steps(plan([moved], listed))).toEqual([
        'alice/my-novel > alice/novel',
      ]);
    });
  });

  describe('of several copies', () => {
    it('frees an address before it is needed', () => {
      expect(
        steps(
          plan(
            [
              copy('alice/one', 'p1'),
              copy('alice/two', 'p2'),
              copy('alice/three', 'p3'),
            ],
            [
              project('alice/two', 'p1'),
              project('alice/three', 'p2'),
              project('alice/four', 'p3'),
            ]
          )
        )
      ).toEqual([
        'alice/three > alice/four',
        'alice/two > alice/three',
        'alice/one > alice/two',
      ]);
    });

    it('sets the one aside first that has lost its address', () => {
      const moves = plan(
        [copy('alice/draft', 'p1'), copy('alice/novel', 'p2')],
        [project('alice/novel', 'p1')]
      );

      expect(moves.map(m => [m.from, m.to, m.reason])).toEqual([
        ['alice/novel', 'alice/~p2', 'replaced'],
        ['alice/draft', 'alice/novel', 'moved'],
      ]);
    });

    it('lets one step aside when two change places', () => {
      expect(
        plan(
          [copy('alice/one', 'p1'), copy('alice/two', 'p2')],
          [project('alice/two', 'p1'), project('alice/one', 'p2')]
        ).map(m => [m.from, m.to, m.projectId])
      ).toEqual([
        ['alice/one', 'alice/~p1', 'p1'],
        ['alice/two', 'alice/one', 'p2'],
        ['alice/~p1', 'alice/two', 'p1'],
      ]);
    });

    it('joins two copies of the same project', () => {
      expect(
        steps(
          plan(
            [copy('alice/novel', 'p1'), copy('alice/my-novel', 'p1')],
            [project('alice/my-novel', 'p1')]
          )
        )
      ).toEqual(['alice/novel > alice/my-novel']);
    });

    it('never moves one over a project that only this device has', () => {
      expect(
        steps(
          plan(
            [
              copy('alice/draft', 'p1'),
              copy('alice/first', 'p2'),
              copy('alice/essay', 'p3'),
              // Waits to be created on the server
              copy('alice/novel'),
            ],
            [
              project('alice/novel', 'p1'),
              // Waits for the address of the first in vain
              project('alice/draft', 'p2'),
              project('alice/essays', 'p3'),
            ]
          )
        )
      ).toEqual(['alice/essay > alice/essays']);
    });

    it('never brings two projects to one address, whatever is listed', () => {
      // Two answers of the server, between which an address was given on
      expect(
        steps(
          plan(
            [copy('alice/draft', 'p1'), copy('alice/essay', 'p2')],
            [project('alice/novel', 'p1'), project('alice/novel', 'p2')]
          )
        )
      ).toEqual(['alice/draft > alice/novel']);
    });

    it('never moves one over a copy that came after the list', () => {
      expect(
        plan(
          [copy('alice/draft', 'p1'), copy('alice/novel', 'p2', ASKED)],
          [project('alice/novel', 'p1')]
        )
      ).toEqual([]);
    });
  });

  it('loses and mixes nothing, whatever has moved where', () => {
    // The same numbers each time
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const keys = ['a', 'b', 'c', 'd', 'e', 'f'].map(slug => `alice/${slug}`);

    for (let round = 0; round < 2000; round++) {
      const free = [...keys];
      const take = () => free.splice(random(free.length), 1)[0];
      const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
      const copies = ids
        .filter(() => random(4) > 0)
        .map(id =>
          random(6) === 0
            ? copy(`alice/~${id}`, id)
            : copy(take(), random(8) === 0 ? undefined : id)
        );
      free.splice(0, free.length, ...keys);
      const listed = ids
        .filter(() => random(5) > 0)
        .map(id => project(take(), id));
      const stored = new Map(copies.map(c => [c.projectKey, c.projectId]));

      for (const { from, to, projectId } of plan(copies, listed)) {
        expect(stored.get(from)).toBe(projectId);
        expect(stored.has(to) ? stored.get(to) : projectId).toBe(projectId);
        stored.delete(from);
        stored.set(to, projectId);
      }

      const withId = copies.flatMap(c => c.projectId ?? []);
      expect(new Set([...stored.values()].filter(Boolean))).toEqual(
        new Set(withId)
      );
      const isBlocked = copies.some(c => !c.projectId);
      if (isBlocked) continue;
      const at = new Map(listed.map(p => [p.id, addressKey(p)]));
      for (const [key, id] of stored) {
        expect(key).toBe(at.get(id!) ?? `alice/~${id}`);
      }
    }
  });
});

describe('findMisplaced', () => {
  it('names the copies that are not where the server has their projects', () => {
    const copies = [
      copy('alice/old', 'p1'),
      copy('alice/new'),
      copy('alice/there', 'p2'),
      copy('alice/unlisted', 'p3'),
      copy('alice/newer', 'p4', NOW),
    ];
    const projects = [
      project('alice/new', 'p1'),
      project('alice/there', 'p2'),
      project('alice/elsewhere', 'p4'),
    ];

    expect(findMisplaced(copies, { projects, askedAt: ASKED })).toEqual([
      'alice/old',
    ]);
  });
});
