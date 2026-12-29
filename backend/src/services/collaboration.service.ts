/**
 * Collaboration Service
 *
 * Manages project collaborators - inviting, accepting, removing,
 * and checking access permissions for shared projects.
 */

import { eq, and, desc, inArray, isNull, ne, or } from 'drizzle-orm';
import type { DatabaseInstance } from '../types/context';
import type { D1DatabaseInstance } from '../db/d1';
import {
  projectCollaborators,
  type ProjectCollaborator,
  type InsertProjectCollaborator,
  type CollaboratorRole,
  type CollaboratorType,
  type InvitationStatus,
} from '../db/schema/project-collaborators';
import { projects } from '../db/schema/projects';
import { users } from '../db/schema/users';
import { mcpOAuthSessions } from '../db/schema/mcp-oauth-sessions';
import { mcpOAuthClients } from '../db/schema/mcp-oauth-clients';
import { projectService } from './project.service';
import { userService } from './user.service';
import { NotFoundError, BadRequestError } from '../errors';

/**
 * Collaborator with user details
 */
export interface CollaboratorWithUser {
  projectId: string;
  userId: string;
  role: CollaboratorRole;
  status: InvitationStatus;
  invitedBy: string | null;
  invitedAt: number;
  acceptedAt: number | null;
  collaboratorType: CollaboratorType;
  mcpSessionId: string | null;
  username: string;
  name: string | null;
  invitedByUsername: string | null;
  /** OAuth client name (only set for oauth_app type) */
  clientName: string | null;
}

/**
 * Access level for a user on a project
 */
export interface ProjectAccess {
  isOwner: boolean;
  isCollaborator: boolean;
  role: CollaboratorRole | null;
  canRead: boolean;
  canWrite: boolean;
  canAdmin: boolean;
}

