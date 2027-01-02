import { computed, inject, Injectable, signal } from '@angular/core';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { isAside, type ProjectCopy } from './copy-plan';
import { type StorageConfig, StorageService } from './storage.service';

const ACTIVATION_DB_BASE_NAME = 'inkweld-activations';
const STORE_NAME = 'activations';

function activationDbConfig(dbName: string): StorageConfig {
  return { dbName, version: 1, stores: { [STORE_NAME]: 'projectKey' } };
}

/**
 * Stored activation record in IndexedDB: this device has a copy of a project.
 * Its id is missing until it's known: earlier versions didn't note it.
 */
export type StoredActivation = ProjectCopy;

/**
 * Whether other devices know a project by this id. Until a server has a
 * project, and in Cloud Sync, each device makes an id of its own.
 */
export function isSharedId(id: string | undefined): id is string {
  return !!id && !/^(?:local|cloud)-/.test(id);
}

/**
 * Service for managing per-device project activation state.
 *
 * In server and cloud sync modes, projects start deactivated on new devices. Users must
 * explicitly activate a project to sync its full data (elements, documents,
 * media, worldbuilding). Covers are always synced regardless of activation.
 *
 * Local mode projects are always considered activated.
 *
 * New projects are automatically activated on the device where they are created.
 *
 * Each record also says which project the copy is of. Everything that a device
 * stores of a project is found by the address alone, so this is the only way
 * to tell that another project has the address by now.
 */
@Injectable({
  providedIn: 'root',
})
export class ProjectActivationService {
  private readonly storageService = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private readonly setupService = inject(SetupService);
  private readonly logger = inject(LoggerService);
  private currentDbName: string | null = null;
  private initializePromise: Promise<void> | null = null;

  /** In-memory cache of the stored records, by address */
  private readonly records = signal<ReadonlyMap<string, StoredActivation>>(
    new Map()
  );

  /** The projects on this device, with what is noted about each copy */
  readonly copies = computed(() => [...this.records().values()]);

  /** Version counter for triggering reactivity when activations change */
  readonly activationVersion = signal(0);

  private get dbConfig(): StorageConfig {
    return activationDbConfig(
      this.storageContext.prefixDbName(ACTIVATION_DB_BASE_NAME)
    );
  }

  /**
   * Drop the connection and cached activations of a profile that is no
   * longer active (the move to a server switches without a reload), so
   * they are read again for the active one and the old database can be
   * deleted.
   */
  private forgetInactiveProfile(): void {
    if (!this.currentDbName || this.currentDbName === this.dbConfig.dbName) {
      return;
    }
    // Through StorageService, so its cache doesn't hand out the closed
    // connection to the next caller
    this.storageService.closeDatabase(this.currentDbName);
    this.currentDbName = null;
    this.initializePromise = null;
    this.records.set(new Map());
  }

  /** The active profile's database. StorageService keeps the connection. */
  private ensureDb(): Promise<IDBDatabase> {
    this.forgetInactiveProfile();
    const config = this.dbConfig;
    this.currentDbName = config.dbName;
    return this.storageService.initializeDatabase(config);
  }

  /**
   * Load all activation records from IndexedDB into memory. Safe to call
   * often: they are read once. Rejects when they can't be read; the next call
   * tries again.
   */
  initialize(): Promise<void> {
    if (!this.isActivationRequired()) {
      return Promise.resolve();
    }

    // Reset if the storage context has changed (e.g., user switched servers)
    this.forgetInactiveProfile();

    if (!this.initializePromise) {
      const loading = this.loadActivations();
      this.initializePromise = loading;
      loading.catch((error: unknown) => {
        if (this.initializePromise === loading) this.initializePromise = null;
        this.logger.error(
          'ProjectActivation',
          'Failed to load activations',
          error
        );
      });
    }
    return this.initializePromise;
  }

  private async loadActivations(): Promise<void> {
    const records = await this.storageService.getAll<StoredActivation>(
      await this.ensureDb(),
      STORE_NAME
    );
    this.records.set(new Map(records.map(r => [r.projectKey, r])));
    this.logger.info(
      'ProjectActivation',
      `Loaded ${records.length} activation(s)`
    );
  }

  /** Read the records again: another window may have changed them. */
  async reload(): Promise<void> {
    if (!this.isActivationRequired()) return;
    await this.initialize();
    await this.loadActivations();
  }

