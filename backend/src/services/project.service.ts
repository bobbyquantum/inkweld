import { eq, and, or, desc, inArray, ne } from 'drizzle-orm';
import type { DatabaseInstance } from '../types/context';
import { SlugTakenError } from '../errors';
import type { D1DatabaseInstance } from '../db/d1';
import { projects, type Project, type InsertProject } from '../db/schema/projects';
import { users } from '../db/schema/users';
import { projectSlugAliases, type ProjectSlugAlias } from '../db/schema/project-slug-aliases';
import { projectTombstones, type ProjectTombstone } from '../db/schema/project-tombstones';
import { mapWithConcurrency } from '../utils/concurrency';

/**
 * Map a violation of the (user_id, slug) unique index — the race the route's
 * existence check cannot close — onto the same 400 the check itself raises.
 * Both bun:sqlite and D1 report SQLite's "UNIQUE constraint failed: ..." text.
 */
function translateSlugConflict(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('UNIQUE constraint failed') && message.includes('projects.')) {
    return new SlugTakenError();
  }
  return error;
}

class ProjectService {
  /**
   * Find project by ID
   */
  async findById(db: DatabaseInstance, id: string): Promise<Project | undefined> {
    const result = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    return result[0];
  }

  /**
   * Find project by username and slug
   */
  async findByUsernameAndSlug(
    db: DatabaseInstance,
    username: string,
    slug: string
  ): Promise<(Project & { username: string }) | undefined> {
    // Cast to a concrete Drizzle type — TypeScript cannot resolve select(fields)
    // on union types even when all members support it (sync vs async result kinds).
    const result = await (db as D1DatabaseInstance)
      .select({
        id: projects.id,
        version: projects.version,
        slug: projects.slug,
        title: projects.title,
        description: projects.description,
        isPublic: projects.isPublic,
        publicComments: projects.publicComments,
        publicActivity: projects.publicActivity,
        userId: projects.userId,
        coverImage: projects.coverImage,
        minClientVersion: projects.minClientVersion,
        createdDate: projects.createdDate,
        updatedDate: projects.updatedDate,
        username: users.username,
      })
      .from(projects)
      .leftJoin(users, eq(projects.userId, users.id))
      .where(and(eq(users.username, username), eq(projects.slug, slug)))
      .limit(1);

    // Spread with the username parameter — guaranteed non-null because the
    // WHERE clause requires users.username = the parameter value.
    return result[0] ? { ...result[0], username } : undefined;
  }

  /**
   * Find all projects for a user
   */
  async findByUserId(
    db: DatabaseInstance,
    userId: string
  ): Promise<Array<Project & { username: string }>> {
    // Cast to a concrete Drizzle type — TypeScript cannot resolve select(fields)
    // on union types even when all members support it (sync vs async result kinds).
    const results = await (db as D1DatabaseInstance)
      .select({
        id: projects.id,
        version: projects.version,
        slug: projects.slug,
        title: projects.title,
        description: projects.description,
        isPublic: projects.isPublic,
        publicComments: projects.publicComments,
        publicActivity: projects.publicActivity,
        userId: projects.userId,
        coverImage: projects.coverImage,
        minClientVersion: projects.minClientVersion,
        createdDate: projects.createdDate,
        updatedDate: projects.updatedDate,
        username: users.username,
      })
      .from(projects)
      .leftJoin(users, eq(projects.userId, users.id))
      .where(eq(projects.userId, userId))
      .orderBy(desc(projects.updatedDate));

    // Filter out any rows where the user join produced a null username (FK integrity
    // guarantees this won't happen, but this narrows the type without a cast).
    return results.filter((r): r is typeof r & { username: string } => r.username !== null);
  }

  /**
   * Username and slug of every project on the server. Reads every project row,
   * so it is only for the rare paths that need it.
   */
  async findAddresses(db: DatabaseInstance): Promise<{ username: string; slug: string }[]> {
    const rows = await (db as D1DatabaseInstance)
      .select({ username: users.username, slug: projects.slug })
      .from(projects)
      .innerJoin(users, eq(projects.userId, users.id));
    return rows.flatMap(({ username, slug }) => (username === null ? [] : [{ username, slug }]));
  }

