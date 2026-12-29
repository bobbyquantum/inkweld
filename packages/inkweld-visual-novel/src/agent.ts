/**
 * How visual novels present themselves to an agent. The server MCP tools and
 * the browser's WebMCP tools share all of this and only differ in how they
 * read and store the project.
 */
import { isHexColor } from './color';
import { type ChapterSource, compileNovel, type StoryIssue } from './compile';
import {
  CAST_SIDES,
  coerceValue,
  type NovelCastEntry,
  type NovelConfig,
  type NovelExpression,
  type NovelVariable,
  normalizeNovelConfig,
  speakerKeyOf,
  VARIABLE_TYPES,
  type VariableType,
} from './config';
import { isVariableName, toVariableName } from './expression';
import { buildStoryGraph, checkNovel, type StoryLink } from './graph';
import {
  isPercentage,
  LOOK_COLORS,
  LOOK_OPTIONS,
  NOVEL_THEME_DESIGNS,
  NOVEL_THEMES,
  type NovelLook,
} from './look';

export const GET_VISUAL_NOVEL_DESCRIPTION = `Read a visual novel: its settings, its chapters and passages, how they lead to each other, its endings, and the problems found in it.

A visual novel (type VISUAL_NOVEL) holds no text. Its chapters are ordinary conversation documents; read their words with get_document_content. In links, a section is "<chapterId>" for the opening of a chapter, "<chapterId>#<passageId>" for a passage, and "@end" for an ending. An issue with severity "error" means the story will not play as written; its block is the index of the block at fault in the chapter's document, counted from 0. speakers lists the keys that cast and protagonist use.`;

export const UPDATE_VISUAL_NOVEL_DESCRIPTION = `Change the settings of a visual novel: title, chapters, variables, cast, protagonist and look. Only what you send changes, and nothing is written unless the whole request is valid. Returns the new settings and the problems found in the story.

To make one: create it with create_element (type VISUAL_NOVEL), write each chapter as a document with update_document_content (prosemirror_xml, which describes the choice, passage and story_step blocks), then set chapters here. Chapters play in the order given, and the reader starts at the first. Every variable that a condition, an effect or a {name} in the text uses must be listed in variables.

Potentially destructive depending on use: chapters replaces the whole list, and removeVariables and removeCast drop entries. The chapter documents themselves are never changed.`;

