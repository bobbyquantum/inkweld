/**
 * Bun-specific app configuration using native bun:sqlite
 * This file imports Bun-only modules and should only be used in Bun runtime
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { prettyJSON } from 'hono/pretty-json';
import { secureHeaders } from 'hono/secure-headers';
import { requestLogger } from './middleware/request-logger';
import { registerCanvasRenderAssets } from './services/canvas-render/assets';
import { fileCanvasRenderAssets } from './services/canvas-render/assets.file';
import { logger } from './services/logger.service';
import { getInkweldAppClientOrigins } from './services/inkweld-app-client.service';
import { websocket } from '@hono/bun';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config/env';
import { errorHandler } from './middleware/error-handler';
import {
  sanitizeSpaPath,
  shouldBypassSpa,
  findEmbeddedFile,
  guessMimeType,
  buildAssetHeaders,
  injectCustomHtml,
  injectIngressBase,
  patchNgswIndexHash,
  wasmContentEncoding,
} from './utils/spa-utils';
import {
  buildContentSecurityPolicy,
  cspHeaderName,
  cspSettingsComment,
  parseCspMode,
  type CspMode,
} from './utils/csp';
import {
  bunSqliteDatabaseMiddleware,
  type BunSqliteAppContext,
} from './middleware/database.bun-sqlite.middleware';
import { setupBunDatabase, getBunDatabase } from './db/bun-sqlite';
import { passkeyService } from './services/passkey.service';
import { oidcAuthService } from './services/oidc-auth.service';
import { configService } from './services/config.service';
import { getIngressPath, isIngressRequest } from './utils/ingress';

// Import common route registration + specialized routes
import { registerCommonRoutes } from './config/routes';
import yjsRoutes from './routes/yjs.routes';
import { isCrossOriginPath, registerOpenOriginRoutes } from './middleware/open-origin';

// Import frontend assets for embedding (only used in compiled mode)
let getFrontendAssets: (() => Map<string, string>) | undefined;
let getAllFrontendAssets: (() => Map<string, string>) | undefined;
try {
  // Try generated imports first (has all assets)
  const generatedModule = await import('./.frontend-imports-generated');
  getAllFrontendAssets = generatedModule.getAllFrontendAssets;
} catch {
  // Fall back to manual imports
  try {
    const frontendModule = await import('./frontend-assets');
    getFrontendAssets = frontendModule.getFrontendAssets;
  } catch {
    // Not in embedded mode, that's fine
  }
}

registerCanvasRenderAssets(fileCanvasRenderAssets);

const app = new OpenAPIHono<BunSqliteAppContext>();

// Detect if running as compiled binary
const isCompiled = typeof Bun.main === 'string' && !Bun.main.includes('node_modules');

// Check for embedded frontend files (when compiled with frontend assets)
let embeddedFrontendFiles: Map<string, string | Blob> = new Map();

if (isCompiled) {
  // First, try to get all generated assets
  if (getAllFrontendAssets) {
    const assets = getAllFrontendAssets();
    if (assets.size > 0) {
      logger.info('SPA', `Loaded ${assets.size} assets from generated imports`);
      embeddedFrontendFiles = assets;
    }
  }
  // Fall back to explicitly imported assets
  else if (getFrontendAssets) {
    const assets = getFrontendAssets();
    if (assets.size > 0) {
      logger.info('SPA', `Loaded ${assets.size} explicitly imported frontend assets`);
      embeddedFrontendFiles = assets;
    }
  }

  // Then, add any additional assets from Bun.embeddedFiles
  // Bun types embeddedFiles as Blob[], but they're BunFile at runtime (which has .name)
  const bunEmbedded = ((Bun.embeddedFiles || []) as import('bun').BunFile[])
    .filter((f) => {
      const name = f.name || '';
      // Include files that look like frontend assets
      return (
        name.endsWith('.html') ||
        name.endsWith('.js') ||
        name.endsWith('.css') ||
        name.endsWith('.png') ||
        name.endsWith('.jpg') ||
        name.endsWith('.jpeg') ||
        name.endsWith('.svg') ||
        name.endsWith('.ico') ||
        name.endsWith('.webp') ||
        name.endsWith('.woff') ||
        name.endsWith('.woff2') ||
        name.endsWith('.ttf') ||
        name.endsWith('.json') ||
        name.endsWith('.webmanifest') ||
        name.endsWith('.wasm')
      );
    })
    .map((f) => [f.name ?? '', f] as [string, Blob]);

  if (bunEmbedded.length > 0) {
    embeddedFrontendFiles ??= new Map();
    bunEmbedded.forEach(([name, blob]) => embeddedFrontendFiles.set(name, blob));
    logger.info('SPA', `Added ${bunEmbedded.length} files from Bun.embeddedFiles`);
  }

  if (embeddedFrontendFiles && embeddedFrontendFiles.size > 0) {
    logger.info('SPA', `Total embedded files: ${embeddedFrontendFiles.size}`);
    // Log a few sample keys to debug path matching
    const sampleKeys = Array.from(embeddedFrontendFiles.keys()).slice(0, 5);
    logger.debug('SPA', 'Sample keys:', { sampleKeys });
  }
}

const frontendDistPath = process.env.FRONTEND_DIST;
const hasEmbeddedFrontend = embeddedFrontendFiles && embeddedFrontendFiles.size > 0;
const hasExternalFrontend = frontendDistPath && existsSync(join(frontendDistPath, 'index.html'));
// SPA is enabled only if frontend assets exist AND serving is not disabled
const spaEnabled = config.serveFrontend && (hasEmbeddedFrontend || hasExternalFrontend);

if (!config.serveFrontend) {
  logger.info('SPA', 'Frontend serving disabled via SERVE_FRONTEND=false');
}

const SPA_BYPASS_PREFIXES = ['/api', '/health', '/lint', '/image', '/mcp'];

// ─── Admin custom HTML injection ─────────────────────────────────────────────
// The CUSTOM_HEAD_HTML / CUSTOM_BODY_HTML config values are substituted into
// index.html at serve time. Values are cached briefly so normal page loads do
// not hit SQLite on every request; admin edits appear within TTL seconds.

const CUSTOM_HTML_CACHE_TTL_MS = 5_000;

type CustomHtml = {
  head: string;
  body: string;
  cspMode: CspMode;
  cspTrustedSources: string;
};
let customHtmlCache: (CustomHtml & { fetchedAt: number }) | null = null;

async function getCustomHtml(db: BunSqliteAppContext['Variables']['db']): Promise<CustomHtml> {
  const now = Date.now();
  if (customHtmlCache && now - customHtmlCache.fetchedAt < CUSTOM_HTML_CACHE_TTL_MS) {
    return customHtmlCache;
  }

  const values = await configService.getMany(db, [
    'CUSTOM_HEAD_HTML',
    'CUSTOM_BODY_HTML',
    'CONTENT_SECURITY_POLICY_MODE',
    'CONTENT_SECURITY_POLICY_TRUSTED_SOURCES',
  ]);

  customHtmlCache = {
    head: values.CUSTOM_HEAD_HTML.value || '',
    body: values.CUSTOM_BODY_HTML.value || '',
    cspMode: parseCspMode(values.CONTENT_SECURITY_POLICY_MODE.value),
    cspTrustedSources: values.CONTENT_SECURITY_POLICY_TRUSTED_SOURCES.value || '',
    fetchedAt: now,
  };
  return customHtmlCache;
}

/**
 * Substitute the admin custom-HTML markers in index.html. On any failure
 * reading config we fall back to the un-injected document — a broken
 * snippet must never take down the whole app shell.
 */
