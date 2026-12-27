import { inject, Injectable, signal } from '@angular/core';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { type StorageConfig, StorageService } from './storage.service';

const ACTIVATION_DB_BASE_NAME = 'inkweld-activations';
const STORE_NAME = 'activations';

function activationDbConfig(dbName: string): StorageConfig {
  return { dbName, version: 1, stores: { [STORE_NAME]: 'projectKey' } };
}

/**
 * Stored activation record in IndexedDB
 */
export interface StoredActivation {
  /** Project identifier: "username/slug" */
  projectKey: string;
  /** When the project was activated on this device (ISO string) */
  activatedAt: string;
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

  /** In-memory cache of activation states — projectKey → true */
  private readonly activatedKeys = signal<Set<string>>(new Set());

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
    this.activatedKeys.set(new Set());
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
    this.activatedKeys.set(new Set(records.map(r => r.projectKey)));
    this.logger.info(
      'ProjectActivation',
      `Loaded ${records.length} activation(s)`
    );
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
   * Check if a project is activated on this device.
   * Always returns true in local mode.
   */
  isActivated(projectKey: string): boolean {
    if (!this.isActivationRequired()) {
      return true;
    }
    // Read activationVersion to ensure signals track changes
    this.activationVersion();
    return this.activatedKeys().has(projectKey);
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
   * Activate a project on this device.
   */
  async activate(projectKey: string): Promise<void> {
    if (!this.isActivationRequired()) {
      return;
    }
    if (this.activatedKeys().has(projectKey)) {
      return;
    }

    const record: StoredActivation = {
      projectKey,
      activatedAt: new Date().toISOString(),
    };

    try {
      const db = await this.ensureDb();
      await this.storageService.put(db, STORE_NAME, record);

      this.activatedKeys.update(keys => {
        const next = new Set(keys);
        next.add(projectKey);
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

      this.activatedKeys.update(keys => {
        const next = new Set(keys);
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

  /**
   * Get all activated project keys.
   */
  getActivatedProjects(): string[] {
    return [...this.activatedKeys()];
  }
}