/** JSON Schema properties of `update_visual_novel`, besides the element id. */
export const UPDATE_VISUAL_NOVEL_PROPERTIES = {
  title: {
    type: 'string',
    description: "Shown to readers. Empty uses the element's name.",
  },
  subtitle: { type: 'string' },
  author: { type: 'string' },
  chapters: {
    type: 'array',
    items: { type: 'string' },
    description:
      'The complete list of chapters in reading order: ids of ITEM elements, normally conversation documents.',
  },
  variables: {
    type: 'array',
    description:
      'Variables to add, or to change by name. An existing one keeps the fields you leave out; variables you do not mention stay.',
    items: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Letters, digits and underscores, not starting with a digit.',
        },
        type: {
          type: 'string',
          enum: [...VARIABLE_TYPES],
          description:
            'flag is true or false. For a new variable, defaults to the type of initial.',
        },
        initial: {
          type: ['number', 'boolean', 'string'],
          description: 'Value at the start. Defaults to 0, false or empty.',
        },
        label: { type: 'string', description: 'What readers see it called.' },
        shown: {
          type: 'boolean',
          description: 'Show it to readers, and tell them when it changes.',
        },
        ask: {
          type: 'boolean',
          description: 'Text only: ask the reader for it before the story starts.',
        },
      },
      required: ['name'],
    },
  },
  removeVariables: {
    type: 'array',
    items: { type: 'string' },
    description: 'Names of variables to remove.',
  },
  cast: {
    type: 'array',
    description:
      'How speakers appear: entries to add, or to change by key. Speakers without an entry get defaults.',
    items: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description:
            '"id:<element id>" for a speaker linked to a worldbuilding element (speakerId), else "name:<speaker name>".',
        },
        color: {
          type: 'string',
          description: 'Name colour as #rrggbb; empty picks one.',
        },
        side: { type: 'string', enum: [...CAST_SIDES] },
        portrait: {
          type: 'string',
          description:
            "Image reference such as media://juno.png; empty uses the element's own image.",
        },
        expressions: {
          type: 'array',
          description:
            'Complete list of portraits shown when the parenthetical of a line mentions the name.',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, image: { type: 'string' } },
            required: ['name', 'image'],
          },
        },
      },
      required: ['key'],
    },
  },
  removeCast: {
    type: 'array',
    items: { type: 'string' },
    description: 'Keys of cast entries to remove.',
  },
  protagonist: {
    type: 'string',
    description: "Key of the speaker who says the reader's choices; empty for nobody.",
  },
  look: {
    type: 'object',
    description:
      'How the player looks: a theme, and what is to differ from it. Fields you leave out keep their value, also when the theme changes. An empty string (null for boxOpacity) goes back to what the theme has. Colours are #rrggbb.',
    properties: {
      theme: {
        type: 'string',
        enum: [...NOVEL_THEMES],
        description: NOVEL_THEMES.map(
          (theme) => `${theme}: ${NOVEL_THEME_DESIGNS[theme].description}`,
        ).join('. '),
      },
      layout: {
        type: 'string',
        enum: ['', ...LOOK_OPTIONS.layout],
        description: 'stage shows one line at a time; scroll keeps them all on the page.',
      },
      textFont: { type: 'string', enum: ['', ...LOOK_OPTIONS.textFont] },
      titleFont: { type: 'string', enum: ['', ...LOOK_OPTIONS.titleFont] },
      accent: { type: 'string', description: 'Buttons and what else stands out.' },
      second: { type: 'string', description: 'Goes with the accent, e.g. behind a name.' },
      boxColor: { type: 'string', description: 'Behind the words.' },
      textColor: { type: 'string', description: 'The words in the box.' },
      boxOpacity: {
        type: ['number', 'null'],
        minimum: 0,
        maximum: 100,
        description: 'How much of the picture behind it the box covers, in percent.',
      },
      boxPosition: {
        type: 'string',
        enum: ['', ...LOOK_OPTIONS.boxPosition],
        description: 'Where the box stands; side is beside the figures.',
      },
      pageColor: { type: 'string', description: 'Behind everything, where there is no picture.' },
      choices: {
        type: 'string',
        enum: ['', ...LOOK_OPTIONS.choices],
        description: 'In the box as a list or a row, or over the picture.',
      },
      words: {
        type: 'string',
        enum: ['', ...LOOK_OPTIONS.words],
        description: 'Whether a line appears letter by letter or at once.',
      },
      effects: {
        type: 'boolean',
        description: 'false turns off the patterns and movement that some themes have.',
      },
    },
  },
};

/** The branching blocks, for the help text on writing document XML. */
export const STORY_XML_HELP = `A conversation used as a chapter of a visual novel can also hold these blocks between its lines, always at the top level:
  <choice target="foundry" when="charm >= 3" effects="trust += 1">How do I find it?</choice> is an option for the reader; neighbouring choices form one menu. All attributes are optional: once="true" removes it after it is picked, locked="hide" hides it while when is false (it is greyed out otherwise).
  <passage id="foundry">Ask about the foundry</passage> starts a named section, up to the next passage. The story only gets there through a choice or jump, never from above; ids are unique in the document. A section that runs out goes back to the choices that led to it, also from another chapter.
  <story_step kind="…"/> is an instruction: jump (target, optional when, and label to name an ending), set (effects), if (when), elseif (when), else, endif, background (src, an image).
  target is a passage id in the same document, "chapter:<element id>" or "chapter:<element id>#<passage id>", "@choices" (back to the choices), "@next" (next chapter) or "@end"; without one a choice continues below its menu.
  when is a condition such as charm >= 3 and not met_juno, with == != >= <= > <, and, or, not, + - * /, seen("passage id") and random(1, 6). seen() looks in its own chapter first; write seen("<element id>#<passage id>") when several others have a passage of that name. effects are changes such as trust += 1; nickname = "Ace"; met_juno. Variables are defined with update_visual_novel, and {nickname} in text shows a value. Inside an attribute write &lt; for < and &quot; for ".
  Example: <speech speakerName="Juno"><dialogue>Well?</dialogue></speech><choice target="foundry">Where is the foundry?</choice><choice target="@end">Goodbye.</choice><passage id="foundry">The foundry</passage><speech speakerName="Juno"><dialogue>Down by the river.</dialogue></speech><story_step kind="set" effects="knows_foundry = true"/><story_step kind="jump" target="@choices"/>`;

