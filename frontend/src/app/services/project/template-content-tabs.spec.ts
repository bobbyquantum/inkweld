/**
 * The prose and canvas tabs of the project templates: what the demo projects
 * hold in them must belong to a tab, open in its editor and link to elements
 * that exist.
 */
import { worldbuildingTabType } from '@inkweld/project-library';
import { describeUnreadableXml } from '@inkweld/prosemirror/xml';
import { isLinkableObject } from '@models/canvas.model';
import {
  canvasIdsInMetadata,
  canvasMetadataKey,
  parseCanvasContents,
  parseCanvasId,
} from '@models/canvas-edit';
import { schemaContentHash } from '@utils/schema-hash';
import { describe, expect, it } from 'vitest';

import novelElements from '../../../../public/assets/project-templates/novel-demo/elements.json';
import novelSchemas from '../../../../public/assets/project-templates/novel-demo/schemas.json';
import novelWorldbuilding from '../../../../public/assets/project-templates/novel-demo/worldbuilding.json';
import novelEmptySchemas from '../../../../public/assets/project-templates/novel-empty/schemas.json';
import scriptElements from '../../../../public/assets/project-templates/script-demo/elements.json';
import scriptSchemas from '../../../../public/assets/project-templates/script-demo/schemas.json';
import scriptWorldbuilding from '../../../../public/assets/project-templates/script-demo/worldbuilding.json';
import ttrpgElements from '../../../../public/assets/project-templates/ttrpg-demo/elements.json';
import ttrpgSchemas from '../../../../public/assets/project-templates/ttrpg-demo/schemas.json';
import ttrpgWorldbuilding from '../../../../public/assets/project-templates/ttrpg-demo/worldbuilding.json';
import ttrpgEmptySchemas from '../../../../public/assets/project-templates/ttrpg-empty/schemas.json';
import worldElements from '../../../../public/assets/project-templates/worldbuilding-demo/elements.json';
import worldSchemas from '../../../../public/assets/project-templates/worldbuilding-demo/schemas.json';
import worldWorldbuilding from '../../../../public/assets/project-templates/worldbuilding-demo/worldbuilding.json';
import type { ArchiveWorldbuildingData } from '../../models/project-archive';
import type { ElementTypeSchema, TabSchema } from '../../models/schema-types';

interface DemoElement {
  id: string;
  schemaId?: string;
  metadata?: Record<string, string>;
}

const DEMOS = [
  ['novel-demo', novelElements, novelSchemas, novelWorldbuilding],
  ['script-demo', scriptElements, scriptSchemas, scriptWorldbuilding],
  ['ttrpg-demo', ttrpgElements, ttrpgSchemas, ttrpgWorldbuilding],
  ['worldbuilding-demo', worldElements, worldSchemas, worldWorldbuilding],
].map(([name, elements, schemas, worldbuilding]) => ({
  name: name as string,
  elements: elements as unknown as DemoElement[],
  schemas: schemas as unknown as ElementTypeSchema[],
  worldbuilding: worldbuilding as unknown as ArchiveWorldbuildingData[],
}));

function findTab(
  schemas: ElementTypeSchema[],
  schemaId: string | undefined,
  key: string | null
): TabSchema | undefined {
  return schemas.find(s => s.id === schemaId)?.tabs.find(t => t.key === key);
}

describe.each(DEMOS)('$name', ({ elements, schemas, worldbuilding }) => {
  const ids = new Set(elements.map(element => element.id));

  it('draws only on canvas tabs, with pins to elements that exist', () => {
    let drawn = 0;
    for (const element of elements) {
      for (const id of canvasIdsInMetadata(element.id, element.metadata)) {
        const { tabKey } = parseCanvasId(id);
        const tab = findTab(schemas, element.schemaId, tabKey);
        expect(tab && worldbuildingTabType(tab), id).toBe('canvas');

        const contents = parseCanvasContents(
          element.metadata?.[canvasMetadataKey(id)]
        );
        expect(contents?.objects.length, id).toBeGreaterThan(0);
        const layers = new Set(contents?.layers.map(layer => layer.id));
        for (const object of contents?.objects ?? []) {
          expect(layers, `${id} ${object.id}`).toContain(object.layerId);
          if (isLinkableObject(object) && object.linkedElementId) {
            expect(ids, `${id} ${object.id}`).toContain(object.linkedElementId);
          }
        }
        drawn++;
      }
    }
    expect(drawn).toBeGreaterThan(0);
  });

  it('writes only in prose tabs, in text the editor can open', () => {
    for (const entry of worldbuilding) {
      for (const [key, xml] of Object.entries(entry.prose ?? {})) {
        const where = `${entry.elementId} ${key}`;
        const tab = findTab(schemas, entry.schemaId, key);
        expect(tab && worldbuildingTabType(tab), where).toBe('prose');
        expect(describeUnreadableXml(xml), where).toBeNull();
        for (const [, id] of xml.matchAll(/elementId="([^"]*)"/g)) {
          expect(ids, where).toContain(id);
        }
      }
    }
  });
});

it('shows a character with a backstory in the prose demos', () => {
  for (const entries of [novelWorldbuilding, worldWorldbuilding]) {
    const list = entries as unknown as ArchiveWorldbuildingData[];
    expect(list.some(entry => entry.prose?.['backstory'])).toBe(true);
  }
});

it('gives the built-in element types the same tabs in every template', () => {
  const builtIn = worldSchemas as unknown as ElementTypeSchema[];
  for (const schemas of [
    novelSchemas,
    novelEmptySchemas,
    ttrpgSchemas,
    ttrpgEmptySchemas,
  ]) {
    const byId = new Map(
      (schemas as unknown as ElementTypeSchema[]).map(s => [s.id, s])
    );
    for (const schema of builtIn) {
      const other = byId.get(schema.id);
      expect(other && schemaContentHash(other), schema.id).toBe(
        schemaContentHash(schema)
      );
    }
  }
});
