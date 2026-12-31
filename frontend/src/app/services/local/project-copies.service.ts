import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, Injector, signal } from '@angular/core';
import { forEachSequential } from '@inkweld/async';
import {
  CollaborationService,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import {
  catchError,
  firstValueFrom,
  type Observable,
  Subject,
  throwError,
  timeout,
} from 'rxjs';

import { withLock } from '../../utils/with-lock';
import { projectFolder } from '../cloud-sync/cloud-sync-layout';
import { CloudSyncStateService } from '../cloud-sync/cloud-sync-state.service';
import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { DocumentSyncStateService } from '../sync/document-sync-state.service';
import { type LeftCopy } from '../sync/left-copies.service';
import { UserService } from '../user/user.service';
import {
  addressKey,
  addressOf,
  asideKey,
  type CopyMove,
  findMisplaced,
  isAside,
  type ListedProject,
  planMoves,
  type ProjectCopy,
  type ServerList,
  type SetAside,
} from './copy-plan';
import { LocalProjectService } from './local-project.service';
import { type LocalProjectDataService } from './local-project-data.service';
import { ProjectActivationService } from './project-activation.service';
import { projectCacheConfig, readCachedProjects } from './project-cache';
import { ProjectSyncService } from './project-sync.service';
import { StorageService } from './storage.service';

/** How long the server may take to list projects. */
const LIST_TIMEOUT_MS = 15_000;

/** How long somebody waits who opens an address that isn't on this device. */
const LOCATE_TIMEOUT_MS = 5_000;

/** sessionStorage: the titles of removed copies, until the writer was told */
const REMOVED_KEY = 'inkweld-removed-copies';

/** Two addresses of the same project, the later one last. */
export type NewAddress = Pick<CopyMove, 'from' | 'to'>;

/** A move of a copy, with the project that it's a copy of if that's known. */
type Move = NewAddress & Pick<ProjectCopy, 'projectId'>;

/**
 * A copy that has another address from now on. Nothing may be opened or stored
 * at the old one any more.
 */
export interface CopyMoving extends Move {
  /**
   * The address that the copy goes on to, if `to` is only on its way there:
   * another copy has to leave it first.
   */
  goal?: string;
  /**
   * Resolves once the copy can be used at the last of these addresses. Rejects
   * when some of it couldn't be brought there, which is tried again later.
   */
  done: Promise<void>;
}

/** What a copy may only be removed for, and what becomes of it otherwise. */
export interface Removal {
  aside: SetAside;
  /**
   * Whether nothing in the copy is only here. Asked once the page that shows
   * it has closed it.
   */
  mayGo: () => Promise<boolean>;
}

/** The copy that a project was to be made of has gone, by another window. */
export class CopyGoneError extends Error {
  constructor(projectKey: string) {
    super(`There is no copy at ${projectKey} any more`);
    this.name = 'CopyGoneError';
  }
}

/** A copy that the writer has to decide about. */
export type AsideCopy = ProjectCopy & { aside: SetAside };

/** What a request about a single project has already told. */
export interface CheckHints {
  /** The server says that a project was renamed. */
  renamed?: NewAddress;
  /** The project that the server has at an address. */
  found?: ListedProject;
}

/**
 * The address that a project has by now, if the server says so in place of an
 * answer.
 */
export function readNewAddress(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 301) {
    return null;
  }
  const body = error.error as Partial<Record<string, unknown>> | null;
  const { username, newSlug } = body ?? {};
  return typeof username === 'string' && typeof newSlug === 'string'
    ? addressKey({ username, slug: newSlug })
    : null;
}

/** A project of somebody else in the form of the user's own. */
export function asListed(project: {
  projectId: string;
  ownerUsername: string;
  projectSlug: string;
}): ListedProject {
  return {
    id: project.projectId,
    username: project.ownerUsername,
    slug: project.projectSlug,
  };
}

