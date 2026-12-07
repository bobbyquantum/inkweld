/**
 * Integrity checks for the Novel template: it is the first kind of project
 * offered, every link points at something that exists, every document is
 * valid for the editor schema, and its element types stay in step with the
 * worldbuilding starter it shares them with.
 */
import { Node as PMNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';

import index from '../../../../public/assets/project-templates/index.json';
import documents from '../../../../public/assets/project-templates/novel-empty/documents.json';
import elements from '../../../../public/assets/project-templates/novel-empty/elements.json';
import generators from '../../../../public/assets/project-templates/novel-empty/generators.json';
import plans from '../../../../public/assets/project-templates/novel-empty/publish-plans.json';
import relationshipTypes from '../../../../public/assets/project-templates/novel-empty/relationship-types.json';
import schemas from '../../../../public/assets/project-templates/novel-empty/schemas.json';
import tags from '../../../../public/assets/project-templates/novel-empty/tags.json';
import worldbuildingGenerators from '../../../../public/assets/project-templates/worldbuilding-empty/generators.json';
import worldbuildingRelationshipTypes from '../../../../public/assets/project-templates/worldbuilding-empty/relationship-types.json';
import worldbuildingSchemas from '../../../../public/assets/project-templates/worldbuilding-empty/schemas.json';
import worldbuildingTags from '../../../../public/assets/project-templates/worldbuilding-empty/tags.json';
import { extendedSchema } from '../../components/element-ref/extended-schema';

describe('Novel template', () => {
  const ids = new Set(elements.map(e => e.id));
  const manuscript = elements.find(e => e.name === 'Manuscript');

  it('is the first kind of project and template in the index', () => {
    expect(index.groups[0].id).toBe('novel');
    expect(index.templates[0]).toMatchObject({
      id: 'novel-empty',
      folder: 'novel-empty',
      group: 'novel',
      variant: 'starter',
    });
  });

  it('shares the worldbuilding starter element types, relationships, generators and tags', () => {
    expect(schemas).toEqual(worldbuildingSchemas);
    expect(relationshipTypes).toEqual(worldbuildingRelationshipTypes);
    expect(generators).toEqual(worldbuildingGenerators);
    expect(tags).toEqual(worldbuildingTags);
  });

  it('has unique elements with valid parents and levels', () => {
    expect(ids.size).toBe(elements.length);
    const byId = new Map(elements.map(e => [e.id, e]));
    for (const element of elements) {
      if (!element.parentId) {
        expect(element.level, element.name).toBe(0);
        continue;
      }
      const parent = byId.get(element.parentId);
      expect(parent?.type, element.name).toBe('FOLDER');
      expect(element.level, element.name).toBe((parent?.level ?? 0) + 1);
    }
  });

  it('starts the manuscript with a first chapter', () => {
    expect(manuscript?.type).toBe('FOLDER');
    const chapters = elements.filter(e => e.parentId === manuscript?.id);
    expect(chapters.map(e => [e.name, e.type])).toEqual([
      ['Chapter 1', 'ITEM'],
    ]);
  });

  it('ships a document for every one of its documents, so each opens offline', () => {
    const withContent = new Set(documents.map(d => d.elementId));
    for (const element of elements.filter(e => e.type === 'ITEM')) {
      expect(withContent, element.name).toContain(element.id);
    }
  });

  it('lists the chapters inside Manuscript on the contents page', () => {
    for (const plan of plans) {
      for (const item of plan.items) {
        if ('depth' in item) expect(item.depth, plan.name).toBe(2);
      }
    }
  });

  it('writes documents the editor can load', () => {
    expect(documents.length).toBeGreaterThan(0);
    for (const entry of documents) {
      expect(ids).toContain(entry.elementId);
      const doc = PMNode.fromJSON(extendedSchema, entry.content);
      expect(() => doc.check()).not.toThrow();
    }
  });

  it('publishes the manuscript under a made-up author', () => {
    expect(plans.map(p => [p.name, p.format, p.styles.preset])).toEqual([
      ['Submission Manuscript', 'PDF_SIMPLE', 'manuscript'],
      ['E-book', 'EPUB', 'ebook'],
      ['Paperback', 'PDF_SIMPLE', 'paperback'],
    ]);
    for (const plan of plans) {
      expect(plan.metadata.author).toBe('Author');
      const elementItems = plan.items.filter(i => i.type === 'element');
      expect(elementItems.map(i => i.elementId)).toEqual([manuscript?.id]);
    }
  });
});
