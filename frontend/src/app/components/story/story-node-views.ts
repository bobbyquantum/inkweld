/**
 * Node views for the branching blocks. Each shows its words (or what it
 * does) and a row of chips saying where it leads, what it needs and what it
 * changes, flagged when something is wrong. A chip opens the block editor.
 */
import {
  type ChoiceNodeAttrs,
  type PassageNodeAttrs,
  type StoryStepKind,
  type StoryStepNodeAttrs,
} from '@inkweld/prosemirror/schema';
import { type Node as PMNode } from 'prosemirror-model';
import { type EditorView, type NodeView } from 'prosemirror-view';

import { goToPassage, storyOutline } from './story-commands';

/** How something a block refers to is shown. */
export interface StoryDescription {
  text: string;
  /** What is wrong with it, when something is. */
  problem?: string;
}

export interface StoryBlockEvent {
  view: EditorView;
  pos: number;
  rect: DOMRect;
}

/** What the views need from the host application. */
export interface StoryViewHost {
  /** Translated text for a key under `editor.story`. */
  label(key: string, params?: Record<string, unknown>): string;
  describeTarget(target: string, doc: PMNode): StoryDescription;
  describeCondition(source: string): StoryDescription;
  describeEffects(source: string): StoryDescription;
  imageUrl(reference: string): Promise<string | null>;
  /** A block was clicked: open its editor. */
  onBlockClick(event: StoryBlockEvent): void;
  /** The way to a place in another chapter was followed. */
  onFollow(target: string): void;
}

function glyph(icon: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'material-icons';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = icon;
  return span;
}

interface ChipOptions extends StoryDescription {
  icon: string;
  kind: string;
}

/** Shared by the three views: chips, refreshing, and keeping out of the way. */
abstract class StoryBlockView implements NodeView {
  readonly dom: HTMLElement;
  contentDOM?: HTMLElement;
  protected readonly chips: HTMLElement;
  private shown = '';

  constructor(
    protected node: PMNode,
    protected readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    protected readonly host: StoryViewHost,
    private readonly live: Set<StoryBlockView>,
    className: string
  ) {
    this.dom = document.createElement('div');
    this.dom.classList.add('story-block', className);
    this.chips = document.createElement('span');
    this.chips.className = 'story-block__chips';
    this.chips.contentEditable = 'false';
    live.add(this);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.refresh();
    return true;
  }

  /** Draw again if anything shown has changed. */
  refresh(): void {
    const chips = this.describe();
    const next = JSON.stringify(chips);
    if (next === this.shown) return;
    this.shown = next;
    this.chips.replaceChildren(...chips.map(chip => this.chip(chip)));
    this.dom.classList.toggle(
      'story-block--problem',
      chips.some(chip => chip.problem)
    );
  }

  destroy(): void {
    this.live.delete(this);
  }

  stopEvent(event: Event): boolean {
    const target = event.target as Node | null;
    if (!target || !this.dom.contains(target)) return false;
    return target instanceof Element && !!target.closest('button');
  }

  ignoreMutation(mutation: MutationRecord | { type: 'selection' }): boolean {
    if (mutation.type === 'selection') return false;
    return !this.contentDOM?.contains(mutation.target);
  }

  protected abstract describe(): ChipOptions[];

  protected open(from: HTMLElement): void {
    const pos = this.getPos();
    if (pos === undefined || !this.view.editable) return;
    this.host.onBlockClick({
      view: this.view,
      pos,
      rect: from.getBoundingClientRect(),
    });
  }

