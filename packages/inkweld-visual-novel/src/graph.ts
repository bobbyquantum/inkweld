/**
 * The shape of a story: its sections (chapter openings and passages), the
 * ways between them, and which of them a reader can get to.
 */
import { type CompiledNovel, type StoryIssue } from './compile';
import {
  countWords,
  plainText,
  type Story,
  type StoryChapter,
  type StoryStep,
  type StoryTarget,
} from './story';

/** Id of the node every ending leads to. */
export const END_NODE_ID = '@end';

export interface StoryNode {
  /** `chapterId`, or `chapterId#passageId`. */
  id: string;
  chapterId: string;
  /** Absent for the opening of a chapter. */
  passageId?: string;
  title: string;
  words: number;
  lines: number;
  choices: number;
  /** First words, to recognise it by. */
  preview: string;
  reachable: boolean;
}

/**
 * - `choice`: the reader picks it
 * - `jump`: a jump, or a chapter leading on to the next
 * - `return`: "back to the choices"
 */
export type StoryLinkKind = 'choice' | 'jump' | 'return';

export interface StoryLink {
  from: string;
  to: string;
  kind: StoryLinkKind;
  /** The choice's words, or the ending's name. */
  label: string;
  conditional: boolean;
}

export interface StoryGraph {
  nodes: StoryNode[];
  links: StoryLink[];
  /** Names of the endings, `''` for the unnamed one. */
  endings: string[];
}

export function nodeIdOf(chapterId: string, passageId?: string): string {
  return passageId ? `${chapterId}#${passageId}` : chapterId;
}

interface Section {
  chapter: StoryChapter;
  passageId?: string;
  title: string;
  /** Index of its first step in the chapter. */
  at: number;
  steps: StoryStep[];
}

const PREVIEW_LENGTH = 90;

/** A chapter's opening (when it has one) and its passages. */
function sectionsOf(chapter: StoryChapter): Section[] {
  const { passages, steps, title } = chapter;
  const sections: Section[] = [];
  const openingEnd = passages[0]?.at ?? steps.length;
  if (openingEnd > 0) sections.push({ chapter, title, at: 0, steps: steps.slice(0, openingEnd) });
  passages.forEach((passage, index) => {
    sections.push({
      chapter,
      passageId: passage.id,
      title: passage.title,
      at: passage.at,
      steps: steps.slice(passage.at, passages[index + 1]?.at ?? steps.length),
    });
  });
  return sections;
}

function wordsOf(step: StoryStep): string {
  switch (step.type) {
    case 'line':
    case 'narration':
    case 'heading':
      return plainText(step.text);
    case 'menu':
      return step.choices.map((choice) => plainText(choice.text)).join(' ');
    default:
      return '';
  }
}