  /**
   * Whether activation is required: false in local (Browser) mode, true in
   * server mode and cloud sync mode, where projects from other devices show
   * up as covers first and are only pulled in full once activated.
   */
  isActivationRequired(): boolean {
    const mode = this.setupService.getMode();
    return mode === 'server' || mode === 'cloud';
  }

  /**
   * Check if a project is activated on this device. A copy that was set aside
   * isn't: it can't be opened. Always returns true in local mode.
   */
  isActivated(projectKey: string): boolean {
    if (!this.isActivationRequired()) {
      return true;
    }
    // Read activationVersion to ensure signals track changes
    this.activationVersion();
    return this.records().has(projectKey) && !isAside(projectKey);
  }

  /** Whether some of a copy may still be at an address that it's leaving. */
  isBeingLeft(projectKey: string): boolean {
    return this.copies().some(
      ({ isArriving, movedFrom }) => isArriving && movedFrom === projectKey
    );
  }

  /** Whether some of the copy at an address may still be at its old one. */
  isArriving(projectKey: string): boolean {
    return !!this.records().get(projectKey)?.isArriving;
  }

  /**
   * The id of the project that this profile's copy at an address is of, if
   * it's known.
   */
  projectIdOf(projectKey: string): string | undefined {
    const id = this.records().get(projectKey)?.projectId;
    // A move to a server changes the profile before its records are read
    return id && this.currentDbName === this.dbConfig.dbName ? id : undefined;
  }

  /**
   * Whether a project is activated on this device in a given profile,
   * whichever profile is active. The move to a server asks after the
   * sign-in has switched to the server. Another profile's database is
   * closed again afterwards, so it can't block deleting that profile.
   */
  async isActivatedInConfig(
    configId: string,
    projectKey: string
  ): Promise<boolean> {
    const record = await this.withProfileDb(configId, db =>
      this.storageService.get<StoredActivation>(db, STORE_NAME, projectKey)
    );
    return record !== undefined;
  }

  /**
   * Activate a project in a given profile, whichever profile is active. The
   * move to a server activates what it moved in the server profile.
   */
  async activateInConfig(configId: string, projectKey: string): Promise<void> {
    if (this.profileDbName(configId) === this.dbConfig.dbName) {
      await this.initialize();
      await this.activate(projectKey);
      return;
    }
    const record: StoredActivation = {
      projectKey,
      activatedAt: new Date().toISOString(),
      notesEdits: true,
    };
    await this.withProfileDb(configId, db =>
      this.storageService.put(db, STORE_NAME, record)
    );
  }

  private profileDbName(configId: string): string {
    return `${this.storageContext.getPrefixForConfig(configId)}${ACTIVATION_DB_BASE_NAME}`;
  }

  /**
   * Run against a profile's activation database. Unless it is the active
   * profile's, it is closed again afterwards, so it can't block deleting
   * that profile.
   */
  private async withProfileDb<T>(
    configId: string,
    use: (db: IDBDatabase) => Promise<T>
  ): Promise<T> {
    this.forgetInactiveProfile();
    const dbName = this.profileDbName(configId);
    try {
      const db = await this.storageService.initializeDatabase(
        activationDbConfig(dbName)
      );
      return await use(db);
    } finally {
      if (dbName !== this.dbConfig.dbName) {
        this.storageService.closeDatabase(dbName);
      }
    }
  }

  /**
   * Activate a project on this device. `projectId`, when it's one that other
   * devices know too, is noted as the project that the copy is of, also for
   * one that is activated already.
   */
  async activate(projectKey: string, projectId?: string): Promise<void> {
    if (!this.isActivationRequired()) {
      return;
    }
    const known = this.records().get(projectKey);
    const id = isSharedId(projectId) ? projectId : known?.projectId;
    if (known && known.projectId === id) {
      return;
    }
    await this.store(projectKey, stored => ({
      ...(stored ?? this.newRecord(projectKey)),
      ...(id && { projectId: id }),
    }));
  }

  /**
   * Activate a project that has to be downloaded. Until {@link endDownload} the
   * app goes on with the download at each start and with each new connection.
   */
  async beginDownload(projectKey: string, projectId?: string): Promise<void> {
    if (!this.isActivationRequired()) return;
    await this.store(projectKey, stored => ({
      ...(stored ?? this.newRecord(projectKey)),
      ...(isSharedId(projectId) && { projectId }),
      incompleteSince: new Date().toISOString(),
    }));
  }

