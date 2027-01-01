/**
 * Shared plumbing for the MCP tools that edit a project library: the time
 * systems (`timeSystems`) and random generators (`generators`) arrays of the
 * project elements doc (`username:slug:elements/`). Those are the arrays the
 * app's `TimeSystemLibraryService` and `GeneratorLibraryService` read; the
 * data model, validation and roll engine come from `@inkweld/project-library`,
 * so the tools check a calendar or generator exactly as the app does.
 *
 * These tools change one row, so an agent's edit doesn't undo a collaborator's
 * change to another one. A row that was edited apart (on a Worker's copy, on
 * another device) is stored twice until the next write: readers join the
 * copies, and every write stores one row again (see `rows.ts` in
 * `@inkweld/project-library`).
 */

import { joinRows, writeRow, writeRows } from '@inkweld/project-library';
import type * as Y from 'yjs';
import type { McpContext, McpToolResult } from '../mcp.types';
import { ToolArgumentError } from '../tool-arguments';
import { logger } from '../../services/logger.service';
import { openEditableDocument } from '../../services/yjs-document-access';
import { deleteWhere } from './tag-store';

const mcpLibraryLog = logger.child('MCP-Library');

/** The library arrays these tools edit. */
export type LibraryArray = 'timeSystems' | 'generators';

/** Thrown inside a document edit to abort it with a tool error, before anything is written. */
export class LibraryToolError extends Error {}

/** A library row: an object with a string id. Other properties are kept as they are. */
export interface LibraryRow {
  id: string;
  name?: unknown;
  [prop: string]: unknown;
}

function isRow(value: unknown): value is LibraryRow {
  return !!value && typeof value === 'object' && typeof (value as LibraryRow).id === 'string';
}

/** The rows of `arrayName`, one per id. */
export function readRows(doc: Y.Doc, arrayName: LibraryArray): LibraryRow[] {
  return joinRows(doc.getArray<unknown>(arrayName).toArray().filter(isRow));
}

/** Store the copies that `readRows` joins as one row. Returns how many rows fewer there are. */
export function compactRows(doc: Y.Doc, arrayName: LibraryArray): number {
  const array = doc.getArray<unknown>(arrayName);
  const before = array.length;
  writeRows(array, joinRows(array.toArray()));
  return before - array.length;
}

/** Store `row` in the place of the one with its id. */
export function replaceRow(doc: Y.Doc, arrayName: LibraryArray, row: { id: string }): void {
  if (!readRows(doc, arrayName).some((r) => r.id === row.id)) {
    throw new LibraryToolError(`no row "${row.id}" to replace`);
  }
  writeRow(doc.getArray<unknown>(arrayName), row);
}

/** Delete every row with `id`. Returns how many were removed. */
export function deleteRow(doc: Y.Doc, arrayName: LibraryArray, id: string): number {
  return deleteWhere(doc.getArray<unknown>(arrayName), (r) => isRow(r) && r.id === id);
}

function rowName(row: { name?: unknown }): string {
  return typeof row.name === 'string' ? row.name : '';
}

/**
 * Find the row a reference names: its id, or else its name ignoring case.
 * Throws `LibraryToolError` listing what exists when nothing (or more than one
 * row by that name) matches. `kind` is e.g. "time system"; `listTool` the tool
 * that lists them.
 */
export function resolveRow<T extends { id: string; name?: unknown }>(
  rows: T[],
  ref: string,
  kind: string,
  listTool: string
): T {
  const trimmed = ref.trim();
  const byId = rows.find((r) => r.id === trimmed);
  if (byId) return byId;
  const lower = trimmed.toLowerCase();
  const byName = rows.filter((r) => rowName(r).trim().toLowerCase() === lower);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    const ids = byName.map((r) => r.id).join(', ');
    throw new LibraryToolError(
      `more than one ${kind} is named "${ref}" (ids ${ids}): pass the id instead`
    );
  }
  throw new LibraryToolError(noSuchRow(rows, ref, kind, listTool));
}

/**
 * The ids of all rows that a search's filter names, by id or name in any case.
 * A name that several rows have finds them all: the results show what is what.
 * A reference to nothing throws a `ToolArgumentError` with the list of what
 * exists, because "0 results" would tell the agent that there is no such thing.
 */
