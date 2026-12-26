import { type Element, ElementType } from '@inkweld/index';
import { describe, expect, it } from 'vitest';

import { planMoveToTrash, planRestore } from './trash-planner';

/** Build a tree-ordered element list from `[id, level]` pairs. */
function tree(...nodes: [string, number][]): Element[] {
  const parents: string[] = [];
  return nodes.map(([id, level], order) => {
    parents[level] = id;
    return {
      id,
      name: id.toUpperCase(),
      type: ElementType.Folder,
      parentId: level === 0 ? null : parents[level - 1],
      level,
      order,
      expandable: true,
      version: 0,
      metadata: {},
    };
  });
}

const META = { trashedAt: '2026-03-01T10:00:00.000Z', trashedBy: 'ann' };

/** Ids and levels, the shape the tree renders from. */
const shape = (elements: Element[]) => elements.map(e => [e.id, e.level]);

/** Each element's parentId matches the tree its level and position give. */
function expectConsistent(elements: Element[]): void {
  const parents: string[] = [];
  elements.forEach((element, index) => {
    expect(element.order).toBe(index);
    expect(element.level).toBeLessThanOrEqual(parents.length);
    expect(element.parentId).toBe(
      element.level === 0 ? null : parents[element.level - 1]
    );
    parents.length = element.level;
    parents.push(element.id);
  });
}

