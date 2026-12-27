/**
 * Attributes that hold a number or a boolean.
 *
 * XML stores every attribute as text. Read back as it is, `order="3"` gives
 * the string `'3'`, which prosemirror-model (1.25.12 and later) refuses when
 * the attribute must be a number; y-prosemirror then deletes the whole node
 * from the document. `resolved="false"` gives `'false'`, which counts as true.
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

/** Text that is itself JSON. The XML parser decodes what looks like JSON. */
const text: Convert = (value) =>
  value !== null && typeof value === 'object' ? JSON.stringify(value) : value;

/** Column widths: a list of numbers. Undefined, so the default applies, for others. */
const widths: Convert = (value) =>
  value === null ||
  (Array.isArray(value) && value.every((item) => typeof item === 'number'))
    ? value
    : undefined;

const TABLE_CELL = { colspan: number, rowspan: number, colwidth: widths };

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
      authorName: text,
      preview: text,
      messages: text,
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
  converters: Readonly<Record<string, Convert>> | undefined,
  attrs: T,
): T | Record<string, unknown> {
  if (!converters || !attrs) return attrs;
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(attrs)) {
    const converted = Object.hasOwn(converters, name)
      ? converters[name](value)
      : value;
    if (converted !== undefined) result[name] = converted;
  }
  return result;
}

/** A node's attributes, with the numbers among them as numbers. */
export function typedNodeAttrs<T extends Attrs | null | undefined>(
  nodeName: string,
  attrs: T,
) {
  return convert(
    Object.hasOwn(NODE_ATTRS, nodeName) ? NODE_ATTRS[nodeName] : undefined,
    attrs,
  );
}

/** A mark's attributes, with the numbers and booleans among them as such. */
export function typedMarkAttrs<T extends Attrs | null | undefined>(
  markName: string,
  attrs: T,
) {
  const name = schemaMarkName(markName);
  return convert(
    Object.hasOwn(MARK_ATTRS, name) ? MARK_ATTRS[name] : undefined,
    attrs,
  );
}