class CollaborationService {
  /**
   * Resolve usernames for a set of user ids in one query. The list methods
   * below used to call userService.findById once per distinct id.
   */
  private async usernamesById(
    db: DatabaseInstance,
    ids: readonly string[]
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (ids.length === 0) return map;
    const rows = await (db as D1DatabaseInstance)
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.id, [...ids]));
    for (const row of rows) {
      if (row.username) map.set(row.id, row.username);
    }
    return map;
  }

  /**
   * Get all collaborators for a project: people, invited or not yet, and AI
   * apps, but not those that the project was taken away from.
   */
  async getCollaborators(db: DatabaseInstance, projectId: string): Promise<CollaboratorWithUser[]> {
    const results = await (db as D1DatabaseInstance)
      .select({
        projectId: projectCollaborators.projectId,
        userId: projectCollaborators.userId,
        role: projectCollaborators.role,
        status: projectCollaborators.status,
        invitedBy: projectCollaborators.invitedBy,
        invitedAt: projectCollaborators.invitedAt,
        acceptedAt: projectCollaborators.acceptedAt,
        collaboratorType: projectCollaborators.collaboratorType,
        mcpSessionId: projectCollaborators.mcpSessionId,
        username: users.username,
        name: users.name,
      })
      .from(projectCollaborators)
      .leftJoin(users, eq(projectCollaborators.userId, users.id))
      .where(
        and(
          eq(projectCollaborators.projectId, projectId),
          or(isNull(projectCollaborators.mcpSessionId), ne(projectCollaborators.status, 'declined'))
        )
      )
      .orderBy(desc(projectCollaborators.invitedAt));

    const sessionIds = results
      .filter((r) => r.mcpSessionId !== null)
      .map((r) => r.mcpSessionId as string)
      .filter((id, index, arr) => arr.indexOf(id) === index);

    // One query for every distinct session (not one per session).
    const clientNameMap = new Map<string, string>();
    if (sessionIds.length > 0) {
      const sessionsWithClients = await (db as D1DatabaseInstance)
        .select({
          sessionId: mcpOAuthSessions.id,
          clientName: mcpOAuthClients.clientName,
        })
        .from(mcpOAuthSessions)
        .innerJoin(mcpOAuthClients, eq(mcpOAuthSessions.clientId, mcpOAuthClients.id))
        .where(inArray(mcpOAuthSessions.id, sessionIds));
      for (const row of sessionsWithClients) {
        if (row.clientName) clientNameMap.set(row.sessionId, row.clientName);
      }
    }

    const inviterIds = results
      .filter((r) => r.invitedBy !== null)
      .map((r) => r.invitedBy as string)
      .filter((id, index, arr) => arr.indexOf(id) === index);

    const inviterMap = await this.usernamesById(db, inviterIds);

    return results.map((r) => ({
      projectId: r.projectId,
      userId: r.userId,
      role: r.role as CollaboratorRole,
      status: r.status as InvitationStatus,
      invitedBy: r.invitedBy,
      invitedAt: r.invitedAt,
      acceptedAt: r.acceptedAt,
      collaboratorType: (r.collaboratorType as CollaboratorType) ?? 'user',
      mcpSessionId: r.mcpSessionId,
      username: r.username ?? '',
      name: r.name,
      invitedByUsername: r.invitedBy ? (inviterMap.get(r.invitedBy) ?? null) : null,
      clientName: r.mcpSessionId ? (clientNameMap.get(r.mcpSessionId) ?? null) : null,
    }));
  }

  /**
   * Get a specific human collaborator
   * Note: This only returns human collaborators (type='user'), not OAuth apps
   */
  async getCollaborator(
    db: DatabaseInstance,
    projectId: string,
    userId: string
  ): Promise<ProjectCollaborator | undefined> {
    const results = await db
      .select()
      .from(projectCollaborators)
      .where(
        and(
          eq(projectCollaborators.projectId, projectId),
          eq(projectCollaborators.userId, userId),
          eq(projectCollaborators.collaboratorType, 'user')
        )
      )
      .limit(1);

    return results[0];
  }

  /**
   * Invite a user to collaborate on a project
   */
  async inviteCollaborator(
    db: DatabaseInstance,
    projectId: string,
    targetUsername: string,
    role: CollaboratorRole,
    invitedByUserId: string
  ): Promise<CollaboratorWithUser> {
    // Find the target user
    // An account that can't sign in (disabled, unapproved, rejected) is
    // reported exactly like a missing one, so inviting can't be used to learn
    // an account's status.
    const targetUser = await userService.findByUsername(db, targetUsername);
    if (!targetUser || !userService.canLogin(targetUser)) {
      throw new NotFoundError(`User "${targetUsername}" not found`);
    }

    // Check if user is already a collaborator
    const existing = await this.getCollaborator(db, projectId, targetUser.id);
    if (existing) {
      throw new BadRequestError(`User "${targetUsername}" is already a collaborator`);
    }

    // Check if user is the project owner
    const project = await projectService.findById(db, projectId);
    if (project?.userId === targetUser.id) {
      throw new BadRequestError('Cannot invite the project owner');
    }

    // Create the invitation
    const newCollaborator: InsertProjectCollaborator = {
      projectId,
      userId: targetUser.id,
      collaboratorType: 'user',
      role,
      status: 'pending',
      invitedBy: invitedByUserId,
      invitedAt: Date.now(),
      acceptedAt: null,
    };

    await db.insert(projectCollaborators).values(newCollaborator);

    // Return the created collaborator with user info
    const collaborators = await this.getCollaborators(db, projectId);
    const created = collaborators.find((c) => c.userId === targetUser.id);
    if (!created) {
      throw new Error('Failed to create collaborator');
    }

    return created;
  }

  /**
   * Accept a collaboration invitation
   */
  async acceptInvitation(
    db: DatabaseInstance,
    projectId: string,
    userId: string
  ): Promise<CollaboratorWithUser> {
    const collaborator = await this.getCollaborator(db, projectId, userId);
    if (!collaborator) {
      throw new NotFoundError('Invitation not found');
    }

    if (collaborator.status !== 'pending') {
      throw new BadRequestError('Invitation has already been processed');
    }

    await db
      .update(projectCollaborators)
      .set({
        status: 'accepted',
        acceptedAt: Date.now(),
      })
      .where(
        and(eq(projectCollaborators.projectId, projectId), eq(projectCollaborators.userId, userId))
      );

    const collaborators = await this.getCollaborators(db, projectId);
    const updated = collaborators.find((c) => c.userId === userId);
    if (!updated) {
      throw new Error('Failed to update collaborator');
    }

    return updated;
  }

  /**
   * Decline a collaboration invitation
   */
  async declineInvitation(db: DatabaseInstance, projectId: string, userId: string): Promise<void> {
    const collaborator = await this.getCollaborator(db, projectId, userId);
    if (!collaborator) {
      throw new NotFoundError('Invitation not found');
    }

    if (collaborator.status !== 'pending') {
      throw new BadRequestError('Invitation has already been processed');
    }

    await db
      .update(projectCollaborators)
      .set({
        status: 'declined',
      })
      .where(
        and(eq(projectCollaborators.projectId, projectId), eq(projectCollaborators.userId, userId))
      );
  }

  /**
   * Update a collaborator's role
   */
  async updateRole(
    db: DatabaseInstance,
    projectId: string,
    userId: string,
    newRole: CollaboratorRole
  ): Promise<CollaboratorWithUser> {
    const collaborator = await this.getCollaborator(db, projectId, userId);
    if (!collaborator) {
      throw new NotFoundError('Collaborator not found');
    }

    await db
      .update(projectCollaborators)
      .set({ role: newRole })
      .where(
        and(eq(projectCollaborators.projectId, projectId), eq(projectCollaborators.userId, userId))
      );

    const collaborators = await this.getCollaborators(db, projectId);
    const updated = collaborators.find((c) => c.userId === userId);
    if (!updated) {
      throw new Error('Failed to update collaborator');
    }

    return updated;
  }

  /**
   * Remove a collaborator from a project
   */
  async removeCollaborator(db: DatabaseInstance, projectId: string, userId: string): Promise<void> {
    const collaborator = await this.getCollaborator(db, projectId, userId);
    if (!collaborator) {
      throw new NotFoundError('Collaborator not found');
    }

    await db
      .delete(projectCollaborators)
      .where(
        and(eq(projectCollaborators.projectId, projectId), eq(projectCollaborators.userId, userId))
      );
  }

  /**
   * Get pending invitations for a user
   */
  async getPendingInvitations(
    db: DatabaseInstance,
    userId: string
  ): Promise<
    Array<{
      projectId: string;
      projectTitle: string;
      projectSlug: string;
      ownerUsername: string;
      role: CollaboratorRole;
      invitedAt: number;
      invitedByUsername: string | null;
    }>
  > {
    const results = await (db as D1DatabaseInstance)
      .select({
        projectId: projectCollaborators.projectId,
        role: projectCollaborators.role,
        invitedBy: projectCollaborators.invitedBy,
        invitedAt: projectCollaborators.invitedAt,
        projectTitle: projects.title,
        projectSlug: projects.slug,
        ownerId: projects.userId,
      })
      .from(projectCollaborators)
      .leftJoin(projects, eq(projectCollaborators.projectId, projects.id))
      .where(
        and(eq(projectCollaborators.userId, userId), eq(projectCollaborators.status, 'pending'))
      )
      .orderBy(desc(projectCollaborators.invitedAt));

    // Get owner and inviter usernames
    const userIds = new Set<string>();
    results.forEach((r) => {
      if (r.ownerId) userIds.add(r.ownerId);
      if (r.invitedBy) userIds.add(r.invitedBy);
    });

    const usernameMap = await this.usernamesById(db, [...userIds]);

    return results.map((r) => ({
      projectId: r.projectId,
      projectTitle: r.projectTitle ?? '',
      projectSlug: r.projectSlug ?? '',
      ownerUsername: usernameMap.get(r.ownerId ?? '') ?? 'unknown',
      role: r.role as CollaboratorRole,
      invitedAt: r.invitedAt,
      invitedByUsername: r.invitedBy ? (usernameMap.get(r.invitedBy) ?? null) : null,
    }));
  }

  /**
   * Get all projects a user has access to (as collaborator)
   */
  async getCollaboratedProjects(
    db: DatabaseInstance,
    userId: string
  ): Promise<
    Array<{
      projectId: string;
      projectTitle: string;
      projectSlug: string;
      ownerUsername: string;
      role: CollaboratorRole;
      acceptedAt: number;
    }>
  > {
    const results = await (db as D1DatabaseInstance)
      .select({
        projectId: projectCollaborators.projectId,
        role: projectCollaborators.role,
        acceptedAt: projectCollaborators.acceptedAt,
        projectTitle: projects.title,
        projectSlug: projects.slug,
        ownerId: projects.userId,
        collaboratorType: projectCollaborators.collaboratorType,
      })
      .from(projectCollaborators)
      .leftJoin(projects, eq(projectCollaborators.projectId, projects.id))
      .where(
        and(eq(projectCollaborators.userId, userId), eq(projectCollaborators.status, 'accepted'))
      )
      .orderBy(desc(projectCollaborators.acceptedAt));

    // Filter out oauth_app entries where the user is the project owner.
    // When a user grants an MCP agent access to their own project, the
    // collaborator entry has userId = the granting user (i.e. the owner).
    // Without this filter, the project appears as both owned AND collaborated.
    const filtered = results.filter(
      (r) => r.collaboratorType !== 'oauth_app' || r.ownerId !== userId
    );

    // Get owner usernames

    const ownerIds = filtered
      .filter((r) => r.ownerId !== null)
      .map((r) => r.ownerId as string)
      .filter((id, index, arr) => arr.indexOf(id) === index);

    const usernameMap = await this.usernamesById(db, ownerIds);

    return filtered.map((r) => ({
      projectId: r.projectId,
      projectTitle: r.projectTitle ?? '',
      projectSlug: r.projectSlug ?? '',
      ownerUsername: usernameMap.get(r.ownerId ?? '') ?? 'unknown',
      role: r.role as CollaboratorRole,
      acceptedAt: r.acceptedAt ?? 0,
    }));
  }

  /**
   * Check a user's access level for a project
   */
  async checkAccess(
    db: DatabaseInstance,
    projectId: string,
    userId: string | null | undefined
  ): Promise<ProjectAccess> {
    // No user = no access
    if (!userId) {
      return {
        isOwner: false,
        isCollaborator: false,
        role: null,
        canRead: false,
        canWrite: false,
        canAdmin: false,
      };
    }

    // Check if user is owner
    const project = await projectService.findById(db, projectId);
    if (!project) {
      return {
        isOwner: false,
        isCollaborator: false,
        role: null,
        canRead: false,
        canWrite: false,
        canAdmin: false,
      };
    }

    if (project.userId === userId) {
      return {
        isOwner: true,
        isCollaborator: false,
        role: null,
        canRead: true,
        canWrite: true,
        canAdmin: true,
      };
    }

    // Check if user is collaborator
    const collaborator = await this.getCollaborator(db, projectId, userId);
    if (collaborator?.status !== 'accepted') {
      return {
        isOwner: false,
        isCollaborator: false,
        role: null,
        canRead: false,
        canWrite: false,
        canAdmin: false,
      };
    }

    const role = collaborator.role as CollaboratorRole;
    return {
      isOwner: false,
      isCollaborator: true,
      role,
      canRead: true, // All roles can read
      canWrite: role === 'editor' || role === 'admin',
      canAdmin: role === 'admin',
    };
  }

  /**
   * Get count of active collaborators for a project
   */
  async getCollaboratorCount(db: DatabaseInstance, projectId: string): Promise<number> {
    const results = await db
      .select()
      .from(projectCollaborators)
      .where(
        and(
          eq(projectCollaborators.projectId, projectId),
          eq(projectCollaborators.status, 'accepted')
        )
      );

    return results.length;
  }
}

export const collaborationService = new CollaborationService();
