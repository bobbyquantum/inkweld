/**
 * Turns conversation documents into a {@link Story}, noting problems on the
 * way. The input is ProseMirror JSON, which both the browser and the server
 * can produce, so both see the same story and the same problems.
 */
import { type NovelCastEntry, type NovelConfig, type NovelVariable, speakerKeyOf } from './config';
import {
  type Expression,
  type ExpressionError,
  parseCondition,
  type Parsed,
  parseEffects,
  toVariableName,
  variablesIn,
  walkExpression,
} from './expression';
import { designOf } from './look';
import {
  parseTarget,
  placeholdersIn,
  plainText,
  type Story,
  type StoryCastMember,
  type StoryChapter,
  type StoryChoice,
  type StoryPassage,
  type StoryStep,
  type StoryTarget,
  type StoryText,
  type TextRun,
} from './story';

/** ProseMirror JSON. */
export interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: { type: string }[];
}

export interface ChapterSource {
  id: string;
  title: string;
  /** Top-level blocks; `null` when the document could not be read. */
  content: DocNode[] | null;
}

export type StoryIssueCode =
  | 'noChapters'
  | 'missingChapter'
  | 'emptyChapter'
  | 'badExpression'
  | 'unknownVariable'
  | 'unknownPassageInCondition'
  | 'ambiguousPassageInCondition'
  | 'brokenLink'
  | 'duplicatePassage'
  | 'passageWithoutId'
  | 'emptyChoice'
  | 'unclosedIf'
  | 'strayStep'
  | 'unknownStep'
  | 'unfinishedStep'
  | 'unreachablePassage'
  | 'unreachableChapter';

export interface StoryIssue {
  code: StoryIssueCode;
  /** `error`: the story will not play as written. */
  severity: 'error' | 'warning';
  chapterId: string;
  /** Index of the top-level block in the chapter's document. */
  block?: number;
  /** The passage the block belongs to. */
  passageId?: string;
  /** The name, link or text at fault. */
  detail?: string;
  /** For `badExpression`: what is wrong with it. */
  error?: ExpressionError['code'];
}

/** Everything the designer knows about a novel after reading it. */
export interface CompiledNovel {
  story: Story;
  issues: StoryIssue[];
}

export interface CompileInput {
  id: string;
  /** Used when the config has no title. */
  name: string;
  config: NovelConfig;
  chapters: ChapterSource[];
  /** Current name of a linked speaker, when it can be looked up. */
  speakerName?: (elementId: string) => string | undefined;
  /** Picture of a linked speaker, when it has one. */
  speakerImage?: (elementId: string) => string | undefined;
}

/** Name colours for speakers without one, readable on both tones. */
const CAST_COLORS = ['#2f7fd1', '#d6418a', '#2f9e5b', '#e07b1f', '#8357d1', '#c93a3a'];

/** Anything in braces: a name, a label or just what the writer wrote. */
const BRACES = /\{([^{}\n]+)\}/g;

const MARK_STYLES: Record<string, string> = {
  strong: 'b',
  em: 'i',
  u: 'u',
  s: 's',
};

function attr(node: DocNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';
}

function pushRun(runs: TextRun[], text: string, style: string): void {
  if (!text) return;
  const last = runs.at(-1);
  if (last && (last.style ?? '') === style) last.text += text;
  else runs.push(style ? { text, style } : { text });
}

function collectRuns(node: DocNode, runs: TextRun[]): void {
  if (node.type === 'text') {
    const style = (node.marks ?? []).map((mark) => MARK_STYLES[mark.type] ?? '').join('');
    pushRun(runs, node.text ?? '', style);
  } else if (node.type === 'hard_break') {
    pushRun(runs, '\n', '');
  } else if (node.type === 'elementRef') {
    pushRun(runs, attr(node, 'displayText'), '');
  } else {
    for (const child of node.content ?? []) collectRuns(child, runs);
  }
}

/** Give `{name}` one style, so that it is found when only part of it is bold. */
function unifyBraces(text: StoryText): StoryText {
  const styles = text.flatMap((run) => Array.from(run.text.split(''), () => run.style ?? ''));
  const words = plainText(text);
  for (const { 0: braces, index } of words.matchAll(BRACES)) {
    styles.fill(styles[index], index, index + braces.length);
  }
  const runs: TextRun[] = [];
  styles.forEach((style, index) => pushRun(runs, words[index], style));
  return runs;
}