/** The parts of a project element these tools look at. */
export interface AgentElement {
  id: string;
  name: string;
  type: string;
}

export interface DescribeNovelInput {
  elementId: string;
  elementName: string;
  config: NovelConfig;
  /** One per entry of `config.chapters`, in order. */
  chapters: ChapterSource[];
  elements: readonly AgentElement[];
}

const ISSUE_TEXT: Record<StoryIssue['code'], string> = {
  noChapters: 'the novel has no chapters',
  missingChapter: 'the chapter does not exist in the project or is not a document',
  emptyChapter: 'the chapter has nothing in it',
  badExpression: 'the condition or change cannot be read',
  unknownVariable: 'the variable is not defined',
  unknownPassageInCondition: 'seen() names a passage or chapter that does not exist',
  ambiguousPassageInCondition:
    'seen() names a passage that several other chapters have, so it counts them all; write seen("<element id>#<passage id>")',
  brokenLink: 'the target does not exist',
  duplicatePassage: 'another passage in the chapter has the same id',
  passageWithoutId: 'the passage has no id, so nothing can lead to it',
  emptyChoice: 'the choice has no text and is left out',
  unclosedIf: 'the if has no endif, so it ends with its section',
  strayStep: 'the step has no if before it',
  unknownStep: 'a story_step has a kind that does not exist, so it does nothing',
  unfinishedStep: 'the step has no condition, change or target yet, so it does nothing',
  unreachablePassage: 'no choice or jump leads to the passage',
  unreachableChapter: 'nothing leads to the chapter',
};

export type DescribedIssue = StoryIssue & { message: string };

export interface NovelView extends Record<string, unknown> {
  elementId: string;
  elementName: string;
  title: string;
  config: NovelConfig;
  chapters: {
    id: string;
    name: string;
    words: number;
    choices: number;
    reachable: boolean;
    missing?: true;
    passages: {
      id: string;
      title: string;
      words: number;
      choices: number;
      reachable: boolean;
    }[];
  }[];
  links: StoryLink[];
  endings: string[];
  speakers: { key: string; name: string }[];
  issues: DescribedIssue[];
}

/** What `get_visual_novel` returns. */
export function describeNovel(input: DescribeNovelInput): NovelView {
  const { elementId, elementName, config, chapters, elements } = input;
  const names = new Map(elements.map((element) => [element.id, element.name]));
  const compiled = compileNovel({
    id: elementId,
    name: elementName,
    config,
    chapters,
    speakerName: (id) => names.get(id),
  });
  const { story } = compiled;
  const graph = buildStoryGraph(story);
  return {
    elementId,
    elementName,
    title: story.title,
    config,
    chapters: chapters.map(({ id, title, content }) => {
      const nodes = graph.nodes.filter((node) => node.chapterId === id);
      return {
        id,
        name: title,
        words: nodes.reduce((sum, node) => sum + node.words, 0),
        choices: nodes.reduce((sum, node) => sum + node.choices, 0),
        reachable: nodes.some((node) => node.reachable),
        ...(content ? {} : { missing: true as const }),
        passages: nodes.flatMap((node) =>
          node.passageId
            ? [
                {
                  id: node.passageId,
                  title: node.title,
                  words: node.words,
                  choices: node.choices,
                  reachable: node.reachable,
                },
              ]
            : [],
        ),
      };
    }),
    links: graph.links,
    endings: graph.endings,
    speakers: Object.entries(story.cast).map(([key, { name }]) => ({
      key,
      name,
    })),
    issues: checkNovel(compiled, graph).map((issue) => ({
      ...issue,
      message: [ISSUE_TEXT[issue.code], issue.detail].filter(Boolean).join(': '),
    })),
  };
}