  /**
   * Usernames of the accounts other than `userId` that own a project called
   * `slug`. Reads every project row (slugs alone are not indexed), so it is
   * only for the rare paths that need it.
   */
  async findOtherOwnersOfSlug(
    db: DatabaseInstance,
    slug: string,
    userId: string
  ): Promise<string[]> {
    const rows = await (db as D1DatabaseInstance)
      .select({ username: users.username })
      .from(projects)
      .innerJoin(users, eq(projects.userId, users.id))
      .where(and(eq(projects.slug, slug), ne(projects.userId, userId)));
    return rows.flatMap((row) => (row.username === null ? [] : [row.username]));
  }

  /**
   * Create a new project
   */
  async create(
    db: DatabaseInstance,
    data: {
      slug: string;
      title: string;
      description?: string;
      userId: string;
    }
  ): Promise<Project> {
    const id = crypto.randomUUID();
    const newProject: InsertProject = {
      id,
      slug: data.slug,
      title: data.title,
      description: data.description || null,
      userId: data.userId,
      version: 1,
      createdDate: Date.now(),
      updatedDate: Date.now(),
    };

    try {
      await db.insert(projects).values(newProject);
    } catch (error) {
      throw translateSlugConflict(error);
    }

    const created = await this.findById(db, id);
    if (created === undefined) {
      throw new Error('Failed to create project');
    }
    return created;
  }

  /**
   * Remove the row of a project whose creation did not finish. Unlike
   * `delete`, it leaves no tombstone: the project never existed for anyone.
   */
  async discardCreated(db: DatabaseInstance, id: string): Promise<void> {
    await db.delete(projects).where(eq(projects.id, id));
  }

  /**
   * Update a project
   */
  async update(
    db: DatabaseInstance,
    id: string,
    data: {
      title?: string;
      description?: string;
      slug?: string;
      coverImage?: string | null;
      isPublic?: boolean;
      publicComments?: boolean;
      publicActivity?: boolean;
    }
  ): Promise<void> {
    try {
      await db
        .update(projects)
        .set({
          ...data,
          updatedDate: Date.now(),
        })
        .where(eq(projects.id, id));
    } catch (error) {
      throw translateSlugConflict(error);
    }
  }

  /**
   * Delete a project and create a tombstone record
   */
  async delete(db: DatabaseInstance, id: string, userId: string, slug: string): Promise<void> {
    // Create tombstone before deleting
    await this.createTombstone(db, userId, slug);

    // Delete any slug aliases for this project
    await this.deleteAliases(db, userId, slug);

    // Delete the project
    await db.delete(projects).where(eq(projects.id, id));
  }

  /**
   * Check if user owns project
   */
  async isOwner(db: DatabaseInstance, projectId: string, userId: string): Promise<boolean> {
    const project = await this.findById(db, projectId);
    return project?.userId === userId;
  }

  /**
   * Find a slug alias (for redirect when old slug is accessed)
   */
  async findSlugAlias(
    db: DatabaseInstance,
    username: string,
    oldSlug: string
  ): Promise<ProjectSlugAlias | undefined> {
    // First find the user by username
    const userResult = await (db as D1DatabaseInstance)
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);

    if (userResult.length === 0) {
      return undefined;
    }

    const userId = userResult[0].id;

    const result = await db
      .select()
      .from(projectSlugAliases)
      .where(and(eq(projectSlugAliases.oldSlug, oldSlug), eq(projectSlugAliases.userId, userId)))
      .limit(1);

