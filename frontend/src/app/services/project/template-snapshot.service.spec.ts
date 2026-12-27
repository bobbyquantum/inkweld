import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type ElementTypeSchema } from '@models/schema-types';
import { type StoredSnapshot } from '@services/local/local-snapshot.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { vi } from 'vitest';

import { ProjectStateService } from './project-state.service';
import {
  templateSnapshotDocumentId,
  TemplateSnapshotService,
} from './template-snapshot.service';
import {
  type SnapshotList,
  UnifiedSnapshotService,
} from './unified-snapshot.service';

describe('TemplateSnapshotService', () => {
  let service: TemplateSnapshotService;
  let snapshots: {
    saveSnapshot: ReturnType<typeof vi.fn>;
    listSnapshots: ReturnType<typeof vi.fn>;
    getSnapshotForRestore: ReturnType<typeof vi.fn>;
    deleteSnapshot: ReturnType<typeof vi.fn>;
  };
  let worldbuilding: {
    getSchemaById: ReturnType<typeof vi.fn>;
    saveSchemaToLibrary: ReturnType<typeof vi.fn>;
  };
  const canWrite = signal(true);

  const schema: ElementTypeSchema = {
    id: 'char',
    name: 'Character',
    icon: 'person',
    description: '',
    version: 1,
    tabs: [{ key: 'basic', label: 'Basic', fields: [] }],
  };

  const snapshot: StoredSnapshot = {
    id: 'user/proj:template:char:uuid',
    projectKey: 'user/proj',
    documentId: 'template:char',
    name: 'Character',
    xmlContent: '',
    worldbuildingData: { schema },
    metadata: { kind: 'schema-template' },
    createdAt: '2026-01-01T00:00:00.000Z',
    synced: false,
  };

  const noSnapshots: SnapshotList = { snapshots: [], isComplete: true };

  beforeEach(() => {
    canWrite.set(true);
    snapshots = {
      saveSnapshot: vi.fn().mockResolvedValue(snapshot),
      listSnapshots: vi.fn().mockResolvedValue(noSnapshots),
      getSnapshotForRestore: vi.fn().mockResolvedValue(snapshot),
      deleteSnapshot: vi.fn().mockResolvedValue(undefined),
    };
    worldbuilding = {
      getSchemaById: vi.fn().mockReturnValue(schema),
      saveSchemaToLibrary: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TemplateSnapshotService,
        { provide: UnifiedSnapshotService, useValue: snapshots },
        { provide: WorldbuildingService, useValue: worldbuilding },
        { provide: ProjectStateService, useValue: { canWrite } },
      ],
    });
    service = TestBed.inject(TemplateSnapshotService);
  });

  it('should create a snapshot from the current schema', async () => {
    await service.createTemplateSnapshot('char');

    expect(snapshots.saveSnapshot).toHaveBeenCalledWith(
      'template:char',
      expect.objectContaining({
        name: 'Character',
        worldbuildingData: { schema },
        metadata: { kind: 'schema-template' },
      })
    );
  });

  it('should throw when the schema is missing', async () => {
    worldbuilding.getSchemaById.mockReturnValue(null);
    await expect(service.createTemplateSnapshot('nope')).rejects.toThrow(
      'Template not found'
    );
  });

  it('should persist the name and description entered in the dialog', async () => {
    await service.createTemplateSnapshot('char', 'Baseline', 'Before the edit');

    expect(snapshots.saveSnapshot).toHaveBeenCalledWith(
      'template:char',
      expect.objectContaining({
        name: 'Baseline',
        description: 'Before the edit',
      })
    );
  });

  it('should list snapshots for a template', async () => {
    await expect(service.listTemplateSnapshots('char')).resolves.toBe(
      noSnapshots
    );
    expect(snapshots.listSnapshots).toHaveBeenCalledWith('template:char');
  });

  it('should delete a snapshot by id', async () => {
    await service.deleteTemplateSnapshot('id-1');
    expect(snapshots.deleteSnapshot).toHaveBeenCalledWith('id-1');
  });

  it('should put back the whole template, without what was added since', async () => {
    worldbuilding.getSchemaById.mockReturnValue({
      ...schema,
      version: 7,
      nameGeneratorId: 'names',
      tabs: [...schema.tabs, { key: 'more', label: 'More', fields: [] }],
    });

    await service.restoreTemplateSnapshot(snapshot.id);

    expect(snapshots.getSnapshotForRestore).toHaveBeenCalledWith(snapshot.id);
    expect(worldbuilding.saveSchemaToLibrary).toHaveBeenCalledExactlyOnceWith({
      ...schema,
      version: 8,
      updatedAt: expect.any(String) as string,
    });
  });

  it('should save a restored schema that no longer exists', async () => {
    worldbuilding.getSchemaById.mockReturnValue(null);

    await service.restoreTemplateSnapshot(snapshot.id);

    expect(worldbuilding.saveSchemaToLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'char', version: 2 })
    );
  });

  it.each([
    ['is gone', undefined],
    ['holds no template', { ...snapshot, worldbuildingData: {} }],
  ])('should fail when the snapshot %s', async (_, found) => {
    snapshots.getSnapshotForRestore.mockResolvedValue(found);

    await expect(service.restoreTemplateSnapshot(snapshot.id)).rejects.toThrow(
      'Template snapshot not found'
    );
    expect(worldbuilding.saveSchemaToLibrary).not.toHaveBeenCalled();
  });

  it('should not restore for somebody who can only read', async () => {
    canWrite.set(false);

    await expect(service.restoreTemplateSnapshot(snapshot.id)).rejects.toThrow(
      'write access'
    );
    expect(worldbuilding.saveSchemaToLibrary).not.toHaveBeenCalled();
  });

  it('should expose a namespaced document id helper', () => {
    expect(templateSnapshotDocumentId('char')).toBe('template:char');
  });
});
