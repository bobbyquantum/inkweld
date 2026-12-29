import { request } from '@playwright/test';
import { execSync } from 'child_process';
import * as path from 'path';

import {
  TEST_API_KEYS,
  TEST_PASSWORDS,
  TEST_SESSION_SECRETS,
} from '../common/test-credentials';

const CONTAINER_NAME = 'inkweld-e2e-test';
const DOCKER_PORT_ENV = process.env['PLAYWRIGHT_DOCKER_PORT'];
const DOCKER_PORT = DOCKER_PORT_ENV ? Number(DOCKER_PORT_ENV) : 9333;
if (!Number.isInteger(DOCKER_PORT) || DOCKER_PORT < 1 || DOCKER_PORT > 65535) {
  throw new Error(
    `Invalid PLAYWRIGHT_DOCKER_PORT: ${JSON.stringify(DOCKER_PORT_ENV)}. Expected a positive integer 1-65535.`
  );
}
const HEALTH_CHECK_URL = `http://localhost:${DOCKER_PORT}/api/v1/health`;
const API_BASE_URL = `http://localhost:${DOCKER_PORT}`;
const HEALTH_CHECK_TIMEOUT = 180000; // 3 minutes for image build + startup
const HEALTH_CHECK_INTERVAL = 2000;

const ADMIN_CREDENTIALS = {
  username: 'e2e-admin',
  password: TEST_PASSWORDS.ADMIN,
};

/**
 * Global setup for Docker E2E tests.
 *
 * This script:
 * 1. Builds the Docker image (if needed)
 * 2. Stops any existing test container
 * 3. Starts a fresh container with test configuration
 * 4. Waits for the health check to pass
 */
