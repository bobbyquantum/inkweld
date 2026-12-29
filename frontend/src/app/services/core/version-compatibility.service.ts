import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { stripTrailingSlashes } from '@utils/string-utils';

import { ReconnectScheduler } from '../sync/reconnect-scheduler';
import {
  type ServerConfig,
  type ServerVersionInfo,
  StorageContextService,
} from './storage-context.service';
import {
  CLIENT_PROTOCOL_VERSION,
  getClientVersion,
  onSyncVersionMismatch,
} from './sync-protocol';
import { UpdateService } from './update.service';

export { CLIENT_PROTOCOL_VERSION, getClientVersion } from './sync-protocol';

/**
 * Expected health endpoint response shape for type safety
 */
interface HealthResponse {
  version?: string;
  protocolVersion?: number;
  minClientVersion?: string;
}

/**
 * Version comparison result
 */
export type VersionComparison = -1 | 0 | 1;

/**
 * Parse a semantic version string into its components
 */
export function parseVersion(version: string): {
  major: number;
  minor: number;
  patch: number;
} {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) {
    return { major: 0, minor: 0, patch: 0 };
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
  };
}

/**
 * Compare two semantic versions
 * @returns -1 if a < b, 0 if a === b, 1 if a > b
 */
export function compareVersions(a: string, b: string): VersionComparison {
  const vA = parseVersion(a);
  const vB = parseVersion(b);

  if (vA.major !== vB.major) {
    return vA.major < vB.major ? -1 : 1;
  }
  if (vA.minor !== vB.minor) {
    return vA.minor < vB.minor ? -1 : 1;
  }
  if (vA.patch !== vB.patch) {
    return vA.patch < vB.patch ? -1 : 1;
  }
  return 0;
}

/**
 * Compatibility check result
 */
export interface CompatibilityResult {
  /** Whether the client is compatible with the server */
  compatible: boolean;

  /** Whether the protocol versions match */
  protocolCompatible: boolean;

  /** Whether the client version meets the server's minimum requirement */
  clientVersionCompatible: boolean;

  /** Human-readable message describing any incompatibility */
  message?: string;

  /** Server version info (if available) */
  serverInfo?: ServerVersionInfo;
}

/**
 * Project compatibility result
 */
export interface ProjectCompatibilityResult {
  /** Whether the client can open this project */
  compatible: boolean;

  /** Human-readable message describing any incompatibility */
  message?: string;

  /** The minimum version required by the project */
  requiredVersion?: string;

  /** The current client version */
  clientVersion: string;
}

/**
 * Service for checking version compatibility between client and server,
 * and between client and projects.
 */
@Injectable({
  providedIn: 'root',
})
export class VersionCompatibilityService {
  private readonly storageContext = inject(StorageContextService);
  private readonly updateService = inject(UpdateService);
  private readonly destroyRef = inject(DestroyRef);

  /** Signal indicating if a compatibility check is in progress */
  readonly checking = signal(false);

  /**
   * Signal with the last compatibility result for the active server. Only a
   * server that answered sets it: an unreachable one says nothing about
   * compatibility, and treating it as incompatible would keep sync blocked
   * after the network comes back (the app opened offline).
   */
  readonly lastResult = signal<CompatibilityResult | null>(null);

  /**
   * Re-runs a check the server did not answer, or that found the server
   * older than this app, until it does or has been updated.
   */
  private recheck: ReconnectScheduler | null = null;

  /** The `/health` check in flight, if any. */
  private inFlightCheck: Promise<unknown> | null = null;

  /** The checks queued by refused sockets, shared by all of them. */
  private refusalRecheck: Promise<void> | null = null;

  /** A socket was refused since the last refusal check started. */
  private refusalPending = false;

  constructor() {
    // The server refuses a sync socket whose version it won't sync with even
    // when `/health` said otherwise or hasn't answered yet: check again so
    // the banner explains it, and fetch the build that can sync.
    const stopListening = onSyncVersionMismatch(() => {
      void this.handleServerRefusedVersion();
    });
    this.destroyRef.onDestroy(() => {
      stopListening();
      this.stopRecheck();
    });
  }

