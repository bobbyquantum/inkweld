import { inject, Injectable } from '@angular/core';
import { type ElementTypeSchema } from '@models/schema-types';

import { type StoredSnapshot } from '../local/local-snapshot.service';
import { WorldbuildingService } from '../worldbuilding/worldbuilding.service';
import { ProjectStateService } from './project-state.service';
import {
  type UnifiedSnapshot,
  UnifiedSnapshotService,
} from './unified-snapshot.service';

/** documentId convention used to namespace schema-template snapshots. */
export function templateSnapshotDocumentId(schemaId: string): string {
  return `template:${schemaId}`;
}

/**
 * Snapshots for schema designs (templates).
 *
 * A template isn't a Yjs document of its own. Its snapshot holds the whole
 * {@link ElementTypeSchema} as JSON, and restoring one puts that back into the
 * project's library. For the rest these are snapshots like any other, which
 * {@link UnifiedSnapshotService} stores, sends, lists and deletes.
 */
@Injectable({ providedIn: 'root' })
export class TemplateSnapshotService {
  private readonly snapshots = inject(UnifiedSnapshotService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly projectState = inject(ProjectStateService);

  /**
   * Create a snapshot of a template as it is in the library.
   * When no name is supplied, the schema's name is used.
   */
  async createTemplateSnapshot(
    schemaId: string,
    name?: string,
    description?: string
  ): Promise<StoredSnapshot> {
    const schema = this.worldbuildingService.getSchemaById(schemaId);
    if (!schema) {
      throw new Error(`Template not found: ${schemaId}`);
    }
    return await this.snapshots.saveSnapshot(
      templateSnapshotDocumentId(schemaId),
      {
        name: name ?? schema.name,
        description,
        xmlContent: '',
        worldbuildingData: { schema: structuredClone(schema) },
        metadata: { kind: 'schema-template' },
      }
    );
  }

  /** List snapshots for a template. */
  listTemplateSnapshots(schemaId: string): Promise<UnifiedSnapshot[]> {
    return this.snapshots.listSnapshots(templateSnapshotDocumentId(schemaId));
  }

  /** Delete a template snapshot. */
  async deleteTemplateSnapshot(snapshotId: string): Promise<void> {
    await this.snapshots.deleteSnapshot(snapshotId);
  }

  /** Make a template what it was when a snapshot was taken. */
  async restoreTemplateSnapshot(snapshotId: string): Promise<void> {
    if (!this.projectState.canWrite()) {
      throw new Error('Restoring a snapshot needs write access');
    }

    const snapshot = await this.snapshots.getSnapshotForRestore(snapshotId);
    const schema = snapshot?.worldbuildingData?.['schema'] as
      ElementTypeSchema | undefined;
    if (!schema) {
      throw new Error(`Template snapshot not found: ${snapshotId}`);
    }

    const current = this.worldbuildingService.getSchemaById(schema.id);
    this.worldbuildingService.saveSchemaToLibrary({
      ...schema,
      version: (current?.version ?? schema.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
  }
}
