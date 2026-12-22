import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  type ChoiceNodeAttrs,
  isStoryStepKind,
  type PassageNodeAttrs,
  type StoryStepNodeAttrs,
} from '@inkweld/prosemirror/schema';
import { TranslocoModule } from '@jsverse/transloco';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { anchoredPanelStyle } from '@utils/anchored-panel';
import { type Node as PMNode } from 'prosemirror-model';

import { ClauseFieldsComponent } from '../clause-fields/clause-fields.component';
import {
  isChoice,
  isStoryStep,
  type PassageEntry,
  storyOutline,
} from '../story-commands';

const PANEL = { width: 380, maxHeight: 520 };
const NEW_PASSAGE = '+new';

interface TargetOption {
  value: string;
  label: string;
}

interface TargetGroup {
  label: string;
  options: TargetOption[];
}

type BlockKind = 'choice' | 'passage' | StoryStepNodeAttrs['kind'];

/** Kinds that have somewhere to go, a condition, or changes to make. */
const HAS_TARGET = new Set<BlockKind>(['choice', 'jump']);
const HAS_CONDITION = new Set<BlockKind>(['choice', 'jump', 'if', 'elseif']);
const HAS_EFFECTS = new Set<BlockKind>(['choice', 'set']);

/**
 * Popover for a choice, passage or story step: where it leads, when it is
 * available and what it changes. Every change applies at once, and is one
 * step to undo.
 */
@Component({
  selector: 'app-story-block-editor',
  templateUrl: './story-block-editor.component.html',
  styleUrl: './story-block-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClauseFieldsComponent, MatIconModule, TranslocoModule],
  host: {
    '(document:mousedown)': 'onDocumentMouseDown($event)',
    '(keydown.escape)': 'closed.emit()',
  },
})
export class StoryBlockEditorComponent implements AfterViewInit {
  private readonly story = inject(StoryEditorService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Anchor the popover below (or above) this rectangle. */
  readonly anchor = input.required<DOMRect>();
  /** The block being edited, as it is now. */
  readonly node = input.required<PMNode>();
  /** The whole document, for the passages it has. */
  readonly doc = input.required<PMNode>();

  readonly changed = output<Record<string, string | null>>();
  /** Make a new passage and lead there. */
  readonly branch = output<void>();
  readonly pickImage = output<void>();
  readonly deleted = output<void>();
  /** Make a visual novel with this conversation as a chapter. */
  readonly createNovel = output<void>();
  readonly closed = output<void>();

  protected readonly newPassage = NEW_PASSAGE;
  protected readonly novel = this.story.novel;

  protected readonly kind = computed<BlockKind>(() => {
    const node = this.node();
    if (isChoice(node)) return 'choice';
    return isStoryStep(node) ? node.attrs.kind : 'passage';
  });

  /** A step may be of a kind this version of the app does not have. */
  protected readonly titleKey = computed(() => {
    const kind = this.kind();
    const isKnown =
      kind === 'choice' || kind === 'passage' || isStoryStepKind(kind);
    return `editor.story.titles.${isKnown ? kind : 'unknown'}`;
  });

  protected readonly attrs = computed(
    () =>
      this.node().attrs as Partial<
        ChoiceNodeAttrs & PassageNodeAttrs & StoryStepNodeAttrs
      >
  );

  protected readonly hasTarget = computed(() => HAS_TARGET.has(this.kind()));
  protected readonly hasCondition = computed(() =>
    HAS_CONDITION.has(this.kind())
  );
  protected readonly hasEffects = computed(() => HAS_EFFECTS.has(this.kind()));

  protected readonly target = computed(() => this.attrs().target ?? '');

  /** Everywhere the block can lead, besides on to what follows. */
  protected readonly targetGroups = computed<TargetGroup[]>(() => {
    const { story } = this;
    const here = storyOutline(this.doc()).passages;
    const groups: TargetGroup[] = [
      {
        label: story.label('targets.here'),
        options: here
          .filter(passage => passage.id)
          .map(passage => this.optionFor(passage, passage.id)),
      },
      {
        label: story.label('targets.story'),
        options: [
          { value: '@choices', label: story.label('goesChoices') },
          { value: '@next', label: story.label('goesNext') },
          { value: '@end', label: story.label('goesEnd') },
        ],
      },
      ...story.otherChapters().map(chapter => ({
        label: chapter.title,
        options: [
          {
            value: `chapter:${chapter.id}`,
            label: story.label('targets.startOf', { name: chapter.title }),
          },
          ...chapter.passages
            .filter(passage => passage.id)
            .map(p => this.optionFor(p, `chapter:${chapter.id}#${p.id}`)),
        ],
      })),
    ];
    return groups.filter(group => group.options.length > 0);
  });

  /** A target that is not among the options: its place is gone. */
  protected readonly strayTarget = computed(() => {
    const target = this.target();
    const known = this.targetGroups().some(group =>
      group.options.some(option => option.value === target)
    );
    if (!target || known) return null;
    return this.story.describeTarget(target, this.doc()).text;
  });

  protected readonly panelStyle = computed(() =>
    anchoredPanelStyle(this.anchor(), PANEL)
  );

  ngAfterViewInit(): void {
    // The first field, or Close when there is none; never Delete.
    const { nativeElement } = this.host;
    const first =
      nativeElement
        .querySelector('.block-editor__body')
        ?.querySelector<HTMLElement>('select, input, textarea, button') ??
      nativeElement.querySelector<HTMLElement>(
        '[data-testid="story-block-close"]'
      );
    first?.focus({ preventScroll: true });
  }

  protected set(name: string, value: string | null): void {
    this.changed.emit({ [name]: value });
  }

  protected pickTarget(value: string): void {
    if (value === NEW_PASSAGE) this.branch.emit();
    else this.set('target', value);
  }

  protected onDocumentMouseDown(event: MouseEvent): void {
    if (!this.host.nativeElement.contains(event.target as Node)) {
      this.closed.emit();
    }
  }

  private optionFor(passage: PassageEntry, value: string): TargetOption {
    return { value, label: this.story.titleOf(passage) };
  }
}