async function renderIndex(
  rawHtml: string,
  db: BunSqliteAppContext['Variables']['db'],
  ingressPath: string | null
): Promise<{ html: string; cspMode: CspMode; cspTrustedSources: string }> {
  // Behind Home Assistant ingress the app lives under the ingress prefix.
  const html = injectIngressBase(rawHtml, ingressPath);
  try {
    const custom = await getCustomHtml(db);
    // The CSP comment makes a settings change reach service-worker clients
    // (see cspSettingsComment); it rides in the head slot after the admin HTML.
    const head = custom.head + cspSettingsComment(custom.cspMode, custom.cspTrustedSources);
    return {
      html: injectCustomHtml(html, head, custom.body),
      cspMode: custom.cspMode,
      cspTrustedSources: custom.cspTrustedSources,
    };
  } catch (err) {
    logger.warn('SPA', 'Failed to load custom HTML config, serving without injection', {
      err: String(err),
    });
    return { html, cspMode: 'enforce', cspTrustedSources: '' };
  }
}

async function respondWithInjectedIndex(
  html: string,
  db: BunSqliteAppContext['Variables']['db'],
  ingressPath: string | null
): Promise<Response> {
  const rendered = await renderIndex(html, db, ingressPath);
  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  const cspHeader = cspHeaderName(rendered.cspMode);
  if (cspHeader) {
    headers[cspHeader] = buildContentSecurityPolicy({
      html: rendered.html,
      trustedSources: rendered.cspTrustedSources,
    });
  }
  return new Response(rendered.html, { headers });
}

