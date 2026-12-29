/**
 * MCP (Model Context Protocol) Handler
 *
 * Core JSON-RPC handler for MCP protocol messages.
 * Handles initialization, resource listing/reading, tools, and prompts.
 */

import type { Context } from 'hono';
import type { AppContext, DatabaseInstance } from '../types/context';
import {
  type McpInitializeParams,
  type McpResource,
  type McpResourceContents,
  type McpTool,
  type McpToolResult,
  type McpContext,
  createErrorResponse,
  createSuccessResponse,
  parseJsonRpcRequest,
  JSON_RPC_ERRORS,
  McpRpcError,
  hasPermission,
  MCP_PROTOCOL_VERSION,
  META_KEYS,
  getRequestMeta,
  toCacheableResult,
  toCompleteResult,
} from './mcp.types';
import { logger } from '../services/logger.service';
import { YjsDocumentReadError } from '../services/yjs-worker.service';
import { readToolArguments, ToolArgumentError } from './tool-arguments';
import { firstResultSequential, forEachSequential } from '@inkweld/async';

const mcpLog = logger.child('MCP');

// Protocol version we support (2026-07-28 stateless revision)
const PROTOCOL_VERSION = MCP_PROTOCOL_VERSION;

/**
 * The server capabilities advertised by `server/discover` and included in
 * results. In the stateless protocol these no longer vary per-connection.
 */
const SERVER_CAPABILITIES = {
  resources: {
    listChanged: false,
  },
  tools: {
    listChanged: false,
  },
  prompts: {
    listChanged: false,
  },
};

// ============================================
// Resource Registry
// ============================================

interface ResourceHandler {
  getResources: (ctx: McpContext, db: DatabaseInstance) => Promise<McpResource[]>;
  readResource: (
    ctx: McpContext,
    db: DatabaseInstance,
    uri: string
  ) => Promise<McpResourceContents | null>;
}

const resourceHandlers: ResourceHandler[] = [];

/**
 * Register a resource handler
 */
export function registerResourceHandler(handler: ResourceHandler): void {
  resourceHandlers.push(handler);
}

// ============================================
// Tool Registry
// ============================================

interface ToolHandler {
  tool: McpTool;
  requiredPermissions: string[];
  execute: (
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ) => Promise<unknown>;
}

const toolRegistry = new Map<string, ToolHandler>();

/**
 * Register a tool
 */
export function registerTool(handler: ToolHandler): void {
  toolRegistry.set(handler.tool.name, handler);
}

/**
 * Remove a registered tool. The registry is process-wide, so tests that
 * register throwaway tools use this to keep them out of other test files.
 */
export function unregisterTool(name: string): void {
  toolRegistry.delete(name);
}

// ============================================
// Method Handlers
// ============================================

/**
 * Validate the per-request `_meta` protocol fields.
 *
 * Every modern request MUST include `io.modelcontextprotocol/protocolVersion`
 * and `io.modelcontextprotocol/clientCapabilities` in `_meta`. A request
 * missing a required field is malformed and is rejected with
 * `Invalid Params` (-32602) and HTTP 400. An unsupported version is rejected
 * with `UnsupportedProtocolVersionError` (-32022) and HTTP 400.
 *
 * @throws McpRpcError when the request is missing required `_meta` fields,
 *   carries an unsupported version, or the version header/body mismatch.
 */
