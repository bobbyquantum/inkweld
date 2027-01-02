/*
 * What this device stores of a project is found by its address (`username/slug`)
 * alone, and the server can give a project another address, or its address to
 * another project. This decides where each copy belongs after that.
 */

/** A copy of a project on this device. */
export interface ProjectCopy {
  /** The address that the copy is stored under: "username/slug" */
  projectKey: string;
  /** The id of the project that this is a copy of, if it's known */
  projectId?: string;
  /** When the copy was made here, or moved to this address (ISO string) */
  activatedAt: string;
  /**
   * What is written here without a connection is noted (`contentPending`).
   * Missing for copies from earlier versions, which didn't do that for all of
   * it: nobody knows whether everything in them was sent.
   */
  notesEdits?: true;
  /** Set for a copy that waits for the writer to decide about it */
  aside?: SetAside;
  /** The address that the copy came from, if it wasn't made at this one */
  movedFrom?: string;
  /**
   * Some of the copy may still be at `movedFrom`: the move is going on, or it
   * was cut short and has to be finished.
   */
  isArriving?: true;
  /**
   * When it was asked to download the project, as long as some of it isn't
   * here: the download is going on, or it was cut short and has to be finished.
   */
  incompleteSince?: string;
}

/** A copy of a project that isn't on the server any more. */
export interface SetAside {
  /** The address that it had: "username/slug" */
  projectKey: string;
  title: string;
  description?: string | null;
  /**
   * - `deleted`: on another device
   * - `replaced`: another project has its address
   * - `missing`: the server doesn't say what became of it
   */
  reason: 'deleted' | 'replaced' | 'missing';
}

/** A project that a server lists. */
export interface ListedProject {
  id: string;
  username: string;
  slug: string;
}

export interface ServerList {
  projects: readonly ListedProject[];
  /** The user whose own projects these are, all of them. */
  owner?: string;
  /** When the server was asked (ISO string, by this device's clock) */
  askedAt: string;
}

export interface CopyMove {
  projectId: string;
  from: string;
  to: string;
  /**
   * - `moved`: the server has the project at another address
   * - `replaced`: another project has the address of this one, which isn't listed
   * - `absent`: the server lists all of the user's projects, but not this one
   */
  reason: 'moved' | 'replaced' | 'absent';
}

export function addressKey({
  username,
  slug,
}: Pick<ListedProject, 'username' | 'slug'>): string {
  return `${username}/${slug}`;
}

/** The two parts of an address. */
export function addressOf(
  projectKey: string
): Pick<ListedProject, 'username' | 'slug'> {
  const [username, slug] = projectKey.split('/');
  return { username, slug };
}

/**
 * Begins the slug of a copy that is set aside: at an address of its own, which
 * no server gives to a project.
 */
const ASIDE = '~';

/** Where a copy goes that has no address on the server. */
export function asideKey(projectKey: string, projectId: string): string {
  const slug = projectId.replaceAll(/[^\w-]/g, '-');
  return `${addressOf(projectKey).username}/${ASIDE}${slug}`;
}

/** Whether a copy is set aside, so that nothing of it is shown or sent. */
export function isAside(projectKey: string): boolean {
  return !!addressOf(projectKey).slug?.startsWith(ASIDE);
}

/** How many addresses are tried for a copy before that's given up. */
const ADDRESS_TRIES = 50;

/**
 * Addresses for a copy whose own may be taken, the best first: "novel",
 * "novel-2", "novel-3" and so on.
 */
export function addressesLike(slug: string): string[] {
  return Array.from({ length: ADDRESS_TRIES }, (_, index) =>
    index === 0 ? slug : `${slug}-${index + 1}`
  );
}

/**
 * Which copies have to move after a server has listed projects, in an order in
 * which each finds its new address free, or taken by a copy of the same project
 * that it can join.
 *
 * A copy that isn't known to be of a certain project stays, and so does one that
 * came to its address after the server was asked.
 */
export function planMoves(
  copies: readonly ProjectCopy[],
  { projects, owner, askedAt }: ServerList,
  now = new Date().toISOString()
): CopyMove[] {
  const keyOfId = new Map(projects.map(p => [p.id, addressKey(p)]));
  const listedKeys = new Set(keyOfId.values());
  // Unless somebody else has signed in meanwhile
  const isComplete = projects.every(({ username }) => username === owner);
  // Later than now only means that the clock was ahead
  const isNewer = ({ activatedAt }: ProjectCopy) =>
    activatedAt >= askedAt && activatedAt <= now;

  const moves = copies.flatMap((copy): CopyMove[] => {
    const { projectId, projectKey: from } = copy;
    if (!projectId || isNewer(copy)) return [];
    const to = keyOfId.get(projectId);
    if (to === from) return [];
    if (to) return [{ projectId, from, to, reason: 'moved' }];
    if (isAside(from)) return [];

    const aside = { projectId, from, to: asideKey(from, projectId) };
    if (listedKeys.has(from)) return [{ ...aside, reason: 'replaced' }];
    const isAbsent = isComplete && addressOf(from).username === owner;
    return isAbsent ? [{ ...aside, reason: 'absent' }] : [];
  });
  return inOrder(moves, copies);
}

/**
 * Of the copies whose projects a server has listed, those that aren't where it
 * says: something else that is only on this device has the address.
 */
export function findMisplaced(
  copies: readonly ProjectCopy[],
  { projects, askedAt }: ServerList
): string[] {
  const keyOfId = new Map(projects.map(p => [p.id, addressKey(p)]));
  return copies
    .filter(({ projectId, projectKey, activatedAt }) => {
      const listedKey = projectId && keyOfId.get(projectId);
      return listedKey && listedKey !== projectKey && activatedAt < askedAt;
    })
    .map(({ projectKey }) => projectKey);
}

function inOrder(
  moves: CopyMove[],
  copies: readonly ProjectCopy[]
): CopyMove[] {
  // Without an id it may be a project that only this device has
  const taken = new Map(copies.map(c => [c.projectKey, c.projectId]));
  const isFree = ({ to, projectId }: CopyMove) =>
    !taken.has(to) || taken.get(to) === projectId;

  const ordered: CopyMove[] = [];
  const add = (move: CopyMove) => {
    taken.delete(move.from);
    taken.set(move.to, move.projectId);
    ordered.push(move);
  };

  let left = moves;
  while (left.length > 0) {
    const next = left.find(isFree);
    if (next) {
      add(next);
      left = left.filter(move => move !== next);
      continue;
    }
    // Its address is taken by a copy that stays, so it has to wait for the next
    // list
    const isStuck = ({ to }: CopyMove) => !left.some(m => m.from === to);
    if (left.some(isStuck)) {
      left = left.filter(move => !isStuck(move));
      continue;
    }
    // They wait for each other in a ring, so one of them steps aside first
    const [first, ...others] = left;
    const aside = asideKey(first.from, first.projectId);
    add({ ...first, to: aside });
    left = [...others, { ...first, from: aside }];
  }
  return ordered;
}