/**
 * Serve ngsw.json with its index.html hash matching the index.html this
 * server renders (see patchNgswIndexHash). Like index.html, this must bypass
 * the pre-compressed .br variant, and it is served no-cache because its
 * content now follows the admin config rather than the build.
 */
async function respondWithPatchedNgsw(
  ngswJson: string,
  indexHtml: string,
  db: BunSqliteAppContext['Variables']['db'],
  ingressPath: string | null
): Promise<Response> {
  const rendered = await renderIndex(indexHtml, db, ingressPath);
  const served = patchNgswIndexHash(ngswJson, rendered.html);
  return new Response(served, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
    },
  });
}

// Global middleware
app.use('*', requestLogger());
app.use('*', prettyJSON());
app.use('*', secureHeaders());

// Database middleware - attaches Bun SQLite DB instance to context
app.use('*', bunSqliteDatabaseMiddleware);

// OAuth/MCP/discovery endpoints need permissive CORS from any origin
registerOpenOriginRoutes(app);

// CORS configuration for other routes. ALLOWED_ORIGINS is fixed at startup;
// the admin's ALLOW_INKWELD_APP_CLIENT switch adds the hosted app at runtime.
const allowedOrigins = config.allowedOrigins;
const isAllowedOrigin = (requestOrigin: string, extraOrigins: readonly string[]): boolean =>
  extraOrigins.includes(requestOrigin) ||
  allowedOrigins.some((allowed) => {
    if (allowed === requestOrigin) return true;
    if (allowed.startsWith('*.')) {
      return requestOrigin.endsWith(allowed.slice(1));
    }
    return false;
  });

app.use('*', async (c, next) => {
  if (isCrossOriginPath(c.req.path)) return next();

  const extraOrigins = await getInkweldAppClientOrigins(c.get('db'));
  const corsMiddleware = cors({
    origin: (requestOrigin) => {
      if (!requestOrigin || isAllowedOrigin(requestOrigin, extraOrigins)) {
        return requestOrigin || '*';
      }
      return allowedOrigins[0] || '*';
    },
    credentials: true, // Enable credentials for session-based auth
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Inkweld-Public-View'],
    exposeHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600, // Cache preflight for 10 minutes,
  });

  return corsMiddleware(c, next);
});