function validateRequestMeta(
  params: Record<string, unknown> | undefined,
  headerVersion?: string | null
): string {
  const meta = getRequestMeta(params);
  const bodyVersion = meta?.[META_KEYS.protocolVersion];
  const hasClientCapabilities = meta?.[META_KEYS.clientCapabilities] !== undefined;

  if (headerVersion && bodyVersion && headerVersion !== bodyVersion) {
    throw new McpRpcError(
      JSON_RPC_ERRORS.HEADER_MISMATCH,
      `Header mismatch: MCP-Protocol-Version header '${headerVersion}' does not match body _meta value '${bodyVersion}'`,
      { field: 'MCP-Protocol-Version', header: headerVersion, body: bodyVersion }
    );
  }

  // Body is the source of truth per the spec; the header (when present) must
  // already have been validated by the transport layer. A request missing a
  // required `_meta` field is malformed -> Invalid Params (-32602) per spec,
  // carried on HTTP as 400 (see the catch handler below).
  if (!bodyVersion) {
    throw new McpRpcError(
      JSON_RPC_ERRORS.INVALID_PARAMS,
      'Missing required _meta field: io.modelcontextprotocol/protocolVersion',
      { requiredField: META_KEYS.protocolVersion }
    );
  }

  if (!hasClientCapabilities) {
    throw new McpRpcError(
      JSON_RPC_ERRORS.INVALID_PARAMS,
      'Missing required _meta field: io.modelcontextprotocol/clientCapabilities',
      { requiredField: META_KEYS.clientCapabilities }
    );
  }

  if (bodyVersion !== PROTOCOL_VERSION) {
    throw new McpRpcError(
      JSON_RPC_ERRORS.UNSUPPORTED_PROTOCOL_VERSION,
      'Unsupported protocol version',
      {
        supported: [PROTOCOL_VERSION],
        requested: bodyVersion,
      }
    );
  }

  return bodyVersion;
}

/**
 * Handle `server/discover` (2026-07-28).
 *
 * Advertises the server's supported protocol versions, capabilities, and
 * identity so a client can select a version before sending other requests.
 */
function handleDiscover(): Record<string, unknown> {
  return toCompleteResult({
    supportedVersions: [PROTOCOL_VERSION],
    capabilities: SERVER_CAPABILITIES,
    instructions:
      'Inkweld MCP server: read and edit creative-writing projects, documents, worldbuilding and schemas. Tools operate on projects addressed by `username/slug`.',
    ttlMs: 3600000,
    cacheScope: 'public',
  });
}

/**
 * Handle resources/list request
 */
async function handleResourcesList(c: Context<AppContext>): Promise<Record<string, unknown>> {
  const mcpContext = c.get('mcpContext');
  const db = c.get('db');

  mcpLog.info('[resources/list] Starting...');

  if (!mcpContext) {
    throw new Error('MCP context not available');
  }

  const allResources: McpResource[] = [];

  // Collect resources from all handlers
  // Sequential: resources are listed in handler order.
  await forEachSequential(resourceHandlers, async (handler, handlerIndex) => {
    mcpLog.info(`[resources/list] Handler ${handlerIndex} starting...`);
    const resources = await handler.getResources(mcpContext, db);
    mcpLog.info(`[resources/list] Handler ${handlerIndex} returned ${resources.length} resources`);
    allResources.push(...resources);
  });

  mcpLog.info(`[resources/list] Done, total ${allResources.length} resources`);
  return toCacheableResult({ resources: allResources });
}

/**
 * Handle resources/read request
 */
async function handleResourcesRead(
  c: Context<AppContext>,
  params: { uri: string }
): Promise<Record<string, unknown>> {
  const mcpContext = c.get('mcpContext');
  const db = c.get('db');

  if (!mcpContext) {
    throw new Error('MCP context not available');
  }

  const { uri } = params;

  // Try resource handlers
  // Sequential: the first handler that recognises the URI wins.
  const content = await firstResultSequential(resourceHandlers, async (handler) => {
    return (await handler.readResource(mcpContext, db, uri)) || undefined;
  });
  if (content) {
    return toCacheableResult({ contents: [content] });
  }

  throw new McpRpcError(JSON_RPC_ERRORS.RESOURCE_NOT_FOUND, `Resource not found: ${uri}`);
}

/**
 * Handle tools/list request
 */