/** What `update_visual_novel` returns. */
export function describeNovelUpdate(view: NovelView, changed: string[]): Record<string, unknown> {
  const { elementId, elementName, config, issues } = view;
  return { elementId, elementName, changed, config, issues };
}

/** Thrown while reading arguments; {@link planNovelUpdate} returns its message. */
class InvalidArgument extends Error {}

type Fields = Record<string, unknown>;

function readObject(value: unknown, where: string, known: readonly string[]): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidArgument(`${where} must be an object`);
  }
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw new InvalidArgument(
      `${where} has no field "${unknown[0]}". Its fields are ${known.join(', ')}.`,
    );
  }
  return value as Fields;
}

function readList(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new InvalidArgument(`${where} must be a list`);
  return value;
}

function readString(value: unknown, where: string): string {
  if (typeof value !== 'string') throw new InvalidArgument(`${where} must be a string`);
  return value;
}

function readBoolean(value: unknown, where: string): boolean {
  if (typeof value !== 'boolean') throw new InvalidArgument(`${where} must be true or false`);
  return value;
}

function readOption<T extends string>(value: unknown, where: string, options: readonly T[]): T {
  if (!options.includes(value as T)) {
    throw new InvalidArgument(`${where} must be one of ${options.join(', ')}`);
  }
  return value as T;
}

/** `value` read by `read`, or `current` when the argument was left out. */
function orCurrent<T>(value: unknown, current: T, read: (value: unknown) => T): T {
  return value === undefined ? current : read(value);
}

function readChapters(value: unknown, elements: readonly AgentElement[]): string[] {
  const ids = readList(value, 'chapters').map((id) => readString(id, 'every entry of chapters'));
  ids.forEach((id, index) => {
    const element = elements.find((e) => e.id === id);
    if (!element) throw new InvalidArgument(`chapter "${id}" is not an element of this project`);
    if (element.type !== 'ITEM') {
      throw new InvalidArgument(
        `chapter "${id}" ("${element.name}") is type "${element.type}", not a document (ITEM)`,
      );
    }
    if (ids.indexOf(id) !== index) throw new InvalidArgument(`chapter "${id}" is listed twice`);
  });
  return ids;
}

const VARIABLE_FIELDS = ['name', 'type', 'initial', 'label', 'shown', 'ask'] as const;

function readVariableName(value: unknown): string {
  const name = readString(value, 'the name of a variable');
  if (isVariableName(name)) return name;
  const suggestion = toVariableName(name);
  throw new InvalidArgument(
    `"${name}" cannot be a variable name. Use letters, digits and underscores, not starting with a digit, and no word of the condition language` +
      (suggestion ? `; for example ${suggestion}.` : '.'),
  );
}

function typeOfValue(value: unknown): VariableType | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return 'number';
  if (typeof value === 'boolean') return 'flag';
  return typeof value === 'string' ? 'text' : undefined;
}

const VALUE_KIND: Record<VariableType, string> = {
  number: 'a number',
  flag: 'true or false',
  text: 'a string',
};

function readVariable(value: unknown, current: readonly NovelVariable[]): NovelVariable {
  const raw = readObject(value, 'a variable', VARIABLE_FIELDS);
  const name = readVariableName(raw['name']);
  const where = `variable "${name}"`;
  const before = current.find((variable) => variable.name === name);
  const givenType = typeOfValue(raw['initial']);
  const type = orCurrent(raw['type'], before?.type ?? givenType, (v) =>
    readOption(v, `the type of ${where}`, VARIABLE_TYPES),
  );
  if (!type) {
    throw new InvalidArgument(`${where} is new, so it needs a type or an initial value`);
  }
  if (raw['initial'] !== undefined && givenType !== type) {
    throw new InvalidArgument(`the initial value of ${where} must be ${VALUE_KIND[type]}`);
  }
  // A changed type keeps an old value only as far as it still means something.
  const initial = coerceValue(raw['initial'] ?? before?.initial ?? '', type);
  const ask = orCurrent(raw['ask'], type === 'text' && !!before?.ask, (v) =>
    readBoolean(v, `ask of ${where}`),
  );
  if (ask && type !== 'text') {
    throw new InvalidArgument(`only a text variable can ask the reader, and ${where} is a ${type}`);
  }
  return {
    name,
    type,
    initial,
    label: orCurrent(raw['label'], before?.label ?? '', (v) => readString(v, `label of ${where}`)),
    shown: orCurrent(raw['shown'], before?.shown ?? false, (v) =>
      readBoolean(v, `shown of ${where}`),
    ),
    ask,
  };
}