export default async function globalSetup(): Promise<void> {
  const rootDir = path.resolve(__dirname, '../../..');

  // Stop any existing container

  try {
    execSync(`docker stop ${CONTAINER_NAME}`, { stdio: 'pipe' });
    execSync(`docker rm ${CONTAINER_NAME}`, { stdio: 'pipe' });
  } catch {
    // Container doesn't exist, that's fine
  }

  // Build the image using docker compose.
  //
  // compose.yaml declares SESSION_SECRET as a required variable (no public
  // default), and Compose validates every interpolation in the file — even
  // for `build`, which never uses the `environment:` block. Supply the e2e
  // secret so validation passes; the container below gets the same value
  // explicitly via `-e`, nothing from here is baked into the image.

  execSync('docker compose build inkweld', {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      SESSION_SECRET:
        process.env['SESSION_SECRET'] ?? TEST_SESSION_SECRETS.DOCKER,
    },
  });

  // Start the container with test configuration.
  //
  // It runs with NODE_ENV=production, as the image does by default, so the
  // suite covers what ships: CSRF checks, generic error messages, and the
  // start-up checks that need SESSION_SECRET and WEBAUTHN_RP_ID. Rate limits
  // are switched off on their own (INKWELD_DISABLE_RATE_LIMIT).

  const dockerArgs = [
    'run',
    '-d',
    '--name',
    CONTAINER_NAME,
    '-p',
    `${DOCKER_PORT}:8333`,
    '-e',
    'NODE_ENV=production',
    '-e',
    'INKWELD_DISABLE_RATE_LIMIT=true',
    '-e',
    'DB_TYPE=sqlite',
    '-e',
    'DB_PATH=/data/sqlite.db',
    '-e',
    `SESSION_SECRET=${TEST_SESSION_SECRETS.DOCKER}`,
    '-e',
    'WEBAUTHN_RP_ID=localhost',
    '-e',
    'USER_APPROVAL_REQUIRED=false',
    '-e',
    'GITHUB_ENABLED=false',
    '-e',
    'LOCAL_USERS_ENABLED=true',
    // The container serves the app and the API on one origin. Production
    // refuses "*" as a passkey origin, so list it explicitly.
    '-e',
    `ALLOWED_ORIGINS=${API_BASE_URL}`,
    // Default admin for admin e2e tests
    '-e',
    'DEFAULT_ADMIN_USERNAME=e2e-admin',
    '-e',
    `DEFAULT_ADMIN_PASSWORD=${TEST_PASSWORDS.ADMIN}`,
    // Disable AI kill switch to allow AI feature testing (matches online config)
    '-e',
    'AI_KILL_SWITCH=false',
    // Enable AI image generation for e2e testing
    '-e',
    'AI_IMAGE_ENABLED=true',
    // Existing e2e suite assumes classic password login is on. Production
    // images now default to PASSWORD_LOGIN_ENABLED=false (passwordless-first
    // per NIST SP 800-63B Rev. 4) so the test container has to opt back in.
    // The part of `passwordless.spec.ts` that turns it off needs a private
    // Bun backend, so it only runs in the online config.
    '-e',
    'PASSWORD_LOGIN_ENABLED=true',
    // Enable email-based passkey recovery so the recovery e2e tests can hit
    // the request endpoint. They don't actually consume the magic link
    // (the token is hashed at rest and SMTP isn't configured); the redeem
    // flow is covered by unit tests + the backend integration tests.
    '-e',
    'EMAIL_RECOVERY_ENABLED=true',
    'inkweld-inkweld',
  ];

  try {
    execSync(`docker ${dockerArgs.join(' ')}`, {
      cwd: rootDir,
      stdio: 'pipe',
    });
  } catch (error) {
    // Show container logs if available
    try {
      execSync(`docker logs ${CONTAINER_NAME}`, {
        encoding: 'utf-8',
      });
    } catch {
      // Ignore
    }
    throw error;
  }

  // Show initial container logs to help debug startup issues

  try {
    execSync(`docker logs ${CONTAINER_NAME}`, {
      encoding: 'utf-8',
    });
  } catch {
    // Ignore
  }

  // Check container status immediately

  try {
    const status = execSync(
      `docker inspect -f "{{.State.Status}}" ${CONTAINER_NAME}`,
      { encoding: 'utf-8' }
    ).trim();
    const cleanStatus = status.replaceAll(/['"]/g, '');

    if (cleanStatus !== 'running') {
      execSync(`docker logs ${CONTAINER_NAME}`, {
        encoding: 'utf-8',
      });

      throw new Error(`Container not running: ${cleanStatus}`);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('Container not running')
    ) {
      throw error;
    }
  }

  // Wait for health check

  const startTime = Date.now();
  let lastLogTime = -10; // Start at -10 so first log happens immediately

  while (Date.now() - startTime < HEALTH_CHECK_TIMEOUT) {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const shouldLog = elapsed - lastLogTime >= 10;

    try {
      // Add timeout to fetch to prevent hanging
      const controller = new AbortController();
      const fetchTimeout = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(HEALTH_CHECK_URL, {
        signal: controller.signal,
      });
      clearTimeout(fetchTimeout);

      if (response.ok) {
        // Health check passed, now set up AI configuration
        await setupAIConfiguration();
        return;
      } else if (shouldLog) {
        lastLogTime = elapsed;
      }
    } catch {
      // Container not ready yet - log periodically (every 10s)
      if (shouldLog) {
        lastLogTime = elapsed;
      }
    }

    // Check if container is still running
    try {
      const status = execSync(
        `docker inspect -f "{{.State.Status}}" ${CONTAINER_NAME}`,
        { encoding: 'utf-8' }
      ).trim();
      // Status might have quotes on some platforms, strip them
      const cleanStatus = status.replaceAll(/['"]/g, '');
      if (cleanStatus !== 'running') {
        execSync(`docker logs ${CONTAINER_NAME}`, {
          encoding: 'utf-8',
        });

        throw new Error('Container crashed during startup');
      }
    } catch (inspectError) {
      if (
        inspectError instanceof Error &&
        inspectError.message.includes('Container crashed')
      ) {
        throw inspectError;
      }
      // Ignore inspect errors
    }

    // Every 30 seconds, show the latest logs to help debug
    if (elapsed > 0 && elapsed % 30 === 0 && elapsed !== lastLogTime) {
      try {
        execSync(`docker logs --tail 20 ${CONTAINER_NAME}`, {
          encoding: 'utf-8',
        });

        lastLogTime = elapsed;
      } catch {
        // Ignore log errors
      }
    }

    await new Promise(resolve => setTimeout(resolve, HEALTH_CHECK_INTERVAL));
  }

  // Timeout - show logs and fail
  try {
    execSync(`docker logs ${CONTAINER_NAME}`, {
      encoding: 'utf-8',
    });
  } catch {
    // Ignore
  }

  throw new Error('Container health check timed out');
}

/**
 * Set up AI image generation configuration for e2e tests.
 * This must run after the container is healthy.
 */
async function setupAIConfiguration(): Promise<void> {
  console.log('\n🤖 Setting up AI image generation for Docker e2e tests...\n');

  const context = await request.newContext({ baseURL: API_BASE_URL });

  try {
    // Login as admin
    const loginResponse = await context.post('/api/v1/auth/login', {
      data: {
        username: ADMIN_CREDENTIALS.username,
        password: ADMIN_CREDENTIALS.password,
      },
    });

    if (!loginResponse.ok()) {
      console.log(`   ⚠️  Admin login failed: ${loginResponse.status()}`);
      console.log('   AI image generation tests may fail\n');
      return;
    }

    const loginData = (await loginResponse.json()) as { token: string };
    console.log('   ✅ Admin login successful');

    // Set fake OpenAI API key
    const keyResponse = await context.put('/api/v1/ai/providers/openai/key', {
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        'Content-Type': 'application/json',
      },
      data: {
        apiKey: TEST_API_KEYS.FAKE_OPENAI,
      },
    });

    if (keyResponse.ok()) {
      console.log('   ✅ Set fake OpenAI API key');
    } else {
      console.log(`   ⚠️  Could not set API key: ${keyResponse.status()}`);
    }

    // Create test image profile
    const profileResponse = await context.post('/api/v1/admin/image-profiles', {
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        'Content-Type': 'application/json',
      },
      data: {
        name: 'E2E-Docker-Test-Profile',
        description: 'Test profile for Docker e2e tests',
        provider: 'openai',
        modelId: 'gpt-image-2.6-flare',
        enabled: true,
        supportsImageInput: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1024x1024', '1024x1536', '1536x1024'],
        defaultSize: '1024x1024',
        sortOrder: 0,
      },
    });

    if (profileResponse.ok()) {
      console.log('   ✅ Created E2E image profile\n');
    } else if (profileResponse.status() === 409) {
      console.log('   ✅ E2E image profile already exists\n');
    } else {
      console.log(
        `   ⚠️  Could not create profile: ${profileResponse.status()}\n`
      );
    }
  } finally {
    await context.dispose();
  }
}
