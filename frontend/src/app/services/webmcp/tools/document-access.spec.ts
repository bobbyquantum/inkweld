import { Injector } from '@angular/core';
import { ElementType } from '@inkweld/index';
import type { TabSchema } from '@models/schema-types';
import { YDocAccessService } from '@services/cloud-sync/ydoc-access.service';
import { SetupService } from '@services/core/setup.service';
import { DocumentService } from '@services/project/document.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import {
  applyXmlToFragment,
  xmlFragmentToXmlString,
} from '@utils/yjs-xml-serializer';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { element } from '../../../../testing/webmcp-testing';
import { DocumentAccess } from './document-access';
import { ToolError } from './tool';

const DOC_ID = 'alice:novel:ch1';

function docWith(xml: string): Y.Doc {
  const doc = new Y.Doc();
  if (xml) applyXmlToFragment(doc, doc.getXmlFragment('prosemirror'), xml);
  return doc;
}

const xmlOf = (doc: Y.Doc): string =>
  xmlFragmentToXmlString(doc.getXmlFragment('prosemirror'));

describe('DocumentAccess', () => {
  let live: Map<string, Y.Doc>;
  let localEdits: string[];
  let mode: 'local' | 'server' | 'cloud';
  let headless: Y.Doc;
  let exists: boolean;
  let acquiredLive: boolean;
  let flush: ReturnType<typeof vi.fn>;
  let release: ReturnType<typeof vi.fn>;
  let syncDocumentToServer: ReturnType<typeof vi.fn>;
  let getDocumentContent: ReturnType<typeof vi.fn>;
  let access: DocumentAccess;

  beforeEach(() => {
    live = new Map();
    localEdits = [];
    mode = 'local';
    headless = docWith('<paragraph>Stored</paragraph>');
    exists = true;
    acquiredLive = false;
    flush = vi.fn().mockResolvedValue(undefined);
    release = vi.fn().mockResolvedValue(undefined);
    syncDocumentToServer = vi.fn().mockResolvedValue('digest');
    getDocumentContent = vi.fn();
    const localEdit$ = new Subject<string>();
    localEdit$.subscribe(id => localEdits.push(id));

    const injector = Injector.create({
      providers: [
        {
          provide: LiveDocumentRegistryService,
          useValue: {
            getConnectedYDoc: (id: string) => live.get(id) ?? null,
            localEdit$,
          },
        },
        { provide: SetupService, useValue: { getMode: () => mode } },
        {
          provide: DocumentService,
          useValue: { syncDocumentToServer, getDocumentContent },
        },
        {
          provide: YDocAccessService,
          useValue: {
            documentExists: () => Promise.resolve(exists),
            acquireDocument: () =>
              Promise.resolve({
                doc: headless,
                live: acquiredLive,
                flush,
                release,
              }),
          },
        },
      ],
    });
    access = new DocumentAccess(injector);
  });

  describe('readBlocks', () => {
    const blocks = [{ type: 'paragraph' }];

    it('syncs a document without an editor before reading it', async () => {
      mode = 'server';
      getDocumentContent.mockResolvedValue(blocks);
      expect(await access.readBlocks(DOC_ID)).toEqual(blocks);
      expect(syncDocumentToServer).toHaveBeenCalledBefore(getDocumentContent);

      live.set(DOC_ID, docWith(''));
      await access.readBlocks(DOC_ID);
      expect(syncDocumentToServer).toHaveBeenCalledTimes(1);
    });

    it('reads imported and never written documents', async () => {
      getDocumentContent.mockResolvedValue({ type: 'doc', content: blocks });
      expect(await access.readBlocks(DOC_ID)).toEqual(blocks);
      getDocumentContent.mockResolvedValue(null);
      expect(await access.readBlocks(DOC_ID)).toEqual([]);
    });
  });

  describe('with an open editor', () => {
    it('reads and writes the live doc without syncing', async () => {
      const doc = docWith('<paragraph>On screen</paragraph>');
      live.set(DOC_ID, doc);

      expect(await access.readXml(DOC_ID)).toBe(
        '<paragraph>On screen</paragraph>'
      );
      await access.writeXml(DOC_ID, '<paragraph>Edited</paragraph>');

      expect(xmlOf(doc)).toBe('<paragraph>Edited</paragraph>');
      expect(syncDocumentToServer).not.toHaveBeenCalled();
      expect(release).not.toHaveBeenCalled();
    });

    it('edits part of the live doc in one update', async () => {
      const doc = docWith(
        '<paragraph>One</paragraph><paragraph>Two</paragraph>'
      );
      live.set(DOC_ID, doc);
      const kept = doc.getXmlFragment('prosemirror').get(0);
      const updates = vi.fn();
      doc.on('update', updates);

      const result = await access.editFragment(DOC_ID, fragment => {
        fragment.delete(1, 1);
        fragment.insert(1, [new Y.XmlElement('horizontal_rule')]);
        return fragment.length;
      });

      expect(result).toBe(2);
      expect(updates).toHaveBeenCalledTimes(1);
      expect(doc.getXmlFragment('prosemirror').get(0)).toBe(kept);
      expect(release).not.toHaveBeenCalled();
    });
  });

  describe('without an editor', () => {
    it('reads the stored copy', async () => {
      expect(await access.readXml(DOC_ID)).toBe(
        '<paragraph>Stored</paragraph>'
      );
      expect(release).toHaveBeenCalled();
      expect(syncDocumentToServer).not.toHaveBeenCalled();
    });

    it('reads an unknown document as empty without creating it', async () => {
      exists = false;
      expect(await access.readXml(DOC_ID)).toBe('');
      expect(await access.readFragment(DOC_ID, f => f.length)).toBe(0);
      expect(release).not.toHaveBeenCalled();
    });

    it('asks for an imported document to be opened once', async () => {
      headless = new Y.Doc();
      headless
        .getMap('importedContent')
        .set('content', [{ type: 'paragraph' }]);
      await expect(access.readXml(DOC_ID)).rejects.toThrow('open_element');
    });

    it('writes, flushes and reports a local edit', async () => {
      headless.getMap('importedContent').set('content', [{ type: 'x' }]);

      await access.writeXml(DOC_ID, '<paragraph>New</paragraph>');

      expect(xmlOf(headless)).toBe('<paragraph>New</paragraph>');
      expect(headless.getMap('importedContent').get('content')).toBeUndefined();
      expect(flush).toHaveBeenCalled();
      expect(release).toHaveBeenCalled();
      expect(localEdits).toEqual([DOC_ID]);
    });

    it('leaves reporting to an editor that opened meanwhile', async () => {
      acquiredLive = true;
      await access.writeXml(DOC_ID, '<paragraph>New</paragraph>');
      await access.editFragment(DOC_ID, fragment => fragment.delete(0, 1));
      expect(localEdits).toEqual([]);
    });

    it('edits part of the stored copy, flushes and reports it', async () => {
      const result = await access.editFragment(DOC_ID, fragment => {
        fragment.push([new Y.XmlElement('horizontal_rule')]);
        return 'done';
      });

      expect(result).toBe('done');
      expect(xmlOf(headless)).toBe(
        '<paragraph>Stored</paragraph><horizontal_rule/>'
      );
      expect(flush).toHaveBeenCalled();
      expect(release).toHaveBeenCalled();
      expect(localEdits).toEqual([DOC_ID]);
    });

    it('saves nothing when the edit is refused', async () => {
      await expect(
        access.editFragment(DOC_ID, () => {
          throw new ToolError('No such section.');
        })
      ).rejects.toThrow('No such section.');

      expect(flush).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalled();
      expect(localEdits).toEqual([]);
    });

    it('refuses to edit an import the editor has not applied yet', async () => {
      headless = new Y.Doc();
      headless
        .getMap('importedContent')
        .set('content', [{ type: 'paragraph' }]);
      const edit = vi.fn();

      await expect(access.editFragment(DOC_ID, edit)).rejects.toThrow(
        'open_element'
      );
      expect(edit).not.toHaveBeenCalled();
      expect(flush).not.toHaveBeenCalled();
    });
  });

  describe('on a server profile', () => {
    beforeEach(() => {
      mode = 'server';
    });

    it('pulls before reading', async () => {
      await access.readXml(DOC_ID);
      expect(syncDocumentToServer).toHaveBeenCalledWith(DOC_ID, 20000);
    });

    it('pulls before and pushes after writing', async () => {
      await access.writeXml(DOC_ID, '<paragraph>New</paragraph>');
      expect(syncDocumentToServer).toHaveBeenCalledTimes(2);
    });

    it('pulls before and pushes after a partial edit', async () => {
      await access.editFragment(DOC_ID, fragment => fragment.delete(0, 1));
      expect(syncDocumentToServer).toHaveBeenCalledTimes(2);
    });

    it('falls back to the local copy when the server is unreachable', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      syncDocumentToServer.mockRejectedValue(new Error('offline'));

      expect(await access.readXml(DOC_ID)).toBe(
        '<paragraph>Stored</paragraph>'
      );
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});

describe('DocumentAccess on the tabs of a worldbuilding element', () => {
  const ELEMENT_ID = 'alice:novel:elena';
  const TAB_ID = `${ELEMENT_ID}#backstory`;
  const STORED_ID = `worldbuilding:${ELEMENT_ID}`;
  const SHARED_TABS: TabSchema[] = [
    { key: 'basics', label: 'Basics', fields: [] },
    { key: 'backstory', label: 'Backstory', type: 'prose', fields: [] },
    { key: 'family', label: 'Family', type: 'canvas', fields: [] },
  ];
  const elena = element('elena', 'Elena', ElementType.Worldbuilding, 0, {
    schemaId: 'character',
  });

  let liveDoc: Y.Doc | null;
  let stored: Y.Doc;
  let exists: boolean;
  let acquiredLive: boolean;
  let mode: 'local' | 'server';
  let localEdits: string[];
  let flush: ReturnType<typeof vi.fn>;
  let release: ReturnType<typeof vi.fn>;
  let acquireWorldbuilding: ReturnType<typeof vi.fn>;
  let syncWorldbuildingToServer: ReturnType<typeof vi.fn>;
  let access: DocumentAccess;

  const tabXml = (doc: Y.Doc): string =>
    xmlFragmentToXmlString(doc.getXmlFragment('prose:backstory'));

  function docWithTab(text: string): Y.Doc {
    const doc = new Y.Doc();
    applyXmlToFragment(
      doc,
      doc.getXmlFragment('prose:backstory'),
      `<paragraph>${text}</paragraph>`
    );
    return doc;
  }

  beforeEach(() => {
    liveDoc = null;
    stored = docWithTab('Stored');
    exists = true;
    acquiredLive = false;
    mode = 'local';
    localEdits = [];
    flush = vi.fn().mockResolvedValue(undefined);
    release = vi.fn().mockResolvedValue(undefined);
    acquireWorldbuilding = vi.fn(() =>
      Promise.resolve({ doc: stored, live: acquiredLive, flush, release })
    );
    syncWorldbuildingToServer = vi.fn().mockResolvedValue('digest');
    const localEdit$ = new Subject<string>();
    localEdit$.subscribe(id => localEdits.push(id));

    access = new DocumentAccess(
      Injector.create({
        providers: [
          { provide: SetupService, useValue: { getMode: () => mode } },
          { provide: DocumentService, useValue: { syncWorldbuildingToServer } },
          {
            provide: ProjectStateService,
            useValue: { elements: () => [elena] },
          },
          {
            provide: WorldbuildingService,
            useValue: {
              getYDoc: (id: string, username: string, slug: string) =>
                `${username}:${slug}:${id}` === ELEMENT_ID ? liveDoc : null,
              getSchemaById: (id: string) =>
                id === 'character' ? { id, tabs: SHARED_TABS } : null,
              localEdit$,
            },
          },
          {
            provide: YDocAccessService,
            useValue: {
              worldbuildingExists: (id: string) =>
                Promise.resolve(exists && id === STORED_ID),
              acquireWorldbuilding,
            },
          },
        ],
      })
    );
  });

  it('reads and writes the open document of the element', async () => {
    mode = 'server';
    liveDoc = docWithTab('On screen');

    expect(await access.readXml(TAB_ID)).toBe(
      '<paragraph>On screen</paragraph>'
    );
    await access.writeXml(TAB_ID, '<paragraph>Edited</paragraph>');

    expect(tabXml(liveDoc)).toBe('<paragraph>Edited</paragraph>');
    expect(acquireWorldbuilding).not.toHaveBeenCalled();
    expect(syncWorldbuildingToServer).not.toHaveBeenCalled();
    expect(localEdits).toEqual([]);
  });

  it('reads the stored copy of the element', async () => {
    expect(await access.readXml(TAB_ID)).toBe('<paragraph>Stored</paragraph>');
    expect(acquireWorldbuilding).toHaveBeenCalledWith(
      'alice',
      'novel',
      elena,
      STORED_ID
    );
    expect(release).toHaveBeenCalled();
  });

  it('reads an element that was never opened as empty', async () => {
    exists = false;
    expect(await access.readXml(TAB_ID)).toBe('');
    expect(acquireWorldbuilding).not.toHaveBeenCalled();
  });

  it('writes the stored copy, and leaves its other contents alone', async () => {
    stored.getMap('worldbuilding').set('fullName', 'Elena Voss');

    await access.writeXml(TAB_ID, '<paragraph>New</paragraph>');

    expect(tabXml(stored)).toBe('<paragraph>New</paragraph>');
    expect(stored.getMap('worldbuilding').get('fullName')).toBe('Elena Voss');
    expect(flush).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
    expect(localEdits).toEqual([ELEMENT_ID]);
  });

  it('leaves reporting to an editor that opened meanwhile', async () => {
    acquiredLive = true;
    await access.editFragment(TAB_ID, fragment => fragment.delete(0, 1));
    expect(localEdits).toEqual([]);
  });

  it('pulls from the server before a write and pushes after it', async () => {
    mode = 'server';
    await access.editFragment(TAB_ID, fragment => fragment.delete(0, 1));
    const call = [STORED_ID, 20000, undefined, undefined, elena.name];
    expect(syncWorldbuildingToServer.mock.calls).toEqual([call, call]);
  });

  it('finds a tab whose key needs encoding', async () => {
    stored
      .getMap('schema')
      .set('snapshot', { tabs: [{ key: 'a/b #1', type: 'prose' }] });
    await access.writeXml(
      `${ELEMENT_ID}#${encodeURIComponent('a/b #1')}`,
      '<paragraph>New</paragraph>'
    );
    expect(xmlFragmentToXmlString(stored.getXmlFragment('prose:a/b #1'))).toBe(
      '<paragraph>New</paragraph>'
    );
  });

  it("goes by the element's own copy of its template", async () => {
    stored
      .getMap('schema')
      .set('snapshot', { tabs: [{ key: 'notes', type: 'prose' }] });
    await expect(access.readXml(TAB_ID)).rejects.toThrow(
      '"Elena" has no tab "backstory". Its prose tabs: "notes".'
    );
  });

  it('refuses a tab of another type without saving anything', async () => {
    mode = 'server';
    await expect(
      access.writeXml(`${ELEMENT_ID}#family`, '<paragraph>x</paragraph>')
    ).rejects.toThrow(
      'Tab "family" of "Elena" is a canvas tab, not a prose tab. Its prose tabs: "backstory".'
    );
    expect(flush).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
    expect(localEdits).toEqual([]);
    expect(syncWorldbuildingToServer).toHaveBeenCalledTimes(1);
  });

  it('checks canvas tabs', async () => {
    await expect(
      access.requireCanvasTab(ELEMENT_ID, elena, 'family')
    ).resolves.toBeUndefined();
    await expect(
      access.requireCanvasTab(ELEMENT_ID, elena, 'basics')
    ).rejects.toThrow('is a fields tab, not a canvas tab');

    stored.getMap('schema').set('snapshot', { tabs: [] });
    await expect(
      access.requireCanvasTab(ELEMENT_ID, elena, 'family')
    ).rejects.toThrow('It has no canvas tabs.');
  });
});