/** The text of a node, trimmed at both ends. */
export function textOf(node: DocNode | undefined): StoryText {
  const runs: TextRun[] = [];
  if (node) collectRuns(node, runs);
  const [first] = runs;
  const last = runs.at(-1);
  if (first) first.text = first.text.trimStart();
  if (last) last.text = last.text.trimEnd();
  return runs.filter((run) => run.text);
}

function childOf(node: DocNode, type: string): DocNode | undefined {
  return node.content?.find((child) => child.type === type);
}

const TEXT_BLOCKS = new Set(['paragraph', 'code_block']);

/** Leaf text blocks inside lists, quotes and tables. */
function textBlocksIn(node: DocNode): DocNode[] {
  if (TEXT_BLOCKS.has(node.type ?? '') || node.type === 'heading') return [node];
  return (node.content ?? []).flatMap(textBlocksIn);
}

function picturesIn(node: DocNode): DocNode[] {
  if (node.type === 'image') return [node];
  return (node.content ?? []).flatMap(picturesIn);
}

/** An empty paragraph: spacing in the editor, nothing in the story. */
function isBlank(node: DocNode): boolean {
  return node.type === 'paragraph' && !node.content?.length;
}

const STORY_BLOCKS = new Set(['speech', 'choice', 'passage', 'story_step']);

function holdsStoryBlock(node: DocNode): boolean {
  return (node.content ?? []).some(
    (child) => STORY_BLOCKS.has(child.type ?? '') || holdsStoryBlock(child),
  );
}

/** A quote, list or table with lines of the story in it counts as its lines. */
function storyBlocksOf(node: DocNode): DocNode[] {
  if (STORY_BLOCKS.has(node.type ?? '') || !holdsStoryBlock(node)) return [node];
  return (node.content ?? []).flatMap(storyBlocksOf);
}

/** The passages of a chapter that can be led to, in order. */
export function passagesIn(chapter: ChapterSource): { id: string; title: string }[] {
  return (chapter.content ?? [])
    .flatMap(storyBlocksOf)
    .filter((node) => node.type === 'passage' && attr(node, 'id'))
    .map((node) => ({ id: attr(node, 'id'), title: plainText(textOf(node)) }));
}

/** Look up of what every chapter contains, for checking links. */
export interface PassageIndex {
  chapters: Set<string>;
  /** Chapter id → passage ids. */
  passages: Map<string, Set<string>>;
}

export function indexPassages(chapters: readonly ChapterSource[]): PassageIndex {
  const passages = new Map<string, Set<string>>();
  for (const chapter of chapters) {
    passages.set(chapter.id, new Set(passagesIn(chapter).map(({ id }) => id)));
  }
  return { chapters: new Set(passages.keys()), passages };
}

/** Whether `target`, written in `chapterId`, leads somewhere. */
export function targetExists(target: StoryTarget, chapterId: string, index: PassageIndex): boolean {
  if (target.to === 'chapter') return index.chapters.has(target.chapter);
  if (target.to !== 'passage') return true;
  return index.passages.get(target.chapter ?? chapterId)?.has(target.id) ?? false;
}

/** An `if` still waiting for its `endif`. */
interface OpenIf {
  block: number;
  /** The test whose `otherwise` is the next branch; null after `else`. */
  test: number | null;
  /** Skips at the end of each branch, all going to the `endif`. */
  exits: number[];
}

class ChapterCompiler {
  readonly steps: StoryStep[] = [];
  readonly passages: StoryPassage[] = [];
  readonly issues: StoryIssue[] = [];
  readonly speakers = new Map<string, { id: string; name: string }>();
  private readonly open: OpenIf[] = [];
  private block = 0;
  private passageId: string | undefined;
  /** The menu that a choice joins, until something comes after it. */
  private menu: StoryChoice[] | null = null;
  private inPassage = false;

  constructor(
    private readonly chapter: ChapterSource,
    /** Every name, and which one a label in the text stands for. */
    private readonly variables: VariableNames,
    private readonly index: PassageIndex,
  ) {}

  compile(): StoryChapter {
    const { id, title, content } = this.chapter;
    (content ?? []).forEach((node, block) => {
      this.block = block;
      for (const part of storyBlocksOf(node)) {
        if (part.type !== 'choice' && !isBlank(part)) this.menu = null;
        this.add(part, block === 0);
      }
    });
    this.closeSection();
    return { id, title, steps: this.steps, passages: this.passages };
  }

  private add(node: DocNode, first: boolean): void {
    switch (node.type) {
      case 'speech':
        this.addSpeech(node);
        break;
      case 'choice':
        this.addChoice(node);
        break;
      case 'passage':
        this.addPassage(node);
        break;
      case 'story_step':
        this.addStep(node);
        break;
      case 'heading':
        this.addHeading(node, first);
        break;
      case 'horizontal_rule':
        this.steps.push({ type: 'break' });
        break;
      default:
        this.addProse(node);
    }
  }