function handleToolsList(c: Context<AppContext>): Promise<Record<string, unknown>> {
  const mcpContext = c.get('mcpContext');

  if (!mcpContext) {
    return Promise.reject(new Error('MCP context not available'));
  }

  // Return tools that the user has permission to use
  const tools: McpTool[] = [];

  for (const handler of toolRegistry.values()) {
    // Check if user has any of the required permissions
    const hasToolPermission = handler.requiredPermissions.some((p) => hasPermission(mcpContext, p));

    if (hasToolPermission || handler.requiredPermissions.length === 0) {
      tools.push(handler.tool);
    }
  }

  return Promise.resolve(toCacheableResult({ tools }));
}

/**
 * Tool result for a failed document read. States that the read failed (as
 * opposed to the data being empty) and whether retrying can help.
 */
function documentReadErrorResult(err: YjsDocumentReadError): McpToolResult {
  const status = err.status;
  const denied = status === 401 || status === 403;
  const reason = status === undefined ? 'storage request failed' : `storage responded ${status}`;
  const advice = denied
    ? 'Access to the project storage was denied; retrying will not help.'
    : 'This is a read failure, not an empty result; retry the call.';
  return {
    content: [{ type: 'text', text: `Error: could not read project data (${reason}). ${advice}` }],
    isError: true,
  };
}

/** Tool result for a call that was not run because of its arguments. */
function argumentErrorResult(err: ToolArgumentError): McpToolResult {
  return {
    content: [{ type: 'text', text: `Error: nothing was done. ${err.message}` }],
    isError: true,
  };
}

/**
 * Handle tools/call request
 */
async function handleToolsCall(
  c: Context<AppContext>,
  params: { name: string; arguments?: unknown }
): Promise<unknown> {
  const mcpContext = c.get('mcpContext');
  const db = c.get('db');

  if (!mcpContext) {
    throw new Error('MCP context not available');
  }

  const { name, arguments: args } = params;

  const handler = toolRegistry.get(name);
  if (!handler) {
    throw new McpRpcError(JSON_RPC_ERRORS.METHOD_NOT_FOUND, `Unknown tool: ${name}`);
  }

  // Check permissions
  const hasToolPermission = handler.requiredPermissions.some((p) => hasPermission(mcpContext, p));

  if (!hasToolPermission && handler.requiredPermissions.length > 0) {
    throw new McpRpcError(
      JSON_RPC_ERRORS.INVALID_REQUEST,
      `Permission denied. Required: ${handler.requiredPermissions.join(' or ')}`
    );
  }

  // Execute tool. Wrong arguments and a failed document read become a tool error
  // the caller can see and act on, never an empty payload or an opaque internal
  // error.
  let toolResult: unknown;
  try {
    toolResult = await handler.execute(mcpContext, db, readToolArguments(handler.tool, args));
  } catch (err) {
    if (err instanceof ToolArgumentError) {
      toolResult = argumentErrorResult(err);
    } else if (err instanceof YjsDocumentReadError) {
      mcpLog.error(`Tool ${name} could not read project data`, { error: err.message });
      toolResult = documentReadErrorResult(err);
    } else {
      throw err;
    }
  }
  // Wrap tool results in the required `resultType: 'complete'` envelope.
  if (toolResult && typeof toolResult === 'object') {
    return toCompleteResult(toolResult as Record<string, unknown>);
  }
  return toCompleteResult({});
}

// ============================================
// Main Handler
// ============================================

/**
 * Generate a secure session ID for legacy (pre-2026-07-28) MCP clients that
 * use the `initialize` handshake and expect an `Mcp-Session-Id` header.
 */
function generateSessionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Main MCP JSON-RPC handler for Streamable HTTP transport
 *
 * Implements MCP protocol version 2026-07-28 (stateless):
 * - No `initialize` handshake and no `Mcp-Session-Id` header
 * - Every request carries its protocol version in `_meta`
 * - `server/discover` advertises supported versions
 * - Returns 202 Accepted for notifications
 * - Unknown RPC methods return 404 with a JSON-RPC -32601 error
 */