  protected button(
    className: string,
    label: string,
    onClick: (button: HTMLButtonElement) => void
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.contentEditable = 'false';
    button.title = label;
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => onClick(button));
    return button;
  }

  private chip({ icon, kind, text, problem }: ChipOptions): HTMLElement {
    const label = problem ?? this.host.label('edit');
    const chip = this.button(`story-chip story-chip--${kind}`, label, button =>
      this.open(button)
    );
    chip.dataset['testid'] = `story-chip-${kind}`;
    chip.classList.toggle('story-chip--problem', !!problem);
    const words = document.createElement('span');
    words.textContent = text;
    chip.append(glyph(problem ? 'error_outline' : icon), words);
    if (problem) chip.setAttribute('aria-label', `${text}. ${problem}`);
    return chip;
  }

  protected conditionChip(when: string | null): ChipOptions[] {
    if (!when) return [];
    const { text, problem } = this.host.describeCondition(when);
    return [
      {
        kind: 'when',
        icon: 'lock_open',
        text: this.host.label('ifCondition', { condition: text }),
        problem,
      },
    ];
  }

  protected effectsChip(effects: string | null): ChipOptions[] {
    if (!effects) return [];
    return [
      { kind: 'effects', icon: 'bolt', ...this.host.describeEffects(effects) },
    ];
  }

  protected targetChip(target: string | null): ChipOptions {
    return {
      kind: 'target',
      icon: target ? 'arrow_forward' : 'arrow_downward',
      ...this.host.describeTarget(target ?? '', this.view.state.doc),
    };
  }

  /** The arrow at the end of a block that takes the writer where it leads. */
  protected followButton(targetOf: () => string | null): HTMLButtonElement {
    const button = this.button(
      'story-block__follow',
      this.host.label('follow'),
      () => {
        const target = targetOf() ?? '';
        if (!goToPassage(target)(this.view.state, this.view.dispatch)) {
          this.host.onFollow(target);
        }
        this.view.focus();
      }
    );
    button.setAttribute('aria-label', this.host.label('follow'));
    button.dataset['testid'] = 'story-follow';
    button.append(glyph('south_east'));
    return button;
  }
}

/** Whether `target` is a place that can be opened. */
function leadsSomewhere(target: string | null): boolean {
  return !!target && !target.startsWith('@');
}

export type { StoryBlockView };

export class ChoiceView extends StoryBlockView {
  override readonly contentDOM: HTMLElement;
  private readonly follow: HTMLButtonElement;

  constructor(
    node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
    host: StoryViewHost,
    live: Set<StoryBlockView>
  ) {
    super(node, view, getPos, host, live, 'story-choice');
    this.dom.dataset['choice'] = '';
    const mark = this.button(
      'story-block__mark',
      host.label('editChoice'),
      button => this.open(button)
    );
    mark.setAttribute('aria-label', host.label('editChoice'));
    mark.append(glyph('radio_button_unchecked'));
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'story-block__words';
    this.follow = this.followButton(() => this.attrs.target);
    this.dom.append(mark, this.contentDOM, this.chips, this.follow);
    this.refresh();
  }

  override refresh(): void {
    super.refresh();
    this.follow.hidden = !leadsSomewhere(this.attrs.target);
  }

  private get attrs(): ChoiceNodeAttrs {
    return this.node.attrs as ChoiceNodeAttrs;
  }

  protected describe(): ChipOptions[] {
    const { target, when, effects, once } = this.attrs;
    const chips = [
      ...this.conditionChip(when),
      ...this.effectsChip(effects),
      this.targetChip(target),
    ];
    if (once) {
      chips.unshift({
        kind: 'once',
        icon: 'looks_one',
        text: this.host.label('onceChip'),
      });
    }
    return chips;
  }
}

export class PassageView extends StoryBlockView {
  override readonly contentDOM: HTMLElement;

  constructor(
    node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
    host: StoryViewHost,
    live: Set<StoryBlockView>
  ) {
    super(node, view, getPos, host, live, 'story-passage');
    const mark = document.createElement('span');
    mark.className = 'story-block__mark';
    mark.contentEditable = 'false';
    mark.append(glyph('bookmark_border'));
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'story-block__words';
    this.dom.append(mark, this.contentDOM, this.chips);
    this.refresh();
  }

  override refresh(): void {
    super.refresh();
    this.dom.dataset['passage'] = (this.node.attrs as PassageNodeAttrs).id;
  }