  private addHeading(node: DocNode, first: boolean): void {
    const text = this.text(node);
    // A document often opens by repeating its own name, which the chapter's
    // title card has just shown.
    const repeatsTitle = first && plainText(text).trim() === this.chapter.title.trim();
    if (text.length > 0 && !repeatsTitle) this.steps.push({ type: 'heading', text });
  }

  private addProse(node: DocNode): void {
    const listed = node.type === 'bullet_list' || node.type === 'ordered_list';
    for (const leaf of textBlocksIn(node)) {
      const text = this.text(leaf);
      if (text.length === 0) continue;
      this.steps.push({
        type: 'narration',
        text: listed ? [{ text: '• ' }, ...text] : text,
      });
    }
    this.addPictures(node);
  }

  private addPictures(node: DocNode): void {
    for (const image of picturesIn(node)) {
      const src = attr(image, 'src');
      if (src) this.steps.push({ type: 'picture', src, alt: attr(image, 'alt') });
    }
  }

  private addSpeech(node: DocNode): void {
    const text = this.text(childOf(node, 'dialogue'));
    if (text.length > 0) this.addLine(node, text);
    this.addPictures(node);
  }

  private addLine(node: DocNode, text: StoryText): void {
    const id = attr(node, 'speakerId');
    const name = attr(node, 'speakerName');
    const speaker = speakerKeyOf(id, name);
    if (!this.speakers.has(speaker)) this.speakers.set(speaker, { id, name });
    const note = plainText(textOf(childOf(node, 'parenthetical')));
    const extension = attr(node, 'extension');
    this.steps.push({
      type: 'line',
      speaker,
      text,
      ...(note ? { note } : {}),
      ...(extension === 'os' || extension === 'vo' ? { unseen: extension } : {}),
    });
  }

  private addChoice(node: DocNode): void {
    const text = this.text(node);
    if (text.length === 0) {
      this.report('emptyChoice', 'warning');
      return;
    }
    const when = this.condition(attr(node, 'when'));
    const effects = this.effects(attr(node, 'effects'));
    const choice: StoryChoice = {
      text,
      target: this.target(attr(node, 'target')),
      ...(when ? { when } : {}),
      ...(effects ? { effects } : {}),
      ...(attr(node, 'once') === 'true' ? { once: true } : {}),
      ...(attr(node, 'locked') === 'hide' ? { hide: true } : {}),
    };
    if (this.menu) {
      this.menu.push(choice);
    } else {
      this.menu = [choice];
      this.steps.push({ type: 'menu', choices: this.menu });
    }
  }

  private addPassage(node: DocNode): void {
    // A chapter that opens with a passage starts in it.
    if (this.steps.length > 0 || this.inPassage) this.closeSection();
    this.inPassage = true;
    const id = attr(node, 'id');
    this.passageId = id || undefined;
    if (!id) {
      this.report('passageWithoutId', 'error', {
        detail: plainText(textOf(node)),
      });
    } else if (this.passages.some((passage) => passage.id === id)) {
      this.report('duplicatePassage', 'error', { detail: id });
    } else {
      const title = plainText(textOf(node)) || id;
      this.passages.push({ id, title, at: this.steps.length });
    }
  }

  /** End the chapter's opening or a passage: the story never runs past it. */
  private closeSection(): void {
    for (const { block } of this.open) this.report('unclosedIf', 'warning', { block });
    while (this.open.length > 0) this.endIf();
    this.steps.push({ type: 'return' });
  }

  private addStep(node: DocNode): void {
    const when = attr(node, 'when');
    switch (attr(node, 'kind')) {
      case 'set': {
        const effects = this.effects(attr(node, 'effects'));
        if (effects) this.steps.push({ type: 'set', effects });
        else if (!attr(node, 'effects').trim()) this.unfinished('set');
        break;
      }
      case 'jump':
        this.addJump(node, when);
        break;
      case 'background':
        this.steps.push({ type: 'background', src: attr(node, 'src') });
        break;
      case 'if':
        this.open.push({
          block: this.block,
          test: this.addTest(when),
          exits: [],
        });
        break;
      case 'elseif':
      case 'else':
        this.nextBranch(attr(node, 'kind') === 'else' ? null : when);
        break;
      case 'endif':
        if (this.open.length > 0) this.endIf();
        else this.report('strayStep', 'warning', { detail: 'endif' });
        break;
      default:
        this.report('unknownStep', 'error', { detail: attr(node, 'kind') });
    }
  }