  /**
   * A sync socket was refused for its version. Ask the service worker for a
   * newer build and check `/health` again for the active server. Several
   * sockets are usually refused together; one queued check answers them all.
   */
  private handleServerRefusedVersion(): Promise<void> {
    void this.updateService.checkForUpdate();
    this.refusalPending = true;
    this.refusalRecheck ??= this.drainRefusals().finally(() => {
      this.refusalRecheck = null;
    });
    return this.refusalRecheck;
  }

  /** Check once for the refusals so far, and again for any that came during it. */
  private async drainRefusals(): Promise<void> {
    await this.recheckAfterRefusal();
    // A refusal that arrived while that check ran may postdate its answer.
    if (this.refusalPending) await this.drainRefusals();
  }

  private async recheckAfterRefusal(): Promise<void> {
    // A check already in flight may have been answered before the server
    // changed: let it finish, then ask again. One check at a time.
    await this.inFlightCheck?.catch(() => undefined);
    // This check answers every refusal so far; later ones need another.
    this.refusalPending = false;
    const activeConfig = this.storageContext.activeConfig();
    if (activeConfig?.type !== 'server') return;
    await this.checkAndUpdateProfileCompatibility(activeConfig);
  }

  /**
   * Whether sync should be blocked due to version incompatibility.
   * This is true when:
   * - The server protocol version doesn't match the client, OR
   * - The client version is too old for the server
   *
   * When sync is blocked, users should update before their changes will sync.
   */
  readonly syncBlocked = computed(() => {
    const result = this.lastResult();
    if (!result) return false; // No check performed yet, allow sync
    return !result.compatible;
  });

  /**
   * Whether an update is available that could resolve the sync block.
   */
  readonly updateAvailable = computed(() => {
    return this.updateService.updateAvailable();
  });

  /**
   * Whether sync is blocked because the server is older than this app, which
   * updating or reloading the app does not change.
   */
  readonly serverOlder = computed(() => {
    const result = this.lastResult();
    return !!result && this.isServerOlder(result);
  });

  /**
   * User-friendly message explaining why sync is blocked, unless
   * {@link serverOlder}.
   */
  readonly syncBlockedMessage = computed(() => {
    const result = this.lastResult();
    if (!result || result.compatible) return null;

    const updateAvail = this.updateAvailable();
    if (updateAvail) {
      return 'A new version of Inkweld is available. Please update to sync your changes.';
    }

    if (this.updateService.download()) {
      return 'A new version of Inkweld is downloading. Your changes will sync once you have updated.';
    }

    if (!result.protocolCompatible) {
      return `This client is incompatible with the server. Please refresh or reinstall the app.`;
    }

    if (!result.clientVersionCompatible && result.serverInfo) {
      return `This client (${this.getClientVersion()}) is too old. Server requires version ${result.serverInfo.minClientVersion} or later.`;
    }

    return result.message || 'Client-server version mismatch. Please update.';
  });

  /**
   * Initialize version compatibility checking.
   * Call this on app startup to check server compatibility.
   * Only checks if in server mode.
   */
  async initialize(): Promise<void> {
    const activeConfig = this.storageContext.activeConfig();
    if (activeConfig?.type !== 'server') {
      // Local mode is always compatible
      this.lastResult.set({
        compatible: true,
        protocolCompatible: true,
        clientVersionCompatible: true,
      });
      return;
    }

    // Check compatibility with the active server
    const result = await this.checkAndUpdateProfileCompatibility(activeConfig);
    if (this.shouldRecheck(result) && activeConfig.serverUrl) {
      this.startRecheck(activeConfig);
    }
  }

  /**
   * Ask the active server again when it was found incompatible, since it may
   * have been updated. Whether sync is still blocked afterwards.
   */
  async recheckIfBlocked(): Promise<boolean> {
    const activeConfig = this.storageContext.activeConfig();
    if (this.syncBlocked() && activeConfig) {
      await this.checkAndUpdateProfileCompatibility(activeConfig);
    }
    return this.syncBlocked();
  }