// CSRF protection (origin-based, matches Node runtime)
if (config.nodeEnv !== 'test') {
  app.use('*', async (c, next) => {
    if (isCrossOriginPath(c.req.path)) return next();
    // Home Assistant ingress: the browser's origin is whatever address HA is
    // reached on, so it cannot be listed in ALLOWED_ORIGINS. HA's ingress
    // session cookie is SameSite=Strict, so a cross-site page cannot get a
    // request through the proxy in the first place.
    if (isIngressRequest(c)) return next();
    const extraOrigins = await getInkweldAppClientOrigins(c.get('db'));
    return csrf({
      origin:
        allowedOrigins.length > 0
          ? (requestOrigin) => isAllowedOrigin(requestOrigin, extraOrigins)
          : undefined,
    })(c, next);
  });
}

// Simple ping endpoint for debugging routing issues (registered before SPA handler)
app.get('/api/v1/ping', (c) => {
  return c.json({
    pong: true,
    timestamp: new Date().toISOString(),
  });
});

const spaHandler = resolveSpaHandler();

// The consent page and the API it calls share the path /oauth/authorize. When
// this server also serves the frontend, a browser opening the page must get
// the app: the API route would redirect it to this same URL, for ever.
if (spaHandler) {
  app.get('/oauth/authorize', (c, next) =>
    c.req.header('Accept')?.includes('text/html') ? spaHandler(c, next) : next()
  );
}

// Register common routes
registerCommonRoutes(app);

// Bun-specific: WebSocket routes for Yjs collaboration
app.route('/api/v1/ws', yjsRoutes);

// Root route only when SPA assets are not bundled
if (!spaEnabled) {
  app.get('/', (c) => {
    return c.json({
      name: 'Inkweld API (Bun)',
      version: config.version,
      status: 'running',
    });
  });
}

// API documentation
app.get('/api', (c) => {
  return c.json({
    message: 'Inkweld API - Hono version (Bun)',
    version: config.version,
    endpoints: {
      auth: '/api/v1/auth',
      users: '/api/v1/users',
      projects: '/api/v1/projects',
      documents: '/api/v1/projects/:username/:slug/docs',
      elements: '/api/v1/projects/:username/:slug/elements',
      epub: '/api/v1/projects/:username/:slug/epub',
      images: '/api/v1/images',
      snapshots: '/api/v1/snapshots',
      health: '/api/v1/health',
      config: '/api/v1/config',
      lint: '/api/v1/lint',
      aiImage: '/api/v1/image',
      mcp: '/api/v1/mcp',
      websocket: '/api/v1/ws',
    },
  });
});

// OpenAPI documentation - must be registered AFTER all routes
// Register security scheme so it appears in generated OpenAPI output
app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description:
    'JWT token obtained from POST /api/v1/auth/login. Include as: Authorization: Bearer <token>',
});

app.get('/api/openapi.json', (c) => {
  return c.json(
    app.getOpenAPIDocument({
      openapi: '3.0.0',
      info: {
        title: 'Inkweld API',
        version: '1.0.0',
        description: 'Collaborative creative writing platform API (Bun)',
      },
      servers: [
        {
          url: 'http://localhost:8333',
          description: 'Local development server',
        },
      ],
      security: [{ bearerAuth: [] }],
    })
  );
});

if (spaHandler) {
  app.get('*', spaHandler);
}

// Error handler (must be last)
app.onError(errorHandler);

// 404 handler
app.notFound((c) => {
  return c.json({ error: 'Not Found' }, 404);
});

