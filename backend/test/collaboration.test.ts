import { describe, it, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { activityService } from '../src/services/activity.service';
import { yjsService } from '../src/services/yjs.service';
import { getDatabase } from '../src/db/index';
import {
  users,
  projects,
  projectCollaborators,
  mcpOAuthClients,
  mcpOAuthSessions,
} from '../src/db/schema/index';
import { eq, and } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import {
  startTestServer,
  stopTestServer,
  TestClient,
  enablePasswordLoginForTests,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';

describe('Collaboration', () => {
  let ownerUserId: string;
  let ownerUsername: string;
  let collaboratorUserId: string;
  let collaboratorUsername: string;
  let ownerClient: TestClient;
  let collaboratorClient: TestClient;
  let testProject: { id: string; slug: string; title: string };

  beforeAll(async () => {
    // Start test server
    const { baseUrl } = await startTestServer();
    // Legacy password-flow tests: opt in to PASSWORD_LOGIN_ENABLED.
    await enablePasswordLoginForTests();
    ownerClient = new TestClient(baseUrl);
    collaboratorClient = new TestClient(baseUrl);

    const db = getDatabase();

    // Clean up any existing test users
    await db.delete(users).where(eq(users.username, 'collab_owner'));
    await db.delete(users).where(eq(users.username, 'collab_member'));

    // Create project owner
    const hashedPassword = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);

    const [owner] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: 'collab_owner',
        email: 'collab_owner@example.com',
        password: hashedPassword,
        approved: true,
        enabled: true,
      })
      .returning();

    ownerUserId = owner.id;
    ownerUsername = owner.username ?? 'collab_owner';

    // Create collaborator user
    const [collaborator] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: 'collab_member',
        email: 'collab_member@example.com',
        password: hashedPassword,
        approved: true,
        enabled: true,
      })
      .returning();

    collaboratorUserId = collaborator.id;
    collaboratorUsername = collaborator.username ?? 'collab_member';

    // Login both users
    await ownerClient.login('collab_owner', TEST_PASSWORDS.DEFAULT);
    await collaboratorClient.login('collab_member', TEST_PASSWORDS.DEFAULT);

    // Create a test project
    const { response, json } = await ownerClient.request('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'collab-test-project',
        title: 'Collaboration Test Project',
        description: 'Testing collaboration features',
      }),
    });

    expect(response.status).toBe(201);
    testProject = (await json()) as typeof testProject;
  });

  afterAll(async () => {
    const db = getDatabase();

    // Clean up in reverse order of dependencies
    await db
      .delete(projectCollaborators)
      .where(eq(projectCollaborators.projectId, testProject?.id ?? ''));
    await db.delete(projects).where(eq(projects.userId, ownerUserId));
    await db.delete(users).where(eq(users.id, ownerUserId));
    await db.delete(users).where(eq(users.id, collaboratorUserId));

    await stopTestServer();
  });

  describe('GET /api/v1/collaboration/:username/:slug/collaborators', () => {
    it('should return empty list initially', async () => {
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`
      );

      expect(response.status).toBe(200);
      const data = (await json()) as unknown[];
      expect(data).toBeArray();
      expect(data).toHaveLength(0);
    });

    it('should deny access to non-owners', async () => {
      const { response } = await collaboratorClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`
      );

      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/v1/collaboration/:username/:slug/collaborators', () => {
    it('should invite a collaborator', async () => {
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: collaboratorUsername,
            role: 'editor',
          }),
        }
      );

      expect(response.status).toBe(201);
      const data = (await json()) as {
        projectId: string;
        userId: string;
        role: string;
        status: string;
      };
      expect(data.projectId).toBe(testProject.id);
      expect(data.userId).toBe(collaboratorUserId);
      expect(data.role).toBe('editor');
      expect(data.status).toBe('pending');
    });

    it("never returns the invited user's email", async () => {
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`
      );
      expect(response.status).toBe(200);
      const data = (await json()) as Record<string, unknown>[];
      expect(data.length).toBeGreaterThan(0);
      for (const row of data) expect(row).not.toHaveProperty('email');
    });

    it('reports an account that cannot sign in like a missing one', async () => {
      const db = getDatabase();
      const disabledId = crypto.randomUUID();
      await db.insert(users).values({
        id: disabledId,
        username: 'collab_disabled',
        email: 'collab_disabled@example.com',
        approved: true,
        enabled: false,
      });
      try {
        const invite = (username: string) =>
          ownerClient.request(
            `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username, role: 'viewer' }),
            }
          );
        const disabled = await invite('collab_disabled');
        const missing = await invite('collab_nobody_here');
        expect(disabled.response.status).toBe(404);
        expect(missing.response.status).toBe(404);
      } finally {
        await db.delete(users).where(eq(users.id, disabledId));
      }
    });

    it('should not allow duplicate invitations', async () => {
      const { response } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: collaboratorUsername,
            role: 'editor',
          }),
        }
      );

      // Service returns 400 for already invited users
      expect(response.status).toBe(400);
    });

    it('should not allow inviting the owner', async () => {
      const { response } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: ownerUsername,
            role: 'editor',
          }),
        }
      );

      expect(response.status).toBe(400);
    });

    it('should not allow non-owners to invite', async () => {
      const { response } = await collaboratorClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'some_other_user',
            role: 'viewer',
          }),
        }
      );

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/v1/collaboration/invitations', () => {
    it('should return pending invitations for collaborator', async () => {
      const { response, json } = await collaboratorClient.request(
        '/api/v1/collaboration/invitations'
      );

      expect(response.status).toBe(200);
      const data = (await json()) as unknown[];
      expect(data).toBeArray();
      expect(data.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('POST /api/v1/collaboration/invitations/:projectId/accept', () => {
    it('should accept an invitation', async () => {
      const { response } = await collaboratorClient.request(
        `/api/v1/collaboration/invitations/${testProject.id}/accept`,
        {
          method: 'POST',
        }
      );

      expect(response.status).toBe(200);

      // Verify the invitation is now accepted
      const db = getDatabase();
      const [collab] = await db
        .select()
        .from(projectCollaborators)
        .where(
          and(
            eq(projectCollaborators.projectId, testProject.id),
            eq(projectCollaborators.userId, collaboratorUserId)
          )
        );

      expect(collab.status).toBe('accepted');
    });
  });

  describe('Collaborator access', () => {
    it('should allow collaborator to access project', async () => {
      const { response, json } = await collaboratorClient.request(
        `/api/v1/projects/${ownerUsername}/${testProject.slug}`
      );

      expect(response.status).toBe(200);
      const data = (await json()) as { title: string };
      expect(data.title).toBe(testProject.title);
    });
  });

  describe('GET /api/v1/collaboration/:username/:slug/collaborators (after acceptance)', () => {
    it('should list collaborators after acceptance', async () => {
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`
      );

      expect(response.status).toBe(200);
      const data = (await json()) as { username: string; status: string }[];
      expect(data).toHaveLength(1);
      expect(data[0].username).toBe(collaboratorUsername);
      expect(data[0].status).toBe('accepted');
    });

    it('should not allow regular collaborator to view collaborators list initially', async () => {
      // Regular collaborators (editor role) cannot view the full list - only admins
      // Note: The collaborator currently has editor role
      const { response } = await collaboratorClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`
      );

      // Non-admin collaborators get 403
      expect(response.status).toBe(403);
    });
  });

  describe('PATCH /api/v1/collaboration/:username/:slug/collaborators/:userId', () => {
    it('should update collaborator role', async () => {
      const revokeSpy = spyOn(yjsService, 'revokeUserAccess');
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators/${collaboratorUserId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role: 'admin',
          }),
        }
      );

      expect(response.status).toBe(200);
      const data = (await json()) as { role: string };
      expect(data.role).toBe('admin');
      // Open sockets must be told to reconnect and pick up the new role.
      expect(revokeSpy).toHaveBeenCalledWith(
        ownerUsername,
        testProject.slug,
        collaboratorUserId,
        'changed'
      );
      revokeSpy.mockRestore();
    });

    it('should deny admin collaborator from updating roles', async () => {
      // Only project owners can change roles, not admin collaborators
      // The previous test promoted this collaborator to admin
      const { response, json } = await collaboratorClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators/${collaboratorUserId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role: 'viewer',
          }),
        }
      );

      // Admin collaborators should be denied - only owner can change roles
      expect(response.status).toBe(403);
      const data = (await json()) as { error: string; message: string };
      expect(data.message).toContain('owner');
    });

    it('should allow owner to demote admin collaborator', async () => {
      // Owner can change the role back to viewer
      const { response, json } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators/${collaboratorUserId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role: 'viewer',
          }),
        }
      );

      expect(response.status).toBe(200);
      const data = (await json()) as { role: string };
      expect(data.role).toBe('viewer');
    });
  });

  describe('GET /api/v1/collaboration/collaborated', () => {
    it('should list projects the user collaborates on', async () => {
      const { response, json } = await collaboratorClient.request(
        '/api/v1/collaboration/collaborated'
      );

      expect(response.status).toBe(200);
      const data = (await json()) as { projectId: string }[];
      expect(data).toBeArray();
      expect(data.some((p) => p.projectId === testProject.id)).toBe(true);
    });
  });

  describe('DELETE /api/v1/collaboration/:username/:slug/collaborators/:userId', () => {
    it('should remove a collaborator', async () => {
      const revokeSpy = spyOn(yjsService, 'revokeUserAccess');
      const { response } = await ownerClient.request(
        `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators/${collaboratorUserId}`,
        {
          method: 'DELETE',
        }
      );

      // Route returns 200 with a message
      expect(response.status).toBe(200);
      // Any live sockets of the removed user must be closed immediately.
      expect(revokeSpy).toHaveBeenCalledWith(
        ownerUsername,
        testProject.slug,
        collaboratorUserId,
        'removed'
      );
      revokeSpy.mockRestore();

      // Verify the collaborator is removed
      const db = getDatabase();
      const collabs = await db
        .select()
        .from(projectCollaborators)
        .where(
          and(
            eq(projectCollaborators.projectId, testProject.id),
            eq(projectCollaborators.userId, collaboratorUserId)
          )
        );

      expect(collabs).toHaveLength(0);
    });

    it('should deny project access after removal', async () => {
      const { response } = await collaboratorClient.request(
        `/api/v1/projects/${ownerUsername}/${testProject.slug}`
      );

      // Project is private, so non-owner non-collaborator should get 403 or 404
      expect(response.status).toBeOneOf([403, 404]);
    });
  });

  describe('the activity feed', () => {
    it('has each change of the collaborators before the server answers', async () => {
      const feed: string[] = [];
      const recordSpy = spyOn(activityService, 'record').mockImplementation(
        async (_db, { eventType }) => {
          // On Workers, what is still under way when the answer is out is cut off.
          await Bun.sleep(5);
          feed.push(eventType);
        }
      );
      const collaborators = `/api/v1/collaboration/${ownerUsername}/${testProject.slug}/collaborators`;
      const collaborator = `${collaborators}/${collaboratorUserId}`;
      const accept = `/api/v1/collaboration/invitations/${testProject.id}/accept`;
      const steps: [TestClient, string, string, object?][] = [
        [ownerClient, 'POST', collaborators, { username: collaboratorUsername, role: 'viewer' }],
        [collaboratorClient, 'POST', accept],
        [ownerClient, 'PATCH', collaborator, { role: 'editor' }],
        [ownerClient, 'DELETE', collaborator],
      ];
      try {
        const known: number[] = [];
        for (const [client, method, path, body] of steps) {
          const { response } = await client.request(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body && JSON.stringify(body),
          });
          expect(response.status).toBeOneOf([200, 201]);
          known.push(feed.length);
        }

        expect(known).toEqual([1, 2, 3, 4]);
        expect(feed).toEqual([
          'collaborator_invited',
          'collaborator_joined',
          'collaborator_role_changed',
          'collaborator_removed',
        ]);
      } finally {
        recordSpy.mockRestore();
      }
    });
  });

  describe('GET /api/v1/collaboration/collaborated (OAuth self-collaboration filtering)', () => {
    let oauthClientId: string;
    let oauthSessionId: string;

    beforeAll(async () => {
      const db = getDatabase();

      // Create a mock OAuth client
      oauthClientId = crypto.randomUUID();
      await db.insert(mcpOAuthClients).values({
        id: oauthClientId,
        clientName: 'Test MCP Agent',
        redirectUris: JSON.stringify(['http://localhost:3000/callback']),
        clientType: 'public',
        isDynamic: true,
        createdAt: Date.now(),
      });

      // Create a mock OAuth session for the owner
      oauthSessionId = crypto.randomUUID();
      await db.insert(mcpOAuthSessions).values({
        id: oauthSessionId,
        userId: ownerUserId,
        clientId: oauthClientId,
        refreshTokenHash: 'fake-hash-for-test-' + Date.now(),
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
      });

      // Insert oauth_app collaborator entry — owner granting agent access to their own project
      await db.insert(projectCollaborators).values({
        projectId: testProject.id,
        userId: ownerUserId,
        mcpSessionId: oauthSessionId,
        collaboratorType: 'oauth_app',
        role: 'editor',
        status: 'accepted',
        invitedBy: ownerUserId,
        invitedAt: Date.now(),
        acceptedAt: Date.now(),
      });
    });

    afterAll(async () => {
      const db = getDatabase();
      // Clean up OAuth entries
      await db
        .delete(projectCollaborators)
        .where(eq(projectCollaborators.mcpSessionId, oauthSessionId));
      await db.delete(mcpOAuthSessions).where(eq(mcpOAuthSessions.id, oauthSessionId));
      await db.delete(mcpOAuthClients).where(eq(mcpOAuthClients.id, oauthClientId));
    });

    it('should not return oauth_app entries where user is the project owner', async () => {
      // The owner granted an MCP agent access to their own project.
      // This should NOT appear in the collaborated projects list because
      // the owner already sees the project in their "My Projects".
      const { response, json } = await ownerClient.request('/api/v1/collaboration/collaborated');

      expect(response.status).toBe(200);
      const data = (await json()) as { projectId: string }[];
      expect(data).toBeArray();

      // The test project should NOT appear (it's owner's own project via oauth_app)
      const selfCollabEntry = data.find((p) => p.projectId === testProject.id);
      expect(selfCollabEntry).toBeUndefined();
    });

    it('should still return oauth_app entries where user is NOT the project owner', async () => {
      const db = getDatabase();

      // Create a second OAuth session for the collaborator user on the owner's project.
      // This simulates another user's MCP agent being granted access to someone else's project.
      const collabSessionId = crypto.randomUUID();
      await db.insert(mcpOAuthSessions).values({
        id: collabSessionId,
        userId: collaboratorUserId,
        clientId: oauthClientId,
        refreshTokenHash: 'fake-hash-collab-test-' + Date.now(),
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
      });

      await db.insert(projectCollaborators).values({
        projectId: testProject.id,
        userId: collaboratorUserId,
        mcpSessionId: collabSessionId,
        collaboratorType: 'oauth_app',
        role: 'viewer',
        status: 'accepted',
        invitedBy: ownerUserId,
        invitedAt: Date.now(),
        acceptedAt: Date.now(),
      });

      try {
        const { response, json } = await collaboratorClient.request(
          '/api/v1/collaboration/collaborated'
        );

        expect(response.status).toBe(200);
        const data = (await json()) as { projectId: string }[];

        // The collaborator should see the project — they're NOT the owner
        const entry = data.find((p) => p.projectId === testProject.id);
        expect(entry).toBeDefined();
      } finally {
        // Clean up
        await db
          .delete(projectCollaborators)
          .where(eq(projectCollaborators.mcpSessionId, collabSessionId));
        await db.delete(mcpOAuthSessions).where(eq(mcpOAuthSessions.id, collabSessionId));
      }
    });
  });
});