  /** A server that is older can be updated while this app stays open. */
  private isServerOlder({ serverInfo }: CompatibilityResult): boolean {
    return !!serverInfo && serverInfo.protocolVersion < CLIENT_PROTOCOL_VERSION;
  }

  private shouldRecheck(result: CompatibilityResult): boolean {
    return !result.serverInfo || this.isServerOlder(result);
  }

  private startRecheck(profile: ServerConfig): void {
    // The first check can fail after the service is gone, and nothing would
    // stop a recheck started then.
    if (this.destroyRef.destroyed || this.recheck?.isActive) return;
    this.recheck = new ReconnectScheduler({
      attempt: async () => {
        const result = await this.checkAndUpdateProfileCompatibility(profile);
        return this.shouldRecheck(result) ? 'retry' : 'connected';
      },
    });
    this.recheck.start();
  }

  private stopRecheck(): void {
    this.recheck?.stop();
    this.recheck = null;
  }

  /**
   * Get the current client version
   */
  getClientVersion(): string {
    return getClientVersion();
  }

  /**
   * Get the client protocol version
   */
  getClientProtocolVersion(): number {
    return CLIENT_PROTOCOL_VERSION;
  }

  /**
   * Check if a client version meets a minimum required version
   */
  isVersionCompatible(
    clientVersion: string,
    minVersion: string | null | undefined
  ): boolean {
    if (!minVersion) return true;
    return compareVersions(clientVersion, minVersion) >= 0;
  }

  /**
   * Check if protocol versions are compatible
   */
  isProtocolCompatible(serverProtocol: number): boolean {
    // For now, require exact match
    return serverProtocol === CLIENT_PROTOCOL_VERSION;
  }

  /**
   * Check compatibility with a server by fetching its health endpoint.
   * A server that can't be reached or answers with an error returns an
   * incompatible result without `serverInfo`. It never touches
   * {@link lastResult}: {@link checkAndUpdateProfileCompatibility} publishes
   * an answer only for the profile that is still active.
   */
  async checkServerCompatibility(
    serverUrl: string
  ): Promise<CompatibilityResult> {
    this.checking.set(true);
    try {
      // Strip trailing slashes to prevent double-slash URLs (e.g., "https://example.com//api/v1/...")
      const normalizedUrl = stripTrailingSlashes(serverUrl);
      const response = await fetch(`${normalizedUrl}/api/v1/health`);
      if (!response.ok) {
        console.warn(
          `[VersionCompatibility] Health check failed: status=${response.status}`
        );
        return {
          compatible: false,
          protocolCompatible: false,
          clientVersionCompatible: false,
          message: `Server returned status ${response.status}`,
        };
      }

      const data = (await response.json()) as HealthResponse;

      // Validate protocolVersion is a number - handle cases where server might return unexpected data
      // Using 'unknown' cast to safely handle cases where the server might return unexpected types
      const rawProtocolVersion = data.protocolVersion as unknown;
      let serverProtocolVersion: number;
      if (typeof rawProtocolVersion === 'number') {
        serverProtocolVersion = rawProtocolVersion;
      } else if (
        typeof rawProtocolVersion === 'string' &&
        /^\d+$/.test(rawProtocolVersion)
      ) {
        // Only accept strings that are purely numeric integers
        serverProtocolVersion = Number.parseInt(rawProtocolVersion, 10);
        console.warn(
          `[VersionCompatibility] Server returned protocolVersion as string "${rawProtocolVersion}", parsed as ${serverProtocolVersion}`
        );
      } else {
        // Default to 1 if undefined, null, or invalid
        serverProtocolVersion = 1;
        if (rawProtocolVersion !== undefined && rawProtocolVersion !== null) {
          console.warn(
            `[VersionCompatibility] Server returned unexpected protocolVersion type: ${typeof rawProtocolVersion}, value:`,
            rawProtocolVersion
          );
        }
      }

      const serverInfo: ServerVersionInfo = {
        serverVersion: data.version || 'unknown',
        protocolVersion: serverProtocolVersion,
        minClientVersion: data.minClientVersion || '0.0.0',
        lastCheckedAt: new Date().toISOString(),
      };

      const clientVersion = this.getClientVersion();
      const protocolCompatible = this.isProtocolCompatible(
        serverInfo.protocolVersion
      );
      const clientVersionCompatible = this.isVersionCompatible(
        clientVersion,
        serverInfo.minClientVersion
      );
      const compatible = protocolCompatible && clientVersionCompatible;

      let message: string | undefined;
      if (!protocolCompatible) {
        message = `Protocol version mismatch: client=${CLIENT_PROTOCOL_VERSION}, server=${serverInfo.protocolVersion}. You may need to update your client.`;
        console.warn(`[VersionCompatibility] ${message}. Raw response:`, data);
      } else if (!clientVersionCompatible) {
        message = `Client version ${clientVersion} is too old. Server requires at least ${serverInfo.minClientVersion}.`;
      }

      const result: CompatibilityResult = {
        compatible,
        protocolCompatible,
        clientVersionCompatible,
        message,
        serverInfo,
      };

      return result;
    } catch (error) {
      console.error('[VersionCompatibility] Health check error:', error);
      const result: CompatibilityResult = {
        compatible: false,
        protocolCompatible: false,
        clientVersionCompatible: false,
        message:
          error instanceof Error
            ? error.message
            : 'Failed to connect to server',
      };
      return result;
    } finally {
      this.checking.set(false);
    }
  }

