import { sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

/**
 * Whether a column holds `text`, in capitals or not (of the letters A to Z, as
 * everywhere in SQLite).
 *
 * LIKE isn't up to it: D1 refuses a pattern of more than 50 bytes, and a "%" or
 * "_" that somebody has typed would stand for other characters.
 */
export function containsText(column: AnySQLiteColumn, text: string): SQL {
  return sql`instr(lower(${column}), lower(${text})) > 0`;
}