export async function handleMcpRequest(c: Context<AppContext>): Promise<Response> {
  let requestId: string | number | undefined = undefined;
  const startTime = Date.now();

  mcpLog.info('[HANDLER] Request received');

  try {
    mcpLog.info('[HANDLER] Parsing body...');

    // Parse request body
    const body = await c.req.json().catch(() => null);

    mcpLog.info(`[HANDLER] Body parsed, method: ${(body as Record<string, unknown>)?.method}`);

    const request = parseJsonRpcRequest(body);

    if (!request) {
      return c.json(
        createErrorResponse(0, JSON_RPC_ERRORS.PARSE_ERROR, 'Invalid JSON-RPC request')
      );
    }

    requestId = request.id;
    const { method, params } = request;
    const paramRecord = (params ?? {}) as Record<string, unknown>;

    mcpLog.info(`[START] ${method} (id: ${requestId})`);

    // Check if this is a notification (no id = no response expected)
    const isNotification = requestId === undefined;

    // The 2026-07-28 Streamable HTTP transport returns 202 Accepted with no
    // body for any notification POST (the core protocol defines no
    // client-sent notifications over this transport).
    if (isNotification) {
      mcpLog.info(`[END] notification ${method} (accepted)`);
      return new Response(null, { status: 202 });
    }

    // Dual-era detection: modern clients carry their protocol version in
    // `_meta`; legacy clients (e.g. MCP Inspector 0.22.0, which predates the
    // stateless revision) use the `initialize` handshake. The spec endorses
    // serving both concurrently.
    const requestMeta = getRequestMeta(paramRecord);
    const isModernRequest = requestMeta?.[META_KEYS.protocolVersion] !== undefined;

    if (!isModernRequest) {
      const legacyResponse = handleLegacyRequest(
        c,
        requestId as string | number,
        method,
        paramRecord
      );
      if (legacyResponse) {
        return legacyResponse;
      }
      mcpLog.info(`[START] legacy ${method} (id: ${requestId})`);
    } else {
      // Validate the per-request `_meta` protocol fields carried in `_meta`.
      validateRequestMeta(paramRecord, c.req.header('MCP-Protocol-Version'));
    }

    // Route to appropriate handler
    const routed = await dispatchMethod(c, method, paramRecord);

    const elapsed = Date.now() - startTime;
    mcpLog.info(`[END] ${method} (${elapsed}ms)`);

    // Build response with appropriate headers. No Mcp-Session-Id is minted:
    // the protocol is stateless.
    const responseBody = createSuccessResponse(requestId ?? 0, routed);

    return c.json(responseBody);
  } catch (err) {
    const elapsed = Date.now() - startTime;
    mcpLog.error('MCP', `[ERROR] (${elapsed}ms)`, { error: err });

    return handleHandlerError(c, requestId, err);
  }
}

/**
 * Convert an error thrown while handling a request into a JSON-RPC response.
 * Unknown methods answer 404; MCP RPC errors keep their code (with a 400
 * status for meta-validation failures); anything else is sanitized to a
 * generic internal error.
 */