/** A speaker key in its stored form. */
function readSpeakerKey(value: unknown, where: string, elements: readonly AgentElement[]): string {
  const key = readString(value, where).trim();
  if (key.startsWith('id:') || elements.some((element) => element.id === key)) {
    const id = key.startsWith('id:') ? key.slice(3) : key;
    if (!elements.some((element) => element.id === id)) {
      throw new InvalidArgument(`${where}: "${id}" is not an element of this project`);
    }
    return speakerKeyOf(id, '');
  }
  const name = key.startsWith('name:') ? key.slice('name:'.length).trim() : '';
  if (!name) {
    throw new InvalidArgument(
      `${where} must be "id:<element id>" or "name:<speaker name>", not "${key}". get_visual_novel lists them under speakers.`,
    );
  }
  return speakerKeyOf('', name);
}

function readColor(value: unknown, where: string): string {
  if (!isHexColor(value)) throw new InvalidArgument(`${where} must be a colour like #1f7a8c`);
  return value;
}

function readExpressions(value: unknown, where: string): NovelExpression[] {
  return readList(value, where).map((entry) => {
    const raw = readObject(entry, `an entry of ${where}`, ['name', 'image']);
    return {
      name: readString(raw['name'], `the name in ${where}`),
      image: readString(raw['image'], `the image in ${where}`),
    };
  });
}

const CAST_FIELDS = ['key', 'color', 'side', 'portrait', 'expressions'] as const;

function readCastEntry(
  value: unknown,
  current: readonly NovelCastEntry[],
  elements: readonly AgentElement[],
): NovelCastEntry {
  const raw = readObject(value, 'a cast entry', CAST_FIELDS);
  const key = readSpeakerKey(raw['key'], 'the key of a cast entry', elements);
  const where = `cast entry "${key}"`;
  const before = current.find((entry) => entry.key === key);
  return {
    key,
    color: orCurrent(raw['color'], before?.color ?? '', (v) =>
      v === '' ? '' : readColor(v, `color of ${where}`),
    ),
    side: orCurrent(raw['side'], before?.side ?? 'auto', (v) =>
      readOption(v, `side of ${where}`, CAST_SIDES),
    ),
    portrait: orCurrent(raw['portrait'], before?.portrait ?? '', (v) =>
      readString(v, `portrait of ${where}`),
    ),
    expressions: orCurrent(raw['expressions'], before?.expressions ?? [], (v) =>
      readExpressions(v, `expressions of ${where}`),
    ),
  };
}

const LOOK_FIELDS = [
  'theme',
  ...(Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[]),
  ...LOOK_COLORS,
  'boxOpacity',
  'effects',
] as const;

function readOpacity(value: unknown): number | null {
  if (value === null || isPercentage(value)) return value;
  throw new InvalidArgument('look.boxOpacity must be a number from 0 to 100, or null');
}

function readFlag(value: unknown, where: string): boolean {
  if (typeof value === 'boolean') return value;
  throw new InvalidArgument(`${where} must be true or false`);
}