describe('trash-planner', () => {
  // a
  //   b
  //     c
  //   d
  // e
  const project = tree(['a', 0], ['b', 1], ['c', 2], ['d', 1], ['e', 0]);

  describe('planMoveToTrash', () => {
    it('takes the subtree out and records where it was', () => {
      const plan = planMoveToTrash(project, 'd', META)!;

      expect(shape(plan.elements)).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
        ['e', 0],
      ]);
      expect(plan.elements.map(e => e.order)).toEqual([0, 1, 2, 3]);
      expect(plan.entry).toMatchObject({
        id: 'd',
        trashedAt: META.trashedAt,
        trashedBy: 'ann',
        parentId: 'a',
        previousSiblingId: 'b',
        siblingIndex: 1,
      });
      expect(plan.entry.elements.map(e => e.id)).toEqual(['d']);
    });

    it('keeps the whole subtree, unchanged, in the entry', () => {
      const plan = planMoveToTrash(project, 'a', META)!;

      expect(plan.entry.elements).toEqual(project.slice(0, 4));
      expect(plan.entry).toMatchObject({
        parentId: null,
        previousSiblingId: null,
        siblingIndex: 0,
      });
      expect(shape(plan.elements)).toEqual([['e', 0]]);
    });

    it('leaves out trashedBy when nobody is signed in', () => {
      const plan = planMoveToTrash(project, 'e', {
        trashedAt: META.trashedAt,
      })!;
      expect(plan.entry).not.toHaveProperty('trashedBy');
      expect(plan.entry.previousSiblingId).toBe('a');
    });

    it('returns null for an element that is not in the tree', () => {
      expect(planMoveToTrash(project, 'nope', META)).toBeNull();
    });

    it('takes along what the replaced entry held, at any level', () => {
      const held = planMoveToTrash(project, 'b', META)!.entry;
      const now = tree(['a', 0], ['b', 1], ['d', 1], ['e', 0]);

      const plan = planMoveToTrash(now, 'b', META, held)!;

      expect(shape(plan.entry.elements)).toEqual([
        ['b', 1],
        ['c', 2],
      ]);
      expect(shape(plan.elements)).toEqual([
        ['a', 0],
        ['d', 1],
        ['e', 0],
      ]);
    });

    it('keeps held contents in the Trash when their folder was moved away', () => {
      // Trashed: p > (r, q > (c, s > t)). Back are only p and q, and q moved out.
      const before = tree(
        ['p', 0],
        ['r', 1],
        ['q', 1],
        ['c', 2],
        ['s', 2],
        ['t', 3]
      );
      const held = planMoveToTrash(before, 'p', META)!.entry;
      const now = tree(['p', 0], ['q', 0]);

      const plan = planMoveToTrash(now, 'p', META, held)!;

      expect(shape(plan.elements)).toEqual([['q', 0]]);
      expect(shape(plan.entry.elements)).toEqual([
        ['p', 0],
        ['r', 1],
        ['c', 1],
        ['s', 1],
        ['t', 2],
      ]);
      expectConsistent(plan.entry.elements);
    });
  });

  describe('planRestore', () => {
    it.each(['a', 'b', 'c', 'd', 'e'])(
      'puts %s back exactly where it was (Undo)',
      id => {
        const trashed = planMoveToTrash(project, id, META)!;
        const restored = planRestore(trashed.elements, trashed.entry)!;

        expect(restored.elements).toEqual(project);
        expect(restored.root.id).toBe(id);
        expect(restored.movedToRoot).toBe(false);
      }
    );

    it('goes after the sibling it followed when the tree changed meanwhile', () => {
      const trashed = planMoveToTrash(project, 'd', META)!;
      // b moved below a new sibling x
      const changed = tree(['a', 0], ['x', 1], ['b', 1], ['c', 2], ['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['x', 1],
        ['b', 1],
        ['c', 2],
        ['d', 1],
        ['e', 0],
      ]);
    });

    it('falls back to its old position when the sibling it followed is gone', () => {
      const trashed = planMoveToTrash(project, 'd', META)!;
      const changed = tree(['a', 0], ['x', 1], ['y', 1], ['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['x', 1],
        ['d', 1],
        ['y', 1],
        ['e', 0],
      ]);
    });

    it('goes last under its parent when its old position is past the end', () => {
      const trashed = planMoveToTrash(project, 'd', META)!;
      const changed = tree(['a', 0], ['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['d', 1],
        ['e', 0],
      ]);
    });

    it('goes first under its parent when it was the first child', () => {
      const trashed = planMoveToTrash(project, 'b', META)!;
      const changed = tree(['a', 0], ['x', 1], ['d', 1], ['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
        ['x', 1],
        ['d', 1],
        ['e', 0],
      ]);
    });

    it('goes to the end of the project root, re-levelled, when its parent is gone', () => {
      const trashed = planMoveToTrash(project, 'b', META)!;
      // The parent a is deleted for good (or in the Trash itself)
      const changed = tree(['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(restored.movedToRoot).toBe(true);
      expect(shape(restored.elements)).toEqual([
        ['e', 0],
        ['b', 0],
        ['c', 1],
      ]);
      expect(restored.root.parentId).toBeNull();
      expect(restored.elements[2].parentId).toBe('b');
      expect(restored.elements.map(e => e.order)).toEqual([0, 1, 2]);
    });

    it('follows its parent to a new depth', () => {
      const trashed = planMoveToTrash(project, 'b', META)!;
      // a was moved into e meanwhile
      const changed = tree(['e', 0], ['a', 1], ['d', 2]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['e', 0],
        ['a', 1],
        ['b', 2],
        ['c', 3],
        ['d', 2],
      ]);
    });

    it('does not add elements that are already back in the tree', () => {
      const trashed = planMoveToTrash(project, 'b', META)!;
      // An older build wrote the list back with c in it
      const changed = [...trashed.elements, project[2]];

      const restored = planRestore(changed, trashed.entry)!;

      expect(restored.elements.filter(e => e.id === 'c')).toHaveLength(1);
      expect(restored.elements.map(e => e.id)).toContain('b');
    });

    it('puts what was under an element already back in the tree under it', () => {
      // a > c > d > f, where c came back to the root on an older build
      const full = tree(['a', 0], ['c', 1], ['d', 2], ['f', 3], ['e', 0]);
      const trashed = planMoveToTrash(full, 'a', META)!;
      const changed = tree(['e', 0], ['c', 0], ['x', 1]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['e', 0],
        ['c', 0],
        ['x', 1],
        ['d', 1],
        ['f', 2],
      ]);
      expectConsistent(restored.elements);
      expect(restored.root.id).toBe('a');
    });

    it('handles several elements already back in the tree, nested', () => {
      // a > (b > c > g, d); b and c came back on their own
      const full = tree(
        ['a', 0],
        ['b', 1],
        ['c', 2],
        ['g', 3],
        ['d', 1],
        ['e', 0]
      );
      const trashed = planMoveToTrash(full, 'a', META)!;
      const changed = tree(['e', 0], ['b', 1], ['c', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['d', 1],
        ['e', 0],
        ['b', 1],
        ['c', 0],
        ['g', 1],
      ]);
      expectConsistent(restored.elements);
    });

    it('keeps a complete restore consistent', () => {
      const trashed = planMoveToTrash(project, 'a', META)!;
      expectConsistent(planRestore(trashed.elements, trashed.entry)!.elements);
    });

    it('restores only what is missing when the root came back without it', () => {
      const trashed = planMoveToTrash(project, 'a', META)!;
      // An older build wrote a and b back, but not c (under b) or d
      const changed = tree(['a', 0], ['b', 1], ['e', 0]);

      const restored = planRestore(changed, trashed.entry)!;

      expect(shape(restored.elements)).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
        ['d', 1],
        ['e', 0],
      ]);
      expectConsistent(restored.elements);
      expect(restored.root.id).toBe('a');
      expect(restored.movedToRoot).toBe(false);
    });

    it('returns null when everything is already in the tree', () => {
      const trashed = planMoveToTrash(project, 'b', META)!;
      expect(planRestore(project, trashed.entry)).toBeNull();
    });
  });
});
