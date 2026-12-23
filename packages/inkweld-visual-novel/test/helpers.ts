import {
  type ChapterSource,
  compileNovel,
  type CompiledNovel,
  createNovelConfig,
  type DocNode,
  type NovelConfig,
  type NovelVariable,
  plainText,
  StoryEngine,
  type StoryMoment,
} from '../src';

export function words(text: string): DocNode[] {
  return text ? [{ type: 'text', text }] : [];
}

export function say(speakerName: string, text: string, note = '', attrs = {}): DocNode {
  return {
    type: 'speech',
    attrs: { speakerName, speakerId: null, ...attrs },
    content: [
      ...(note ? [{ type: 'parenthetical', content: words(note) }] : []),
      { type: 'dialogue', content: words(text) },
    ],
  };
}

export const p = (text: string): DocNode => ({
  type: 'paragraph',
  content: words(text),
});
export const choice = (text: string, attrs: Record<string, unknown> = {}): DocNode => ({
  type: 'choice',
  attrs,
  content: words(text),
});
export const passage = (id: string, title = id): DocNode => ({
  type: 'passage',
  attrs: { id },
  content: words(title),
});
export const step = (kind: string, attrs: Record<string, unknown> = {}): DocNode => ({
  type: 'story_step',
  attrs: { kind, ...attrs },
});
export const jump = (target: string, attrs = {}) => step('jump', { target, ...attrs });

export function variable(
  name: string,
  initial: NovelVariable['initial'],
  extra: Partial<NovelVariable> = {},
): NovelVariable {
  const types = { number: 'number', boolean: 'flag', string: 'text' } as const;
  const type = types[typeof initial as keyof typeof types];
  return { name, type, initial, label: '', shown: false, ask: false, ...extra };
}

/** Compile chapters given as `{ id: blocks }`. */
export function novel(
  chapters: Record<string, DocNode[] | null>,
  config: Partial<NovelConfig> = {},
): CompiledNovel {
  const sources: ChapterSource[] = Object.entries(chapters).map(([id, content]) => ({
    id,
    title: `Chapter ${id}`,
    content,
  }));
  return compileNovel({
    id: 'novel',
    name: 'My novel',
    config: { ...createNovelConfig(), ...config },
    chapters: sources,
  });
}

/** What a reader would see, on one line. */
export function show(moment: StoryMoment): string {
  switch (moment.type) {
    case 'chapter':
      return `# ${moment.title}`;
    case 'line':
      return `${moment.speaker.replace('name:', '')}: ${plainText(moment.text)}`;
    case 'narration':
    case 'heading':
      return plainText(moment.text);
    case 'picture':
      return `[${moment.src}]`;
    case 'menu':
      return moment.options
        .map((o) => `${o.available ? '' : '✗ '}${plainText(o.text)}`)
        .join(' | ');
    case 'end':
      return moment.label ? `THE END: ${moment.label}` : 'THE END';
    case 'stuck':
      return 'STUCK';
  }
}

/** Play to the end, picking the options with these words in turn. */
export function playThrough(
  { story }: CompiledNovel,
  picks: string[] = [],
  engine = new StoryEngine(story),
): string[] {
  const seen: string[] = [];
  const queue = [...picks];
  let moment = engine.start();
  for (let count = 0; count < 200; count++) {
    seen.push(show(moment));
    if (moment.type === 'end' || moment.type === 'stuck') break;
    if (moment.type === 'menu') {
      const pick = queue.shift();
      if (pick === undefined) break;
      const option = moment.options.find((o) => plainText(o.text) === pick);
      if (!option) throw new Error(`No option "${pick}" in: ${show(moment)}`);
      moment = engine.choose(option.index);
    } else {
      moment = engine.advance();
    }
  }
  return seen;
}
