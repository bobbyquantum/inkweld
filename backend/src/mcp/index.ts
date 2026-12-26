/**
 * MCP (Model Context Protocol) Module
 *
 * Exports all MCP functionality for use in routes.
 */

// Core exports
export * from './mcp.types';
export * from './mcp.auth';
export { handleMcpRequest, registerResourceHandler, registerTool } from './mcp.handler';

// Register resources (side effects - they self-register)
// Only projects are listed as resources - tools handle the rest
import './resources/projects.resource';

// Register tools (side effects - they self-register)
import './tools/project.tools';
import './tools/search.tools';
import './tools/mutation.tools';
import './tools/document-section.tools';
import './tools/comment.tools';
import './tools/schema.tools';
import './tools/tag.tools';
import './tools/time-system.tools';
import './tools/generator.tools';
import './tools/image.tools';
import './tools/canvas.tools';
import './tools/canvas-render.tools';
import './tools/visual-novel.tools';
import './tools/media-upload.tools';
