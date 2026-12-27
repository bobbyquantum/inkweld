/**
 * Integration tests for lint-review routes.
 *
 * Uses the startTestServer pattern like document.routes.test.ts. Mocks the
 * OpenAILintService and YjsService to avoid LLM calls and LevelDB.
 */

import { describe, it, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { getDatabase } from '../src/db/index';
import { users, projects } from '../src/db/schema/index';
import { config } from '../src/db/schema/config';
import { eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import {
  startTestServer,
  stopTestServer,
  TestClient,
  enablePasswordLoginForTests,
} from './server-test-helper';
import { TEST_PASSWORDS } from './test-credentials';
import { openAILintService } from '../src/services/openai-lint.service';
import { configService } from '../src/services/config.service';
import { yjsService } from '../src/services/yjs.service';
import { projectService } from '../src/services/project.service';
import { autoReviewRejectionService } from '../src/services/auto-review-rejection.service';
import { autoReviewService } from '../src/services/auto-review.service';

describe('Lint Review Routes', () => {
  let ownerClient: TestClient;
  let ownerUsername: string;
  let projectSlug: string;
  let baseUrl: string;
  let isAiEnabledSpy: ReturnType<typeof spyOn>;
  let getDocumentSpy: ReturnType<typeof spyOn>;
  let processDocSpy: ReturnType<typeof spyOn>;
  let getRejectionsSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    const server = await startTestServer();
    await enablePasswordLoginForTests();
    baseUrl = server.baseUrl;
    ownerClient = new TestClient(baseUrl);

    const db = getDatabase();

    // Clean up any existing test users
    await db.delete(users).where(eq(users.username, 'lreview-user'));
    await db.delete(projects).where(eq(projects.slug, 'lreview-test-project'));

    const hashedPassword = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);
    const [testUser] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        username: 'lreview-user',
        email: 'lreview@example.com',
        password: hashedPassword,
        approved: true,
        enabled: true,
      })
      .returning();

    ownerUsername = testUser.username ?? 'lreview-user';

    // The AI kill switch (default ON) would answer 403 before the handler runs.
    await configService.set(db, 'AI_KILL_SWITCH', 'false');

    // Set a fake AI_OPENAI_API_KEY in the config table so isAiEnabled returns true
    await db
      .insert(config)
      .values({
        key: 'AI_OPENAI_API_KEY',
        value: 'test-key',
      })
      .onConflictDoUpdate({
        target: config.key,
        set: { value: 'test-key' },
      });

    // Login
    const loggedIn = await ownerClient.login('lreview-user', TEST_PASSWORDS.DEFAULT);
    expect(loggedIn).toBe(true);

    // Create a test project
    const { json } = await ownerClient.request('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'lreview-test-project',
        title: 'Lint Review Test Project',
      }),
    });
    projectSlug = json.slug ?? 'lreview-test-project';

    // Mock OpenAILintService to avoid real LLM calls
    isAiEnabledSpy = spyOn(openAILintService, 'isAiEnabled').mockResolvedValue(true);
    processDocSpy = spyOn(openAILintService, 'processDocument').mockResolvedValue({
      corrections: [],
      source: 'openai',
    } as never);
    getRejectionsSpy = spyOn(autoReviewRejectionService, 'getRejections').mockResolvedValue([]);

    // Mock yjsService.getDocument to return an in-memory Y.Doc
    getDocumentSpy = spyOn(yjsService, 'getDocument').mockImplementation(
      async (documentId: string) => {
        const ydoc = new Y.Doc();
        const fragment = ydoc.getXmlFragment('prosemirror');
        const para = new Y.XmlElement('paragraph');
        const ytext = new Y.XmlText();
        ytext.insert(0, 'This is a test.');
        para.insert(0, [ytext]);
        fragment.insert(0, [para]);
        return {
          name: documentId,
          doc: ydoc,
          awareness: {} as never,
          conns: new Map(),
          wsUserIds: new Map(),
        } as never;
      }
    );
  });

  afterAll(async () => {
    isAiEnabledSpy?.mockRestore();
    getDocumentSpy?.mockRestore();
    processDocSpy?.mockRestore();
    getRejectionsSpy?.mockRestore();

    const db = getDatabase();
    await db.delete(projects).where(eq(projects.slug, projectSlug));
    await db.delete(users).where(eq(users.username, 'lreview-user'));
    await db.delete(config).where(eq(config.key, 'AI_OPENAI_API_KEY'));
    await configService.delete(db, 'AI_KILL_SWITCH');

    await stopTestServer();
  });

  it('should return 404 for non-existent project on review', async () => {
    const { response } = await ownerClient.request(
      '/api/v1/projects/nonexistent/no-such-project/docs/doc-1/auto-review/review',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: 'general', level: 'medium' }),
      }
    );
    expect(response.status).toBe(404);
  });

  it('should run a lint review and return suggestions', async () => {
    processDocSpy.mockResolvedValueOnce({
      corrections: [
        {
          paragraph_index: 0,
          start_pos: 0,
          end_pos: 4,
          original_text: 'This',
          corrected_text: 'These',
          error_type: 'grammar',
          recommendation: 'Subject-verb agreement',
        },
      ],
      source: 'openai',
    } as never);

    const { response, json } = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: 'general', level: 'medium' }),
      }
    );
    expect(response.status).toBe(200);
    const body = (await json()) as { suggestions: unknown[]; clearedMarks: number };
    expect(body.suggestions).toBeInstanceOf(Array);
    expect(body.clearedMarks).toBeDefined();
  });

  it('should say so when the AI fails', async () => {
    processDocSpy.mockRejectedValueOnce(new Error('Failed to process document with lint API'));

    const { response, json } = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: 'general', level: 'medium' }),
      }
    );

    expect(response.status).toBe(503);
    expect(await json()).toEqual({ error: 'Failed to process document with lint API' });
  });

  it('should clear all lint marks', async () => {
    const { response, json } = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/clear`,
      {
        method: 'POST',
      }
    );
    expect(response.status).toBe(200);
    const body = (await json()) as { success: boolean };
    expect(body.success).toBe(true);
  });

  it('should accept a suggestion', async () => {
    const { response } = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          suggestionId: 'nonexistent',
          replacement: 'test',
        }),
      }
    );
    // Should return 404 since the suggestion doesn't exist
    expect(response.status).toBe(404);
  });

  it('should refuse to accept a suggestion for text that has changed since', async () => {
    const acceptSpy = spyOn(autoReviewService, 'acceptSuggestion').mockResolvedValue('changed');
    try {
      const { response } = await ownerClient.request(
        `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ suggestionId: 'sug-1', replacement: 'test' }),
        }
      );
      expect(response.status).toBe(409);
    } finally {
      acceptSpy.mockRestore();
    }
  });

  it("refuses to accept a remark, which has nothing to put in the words' place", async () => {
    const acceptSpy = spyOn(autoReviewService, 'acceptSuggestion');
    try {
      const { response } = await ownerClient.request(
        `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ suggestionId: 'sug-1', replacement: '' }),
        }
      );
      expect(response.status).toBe(400);
      expect(acceptSpy).not.toHaveBeenCalled();
    } finally {
      acceptSpy.mockRestore();
    }
  });

  it.each([
    ['accept', { suggestionId: 'sug-1', replacement: "doesn't" }],
    ['reject', { suggestionId: 'sug-1' }],
  ])(
    'tells of the changed text after an %s, even when the note for later reviews fails',
    async (action, body) => {
      const spies = [
        spyOn(autoReviewService, 'getSuggestionInfo').mockResolvedValue({
          message: 'agreement',
          suggestion: "doesn't",
          category: 'grammar',
          originalText: 'dont',
        }),
        spyOn(autoReviewService, 'acceptSuggestion').mockResolvedValue('accepted'),
        spyOn(autoReviewService, 'rejectSuggestion').mockResolvedValue(true),
        spyOn(autoReviewRejectionService, 'deleteMatchingRejections').mockRejectedValue(
          new Error('database is locked')
        ),
        spyOn(autoReviewRejectionService, 'addRejection').mockRejectedValue(
          new Error('database is locked')
        ),
      ];
      try {
        const { response, json } = await ownerClient.request(
          `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/${action}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        );
        expect(response.status).toBe(200);
        expect(await json()).toEqual({ success: true });
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }
  );

  it('should reject a suggestion', async () => {
    const { response } = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/reject`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suggestionId: 'nonexistent' }),
      }
    );
    expect(response.status).toBe(404);
  });

  it('hides the rejection count from users without read access', async () => {
    const db = getDatabase();
    await db.delete(users).where(eq(users.username, 'lreview-outsider'));
    await db.insert(users).values({
      id: crypto.randomUUID(),
      username: 'lreview-outsider',
      email: 'lreview-outsider@example.com',
      password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
      approved: true,
      enabled: true,
    });
    const outsider = new TestClient(baseUrl);
    expect(await outsider.login('lreview-outsider', TEST_PASSWORDS.DEFAULT)).toBe(true);

    const denied = await outsider.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/rejections`
    );
    expect(denied.response.status).toBe(404);

    // The owner still can.
    const allowed = await ownerClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/rejections`
    );
    expect(allowed.response.status).toBe(200);

    await db.delete(users).where(eq(users.username, 'lreview-outsider'));
  });

  it('should require authentication', async () => {
    const anonClient = new TestClient(baseUrl);
    const { response } = await anonClient.request(
      `/api/v1/projects/${ownerUsername}/${projectSlug}/docs/doc-1/auto-review/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: 'general', level: 'medium' }),
      }
    );
    expect(response.status).toBe(401);
  });
});