  /**
   * Nothing of a project is missing here any more, or it isn't to be
   * downloaded after all. Never rejects: at worst it is checked once more.
   *
   * @param since `incompleteSince` of the download that has ended. One that
   * was asked for later, such as by a reset of the local data, goes on.
   */
  async endDownload(
    projectKey: string,
    since: string | undefined
  ): Promise<void> {
    if (!since) return;
    try {
      // Another window may have taken the project off this device, or reset it
      await this.store(projectKey, stored =>
        stored?.incompleteSince === since
          ? { ...stored, incompleteSince: undefined }
          : stored
      );
    } catch {
      // Logged there
    }
  }

  /**
   * Note that the copy at an address is at another one from now on, as one of
   * the project `projectId`, or set aside there. It may be joined with a copy
   * that is there already. The record of the old address stays until the copy
   * has left it, and until {@link noteArrived} the new one says that something
   * may be missing.
   */
  async activateMoved(
    from: string,
    to: string,
    { projectId, aside }: Pick<StoredActivation, 'projectId' | 'aside'>
  ): Promise<void> {
    if (!this.isActivationRequired()) return;
    const { notesEdits, incompleteSince } = this.records().get(from) ?? {};
    await this.store(to, stored => ({
      ...(stored ?? this.newRecord(to)),
      projectId,
      aside,
      movedFrom: from,
      isArriving: true,
      notesEdits: stored && !stored.notesEdits ? undefined : notesEdits,
      incompleteSince: stored?.incompleteSince ?? incompleteSince,
    }));
  }

  /** Note that everything of a copy is at its new address. */
  async noteArrived(projectKey: string): Promise<void> {
    if (!this.records().get(projectKey)?.isArriving) return;
    await this.store(projectKey, stored => ({
      ...(stored ?? this.newRecord(projectKey)),
      isArriving: undefined,
    }));
  }

  private newRecord(projectKey: string): StoredActivation {
    const activatedAt = new Date().toISOString();
    return { projectKey, activatedAt, notesEdits: true };
  }

  /** Change the record of a project. Without one afterwards there is no copy. */
  private async store(
    projectKey: string,
    change: (
      stored: StoredActivation | undefined
    ) => StoredActivation | undefined
  ): Promise<void> {
    try {
      const record = await this.storageService.update<
        StoredActivation | undefined
      >(await this.ensureDb(), STORE_NAME, projectKey, change);

      this.records.update(records => {
        const next = new Map(records);
        if (record) next.set(projectKey, record);
        else next.delete(projectKey);
        return next;
      });
      this.activationVersion.update(v => v + 1);

      this.logger.info('ProjectActivation', `Activated project: ${projectKey}`);
    } catch (error) {
      this.logger.error(
        'ProjectActivation',
        `Failed to activate project: ${projectKey}`,
        error
      );
      throw error;
    }
  }

  /**
   * Note which project a copy is of, unless that is noted already. For copies
   * from before it was noted, and for a project that was just created from the
   * one here. Never rejects: without a note the copy is as it was.
   */
  async noteProjectId(
    projectKey: string,
    projectId: string | undefined
  ): Promise<void> {
    if (!this.isActivationRequired() || !isSharedId(projectId)) return;
    try {
      await this.initialize();
      const known = this.records().get(projectKey);
      if (!known || known.projectId) return;
      await this.activate(projectKey, projectId);
    } catch {
      // Logged there
    }
  }

  /**
   * Deactivate a project on this device.
   * Does NOT purge local data — caller is responsible for cleanup.
   */
  async deactivate(projectKey: string): Promise<void> {
    if (!this.isActivationRequired()) {
      return;
    }
    try {
      const db = await this.ensureDb();
      await this.storageService.delete(db, STORE_NAME, projectKey);

      this.records.update(records => {
        const next = new Map(records);
        next.delete(projectKey);
        return next;
      });
      this.activationVersion.update(v => v + 1);

      this.logger.info(
        'ProjectActivation',
        `Deactivated project: ${projectKey}`
      );
    } catch (error) {
      this.logger.error(
        'ProjectActivation',
        `Failed to deactivate project: ${projectKey}`,
        error
      );
      throw error;
    }
  }
}