function previewOf(steps: StoryStep[]): string {
  const first = steps.find((step) => step.type === 'line' || step.type === 'narration');
  const text = first ? wordsOf(first) : '';
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH).trimEnd()}…` : text;
}

function toNode(section: Section): StoryNode {
  const { chapter, passageId, title, steps } = section;
  return {
    id: nodeIdOf(chapter.id, passageId),
    chapterId: chapter.id,
    ...(passageId ? { passageId } : {}),
    title,
    words: steps.reduce((sum, step) => sum + countWords(wordsOf(step)), 0),
    lines: steps.filter((step) => step.type === 'line').length,
    choices: steps.reduce((n, step) => n + (step.type === 'menu' ? step.choices.length : 0), 0),
    preview: previewOf(steps),
    reachable: false,
  };
}

/** The passage of the same chapter that `target` leads to, however it is written. */
function ownPassage(target: StoryTarget, chapter: StoryChapter): string | null {
  const isOwn = target.to === 'passage' && (target.chapter ?? chapter.id) === chapter.id;
  return isOwn ? target.id : null;
}

/** Whether the story can go on below a menu, given who comes back there. */
function goesOnBelow(
  step: StoryStep & { type: 'menu' },
  chapter: StoryChapter,
  comesBack: (id: string) => boolean,
): boolean {
  // With nothing left to pick, a menu is passed by.
  const canBeEmpty = step.choices.every((choice) => choice.when || choice.once);
  return (
    canBeEmpty ||
    step.choices.some(({ target }) => {
      const passage = ownPassage(target, chapter);
      return target.to === 'below' || (passage !== null && comesBack(passage));
    })
  );
}

/** The steps that can be reached from the start of a section without leaving it. */
function stepsWithin(section: Section, comesBack: (id: string) => boolean): StoryStep[] {
  const { chapter, at } = section;
  const seen = new Set<number>();
  const queue = [at];
  for (let index = queue.pop(); index !== undefined; index = queue.pop()) {
    const step = chapter.steps[index];
    if (!step || seen.has(index)) continue;
    seen.add(index);
    switch (step.type) {
      case 'return':
        break;
      case 'skip':
        queue.push(step.to);
        break;
      case 'test':
        queue.push(index + 1, step.otherwise);
        break;
      case 'jump':
        if (step.when) queue.push(index + 1);
        break;
      case 'menu':
        if (goesOnBelow(step, chapter, comesBack)) queue.push(index + 1);
        break;
      default:
        queue.push(index + 1);
    }
  }
  return [...seen].map((index) => chapter.steps[index]);
}

/** Sections whose end can be reached, so that the story goes on elsewhere. */
function sectionsThatRunOut(sections: Section[]): Set<Section> {
  const back = new Set<string>();
  const comesBackTo = (chapterId: string) => (id: string) => back.has(nodeIdOf(chapterId, id));
  const runOut = new Set<Section>();
  // One passage coming back can open the way below a menu in another, so go
  // round until nothing changes.
  for (let before = -1; before !== back.size + runOut.size;) {
    before = back.size + runOut.size;
    for (const section of sections) {
      const { chapter, passageId } = section;
      const comesBack = comesBackTo(chapter.id);
      const steps = stepsWithin(section, comesBack);
      if (steps.some((step) => step.type === 'return')) runOut.add(section);
      // A passage it jumps to goes back in its place.
      const handsOver = steps.some((step) => {
        const passage = step.type === 'jump' ? ownPassage(step.target, chapter) : null;
        return passage !== null && comesBack(passage);
      });
      if (runOut.has(section) || handsOver) back.add(nodeIdOf(chapter.id, passageId));
    }
  }
  return runOut;
}

class GraphBuilder {
  readonly links: StoryLink[] = [];
  readonly endings = new Set<string>();
  private readonly starts: Map<string, string>;
  private readonly ids: Set<string>;

  constructor(
    private readonly story: Story,
    private readonly sections: Section[],
  ) {
    this.ids = new Set(sections.map((s) => nodeIdOf(s.chapter.id, s.passageId)));
    // Where a chapter begins: its opening, or its first passage without one.
    this.starts = new Map();
    for (const { chapter, passageId } of sections) {
      if (!this.starts.has(chapter.id)) {
        this.starts.set(chapter.id, nodeIdOf(chapter.id, passageId));
      }
    }
  }

  build(): void {
    for (const section of this.sections) this.linkSection(section);
    this.linkChapterEnds();
  }

  firstNode(): string | undefined {
    return this.starts.get(this.story.chapters[0]?.id ?? '');
  }

  private linkSection(section: Section): void {
    const from = nodeIdOf(section.chapter.id, section.passageId);
    for (const step of section.steps) {
      if (step.type === 'menu') {
        for (const choice of step.choices) {
          this.link(from, section.chapter, choice.target, {
            kind: 'choice',
            label: plainText(choice.text),
            conditional: !!choice.when,
          });
        }
      } else if (step.type === 'jump') {
        this.link(from, section.chapter, step.target, {
          kind: step.target.to === 'choices' ? 'return' : 'jump',
          label: step.label ?? '',
          conditional: !!step.when,
        });
      }
    }
  }

  /**
   * A section that runs to its end goes back to the menu that led to it,
   * which needs no arrow. With no menu behind it, it runs on into the next
   * chapter: that is a chapter's opening, and passages jumped to from there
   * or from another chapter.
   */
  private linkChapterEnds(): void {
    const chapterOf = (id: string) => id.split('#')[0];
    const withoutMenu = new Set(this.starts.values());
    for (const link of this.links) {
      const crosses = link.to !== END_NODE_ID && chapterOf(link.from) !== chapterOf(link.to);
      if (crosses) withoutMenu.add(link.to);
    }
    // A Set visits what is added while it is being iterated.
    for (const id of withoutMenu) {
      for (const link of this.links) {
        if (link.from === id && link.kind === 'jump' && link.to !== END_NODE_ID) {
          withoutMenu.add(link.to);
        }
      }
    }
    for (const section of sectionsThatRunOut(this.sections)) {
      const { chapter, passageId } = section;
      const from = nodeIdOf(chapter.id, passageId);
      if (!withoutMenu.has(from)) continue;
      const details = { kind: 'jump', label: '', conditional: false } as const;
      this.link(from, chapter, { to: 'next' }, details);
    }
  }

  private link(
    from: string,
    chapter: StoryChapter,
    target: StoryTarget,
    details: Pick<StoryLink, 'kind' | 'label' | 'conditional'>,
  ): void {
    const to = this.resolve(chapter, target);
    if (!to) return;
    if (to === END_NODE_ID) this.endings.add(details.kind === 'choice' ? '' : details.label);
    const duplicate = this.links.some(
      (l) => l.from === from && l.to === to && l.kind === details.kind && l.label === details.label,
    );
    if (!duplicate) this.links.push({ from, to, ...details });
  }

  /** The node a target leads to, or nothing when it stays put or is broken. */
  private resolve(chapter: StoryChapter, target: StoryTarget): string | undefined {
    switch (target.to) {
      case 'passage': {
        const id = nodeIdOf(target.chapter ?? chapter.id, target.id);
        return this.ids.has(id) ? id : undefined;
      }
      case 'chapter':
        return this.starts.get(target.chapter);
      case 'next': {
        const index = this.story.chapters.indexOf(chapter);
        const next = this.story.chapters[index + 1];
        return next ? this.starts.get(next.id) : END_NODE_ID;
      }
      case 'end':
        return END_NODE_ID;
      default:
        return undefined;
    }
  }
}

/** Follow links from `start`. */
function reachableFrom(start: string | undefined, links: StoryLink[]): Set<string> {
  const reached = new Set<string>();
  const queue = start ? [start] : [];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (reached.has(id)) continue;
    reached.add(id);
    for (const link of links) if (link.from === id) queue.push(link.to);
  }
  return reached;
}

export function buildStoryGraph(story: Story): StoryGraph {
  const sections = story.chapters.flatMap(sectionsOf);
  const builder = new GraphBuilder(story, sections);
  builder.build();
  const reached = reachableFrom(builder.firstNode(), builder.links);
  const nodes = sections.map((section) => {
    const node = toNode(section);
    return { ...node, reachable: reached.has(node.id) };
  });
  return { nodes, links: builder.links, endings: [...builder.endings] };
}

/** Passages and chapters no reader can get to. */
export function reachabilityIssues(graph: StoryGraph): StoryIssue[] {
  return graph.nodes
    .filter((node) => !node.reachable)
    .map((node) => ({
      code: node.passageId ? 'unreachablePassage' : 'unreachableChapter',
      severity: 'warning',
      chapterId: node.chapterId,
      ...(node.passageId ? { passageId: node.passageId } : {}),
      detail: node.title,
    }));
}

/** All problems with a novel, errors first. */
export function checkNovel(compiled: CompiledNovel, graph: StoryGraph): StoryIssue[] {
  const all = [...compiled.issues, ...reachabilityIssues(graph)];
  return [
    ...all.filter((issue) => issue.severity === 'error'),
    ...all.filter((issue) => issue.severity !== 'error'),
  ];
}