export function resolveFilter(
  rows: Array<{ id: string; name?: unknown }>,
  refs: string[],
  kind: string,
  listTool: string
): Set<string> {
  const ids = refs.flatMap((ref) => {
    const lower = ref.trim().toLowerCase();
    const named = rows.filter((r) =>
      [r.id, rowName(r)].some((name) => name.trim().toLowerCase() === lower)
    );
    if (named.length === 0) {
      throw new ToolArgumentError(`There is ${noSuchRow(rows, ref, kind, listTool)}`);
    }
    return named.map((r) => r.id);
  });
  return new Set(ids);
}

/** What is wrong with a reference to nothing, with the list of what exists. */
function noSuchRow(
  rows: Array<{ id: string; name?: unknown }>,
  ref: string,
  kind: string,
  listTool: string
): string {
  const listed = rows.map((r) => `"${rowName(r)}" (${r.id})`).join(', ');
  const available =
    rows.length === 0 ? `This project has no ${kind}s yet.` : `Available: ${listed}.`;
  return `no ${kind} "${ref}" in this project. ${available} See ${listTool}.`;
}

/**
 * Run `edit` on the project elements doc in one transaction and persist it.
 * `edit` must throw `LibraryToolError` before writing anything when the
 * request is invalid. Read-only tools pass `commit: false`. A write also makes
 * one row of the copies that a merge left in `arrayName`.
 */
export async function withLibraryDoc<T>(
  ctx: McpContext,
  project: { username: string; slug: string },
  arrayName: LibraryArray,
  edit: (doc: Y.Doc) => T,
  options: { commit?: boolean } = {}
): Promise<T> {
  const editable = await openEditableDocument(`${project.username}:${project.slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const write = options.commit !== false;
  const result = editable.doc.transact(() => {
    const value = edit(editable.doc);
    if (write) compactRows(editable.doc, arrayName);
    return value;
  });
  if (write) await editable.commit();
  return result;
}

export function textResult(text: string, structured: Record<string, unknown>): McpToolResult {
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

/**
 * An answer with all of its data in both halves. Some clients pass on only the
 * text to the agent, others only the structured part.
 */
export function jsonResult(payload: Record<string, unknown>): McpToolResult {
  return textResult(JSON.stringify(payload, null, 2), payload);
}

function errorResult(message: string): McpToolResult {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

/** Run a library tool body, turning `LibraryToolError`s into tool errors. */
export async function runLibraryTool(
  name: string,
  projectKey: string,
  body: () => Promise<McpToolResult>
): Promise<McpToolResult> {
  try {
    return await body();
  } catch (err) {
    if (err instanceof LibraryToolError) return errorResult(err.message);
    mcpLibraryLog.error(`${name} failed for ${projectKey}`, { error: err });
    return errorResult(
      `${name} failed for "${projectKey}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ============================================
// Argument helpers
// ============================================

export function requiredString(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw new LibraryToolError(`${name} is required`);
  }
  return value.trim();
}

export function optionalString(args: Record<string, unknown>, name: string): string | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new LibraryToolError(`${name} must be a string`);
  return value.trim();
}

export function optionalBoolean(args: Record<string, unknown>, name: string): boolean | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new LibraryToolError(`${name} must be true or false`);
  return value;
}

/** An optional integer in `[min, max]`. */
export function optionalInteger(
  args: Record<string, unknown>,
  name: string,
  min: number,
  max: number
): number | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new LibraryToolError(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function optionalStringArray(
  args: Record<string, unknown>,
  name: string
): string[] | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    throw new LibraryToolError(`${name} must be an array of strings`);
  }
  return value as string[];
}

/** Throw when a string is longer than `max` characters. */
export function assertMaxLength(value: string, name: string, max: number): void {
  if (value.length > max) {
    throw new LibraryToolError(`${name} is too long (at most ${max} characters)`);
  }
}

/** The project's element names, for excluding names already in use. */
export function readElementNames(doc: Y.Doc): string[] {
  return doc
    .getArray<unknown>('elements')
    .toArray()
    .flatMap((value) => {
      const name = (value as { name?: unknown } | null)?.name;
      return typeof name === 'string' && name.trim() ? [name] : [];
    });
}

export const projectProperty = {
  type: 'string',
  description:
    'Project identifier in "username/slug" format. Use list_projects to discover projects.',
} as const;
