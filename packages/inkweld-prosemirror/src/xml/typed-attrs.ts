/**
 * Attributes that hold a number, a boolean or a list. All others hold text.
 *
 * XML stores every attribute as text. Read back as it is, `order="3"` gives
 * the string `'3'`, which prosemirror-model (1.25.12 and later) refuses when
 * the attribute must be a number; y-prosemirror then deletes the whole node
 * from the document. `resolved="false"` gives `'false'`, which counts as true.
 *
 * What a text looks like says nothing about its type: a mention can read "[1]",
 * and the editor can't draw a chapter in which that has become a list.
 */

type Attrs = Readonly<Record<string, unknown>>;
type Convert = (value: unknown) => unknown;

/** The number a text holds. Undefined, so the default applies, for others. */
const number: Convert = (value) => {
  if (value !== null && typeof value === 'object') return undefined;
  if (typeof value !== 'string') return value;
  const parsed = value.trim() === '' ? Number.NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const boolean: Convert = (value) =>
  typeof value === 'string' ? value === 'true' : value;

/** Text. Earlier versions stored a list for one like "[1]" after a restore. */
const text: Convert = (value) =>
  value !== null && typeof value === 'object' ? JSON.stringify(value) : value;

function parsedJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Column widths: a list of numbers. Undefined, so the default applies, for others. */
const widths: Convert = (value) => {
  const list = typeof value === 'string' ? parsedJson(value) : value;
  return list === null ||
    (Array.isArray(list) && list.every((item) => typeof item === 'number'))
    ? list
    : undefined;
};

/** The most columns and rows that a cell takes, as in browsers. */
const MAX_COLUMNS = 1000;
const MAX_ROWS = 65_534;

/**
 * How many columns or rows a cell takes. Earlier versions stored no number for
 * a cell of a web page that spans "100%", and the table grew at every opening.
 */
const span =
  (most: number): Convert =>
  (value) => {
    const parsed = number(value);
    return typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0
      ? Math.min(parsed, most)
      : undefined;
  };

const TABLE_CELL = {
  colspan: span(MAX_COLUMNS),
  rowspan: span(MAX_ROWS),
  colwidth: widths,
};

const NODE_ATTRS: Readonly<Record<string, Readonly<Record<string, Convert>>>> =
  {
    paragraph: { indent: number },
    blockquote: { indent: number },
    heading: { level: number, indent: number },
    ordered_list: { order: number },
    table_cell: TABLE_CELL,
    table_header: TABLE_CELL,
  };

const MARK_ATTRS: Readonly<Record<string, Readonly<Record<string, Convert>>>> =
  {
    comment: {
      messageCount: number,
      createdAt: number,
      resolved: boolean,
      localOnly: boolean,
    },
  };

/**
 * What y-prosemirror adds to the name of a mark that can overlap itself, as
 * comments can: `comment--Ab12Cd34`.
 */
const MARK_NAME_HASH = /--[a-zA-Z0-9+/=]{8}$/;

/** The schema's name of a mark that y-prosemirror stored. */
export function schemaMarkName(storedName: string): string {
  return storedName.replace(MARK_NAME_HASH, '');
}

function convert<T extends Attrs | null | undefined>(
  converters: Readonly<Record<string, Convert>>,
  attrs: T,
): T | Record<string, unknown> {
  if (!attrs) return attrs;
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(attrs)) {
    const converter = Object.hasOwn(converters, name) ? converters[name] : text;
    const converted = converter(value);
    if (converted !== undefined) result[name] = converted;
  }
  return result;
}

/** A node's attributes, each in the type that the schema gives it. */
export function typedNodeAttrs<T extends Attrs | null | undefined>(
  nodeName: string,
  attrs: T,
) {
  return convert(
    Object.hasOwn(NODE_ATTRS, nodeName) ? NODE_ATTRS[nodeName] : {},
    attrs,
  );
}

/** A mark's attributes, each in the type that the schema gives it. */
export function typedMarkAttrs<T extends Attrs | null | undefined>(
  markName: string,
  attrs: T,
) {
  const name = schemaMarkName(markName);
  return convert(Object.hasOwn(MARK_ATTRS, name) ? MARK_ATTRS[name] : {}, attrs);
}
