/**
 * Integrity checks for the Novel templates ("Novel (Empty)" and "Novel (Demo)",
 * a short three-chapter story): Novel is the first kind of project offered,
 * every link points at something that exists, every document is
 * valid for the editor schema, and its element types stay in step with the
 * worldbuilding starter it shares them with.
 */
import { Node as PMNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';

import index from '../../../../public/assets/project-templates/index.json';
import demoDocuments from '../../../../public/assets/project-templates/novel-demo/documents.json';
import demoElementTags from '../../../../public/assets/project-templates/novel-demo/element-tags.json';
import demoElements from '../../../../public/assets/project-templates/novel-demo/elements.json';
import demoGenerators from '../../../../public/assets/project-templates/novel-demo/generators.json';
import demoPlans from '../../../../public/assets/project-templates/novel-demo/publish-plans.json';
import demoRelationshipTypes from '../../../../public/assets/project-templates/novel-demo/relationship-types.json';
import demoRelationships from '../../../../public/assets/project-templates/novel-demo/relationships.json';
import demoSchemas from '../../../../public/assets/project-templates/novel-demo/schemas.json';
import demoTags from '../../../../public/assets/project-templates/novel-demo/tags.json';
import demoWorldbuilding from '../../../../public/assets/project-templates/novel-demo/worldbuilding.json';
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
import { worldbuildingDataProblems } from '../../../testing/worldbuilding-template-checks';
import { extendedSchema } from '../../components/element-ref/extended-schema';
import type { ArchiveWorldbuildingData } from '../../models/project-archive';
import type { ElementTypeSchema } from '../../models/schema-types';

describe('Novel template', () => {
  const ids = new Set(elements.map(e => e.id));
  const manuscript = elements.find(e => e.name === 'Manuscript');

  it('is the first kind of project in the index, with a starter and a demo', () => {
    expect(index.groups[0].id).toBe('novel');
    const templates = index.templates.filter(t => t.group === 'novel');
    expect(templates.map(t => [t.id, t.variant, t.folder])).toEqual([
      ['novel-empty', 'starter', 'novel-empty'],
      ['novel-demo', 'demo', 'novel-demo'],
    ]);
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

  it('lists the chapters on the contents page', () => {
    for (const plan of plans) {
      for (const item of plan.items) {
        if (!('depth' in item)) continue;
        // An e-book nests its chapters under Manuscript in the contents; a
        // PDF lists them at the top level.
        const expected = plan.format === 'EPUB' ? 2 : 1;
        expect(item.depth, plan.name).toBe(expected);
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

describe('Novel demo template', () => {
  const ids = new Set(demoElements.map(e => e.id));
  const manuscript = demoElements.find(e => e.name === 'Manuscript');
  const schemaList = demoSchemas as unknown as ElementTypeSchema[];

  it('shares the starter element types, relationships, generators and tags', () => {
    expect(demoSchemas).toEqual(schemas);
    expect(demoRelationshipTypes).toEqual(relationshipTypes);
    expect(demoGenerators).toEqual(generators);
    expect(demoTags).toEqual(tags);
  });

  it('has unique elements with valid parents', () => {
    expect(ids.size).toBe(demoElements.length);
    for (const element of demoElements) {
      if (element.parentId) expect(ids).toContain(element.parentId);
    }
  });

  it('has a short manuscript of chapters, each with writing in it', () => {
    const chapters = demoElements.filter(e => e.parentId === manuscript?.id);
    expect(chapters.length).toBeGreaterThanOrEqual(2);
    const withContent = new Set(demoDocuments.map(d => d.elementId));
    for (const chapter of chapters) {
      expect(chapter.type).toBe('ITEM');
      expect(withContent, chapter.name).toContain(chapter.id);
    }
  });

  it('writes documents the editor can load, linking only to elements that exist', () => {
    for (const entry of demoDocuments) {
      expect(ids).toContain(entry.elementId);
      const doc = PMNode.fromJSON(extendedSchema, entry.content);
      expect(() => doc.check()).not.toThrow();
      doc.descendants(node => {
        if (node.type.name === 'elementRef') {
          expect(ids).toContain(node.attrs['elementId']);
        }
      });
    }
  });

  it('gives every worldbuilding element its schema, data and default appearance', () => {
    const bySchema = new Map(schemaList.map(schema => [schema.id, schema]));
    const withData = new Map(demoWorldbuilding.map(w => [w.elementId, w]));
    for (const element of demoElements.filter(
      e => e.type === 'WORLDBUILDING'
    )) {
      const data = withData.get(element.id);
      expect(data?.schemaId, element.name).toBe(element.schemaId);
      expect(data?.appearance, element.name).toEqual(
        bySchema.get(element.schemaId ?? '')?.defaultAppearance
      );
    }
    expect(
      worldbuildingDataProblems(
        demoWorldbuilding as unknown as ArchiveWorldbuildingData[],
        schemaList
      )
    ).toEqual([]);
  });

  it('tags and relates only elements that exist', () => {
    const tagIds = new Set(demoTags.map(t => t.id));
    for (const tag of demoElementTags) {
      expect(ids).toContain(tag.elementId);
      expect(tagIds).toContain(tag.tagId);
    }
    const typeIds = new Set(demoRelationshipTypes.map(t => t.id));
    for (const rel of demoRelationships) {
      expect(typeIds).toContain(rel.relationshipTypeId);
      expect(ids).toContain(rel.sourceElementId);
      expect(ids).toContain(rel.targetElementId);
    }
  });

  it('publishes the manuscript under a made-up author', () => {
    expect(demoPlans.map(p => p.name)).toEqual(plans.map(p => p.name));
    for (const plan of demoPlans) {
      expect(plan.metadata.author).toBe('Imogen Hale');
      const elementItems = plan.items.filter(i => i.type === 'element');
      expect(elementItems.map(i => i.elementId)).toEqual([manuscript?.id]);
    }
  });
});