    return result[0];
  }

  /**
   * Create a slug alias when a project is renamed
   */
  async createSlugAlias(
    db: DatabaseInstance,
    userId: string,
    oldSlug: string,
    newSlug: string
  ): Promise<void> {
    // Delete any existing alias for this old slug
    await db
      .delete(projectSlugAliases)
      .where(and(eq(projectSlugAliases.oldSlug, oldSlug), eq(projectSlugAliases.userId, userId)));

    // Insert new alias
    await db.insert(projectSlugAliases).values({
      oldSlug,
      userId,
      newSlug,
      renamedAt: Date.now(),
    });
  }

  /**
   * Update aliases when a project is renamed again
   * (update any existing aliases pointing to oldSlug to point to newSlug)
   */
  async updateAliasChain(
    db: DatabaseInstance,
    userId: string,
    oldSlug: string,
    newSlug: string
  ): Promise<void> {
    // Find any aliases pointing to the old slug
    await db
      .update(projectSlugAliases)
      .set({ newSlug, renamedAt: Date.now() })
      .where(and(eq(projectSlugAliases.newSlug, oldSlug), eq(projectSlugAliases.userId, userId)));
  }

  /**
   * Delete all aliases for a project (when project is deleted)
   */
  async deleteAliases(db: DatabaseInstance, userId: string, slug: string): Promise<void> {
    // Delete aliases that either point FROM this slug or TO this slug
    await db
      .delete(projectSlugAliases)
      .where(
        and(
          eq(projectSlugAliases.userId, userId),
          or(eq(projectSlugAliases.oldSlug, slug), eq(projectSlugAliases.newSlug, slug))
        )
      );
  }

  /**
   * Create a tombstone record for a deleted project
   */
  async createTombstone(db: DatabaseInstance, userId: string, slug: string): Promise<void> {
    // Use upsert pattern - replace if exists
    await db
      .delete(projectTombstones)
      .where(and(eq(projectTombstones.slug, slug), eq(projectTombstones.userId, userId)));

    await db.insert(projectTombstones).values({
      slug,
      userId,
      deletedAt: Date.now(),
    });
  }

  /**
   * Find a tombstone for a project (to check if it was deleted)
   */
  async findTombstone(
    db: DatabaseInstance,
    username: string,
    slug: string
  ): Promise<ProjectTombstone | undefined> {
    // First find the user by username
    const userResult = await (db as D1DatabaseInstance)
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);

    if (userResult.length === 0) {
      return undefined;
    }

    const userId = userResult[0].id;

    const result = await db
      .select()
      .from(projectTombstones)
      .where(and(eq(projectTombstones.slug, slug), eq(projectTombstones.userId, userId)))
      .limit(1);

    return result[0];
  }

  /**
   * Check multiple projects for tombstones at once (for sync efficiency).
   * Accepts project keys in "username/slug" format and looks up by owner username.
   * Returns array of tombstones with username included.
   */
  async findTombstonesByProjectKeys(
    db: DatabaseInstance,
    projectKeys: string[],
    requesterId: string
  ): Promise<Array<{ username: string; slug: string; deletedAt: number }>> {
    if (projectKeys.length === 0) {
      return [];
    }

    const results: Array<{ username: string; slug: string; deletedAt: number }> = [];

    // Parse project keys and group by username for efficient lookup
    const parsedKeys: Array<{ username: string; slug: string }> = [];
    for (const key of projectKeys) {
      const parts = key.split('/');
      if (parts.length === 2 && parts[0] && parts[1]) {
        parsedKeys.push({ username: parts[0], slug: parts[1] });
      }
    }

    if (parsedKeys.length === 0) {
      return [];
    }

    // Get unique usernames
    const usernames = [...new Set(parsedKeys.map((k) => k.username))];

    // Look up user IDs for all usernames
    const userResults = await (db as D1DatabaseInstance)
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.username, usernames));

    const usernameToId = new Map<string, string>();
    for (const user of userResults) {
      if (user.username) usernameToId.set(user.username, user.id);
    }

    // For each parsed key, check if there's a tombstone. Only the owner's
    // own tombstones are reported: a deleted project has no collaborator rows
    // left to authorise anyone else, and answering for arbitrary keys made
    // this an oracle for other users' private slugs and deletion times.
    const ownKeys = parsedKeys.filter(
      ({ username }) => usernameToId.get(username) && usernameToId.get(username) === requesterId
    );

    // Independent lookups; bounded concurrency, results stay in key order.
    const found = await mapWithConcurrency(ownKeys, 8, async ({ username, slug }) => {
      const tombstoneResult = await db
        .select()
        .from(projectTombstones)
        .where(and(eq(projectTombstones.userId, requesterId), eq(projectTombstones.slug, slug)))
        .limit(1);

      return tombstoneResult.length > 0
        ? { username, slug, deletedAt: tombstoneResult[0].deletedAt }
        : null;
    });
    for (const tombstone of found) {
      if (tombstone) results.push(tombstone);
    }

    return results;
  }

  /**
   * Remove a tombstone (e.g., if user recreates a project with same slug)
   */
  async removeTombstone(db: DatabaseInstance, userId: string, slug: string): Promise<void> {
    await db
      .delete(projectTombstones)
      .where(and(eq(projectTombstones.slug, slug), eq(projectTombstones.userId, userId)));
  }
}

export const projectService = new ProjectService();