function readLook(value: unknown, before: NovelLook): NovelLook {
  const raw = readObject(value, 'look', LOOK_FIELDS);
  const colors = LOOK_COLORS.map((key) => [
    key,
    orCurrent(raw[key], before[key], (v) => (v === '' ? '' : readColor(v, `look.${key}`))),
  ]);
  const options = Object.entries(LOOK_OPTIONS).map(([key, allowed]) => [
    key,
    orCurrent(raw[key], before[key as keyof typeof LOOK_OPTIONS], (v) =>
      v === '' ? '' : readOption(v, `look.${key}`, allowed as readonly string[]),
    ),
  ]);
  return {
    ...before,
    ...Object.fromEntries([...colors, ...options]),
    theme: orCurrent(raw['theme'], before.theme, (v) => readOption(v, 'look.theme', NOVEL_THEMES)),
    boxOpacity: orCurrent(raw['boxOpacity'], before.boxOpacity, readOpacity),
    effects: orCurrent(raw['effects'], before.effects, (v) => readFlag(v, 'look.effects')),
  };
}

/** `items` with each entry replacing the one of the same key, or added. */
function upsert<T>(items: readonly T[], entries: readonly T[], keyOf: (item: T) => string): T[] {
  const result = new Map(items.map((item) => [keyOf(item), item]));
  for (const entry of entries) result.set(keyOf(entry), entry);
  return [...result.values()];
}

function without<T>(
  items: readonly T[],
  names: readonly string[],
  keyOf: (item: T) => string,
  what: string,
): T[] {
  for (const name of names) {
    if (!items.some((item) => keyOf(item) === name)) {
      throw new InvalidArgument(`there is no ${what} "${name}" to remove`);
    }
  }
  return items.filter((item) => !names.includes(keyOf(item)));
}

/** Changes `config` in place for one argument. */
type Change = (config: NovelConfig, value: unknown, elements: readonly AgentElement[]) => void;

const variableName = (variable: NovelVariable) => variable.name;
const castKey = (entry: NovelCastEntry) => entry.key;

/** In the order they apply: removing comes before adding. */
const CHANGES: Record<keyof typeof UPDATE_VISUAL_NOVEL_PROPERTIES, Change> = {
  title: (config, value) => {
    config.title = readString(value, 'title');
  },
  subtitle: (config, value) => {
    config.subtitle = readString(value, 'subtitle');
  },
  author: (config, value) => {
    config.author = readString(value, 'author');
  },
  chapters: (config, value, elements) => {
    config.chapters = readChapters(value, elements);
  },
  removeVariables: (config, value) => {
    const names = readList(value, 'removeVariables').map((name) =>
      readString(name, 'every entry of removeVariables'),
    );
    config.variables = without(config.variables, names, variableName, 'variable');
  },
  variables: (config, value) => {
    for (const entry of readList(value, 'variables')) {
      const variable = readVariable(entry, config.variables);
      config.variables = upsert(config.variables, [variable], variableName);
    }
  },
  removeCast: (config, value) => {
    const keys = readList(value, 'removeCast').map((key) =>
      readString(key, 'every entry of removeCast'),
    );
    config.cast = without(config.cast, keys, castKey, 'cast entry');
  },
  cast: (config, value, elements) => {
    for (const raw of readList(value, 'cast')) {
      const entry = readCastEntry(raw, config.cast, elements);
      config.cast = upsert(config.cast, [entry], castKey);
    }
  },
  protagonist: (config, value, elements) => {
    config.protagonist = value === '' ? '' : readSpeakerKey(value, 'protagonist', elements);
  },
  look: (config, value) => {
    config.look = readLook(value, config.look);
  },
};

/** Work out the config after an `update_visual_novel` call, or why it is refused. */
export function planNovelUpdate(
  config: NovelConfig,
  args: Record<string, unknown>,
  elements: readonly AgentElement[],
): { config: NovelConfig; changed: string[] } | { error: string } {
  const changes = Object.entries(CHANGES).filter(([name]) => args[name] !== undefined);
  if (changes.length === 0) {
    return {
      error: `nothing to change. Give at least one of ${Object.keys(CHANGES).join(', ')}.`,
    };
  }
  const next = { ...config };
  try {
    for (const [name, change] of changes) change(next, args[name], elements);
  } catch (error) {
    if (error instanceof InvalidArgument) return { error: error.message };
    throw error;
  }
  return {
    config: normalizeNovelConfig(next),
    changed: changes.map(([name]) => name),
  };
}