  /**
   * Check compatibility and update the stored version info for a profile
   */
  async checkAndUpdateProfileCompatibility(
    profile: ServerConfig
  ): Promise<CompatibilityResult> {
    if (profile.type !== 'server') {
      // Local and cloud sync modes are always compatible
      return {
        compatible: true,
        protocolCompatible: true,
        clientVersionCompatible: true,
      };
    }

    if (!profile.serverUrl) {
      return {
        compatible: false,
        protocolCompatible: false,
        clientVersionCompatible: false,
        message: 'No server URL configured',
      };
    }

    const check = this.checkServerCompatibility(profile.serverUrl);
    this.inFlightCheck = check;
    let result: CompatibilityResult;
    try {
      result = await check;
    } finally {
      if (this.inFlightCheck === check) this.inFlightCheck = null;
    }

    // Update stored version info if we got server info
    if (result.serverInfo) {
      this.storageContext.updateConfigVersionInfo(
        profile.id,
        result.serverInfo
      );
      // Only the active profile's server decides whether sync is blocked: a
      // late answer for a profile switched away from must not overwrite it.
      if (this.storageContext.activeConfig()?.id === profile.id) {
        this.lastResult.set(result);
      }
    }

    return result;
  }

  /**
   * Check if the client can open a project based on its minClientVersion
   */
  checkProjectCompatibility(
    projectMinVersion: string | null | undefined
  ): ProjectCompatibilityResult {
    const clientVersion = this.getClientVersion();

    if (!projectMinVersion) {
      return {
        compatible: true,
        clientVersion,
      };
    }

    const compatible = this.isVersionCompatible(
      clientVersion,
      projectMinVersion
    );

    return {
      compatible,
      message: compatible
        ? undefined
        : `This project requires client version ${projectMinVersion} or later. You have ${clientVersion}.`,
      requiredVersion: projectMinVersion,
      clientVersion,
    };
  }

  /**
   * Get cached version info for a profile (without making a network request)
   */
  getCachedVersionInfo(profile: ServerConfig): ServerVersionInfo | undefined {
    return profile.versionInfo;
  }

  /**
   * Check if cached version info is stale (older than specified duration)
   */
  isVersionInfoStale(
    versionInfo: ServerVersionInfo | undefined,
    maxAgeMs: number = 24 * 60 * 60 * 1000 // 24 hours default
  ): boolean {
    if (!versionInfo) return true;
    const checkedAt = new Date(versionInfo.lastCheckedAt).getTime();
    return Date.now() - checkedAt > maxAgeMs;
  }
}