function handleHandlerError(
  c: Context<AppContext>,
  requestId: string | number | undefined,
  err: unknown
): Response {
  // Unknown RPC methods are answered with HTTP 404 + a JSON-RPC -32601 error.
  if (err instanceof McpMethodNotFoundError) {
    return c.json(
      createErrorResponse(
        requestId ?? 0,
        JSON_RPC_ERRORS.METHOD_NOT_FOUND,
        `Unknown method: ${err.method}`
      ),
      404
    );
  }

  // Handle canonical MCP RPC errors (thrown by handlers)
  if (err instanceof McpRpcError) {
    // A request missing a required `_meta` field is malformed; per the spec
    // this is HTTP 400 (Invalid Params). Detect it via the data discriminator
    // rather than string-matching the message.
    const missingRequiredField =
      err.code === JSON_RPC_ERRORS.INVALID_PARAMS &&
      (err.data as Record<string, unknown> | undefined)?.requiredField !== undefined;
    const isMetaValidationFailure =
      err.code === JSON_RPC_ERRORS.UNSUPPORTED_PROTOCOL_VERSION ||
      err.code === JSON_RPC_ERRORS.HEADER_MISMATCH ||
      err.code === JSON_RPC_ERRORS.MISSING_REQUIRED_CLIENT_CAPABILITY ||
      missingRequiredField;
    return c.json(
      createErrorResponse(requestId ?? 0, err.code, err.message, err.data),
      isMetaValidationFailure ? 400 : undefined
    );
  }

  // Handle unexpected errors — sanitize message to avoid leaking internals
  return c.json(
    createErrorResponse(
      requestId ?? 0,
      JSON_RPC_ERRORS.INTERNAL_ERROR,
      err instanceof Error ? err.message : 'Internal server error'
    )
  );
}

/**
 * Answer a legacy (pre-2026-07-28) request, or return `null` when the request
 * should continue through the normal dispatch path.
 */
function handleLegacyRequest(
  c: Context<AppContext>,
  requestId: string | number,
  method: string,
  paramRecord: Record<string, unknown>
): Response | null {
  // `initialize` is answered with the classic initialize result (and an
  // Mcp-Session-Id header).
  if (method === 'initialize' || method === 'notifications/initialized') {
    const initializeParams = paramRecord as unknown as McpInitializeParams;
    const sessionId = generateSessionId();
    return c.json(
      {
        jsonrpc: '2.0',
        id: requestId,
        result: {
          protocolVersion: initializeParams.protocolVersion || PROTOCOL_VERSION,
          capabilities: SERVER_CAPABILITIES,
          serverInfo: { name: 'inkweld-mcp', version: '1.0.0' },
        },
      },
      200,
      { 'Mcp-Session-Id': sessionId }
    );
  }
  // Legacy ping is answered leniently.
  if (method === 'ping') {
    return c.json({ jsonrpc: '2.0', id: requestId, result: {} });
  }
  return null;
}

/**
 * Route a request to its method handler and return the JSON-RPC result.
 * Unknown methods throw `McpMethodNotFoundError`, which the caller converts
 * into an HTTP 404 response with a `-32601` error.
 */
async function dispatchMethod(
  c: Context<AppContext>,
  method: string,
  paramRecord: Record<string, unknown>
): Promise<unknown> {
  switch (method) {
    case 'server/discover':
      return handleDiscover();

    case 'resources/list':
      return await handleResourcesList(c);

    case 'resources/read':
      return await handleResourcesRead(c, paramRecord as { uri: string });

    case 'resources/templates/list':
      // Future work: implement resource templates
      return toCacheableResult({ resourceTemplates: [] });

    case 'prompts/list':
      // No prompt templates are defined by this server yet.
      return toCacheableResult({ prompts: [] });

    case 'prompts/get':
      // No prompt templates are defined by this server yet.
      throw new McpRpcError(JSON_RPC_ERRORS.INVALID_PARAMS, 'Prompt not found');

    case 'tools/list':
      return await handleToolsList(c);

    case 'tools/call':
      return await handleToolsCall(c, paramRecord as { name: string; arguments?: unknown });

    // Removed in the stateless protocol: `initialize`, `notifications/initialized`,
    // `ping`, `notifications/roots/list_changed`, `logging/setLevel`. Unknown
    // methods return 404 with a JSON-RPC -32601 error per the spec.
    default:
      mcpLog.info(`[END] unknown method`);
      throw new McpMethodNotFoundError(method);
  }
}

/**
 * Raised for RPC methods this server does not implement. The caller answers
 * with HTTP 404 and a JSON-RPC `-32601` (Method not found) error.
 */
class McpMethodNotFoundError extends Error {
  method: string;
  constructor(method: string) {
    super(`Unknown method: ${method}`);
    this.method = method;
  }
}