  private addJump(node: DocNode, when: string): void {
    const target = this.target(attr(node, 'target'));
    const condition = this.condition(when);
    const label = attr(node, 'label');
    if (target.to === 'below') {
      this.unfinished('jump');
      return;
    }
    this.steps.push({
      type: 'jump',
      target,
      ...(condition ? { when: condition } : {}),
      ...(label ? { label } : {}),
    });
  }

  private addTest(when: string): number {
    if (!when.trim()) this.unfinished('if');
    this.steps.push({ type: 'test', when: this.condition(when), otherwise: 0 });
    return this.steps.length - 1;
  }

  /** A step the writer added and has not filled in, so it does nothing. */
  private unfinished(detail: 'if' | 'jump' | 'set'): void {
    this.report('unfinishedStep', 'warning', { detail });
  }

  private nextBranch(when: string | null): void {
    const current = this.open.at(-1);
    if (current?.test == null) {
      this.report('strayStep', 'warning', {
        detail: when === null ? 'else' : 'elseif',
      });
      return;
    }
    current.exits.push(this.steps.length);
    this.steps.push({ type: 'skip', to: 0 });
    this.setOtherwise(current.test);
    current.test = when === null ? null : this.addTest(when);
  }

  private endIf(): void {
    const { test, exits } = this.open.pop()!;
    if (test !== null) this.setOtherwise(test);
    for (const exit of exits) {
      const step = this.steps[exit];
      if (step.type === 'skip') step.to = this.steps.length;
    }
  }

  /** A failed test at `index` continues from the next step to be added. */
  private setOtherwise(index: number): void {
    const step = this.steps[index];
    if (step.type === 'test') step.otherwise = this.steps.length;
  }

  private text(node: DocNode | undefined): StoryText {
    const text = unifyBraces(textOf(node)).map((run) => ({
      ...run,
      text: nameLabels(run.text, this.variables),
    }));
    const words = plainText(text);
    for (const name of placeholdersIn(words)) this.checkVariable(name);
    // Several words: most likely a label that has been changed since.
    for (const [, detail] of words.matchAll(BRACES)) {
      if (/^\p{L}[^]*[^\p{L}\p{M}\p{N}_]/u.test(detail)) {
        this.report('unknownVariable', 'warning', { detail });
      }
    }
    return text;
  }

  private target(value: string): StoryTarget {
    const target = parseTarget(value);
    if (!targetExists(target, this.chapter.id, this.index)) {
      this.report('brokenLink', 'error', { detail: value });
    }
    return target;
  }

  /** The condition if it can be used, else nothing (which always holds). */
  private condition(source: string): string {
    const parsed = parseCondition(source);
    if (!this.checked(parsed, source) || !parsed.value) return '';
    this.checkExpression(parsed.value);
    return source.trim();
  }

  private effects(source: string): string {
    const parsed = parseEffects(source);
    if (!this.checked(parsed, source)) return '';
    for (const effect of parsed.value) {
      this.checkVariable(effect.name);
      this.checkExpression(effect.value);
    }
    return parsed.value.length > 0 ? source.trim() : '';
  }

  private checked<T>(parsed: Parsed<T>, source: string): parsed is { ok: true; value: T } {
    if (parsed.ok) return true;
    this.report('badExpression', 'error', {
      detail: source,
      error: parsed.error.code,
    });
    return false;
  }

  private checkExpression(expression: Expression): void {
    for (const name of variablesIn(expression)) this.checkVariable(name);
    walkExpression(expression, (part) => {
      if (part.type !== 'call' || part.name !== 'seen') return;
      const [id] = part.args;
      if (id.type !== 'value') return;
      this.checkVisited(String(id.value));
    });
  }

  /** A name in `seen()`: a passage of this chapter, a chapter, or a passage elsewhere. */
  private checkVisited(id: string): void {
    const { chapters, passages } = this.index;
    if (passages.get(this.chapter.id)?.has(id) || chapters.has(id)) return;
    const [chapterId, passageId] = id.split('#');
    if (passageId && passages.get(chapterId)?.has(passageId)) return;
    const places = [...passages.values()].filter((ids) => ids.has(id)).length;
    if (places === 1) return;
    const code = places ? 'ambiguousPassageInCondition' : 'unknownPassageInCondition';
    this.report(code, 'warning', { detail: id });
  }

  private checkVariable(name: string): void {
    if (!this.variables.names.has(name)) this.report('unknownVariable', 'error', { detail: name });
  }