// Initialize database and start server
async function bootstrap() {
  try {
    // In test mode with :memory:, use that; otherwise derive from config.dataPath
    const dbPath =
      process.env.DB_DATABASE === ':memory:'
        ? ':memory:'
        : process.env.DB_PATH || join(config.dataPath, 'inkweld.db');
    await setupBunDatabase(dbPath);
    logger.info('Database', `Bun SQLite database initialized (${dbPath})`);

    // Periodically clean up expired WebAuthn challenges. The /login/start
    // endpoint is anonymous and creates a row per call — without a sweeper,
    // the table grows unbounded under load or hostile traffic.
    schedulePasskeyChallengeCleanup();
    if (await configService.getBoolean(getBunDatabase(), 'OIDC_ONLY')) {
      await oidcAuthService.validateConfiguration(getBunDatabase());
    }
    oidcAuthService.scheduleCleanup(getBunDatabase());

    const port = config.port;
    logger.info('Server', `Inkweld backend (Bun) ready on port ${port}`);

    // Open browser if requested during setup
    const globals = globalThis as { __openBrowserOnStart?: boolean; __serverPort?: string };
    if (globals.__openBrowserOnStart) {
      const url = `http://localhost:${port}`;
      logger.info('Server', `Opening browser: ${url}`);

      // Use platform-specific open command
      const { spawn } = await import('node:child_process');
      const platform = process.platform;
      let command = 'xdg-open';
      if (platform === 'darwin') {
        command = 'open';
      } else if (platform === 'win32') {
        command = 'start';
      }

      spawn(command, [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (error) {
    logger.error('Server', 'Failed to start Bun server', error);
    process.exit(1);
  }
}

// bootstrap() is called by the runtime entrypoint (bun-runner.ts), not at import time,
// so that test imports don't trigger server startup side-effects.
export { bootstrap };

/** Run a passkey challenge sweep now and every hour thereafter. */
function schedulePasskeyChallengeCleanup(): void {
  const intervalMs = 60 * 60 * 1000; // 1 hour

  const runOnce = async () => {
    try {
      const removed = await passkeyService.cleanupChallenges(getBunDatabase());
      if (removed > 0) {
        logger.debug('Passkey', `Removed ${removed} expired WebAuthn challenge(s)`);
      }
    } catch (err) {
      logger.warn('Passkey', 'Challenge cleanup failed', { err: String(err) });
    }
  };

  // Fire-and-forget initial sweep; don't block bootstrap.
  void runOnce();
  const handle = setInterval(runOnce, intervalMs);
  // Allow the process to exit naturally even with the interval scheduled.
  if (typeof handle === 'object' && handle && 'unref' in handle) {
    (handle as { unref: () => void }).unref();
  }
}

// Build the server config with optional TLS
const serverConfig: {
  port: number;
  fetch: typeof app.fetch;
  websocket: typeof websocket;
  tls?: { cert: ReturnType<typeof Bun.file>; key: ReturnType<typeof Bun.file> };
} = {
  port: config.port,
  fetch: app.fetch,
  websocket, // Required for Bun WebSocket support
};

// Add TLS if enabled and cert files exist
if (config.tls.enabled) {
  const certFile = Bun.file(config.tls.certPath);
  const keyFile = Bun.file(config.tls.keyPath);
  if (certFile.size > 0 && keyFile.size > 0) {
    serverConfig.tls = {
      cert: certFile,
      key: keyFile,
    };
    logger.info('Server', `TLS enabled with cert: ${config.tls.certPath}`);
  } else {
    logger.warn('Server', 'TLS enabled but cert files not found, running without TLS');
  }
}

export default serverConfig;

export { app };

function resolveSpaHandler(): MiddlewareHandler<BunSqliteAppContext> | null {
  if (!spaEnabled) {
    return null;
  }

  // Prefer external frontend (FRONTEND_DIST) over embedded when both are available
  // This is important for Docker where FRONTEND_DIST points to the full built frontend
  // while the embedded frontend may only have index.html without JS bundles
  if (hasExternalFrontend && frontendDistPath) {
    logger.info('SPA', `Using external frontend from: ${frontendDistPath}`);
    return createSpaHandler(frontendDistPath, SPA_BYPASS_PREFIXES);
  }

  if (hasEmbeddedFrontend && embeddedFrontendFiles) {
    logger.info('SPA', `Using embedded frontend (${embeddedFrontendFiles.size} files)`);
    return createEmbeddedSpaHandler(embeddedFrontendFiles, SPA_BYPASS_PREFIXES);
  }

  return null;
}

function createSpaHandler(
  root: string,
  bypassPrefixes: string[]
): MiddlewareHandler<BunSqliteAppContext> {
  const indexFilePath = join(root, 'index.html');
  return async (c, next) => {
    if (c.req.method !== 'GET') {
      return next();
    }

    const pathname = c.req.path;
    if (shouldBypassSpa(pathname, bypassPrefixes)) {
      return next();
    }

    const db = c.get('db');
    const ingressPath = getIngressPath(c);

    // index.html (direct hit or SPA fallback) always goes through the
    // injection path — this must happen before the brotli lookup because
    // pre-compressed bytes cannot have snippets spliced into them.
    const assetResponse = await serveSpaAsset(root, pathname, c.req.header('Accept-Encoding'), {
      db,
      ingressPath,
    });
    if (assetResponse) {
      return assetResponse;
    }

    const indexFile = Bun.file(indexFilePath);
    if (await indexFile.exists()) {
      return respondWithInjectedIndex(await indexFile.text(), db, ingressPath);
    }

    return next();
  };
}

async function serveSpaAsset(
  root: string,
  pathname: string,
  acceptEncoding: string | undefined,
  index: { db: BunSqliteAppContext['Variables']['db']; ingressPath: string | null }
): Promise<Response | null> {
  const relativePath = sanitizeSpaPath(pathname);

  if (relativePath === 'index.html') {
    const file = Bun.file(join(root, relativePath));
    if (!(await file.exists())) {
      return null;
    }
    return respondWithInjectedIndex(await file.text(), index.db, index.ingressPath);
  }

  if (relativePath === 'ngsw.json') {
    const ngswFile = Bun.file(join(root, relativePath));
    const indexFile = Bun.file(join(root, 'index.html'));
    if ((await ngswFile.exists()) && (await indexFile.exists())) {
      return respondWithPatchedNgsw(
        await ngswFile.text(),
        await indexFile.text(),
        index.db,
        index.ingressPath
      );
    }
  }

  const filePath = join(root, relativePath);

  // Check for pre-compressed Brotli asset if client supports it
  if (acceptEncoding?.includes('br')) {
    const brFilePath = `${filePath}.br`;
    const brFile = Bun.file(brFilePath);
    if (await brFile.exists()) {
      const headers = buildAssetHeaders(guessMimeType(relativePath), relativePath, 'br');
      return new Response(brFile, { headers });
    }
  }

  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return null;
  }

  const encoding = relativePath.endsWith('.wasm') ? await wasmContentEncoding(file) : undefined;
  const headers = buildAssetHeaders(
    file.type || 'application/octet-stream',
    relativePath,
    encoding
  );
  return new Response(file, { headers });
}

function createEmbeddedSpaHandler(
  embeddedFiles: Map<string, string | Blob>,
  bypassPrefixes: string[]
): MiddlewareHandler<BunSqliteAppContext> {
  // Find index.html in embedded files
  logger.debug('SPA', `Searching for index.html in ${embeddedFiles.size} embedded files`);

  let indexFile: string | Blob | undefined;
  for (const [name, content] of embeddedFiles.entries()) {
    const isIndex = name === 'index.html' || name.endsWith('/index.html');
    if (isIndex) {
      logger.debug('SPA', `Found index.html as: ${name}`);
      indexFile = content;
      break;
    }
  }

  if (!indexFile) {
    logger.warn('SPA', 'No index.html found in embedded files', {
      available: Array.from(embeddedFiles.keys()).slice(0, 10),
    });
    return (c, next) => next();
  }

  /** Resolve the embedded index.html document to its text content. */
  async function readEmbeddedIndexText(): Promise<string> {
    if (typeof indexFile === 'string') {
      // A string here is a filesystem path (see frontend-assets.ts), not raw HTML
      const file = Bun.file(indexFile);
      return await file.text();
    }
    return await indexFile.text();
  }

  /**
   * Serve the embedded ngsw.json with its index.html hash patched, or null
   * to fall through to the normal asset lookup.
   */
  async function serveEmbeddedNgsw(
    db: BunSqliteAppContext['Variables']['db'],
    ingressPath: string | null
  ): Promise<Response | null> {
    const ngswFile = findEmbeddedFile(embeddedFiles, 'ngsw.json')?.file;
    if (ngswFile === undefined) {
      return null;
    }
    try {
      const ngswText =
        typeof ngswFile === 'string' ? await Bun.file(ngswFile).text() : await ngswFile.text();
      return await respondWithPatchedNgsw(ngswText, await readEmbeddedIndexText(), db, ingressPath);
    } catch {
      return null;
    }
  }

  return async (c, next) => {
    if (c.req.method !== 'GET') {
      return next();
    }

    const pathname = c.req.path;
    if (shouldBypassSpa(pathname, bypassPrefixes)) {
      return next();
    }

    const db = c.get('db');
    const ingressPath = getIngressPath(c);

    // Direct index.html requests must go through the injection path before
    // the asset lookup finds the un-injected embedded copy.
    if (sanitizeSpaPath(pathname) === 'index.html') {
      try {
        return await respondWithInjectedIndex(await readEmbeddedIndexText(), db, ingressPath);
      } catch {
        // Fall through to the normal asset lookup below.
      }
    }

    if (sanitizeSpaPath(pathname) === 'ngsw.json') {
      const ngswResponse = await serveEmbeddedNgsw(db, ingressPath);
      if (ngswResponse) {
        return ngswResponse;
      }
    }

    // Try to serve embedded asset
    const assetResponse = await serveEmbeddedAsset(
      embeddedFiles,
      pathname,
      c.req.header('Accept-Encoding')
    );
    if (assetResponse) {
      return assetResponse;
    }

    // Fall back to index.html for SPA routes
    try {
      return await respondWithInjectedIndex(await readEmbeddedIndexText(), db, ingressPath);
    } catch {
      return next();
    }
  };
}

async function serveEmbeddedAsset(
  embeddedFiles: Map<string, string | Blob>,
  pathname: string,
  acceptEncoding?: string
): Promise<Response | null> {
  const relativePath = sanitizeSpaPath(pathname);
  logger.debug('SPA', `Looking for asset: "${pathname}" -> "${relativePath}"`);

  // Check for pre-compressed Brotli asset if client supports it
  if (acceptEncoding?.includes('br')) {
    const brFile = embeddedFiles.get(`${relativePath}.br`);
    if (brFile) {
      const headers = buildAssetHeaders(guessMimeType(relativePath), relativePath, 'br');
      const content = typeof brFile === 'string' ? Bun.file(brFile) : brFile;
      return new Response(content, { headers });
    }
  }

  const result = findEmbeddedFile(embeddedFiles, relativePath);

  if (!result) {
    logger.debug('SPA', 'Asset not found', {
      available: Array.from(embeddedFiles.keys()).slice(0, 10),
    });
    return null;
  }

  if (result.foundByBasename) {
    logger.debug('SPA', `Found by basename: "${result.matchedPath}"`);
  }

  const content = typeof result.file === 'string' ? Bun.file(result.file) : result.file;
  const encoding = result.matchedPath.endsWith('.wasm')
    ? await wasmContentEncoding(content)
    : undefined;
  const headers = buildAssetHeaders(
    guessMimeType(result.matchedPath),
    result.matchedPath,
    encoding
  );
  return new Response(content, { headers });
}

// Function to create and initialize the app for testing
export async function createBunApp() {
  const dbPath =
    process.env.DB_DATABASE === ':memory:'
      ? ':memory:'
      : process.env.DB_PATH || join(config.dataPath, 'inkweld.db');
  await setupBunDatabase(dbPath);
  return app;
}