  protected describe(): ChipOptions[] {
    const { id } = this.node.attrs as PassageNodeAttrs;
    const { incoming, passages } = storyOutline(this.view.state.doc);
    const ways = incoming.get(id) ?? 0;
    const twice = passages.filter(passage => passage.id === id).length > 1;
    const key = ['noWaysHere', 'oneWayHere'][ways] ?? 'waysHere';
    return [
      {
        kind: 'ways',
        icon: 'call_merge',
        text: this.host.label(key, { count: ways }),
        ...(twice ? { problem: this.host.label('duplicatePassage') } : {}),
      },
    ];
  }
}

const STEP_ICONS: Record<StoryStepKind, string> = {
  jump: 'arrow_forward',
  set: 'bolt',
  if: 'alt_route',
  elseif: 'alt_route',
  else: 'alt_route',
  endif: 'horizontal_rule',
  background: 'landscape',
};

export class StoryStepView extends StoryBlockView {
  private readonly picture: HTMLImageElement;
  private readonly follow: HTMLButtonElement;
  private pictureOf: string | null = null;

  constructor(
    node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
    host: StoryViewHost,
    live: Set<StoryBlockView>
  ) {
    super(node, view, getPos, host, live, 'story-step');
    this.dom.contentEditable = 'false';
    this.picture = document.createElement('img');
    this.picture.className = 'story-step__picture';
    this.picture.alt = '';
    this.picture.hidden = true;
    this.follow = this.followButton(() => this.attrs.target);
    this.dom.append(this.picture, this.chips, this.follow);
    this.refresh();
  }

  override refresh(): void {
    super.refresh();
    const { kind, src, target } = this.attrs;
    this.dom.dataset['storyStep'] = kind;
    this.follow.hidden = kind !== 'jump' || !leadsSomewhere(target);
    if (src === this.pictureOf) return;
    this.pictureOf = src;
    this.picture.hidden = true;
    if (!src) return;
    void this.host.imageUrl(src).then(url => {
      if (!url || this.pictureOf !== src) return;
      this.picture.src = url;
      this.picture.hidden = false;
    });
  }

  private get attrs(): StoryStepNodeAttrs {
    return this.node.attrs as StoryStepNodeAttrs;
  }

  /** "Only if" or "Otherwise, if" with its condition, or what it lacks. */
  private describeBranch(
    key: 'ifStep' | 'elseifStep',
    when: string | null
  ): Pick<ChipOptions, 'text' | 'problem'> {
    const condition = when ? this.host.describeCondition(when) : null;
    return {
      text: this.host.label(key, { condition: condition?.text ?? '…' }),
      problem: condition
        ? condition.problem
        : this.host.label('needsCondition'),
    };
  }

  protected describe(): ChipOptions[] {
    const { kind, when, effects, target, label, src } = this.attrs;
    const host = this.host;
    const base = { kind, icon: STEP_ICONS[kind] };
    switch (kind) {
      case 'if':
        return [{ ...base, ...this.describeBranch('ifStep', when) }];
      case 'elseif':
        return [{ ...base, ...this.describeBranch('elseifStep', when) }];
      case 'else':
        return [{ ...base, text: host.label('elseStep') }];
      case 'endif':
        return [{ ...base, text: host.label('endifStep') }];
      case 'set':
        return effects
          ? [{ ...base, ...host.describeEffects(effects) }]
          : [
              {
                ...base,
                text: host.label('setStep'),
                problem: host.label('needsEffects'),
              },
            ];
      case 'background':
        return [
          {
            ...base,
            text: host.label(src ? 'backgroundStep' : 'backgroundClearStep'),
          },
        ];
      case 'jump': {
        if (!target) {
          return [
            ...this.conditionChip(when),
            {
              ...base,
              text: host.label('titles.jump'),
              problem: host.label('needsTarget'),
            },
          ];
        }
        const to = host.describeTarget(target, this.view.state.doc);
        const named =
          target === '@end' && label ? `${to.text}: ${label}` : to.text;
        return [
          ...this.conditionChip(when),
          {
            ...base,
            text: named,
            problem: to.problem,
          },
        ];
      }
      default:
        // Written by an assistant or a newer version of the app.
        return [
          {
            kind: 'unknown',
            icon: 'help_outline',
            text: String(kind),
            problem: host.label('unknownStep'),
          },
        ];
    }
  }
}