  private report(
    code: StoryIssueCode,
    severity: StoryIssue['severity'],
    extra: Partial<StoryIssue> = {},
  ): void {
    this.issues.push({
      code,
      severity,
      chapterId: this.chapter.id,
      block: this.block,
      ...(this.passageId ? { passageId: this.passageId } : {}),
      ...extra,
    });
  }
}

function castMember(
  { id, name }: { id: string; name: string },
  entry: NovelCastEntry | undefined,
  position: number,
  input: CompileInput,
): StoryCastMember {
  return {
    name: ((id && input.speakerName?.(id)) || name).trim(),
    color: entry?.color || CAST_COLORS[position % CAST_COLORS.length],
    side: entry?.side ?? 'auto',
    portrait: entry?.portrait || (id && input.speakerImage?.(id)) || '',
    expressions: (entry?.expressions ?? []).filter((e) => e.name.trim() && e.image),
  };
}

/** Variables with a usable name. */
function usableVariables(config: NovelConfig): NovelVariable[] {
  return config.variables.filter((variable) => variable.name);
}

interface VariableNames {
  names: ReadonlySet<string>;
  /** Names by what the writer calls them, in the form of a name. */
  byLabel: ReadonlyMap<string, string>;
}

function variableNames(variables: NovelVariable[]): VariableNames {
  return {
    names: new Set(variables.map(({ name }) => name)),
    // The first of two with the same label wins.
    byLabel: new Map(
      variables
        .map(({ label, name }) => [toVariableName(label), name] as const)
        .filter(([label]) => label)
        .reverse(),
    ),
  };
}

/** Write `{Trust in Juno}` as `{trust_in_juno}`: a label stands for its name. */
function nameLabels(text: string, { names, byLabel }: VariableNames): string {
  return text.replaceAll(BRACES, (whole, inside: string) => {
    if (names.has(inside)) return whole;
    const wanted = toVariableName(inside);
    // A name stays when its label changes, so the first label still works.
    const name = byLabel.get(wanted) ?? (names.has(wanted) ? wanted : undefined);
    return name ? `{${name}}` : whole;
  });
}

/** A name as people write it: speaker keys hold it in lower case. */
function capitalized(name: string): string {
  return name.replace(/^\p{L}/u, (letter) => letter.toLocaleUpperCase());
}

/** Who a cast key (`id:<element>` or `name:<name>`) stands for. */
function speakerOfKey(key: string): { id: string; name: string } {
  if (key.startsWith('id:')) return { id: key.slice('id:'.length), name: '' };
  return { id: '', name: capitalized(key.slice('name:'.length)) };
}

/** Compile a novel. Always returns something playable, however broken. */
export function compileNovel(input: CompileInput): CompiledNovel {
  const { config } = input;
  const issues: StoryIssue[] = [];
  const variables = usableVariables(config);
  const names = variableNames(variables);
  const index = indexPassages(input.chapters);
  const speakers = new Map<string, { id: string; name: string }>();
  const chapters: StoryChapter[] = [];

  if (input.chapters.length === 0) {
    issues.push({ code: 'noChapters', severity: 'warning', chapterId: '' });
  }
  for (const source of input.chapters) {
    if (!source.content) {
      issues.push({
        code: 'missingChapter',
        severity: 'error',
        chapterId: source.id,
        detail: source.title,
      });
      continue;
    }
    const compiler = new ChapterCompiler(source, names, index);
    const chapter = compiler.compile();
    chapters.push(chapter);
    issues.push(...compiler.issues);
    if (chapter.steps.every((step) => step.type === 'return')) {
      issues.push({
        code: 'emptyChapter',
        severity: 'warning',
        chapterId: source.id,
      });
    }
    for (const [key, speaker] of compiler.speakers) {
      if (!speakers.has(key)) speakers.set(key, speaker);
    }
  }

  // The protagonist may never speak except through choices.
  const { protagonist } = config;
  if (protagonist && !speakers.has(protagonist)) {
    speakers.set(protagonist, speakerOfKey(protagonist));
  }

  const entries = new Map(config.cast.map((entry) => [entry.key, entry]));
  const cast: Record<string, StoryCastMember> = {};
  [...speakers].forEach(([key, speaker], position) => {
    cast[key] = castMember(speaker, entries.get(key), position, input);
  });

  return {
    story: {
      format: 1,
      id: input.id,
      title: config.title.trim() || input.name,
      subtitle: config.subtitle.trim(),
      author: config.author.trim(),
      cover: config.cover,
      look: designOf(config.look),
      variables,
      cast,
      protagonist,
      chapters,
    },
    issues,
  };
}