/**
 * Keeps the copies on this device at the addresses that their projects have on
 * the server.
 *
 * Whoever is told by the server which projects there are, or that a project
 * isn't where its copy is, lets the copies follow with this. Without it, what
 * was written here would stay at an address that nobody looks at any more, or
 * get into another project that has the address by now.
 *
 * In Cloud Sync no server says where projects are. A sync finds out by itself
 * that a copy isn't of the project at its address, and moves or removes it with
 * {@link moveListed} and {@link removeListed}.
 *
 * What is asked of the server doesn't reject: what doesn't work is tried again
 * with the next list.
 */
@Injectable({ providedIn: 'root' })
export class ProjectCopiesService {
  private readonly activation = inject(ProjectActivationService);
  private readonly cloudSyncState = inject(CloudSyncStateService);
  private readonly collaborationApi = inject(CollaborationService);
  private readonly documentSyncState = inject(DocumentSyncStateService);
  private readonly injector = inject(Injector);
  private readonly localProjects = inject(LocalProjectService);
  private readonly logger = inject(LoggerService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly setupService = inject(SetupService);
  private readonly storage = inject(StorageService);
  private readonly storageContext = inject(StorageContextService);
  private readonly userService = inject(UserService);

  private readonly movesSubject = new Subject<CopyMoving>();

  /**
   * Copies that this window begins to move, or that it finds moved by another
   * one. Whoever shows one has to go on at its new address.
   */
  readonly moves$ = this.movesSubject.asObservable();

  /** Copies of projects that the server doesn't have any more. */
  readonly asideCopies = computed(() =>
    this.activation.copies().filter((copy): copy is AsideCopy => !!copy.aside)
  );

  private readonly removed = signal<readonly string[]>(
    JSON.parse(sessionStorage.getItem(REMOVED_KEY) ?? '[]') as string[]
  );

  /**
   * The titles of projects that were deleted on another device and have gone
   * from this one, until {@link forgetRemoved} says that the writer knows.
   */
  readonly removedTitles = this.removed.asReadonly();

  /** See {@link isMisplaced} */
  private readonly misplaced = new Set<string>();

  /** The last comparison, which the next waits for */
  private lastTurn: Promise<unknown> = Promise.resolve();

  private isActive(): boolean {
    return this.setupService.getMode() === 'server';
  }

  private isCloud(): boolean {
    return this.setupService.getMode() === 'cloud';
  }

  /** Whether this device has a copy at an address, or one of this project. */
  has(projectKey: string, projectId?: string): boolean {
    return this.activation
      .copies()
      .some(
        copy =>
          copy.projectKey === projectKey &&
          (!projectId || copy.projectId === projectId)
      );
  }

  /** The project that the copy at an address is of, if that's known. */
  projectIdAt(projectKey: string): string | undefined {
    return this.activation.projectIdOf(projectKey);
  }

  /**
   * Where the copy is by now that was at an address, as one of a project.
   * Undefined if it has gone from this device.
   */
  addressNow(projectKey: string, projectId?: string): string | undefined {
    if (!projectId) return projectKey;
    const copies = this.activation
      .copies()
      .filter(copy => copy.projectId === projectId);
    // While it moves, the old address still has a record
    const copy = copies.find(({ isArriving }) => isArriving) ?? copies[0];
    return copy?.projectKey;
  }

  /**
   * Whether the project of the copy at an address is known to be at another
   * one, where the copy can't follow yet. Nothing may be sent to its address.
   */
  isMisplaced(projectKey: string): boolean {
    return this.misplaced.has(projectKey);
  }

  /** Whether the copy that was at an address waits for a decision. */
  isSetAside(projectKey: string): boolean {
    return this.asideCopies().some(
      ({ aside }) => aside.projectKey === projectKey
    );
  }

  forgetRemoved(): void {
    this.setRemoved([]);
  }

  private setRemoved(titles: readonly string[]): void {
    this.removed.set(titles);
    sessionStorage.setItem(REMOVED_KEY, JSON.stringify(titles));
  }

  /** What {@link follow} has to know of a request, from before it's sent. */
  asking(): { owner: string; askedAt: string } {
    return {
      owner: this.userService.currentUser().username,
      askedAt: new Date().toISOString(),
    };
  }

  /**
   * Move the copies here to where the server lists their projects. A copy whose
   * project it doesn't have goes from this device, if the project was deleted
   * and everything in it had been sent. Otherwise it's set aside for the writer
   * to decide, so that nothing of it gets into another project. Resolves to
   * whether that worked.
   */
  async follow(list: ServerList, renamed?: NewAddress): Promise<boolean> {
    if (!this.isActive()) return true;
    try {
      await this.activation.initialize();
      const listed = new Map(list.projects.map(p => [addressKey(p), p.id]));
      const newId = renamed && listed.get(renamed.to);
      if (newId) listed.set(renamed.from, newId);
      await this.noteProjects(this.activation.copies(), listed);
      const copies = this.activation.copies();
      const isUnfinished = copies.some(({ isArriving }) => isArriving);
      if (isUnfinished || planMoves(copies, list).length > 0) {
        await this.inTurn(() => this.moveAll(list));
      }
      this.noteMisplaced(list);
      return true;
    } catch (error) {
      this.logger.warn(
        'ProjectCopies',
        'Could not move the copies to their new addresses',
        error
      );
      return false;
    }
  }

  private noteMisplaced(list: ServerList): void {
    const listed = new Set(list.projects.map(({ id }) => id));
    const copies = this.activation.copies();
    for (const key of this.misplaced) {
      const copy = copies.find(({ projectKey }) => projectKey === key);
      if (!copy?.projectId || listed.has(copy.projectId)) {
        this.misplaced.delete(key);
      }
    }
    for (const key of findMisplaced(copies, list)) this.misplaced.add(key);
  }

  /**
   * Ask the server where the projects at these addresses are by now, and let
   * the copies follow. Resolves to whether that worked: if not, nothing may be
   * sent to these addresses, nor to one that {@link isMisplaced}.
   */
  async check(
    projectKeys: readonly string[],
    { renamed, found }: CheckHints = {}
  ): Promise<boolean> {
    if (!this.isActive()) return true;
    const { owner, askedAt } = this.asking();
    const isOwn = (key: string) => addressOf(key).username === owner;
    const also = found ? [found] : [];
    let isDone = true;
    try {
      if (projectKeys.some(isOwn)) {
        const own = await this.ask(this.projectsApi.listUserProjects());
        const projects = [...own, ...also];
        isDone = await this.follow({ projects, owner, askedAt }, renamed);
      }
      if (!projectKeys.every(isOwn)) {
        const shared = await this.ask(
          this.collaborationApi.getCollaboratedProjects()
        );
        const projects = [...shared.map(asListed), ...also];
        isDone = (await this.follow({ projects, askedAt }, renamed)) && isDone;
      }
      return isDone;
    } catch (error) {
      this.logger.warn(
        'ProjectCopies',
        `Could not ask where ${projectKeys.join(', ')} went`,
        error
      );
      return false;
    }
  }

  /** Like {@link check}, for all copies on this device. */
  async checkAll(): Promise<boolean> {
    if (!this.isActive()) return true;
    await this.activation.initialize();
    return this.check(this.activation.copies().map(copy => copy.projectKey));
  }

  /**
   * Bring a copy that was set aside to the address of a project that was just
   * created for it. Rejects if that doesn't work, with a {@link CopyGoneError}
   * if another window has removed the copy or made a project of it.
   */
  async bringBack(
    { projectKey: from }: AsideCopy,
    project: ListedProject
  ): Promise<void> {
    const profileId = this.activeProfile();
    const move = { projectId: project.id, from, to: addressKey(project) };
    await this.inTurn(async () => {
      await this.findMovedElsewhere();
      if (!this.has(from)) {
        // Another window may have finished what an earlier try began
        if (this.has(move.to, project.id)) return;
        throw new CopyGoneError(from);
      }
      if (this.isCloud() && !this.isListed(project)) {
        throw new Error(`There is no project at ${move.to} any more`);
      }
      await this.moveOne(move, profileId);
    });
  }

  /**
   * Move the copy of a project to another address, or set it aside there,
   * because Cloud Sync found that its own isn't right any more. Does nothing if
   * another window was faster. Rejects if something couldn't be moved, which
   * {@link finishMoves} tries again.
   */
  async moveListed(
    project: Project,
    to: string,
    aside?: SetAside
  ): Promise<void> {
    const profileId = this.activeProfile();
    const move = { projectId: project.id, from: addressKey(project), to };
    await this.inTurn(async () => {
      await this.findMovedElsewhere();
      if (!this.isListed(project)) return;
      await this.moveOne(move, profileId, aside);
    });
  }

  /**
   * Remove the copy of a project that Cloud Sync found deleted on another
   * device. If something turns out to be only here, it's set aside instead.
   */
  async removeListed(project: Project, removal: Removal): Promise<void> {
    const profileId = this.activeProfile();
    const from = addressKey(project);
    const to = asideKey(from, project.id);
    await this.inTurn(async () => {
      if (!this.isListed(project)) return;
      this.localProjects.followCopy(project.id, from, to);
      await this.removeOne(
        { projectId: project.id, from, to },
        profileId,
        removal
      );
    });
  }

  /**
   * Notice what another window has moved, and go on with moves that were cut
   * short, by closing the app or by a full storage. Resolves to the addresses
   * of copies that are still not complete, with the reason: until they are,
   * nothing there may be synced, or it would be taken for deleted or new.
   */
  async finishMoves(): Promise<ReadonlyMap<string, unknown>> {
    const profileId = this.activeProfile();
    let unfinished: ReadonlyMap<string, unknown> = new Map();
    await this.inTurn(async () => {
      await this.findMovedElsewhere();
      unfinished = await this.finishAll(profileId);
    });
    return unfinished;
  }

  /**
   * Remove a copy that was set aside, as the writer has decided. Resolves to
   * whether it could go: not while another window makes a project of it, which
   * would lack what is gone by then.
   */
  async removeAside({ projectKey }: AsideCopy): Promise<boolean> {
    let isRemoved = false;
    await this.inTurn(async () => {
      await this.findMovedElsewhere();
      if (this.activation.isBeingLeft(projectKey)) return;
      if (this.has(projectKey)) await this.remove(projectKey);
      isRemoved = true;
    });
    return isRemoved;
  }

  /** Whether this device still lists a project of Cloud Sync. */
  private isListed({ id, username, slug }: ListedProject): boolean {
    this.localProjects.reloadProjects();
    return this.localProjects.getProject(username, slug)?.id === id;
  }

  /**
   * Find the copy of a project whose address isn't on this device: somebody
   * followed a link to its old address, or to a new one. Resolves to where the
   * copy is, or to null if there is none or the server gives no answer.
   */
  async locate(projectKey: string): Promise<string | null> {
    if (!this.isActive()) return null;
    const { askedAt } = this.asking();
    try {
      const project = await this.ask(
        this.getProject(projectKey).pipe(
          catchError((error: unknown) => {
            const address = readNewAddress(error);
            return address ? this.getProject(address) : throwError(() => error);
          })
        ),
        LOCATE_TIMEOUT_MS
      );
      await this.follow({ projects: [project], askedAt });
      const address = addressKey(project);
      return this.activation.isActivated(address) ? address : null;
    } catch (error) {
      this.logger.info('ProjectCopies', `No copy of ${projectKey} here`, error);
      return null;
    }
  }

  /**
   * Note which project the copy at an address is of, if an earlier version
   * didn't: the one that its traces name, else the one that is there now.
   */
  async noteProject(projectKey: string, projectId: string): Promise<void> {
    if (!this.isActive()) return;
    try {
      await this.activation.initialize();
      await this.noteProjects(
        this.activation.copies().filter(copy => copy.projectKey === projectKey),
        new Map([[projectKey, projectId]])
      );
    } catch (error) {
      this.logger.warn(
        'ProjectCopies',
        `Could not note what ${projectKey} is a copy of`,
        error
      );
    }
  }

  /** Whether the copy at an address is of another project than this one. */
  async isOfAnother(projectKey: string, projectId: string): Promise<boolean> {
    await this.noteProject(projectKey, projectId);
    const known = this.activation.projectIdOf(projectKey);
    return known !== undefined && known !== projectId;
  }

  private getProject(projectKey: string): Observable<Project> {
    const { username, slug } = addressOf(projectKey);
    return this.projectsApi.getProject(username, slug);
  }

  private ask<T>(request: Observable<T>, limit = LIST_TIMEOUT_MS): Promise<T> {
    return firstValueFrom(request.pipe(timeout(limit)));
  }

  /**
   * Note which projects the copies from earlier versions are of. What was
   * synced says it best. Without a trace it's the project at their address,
   * which they have been synced with ever since.
   */
  private async noteProjects(
    copies: readonly ProjectCopy[],
    idsByAddress: ReadonlyMap<string, string>
  ): Promise<void> {
    const unknown = copies.filter(({ projectId }) => !projectId);
    if (unknown.length === 0) return;
    const waiting = await this.projectSync.getProjectsWithPendingCreations();
    const isWaiting = (copy: ProjectCopy) =>
      waiting.some(({ projectKey }) => projectKey === copy.projectKey);
    // Sequential: one IndexedDB transaction at a time on the same database.
    await forEachSequential(unknown, async copy => {
      if (isWaiting(copy)) return;
      const id =
        (await this.findProjectId(copy)) ?? idsByAddress.get(copy.projectKey);
      await this.activation.noteProjectId(copy.projectKey, id);
    });
  }

  private async findProjectId({
    projectKey,
    activatedAt,
  }: ProjectCopy): Promise<string | undefined> {
    const { username, slug } = addressOf(projectKey);
    const tree = await this.documentSyncState.get(
      `${username}:${slug}:elements`
    );
    // An older record is of an earlier project at the address
    if (tree?.projectId && tree.syncedAt > activatedAt) return tree.projectId;

    const state = await this.projectSync.getLoadedSyncState(projectKey);
    const { createdAs } = state();
    if (createdAs) return createdAs;
    const [cached] = await this.cachedProjects(projectKey);
    return cached?.id;
  }

  /** What the server last said about the project at an address. */
  cachedProjects(projectKey: string): Promise<Project[]> {
    return readCachedProjects(this.storage, this.storageContext, projectKey);
  }

  /** One at a time over all windows, and also without https in this one. */
  private inTurn(run: () => Promise<void>): Promise<void> {
    const name = `inkweld-move-projects:${this.storageContext.prefixDbName('')}`;
    const turn = this.lastTurn.then(() => withLock(name, run));
    this.lastTurn = turn.catch(() => undefined);
    return turn;
  }

  private async moveAll(list: ServerList): Promise<void> {
    const profileId = this.activeProfile();
    await this.findMovedElsewhere();
    const [unfinished] = await this.finishAll(profileId);
    if (unfinished) {
      const [projectKey, cause] = unfinished;
      throw new Error(`Not all of ${projectKey} has been moved`, { cause });
    }
    const moves = planMoves(this.activation.copies(), list);
    const left = await this.judge(moves, list.owner);
    // Of several moves of one project, the last one stays in the map
    const lastOf = new Map(moves.map(move => [move.projectId, move]));
    // Sequential, and only as long as each succeeds: the next may need the
    // address that it leaves.
    const all: Promise<void> = Promise.resolve().then(() =>
      forEachSequential(moves, async move => {
        const copy = left.get(move.from);
        if (copy?.mayGo) {
          await this.removeOne(move, profileId, {
            aside: copy.aside,
            mayGo: () => this.isStillSent(move.from),
          });
          return;
        }
        // One that only steps aside for another goes on from there
        const last = lastOf.get(move.projectId) ?? move;
        await this.moveOne(
          move,
          profileId,
          copy?.aside,
          last === move ? undefined : { goal: last.to, done: all }
        );
      })
    );
    await all;
  }

  /** What becomes of the copies whose projects aren't on the server. */
  private async judge(
    moves: readonly CopyMove[],
    owner: string | undefined
  ): Promise<Map<string, LeftCopy>> {
    const left = moves.filter(({ reason }) => reason !== 'moved');
    if (left.length === 0) return new Map();
    const { LeftCopiesService } = await import('../sync/left-copies.service');
    return this.injector.get(LeftCopiesService).judge(left, owner);
  }

  private async finishAll(profileId: string): Promise<Map<string, unknown>> {
    const unfinished = new Map<string, unknown>();
    const arriving = this.activation.copies().filter(copy => copy.isArriving);
    // Sequential: one copy at a time, in the order in which they were begun.
    await forEachSequential(arriving, async copy => {
      const { projectId, movedFrom: from, projectKey: to, aside } = copy;
      if (!from) return;
      try {
        await this.moveOne({ projectId, from, to }, profileId, aside);
      } catch (error) {
        this.logger.warn('ProjectCopies', `${from} is still leaving`, error);
        unfinished.set(from, error).set(to, error);
      }
    });
    return unfinished;
  }

  /** Read the records again, and tell of copies that another window moved. */
  private async findMovedElsewhere(): Promise<void> {
    const before = new Map(
      this.activation.copies().map(copy => [copy.projectKey, copy])
    );
    await this.activation.reload();
    const copies = this.activation.copies();
    const moves: Move[] = [];
    for (const {
      projectKey: from,
      projectId,
      activatedAt,
    } of before.values()) {
      const isStillThere = copies.some(
        copy => copy.projectKey === from && copy.activatedAt === activatedAt
      );
      if (isStillThere) continue;
      const moved = copies.find(
        ({ projectKey, projectId: id, movedFrom }) =>
          projectKey !== from &&
          ((!!id && id === projectId) ||
            // Not an earlier copy that left this address long ago
            (movedFrom === from && !before.has(projectKey)))
      );
      if (moved) moves.push({ projectId, from, to: moved.projectKey });
    }
    // Sequential: the next copy may be at an address that this one left.
    await forEachSequential(moves, move =>
      this.tell(move, () => this.close(move.from))
    );
  }

  /**
   * A page that was left keeps some of a project open. From now on that would
   * be taken for the next project at the address.
   */
  private async close(projectKey: string): Promise<void> {
    const { username, slug } = addressOf(projectKey);
    const data = await this.localData();
    await data.close(username, slug);
  }

  private activeProfile(): string {
    const id = this.storageContext.getActiveConfig()?.id;
    if (!id) throw new Error('No profile is active');
    return id;
  }

  private requireProfile(profileId: string): void {
    if (this.storageContext.getActiveConfig()?.id !== profileId) {
      throw new Error('Another profile has become active');
    }
  }

  private async moveOne(
    move: Move,
    profileId: string,
    aside?: SetAside,
    next?: Pick<CopyMoving, 'goal' | 'done'>
  ): Promise<void> {
    const { projectId, from, to } = move;
    this.requireProfile(profileId);
    await this.clear(to);
    // First, so that whatever goes wrong now, the copy is on this device at
    // its new address, and the record says that the rest has to be brought
    // along.
    await this.activation.activateMoved(from, to, { projectId, aside });
    await this.tell(move, () => this.carryOver(move, profileId), next);
    this.logger.info('ProjectCopies', `Moved ${from} to ${to}`);
  }

  private async removeOne(
    move: Move,
    profileId: string,
    { aside, mayGo }: Removal
  ): Promise<void> {
    const { from } = move;
    this.requireProfile(profileId);
    // Not before the page that shows the copy has closed it. Whatever was
    // written there since somebody looked at the copy is noted by then.
    const removal = Promise.resolve().then(async () => {
      if (!(await mayGo())) {
        await this.moveOne(move, profileId, aside);
        return;
      }
      // Before that page leaves for the bookshelf
      this.setRemoved([...this.removed(), aside.title]);
      await this.remove(from);
      this.logger.info('ProjectCopies', `Removed ${from}, deleted elsewhere`);
    });
    this.movesSubject.next({ ...move, done: removal });
    await removal;
  }

  private async isStillSent(projectKey: string): Promise<boolean> {
    const { LeftCopiesService } = await import('../sync/left-copies.service');
    return this.injector.get(LeftCopiesService).isKnownAsSent(projectKey);
  }

  /** Remove everything that this device has of a copy. Never rejects. */
  async remove(projectKey: string): Promise<void> {
    const { username, slug } = addressOf(projectKey);
    const data = await this.localData();
    await data.removeDeleted(username, slug);
    if (!this.isActive()) return;
    try {
      const config = projectCacheConfig(this.storageContext);
      const db = await this.storage.initializeDatabase(config);
      await this.storage.delete(db, 'projects', projectKey);
    } catch (error) {
      this.logger.warn('ProjectCopies', `Kept a note of ${projectKey}`, error);
    }
  }

  private async tell(
    { projectId, from, to }: Move,
    move: () => Promise<void>,
    next?: Pick<CopyMoving, 'goal' | 'done'>
  ): Promise<void> {
    // What is open is stored at the new address from now on, before anybody
    // closes it
    this.storageContext.announceMove(addressOf(from), addressOf(to));
    const moving = move();
    const done = next?.done ?? moving;
    // Maybe nobody listens. Whoever waits for it hears of a failure anyway.
    done.catch(() => undefined);
    this.movesSubject.next({ projectId, from, to, goal: next?.goal, done });
    await moving;
  }

  private async carryOver(
    { projectId, from, to }: Move,
    profileId: string
  ): Promise<void> {
    const isCloud = this.isCloud();
    // Before its content goes, so that nobody opens it at the old address
    if (isCloud && projectId) {
      this.localProjects.followCopy(projectId, from, to);
    }
    const old = addressOf(from);
    const { errors } = await this.storageContext.moveProjectInContext(
      profileId,
      old,
      addressOf(to)
    );
    await this.close(from);
    await this.documentSyncState.moveProject(old, addressOf(to));
    await this.projectSync.moveState(from, to);
    if (errors.length > 0) throw new Error(errors.join(', '));
    if (isCloud) {
      // What was noted about the files in the cloud is not about this copy any
      // more. Until here it tells that the copy isn't of the project there.
      const folder = `${projectFolder(old.username, old.slug)}/`;
      await this.cloudSyncState.deleteByPrefix(folder);
    }
    await this.activation.noteArrived(to);
    await this.activation.deactivate(from);
  }

  /**
   * Earlier versions left the content of a project behind when it was deleted
   * in its settings.
   */
  private async clear(projectKey: string): Promise<void> {
    if (this.has(projectKey) || isAside(projectKey)) return;
    const { username, slug } = addressOf(projectKey);
    const data = await this.localData();
    await data.clearForNewProject(username, slug);
  }

  /** Not injected: it needs this service itself, by way of others. */
  private async localData(): Promise<LocalProjectDataService> {
    const { LocalProjectDataService } =
      await import('./local-project-data.service');
    return this.injector.get(LocalProjectDataService);
  }
}
