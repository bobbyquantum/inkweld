import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type ArchiveWorldbuildingData } from '@models/project-archive';
import { type ElementTypeSchema } from '@models/schema-types';
import { readProseTabs } from '@utils/prose-tabs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { readRecords, refuseWrites } from '../../../testing/document-database';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import { packIdentity } from './archive-identity';
import { DocumentImportService } from './document-import.service';

/** Reads what this browser now has under `documentId` in its own profile. */
async function readStored(documentId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  for (const record of await readRecords(`local:${documentId}`)) {
    Y.applyUpdate(doc, record);
  }
  return doc;
}

describe('DocumentImportService', () => {
  let service: DocumentImportService;
  let logger: { debug: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    logger = {
      debug: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        DocumentImportService,
        { provide: LoggerService, useValue: logger },
      ],
    });

    service = TestBed.inject(DocumentImportService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('writeDocumentContent', () => {
    it('should write document content to IndexedDB', async () => {
      const documentId = 'testuser:project-slug:elem-123';
      const content = [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      ];

      await service.writeDocumentContent(documentId, content);

      expect(logger.debug).toHaveBeenCalledWith(
        'DocumentImport',
        expect.stringContaining(documentId)
      );
      const written = await readStored(documentId);
      expect(written.getMap('importedContent').get('content')).toEqual(content);
    });

    it('fails when the browser refuses to store a chapter', async () => {
      refuseWrites();

      await expect(
        service.writeDocumentContent('testuser:project-slug:refused', [])
      ).rejects.toThrow();
    });

    it('should handle empty content', async () => {
      const documentId = 'testuser:project-slug:elem-456';
      const content: unknown[] = [];

      await service.writeDocumentContent(documentId, content);

      expect(logger.debug).toHaveBeenCalled();
    });

    it('should handle complex nested content', async () => {
      const documentId = 'testuser:project-slug:elem-789';
      const content = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hello ' },
              { type: 'text', marks: [{ type: 'bold' }], text: 'World' },
            ],
          },
        ],
      };

      await service.writeDocumentContent(documentId, content);

      expect(logger.debug).toHaveBeenCalled();
    });

    it('should handle null content', async () => {
      const documentId = 'testuser:project-slug:elem-null';

      await service.writeDocumentContent(documentId, null);

      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe('writeWorldbuildingData', () => {
    it('stores the data under the active profile prefix', async () => {
      const prefix = vi.spyOn(
        TestBed.inject(StorageContextService),
        'prefixDocumentId'
      );

      await service.writeWorldbuildingData(
        { elementId: 'wb-1', schemaId: 'character-v1', data: {} },
        'testuser',
        'project-slug'
      );

      // "local:" is the prefix when no configuration is stored
      expect(prefix).toHaveBeenCalledWith(
        'worldbuilding:testuser:project-slug:wb-1'
      );
      expect(prefix).toHaveReturnedWith(
        'local:worldbuilding:testuser:project-slug:wb-1'
      );
    });

    it('should write worldbuilding data to IndexedDB', async () => {
      const wb = {
        elementId: 'wb-elem-123',
        schemaId: 'character-v1',
        data: {
          name: 'John Doe',
          age: 30,
          description: 'A test character',
        },
      };

      await service.writeWorldbuildingData(wb, 'testuser', 'project-slug');

      expect(logger.debug).toHaveBeenCalledWith(
        'DocumentImport',
        expect.stringContaining(wb.elementId)
      );
    });

    it('should handle empty data object', async () => {
      const wb = {
        elementId: 'wb-elem-empty',
        schemaId: 'location-v1',
        data: {},
      };

      await service.writeWorldbuildingData(wb, 'testuser', 'project-slug');

      expect(logger.debug).toHaveBeenCalled();
    });

    it('should handle complex nested worldbuilding data', async () => {
      const wb = {
        elementId: 'wb-elem-complex',
        schemaId: 'character-v1',
        data: {
          name: 'Jane Smith',
          traits: ['brave', 'intelligent'],
          relationships: {
            allies: ['character-1', 'character-2'],
            enemies: ['villain-1'],
          },
          stats: {
            strength: 10,
            intelligence: 15,
          },
        },
      };

      await service.writeWorldbuildingData(wb, 'testuser', 'my-project');

      expect(logger.debug).toHaveBeenCalled();
    });

    it('should handle worldbuilding data with arrays', async () => {
      const wb = {
        elementId: 'wb-elem-arrays',
        schemaId: 'wb-item-v1',
        data: {
          tags: ['magic', 'weapon', 'artifact'],
          properties: [
            { name: 'damage', value: 10 },
            { name: 'durability', value: 100 },
          ],
        },
      };

      await service.writeWorldbuildingData(wb, 'user', 'slug');

      expect(logger.debug).toHaveBeenCalled();
    });

    it('should write a per-element appearance into the identity map', async () => {
      const wb = {
        elementId: 'wb-elem-appearance',
        schemaId: 'character-v1',
        data: { name: 'Themed Character' },
        appearance: {
          menu: {
            type: 'gradient' as const,
            mode: 'manual' as const,
            light: 'linear-gradient(160deg, #ffffff 0%, #eeeeee 100%)',
            dark: 'linear-gradient(160deg, #000000 0%, #111111 100%)',
          },
        },
      };

      // A successful await proves the nested Y.Map conversion did not throw;
      // the success-path log is only emitted after the transaction commits.
      await service.writeWorldbuildingData(wb, 'testuser', 'project-slug');

      expect(logger.debug).toHaveBeenCalledWith(
        'DocumentImport',
        expect.stringContaining('wb-elem-appearance')
      );
    });

    it('writes the prose tabs beside the fields', async () => {
      const prose = {
        journal: '<paragraph>Day one</paragraph>',
        retired: '<paragraph>From a removed tab</paragraph>',
      };

      await service.writeWorldbuildingData(
        {
          elementId: 'wb-prose',
          schemaId: 'character-v1',
          data: { name: 'Mira' },
          prose,
        },
        'testuser',
        'project-slug'
      );

      const written = await readStored(
        'worldbuilding:testuser:project-slug:wb-prose'
      );
      expect(readProseTabs(written)).toEqual(prose);
      expect(written.getMap('worldbuilding').get('name')).toBe('Mira');
      expect(written.getMap('worldbuilding').has('prose')).toBe(false);
    });

    it('should write dot-notation keys as nested Y.Map structures', async () => {
      const wb = {
        elementId: 'wb-elem-dot',
        schemaId: 'character-v1',
        data: {
          'appearance.height': '180cm',
          'appearance.tags': ['tall', 'blonde'],
          name: 'Test Character',
        },
      };

      // writeWorldbuildingData throws on error (catch re-throws),
      // so a successful await proves the dot-notation path didn't break
      await service.writeWorldbuildingData(wb, 'testuser', 'project-slug');

      // logger.debug is only called on the success path
      expect(logger.debug).toHaveBeenCalledWith(
        'DocumentImport',
        expect.stringContaining('wb-elem-dot')
      );
    });

    describe('grouped fields', () => {
      /** The element's data map, as the editor stores a Character. */
      function editorCharacter(): Y.Doc {
        const doc = new Y.Doc();
        const data = doc.getMap<unknown>('worldbuilding');
        doc.transact(() => {
          data.set('name', 'Mira');
          const appearance = new Y.Map<unknown>();
          data.set('appearance', appearance);
          appearance.set('height', '172cm tall');
          const marks = new Y.Array<unknown>();
          marks.push(['scar', 'tattoo']);
          appearance.set('marks', marks);
          const voice = new Y.Map<unknown>();
          data.set('voice', voice);
          voice.set('accent', 'Coastal');
          const traits = new Y.Array<unknown>();
          traits.push(['brave']);
          data.set('traits', traits);
        });
        return doc;
      }

      async function importData(
        data: Record<string, unknown>
      ): Promise<Y.Map<unknown>> {
        await service.writeWorldbuildingData(
          { elementId: 'wb-grouped', schemaId: 'character-v1', data },
          'testuser',
          'project-slug'
        );
        const written = await readStored(
          'worldbuilding:testuser:project-slug:wb-grouped'
        );
        return written.getMap<unknown>('worldbuilding');
      }

      it('restores the nested groups an export writes', async () => {
        const source = editorCharacter();
        const sourceData = source.getMap<unknown>('worldbuilding');
        // What export writes to worldbuilding.json: nested plain objects
        const exported = JSON.parse(
          JSON.stringify(sourceData.toJSON())
        ) as Record<string, unknown>;
        expect(exported['appearance']).toEqual({
          height: '172cm tall',
          marks: ['scar', 'tattoo'],
        });

        const imported = await importData(exported);

        const appearance = imported.get('appearance');
        expect(appearance).toBeInstanceOf(Y.Map);
        expect((appearance as Y.Map<unknown>).get('height')).toBe('172cm tall');
        expect((appearance as Y.Map<unknown>).get('marks')).toBeInstanceOf(
          Y.Array
        );
        expect(imported.get('traits')).toBeInstanceOf(Y.Array);
        const { schemaId, ...rest } = imported.toJSON();
        expect(schemaId).toBe('character-v1');
        expect(rest).toEqual(sourceData.toJSON());
      });

      it('restores dot-notation keys into the same nested groups', async () => {
        const imported = await importData({
          'appearance.height': '180cm',
          'appearance.marks': ['scar'],
          'voice.accent': 'Coastal',
          name: 'Test Character',
        });

        expect(imported.get('appearance')).toBeInstanceOf(Y.Map);
        expect(imported.toJSON()).toMatchObject({
          name: 'Test Character',
          appearance: { height: '180cm', marks: ['scar'] },
          voice: { accent: 'Coastal' },
        });
      });

      it('merges nested objects and dot-notation keys for one group', async () => {
        const imported = await importData({
          appearance: { height: '172cm tall' },
          'appearance.build': 'Wiry',
        });

        expect(imported.toJSON()['appearance']).toEqual({
          height: '172cm tall',
          build: 'Wiry',
        });
      });

      it('keeps objects inside a group as plain values', async () => {
        const imported = await importData({
          casting: { notes: { draft: 'first pass' } },
        });

        const casting = imported.get('casting') as Y.Map<unknown>;
        expect(casting).toBeInstanceOf(Y.Map);
        expect(casting.get('notes')).toEqual({ draft: 'first pass' });
      });

      it('keeps the group when its flat identity key comes after it', async () => {
        await service.writeWorldbuildingData(
          {
            elementId: 'wb-flat-last',
            schemaId: 'region-v1',
            data: {
              'description.overview': 'The breadbasket of the realm.',
              description: 'The fertile lowlands.',
            },
          },
          'testuser',
          'project-slug'
        );

        const written = await readStored(
          'worldbuilding:testuser:project-slug:wb-flat-last'
        );
        expect(
          written.getMap<unknown>('worldbuilding').get('description')
        ).toBeInstanceOf(Y.Map);
        expect(written.getMap<unknown>('worldbuilding').toJSON()).toMatchObject(
          { description: { overview: 'The breadbasket of the realm.' } }
        );
        expect(written.getMap<unknown>('identity').get('description')).toBe(
          'The fertile lowlands.'
        );
      });
    });

    describe('identity', () => {
      const region: ElementTypeSchema = {
        id: 'region-v1',
        name: 'Region',
        icon: 'landscape',
        description: '',
        version: 1,
        tabs: [
          {
            key: 'description',
            label: 'Description',
            fields: [
              {
                key: 'description.overview',
                label: 'Overview',
                type: 'textarea',
              },
            ],
          },
        ],
      };

      async function importEntry(
        entry: Omit<ArchiveWorldbuildingData, 'elementId'>,
        templates: ElementTypeSchema[]
      ): Promise<{ data: unknown; identity: unknown }> {
        await service.writeWorldbuildingData(
          { elementId: 'wb-identity', ...entry },
          'testuser',
          'project-slug',
          templates
        );
        const written = await readStored(
          'worldbuilding:testuser:project-slug:wb-identity'
        );
        return {
          data: written.getMap('worldbuilding').toJSON(),
          identity: written.getMap('identity').toJSON(),
        };
      }

      it('comes back beside a group of fields with the same name', async () => {
        const data = { description: { overview: 'The breadbasket' } };
        const identity = { description: 'Where Ada grew up' };

        const imported = await importEntry(
          { schemaId: region.id, ...packIdentity(data, identity, region) },
          [region]
        );

        expect(imported).toEqual({
          data: { schemaId: region.id, ...data },
          identity,
        });
      });

      it('is empty where an older archive has a group in its place', async () => {
        const data = { description: { overview: 'The breadbasket' } };

        await expect(
          importEntry({ schemaId: region.id, data }, [region])
        ).resolves.toEqual({
          data: { schemaId: region.id, ...data },
          identity: {},
        });
      });

      it.each([
        { of: 'the project', schema: undefined, templates: [region] },
        { of: 'its own', schema: region, templates: [] },
      ])(
        'has no copies among the values of a template of $of',
        async ({ schema, templates }) => {
          const data = {
            description: 'The fertile lowlands',
            image: 'media://img-vales',
          };

          await expect(
            importEntry({ schemaId: region.id, data, schema }, templates)
          ).resolves.toEqual({
            data: { schemaId: region.id },
            identity: data,
          });
        }
      );
    });

    it('keeps a field group when a flat identity key shares its name', async () => {
      // Exports write the identity description as a flat `description` next
      // to a schema's `description.*` group; the flat value must not replace
      // the group (which emptied the Description tab).
      await service.writeWorldbuildingData(
        {
          elementId: 'wb-elem-group',
          schemaId: 'region-v1',
          data: {
            description: 'The fertile lowlands.',
            'description.overview': 'The breadbasket of the realm.',
            'description.features': ['The Moonveil River'],
            name: 'The Silver Vales',
          },
        },
        'testuser',
        'project-slug'
      );

      const written = await readStored(
        'worldbuilding:testuser:project-slug:wb-elem-group'
      );
      const data = written.getMap<unknown>('worldbuilding');
      const group = data.get('description');
      expect(group).toBeInstanceOf(Y.Map);
      expect((group as Y.Map<unknown>).toJSON()).toEqual({
        overview: 'The breadbasket of the realm.',
        features: ['The Moonveil River'],
      });
      expect(data.get('name')).toBe('The Silver Vales');
      expect(written.getMap<unknown>('identity').get('description')).toBe(
        'The fertile lowlands.'
      );
    });
  });
});
