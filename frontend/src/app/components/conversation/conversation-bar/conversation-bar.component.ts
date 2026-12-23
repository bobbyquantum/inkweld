import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type StoryStepKind } from '@inkweld/prosemirror/schema';
import { TranslocoModule } from '@jsverse/transloco';
import { ConversationService } from '@services/project/conversation.service';
import { type Command } from 'prosemirror-state';
import { type EditorView } from 'prosemirror-view';

import {
  addChoice,
  addElse,
  addIf,
  addPassage,
  addStep,
  openIfsAt,
} from '../../story/story-commands';
import {
  addDescription,
  addLine,
  addSceneBreak,
  castOf,
  nextSpeakerAt,
  type Speaker,
  speakerKey,
  speakerOf,
  speechAt,
} from '../conversation-commands';
import { speakerColor } from '../conversation-plugin';
import { initialsFor } from '../speech-node-view';

/** What the story menu can add. */
type StoryItem = 'passage' | StoryStepKind;

const STORY_ITEMS: readonly { kind: StoryItem; icon: string; hint?: string }[] =
  [
    { kind: 'passage', icon: 'bookmark_border', hint: 'passageHint' },
    { kind: 'jump', icon: 'arrow_forward', hint: 'jumpHint' },
    { kind: 'set', icon: 'bolt', hint: 'setHint' },
    { kind: 'if', icon: 'alt_route', hint: 'ifHint' },
    { kind: 'elseif', icon: 'alt_route' },
    { kind: 'else', icon: 'alt_route' },
    { kind: 'background', icon: 'landscape', hint: 'backgroundHint' },
  ];

/** A speaker as shown on a chip. */
export interface CastMember {
  speaker: Speaker;
  key: string;
  name: string;
  initials: string;
  color: number;
}

/**
 * The bar under a conversation: one chip per speaker to add their next
 * line at the cursor, plus "Someone new", "Description", "Scene break",
 * "Choice" and the story steps, and the Chat / Script view switch.
 *
 * The chip of the speaker who would naturally talk next (or who is talking
 * in the line at the cursor) is highlighted, so Enter-and-type needs no
 * clicking at all.
 */
@Component({
  selector: 'app-conversation-bar',
  templateUrl: './conversation-bar.component.html',
  styleUrl: './conversation-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatMenuModule, MatTooltipModule, TranslocoModule],
})
export class ConversationBarComponent {
  private readonly conversation = inject(ConversationService);

  /** The editor view; `null` until the editor is ready. */
  readonly view = input<EditorView | null>(null);
  /** Bumped by the host on every editor update so the bar re-reads state. */
  readonly version = input(0);
  /** Read-only viewers see the cast but cannot add lines. */
  readonly disabled = input(false);
  /** Show the script (screenplay) layout instead of bubbles. */
  readonly scriptView = model(false);
  /** "Someone new" was pressed; the host opens the speaker picker here. */
  readonly addSomeone = output<DOMRect>();
  /** A story step was added and selected; the host opens its editor. */
  readonly stepAdded = output<void>();

  readonly cast = computed<CastMember[]>(() => {
    this.version();
    const view = this.view();
    if (!view) return [];
    return castOf(view.state.doc).map(speaker => {
      const name = this.conversation.displayName(speaker);
      return {
        speaker,
        key: speakerKey(speaker),
        name,
        initials: initialsFor(name),
        color: speakerColor(speaker),
      };
    });
  });

  /** Speaker of the line at the cursor, or whoever would answer next. */
  readonly activeKey = computed<string | null>(() => {
    this.version();
    const view = this.view();
    if (!view) return null;
    const { $from } = view.state.selection;
    const context = speechAt($from);
    const speaker = context
      ? speakerOf(context.node)
      : nextSpeakerAt(view.state.doc, $from.pos);
    return speaker ? speakerKey(speaker) : null;
  });

  /** Portraits by speaker key, filled in as they load. */
  readonly avatars = signal<Record<string, string>>({});

  constructor() {
    effect(() => {
      for (const member of this.cast()) {
        if (!member.speaker.id || member.key in this.avatars()) continue;
        void this.conversation.avatarUrl(member.speaker).then(url => {
          if (url) this.avatars.update(map => ({ ...map, [member.key]: url }));
        });
      }
    });
  }

  addLineFor(member: CastMember): void {
    this.run(addLine(member.speaker));
  }

  addDescription(): void {
    this.run(addDescription);
  }

  addSceneBreak(): void {
    this.run(addSceneBreak);
  }

  addChoice(): void {
    this.run(addChoice);
  }

  /** "Otherwise" only makes sense between an "only if" and its end. */
  protected readonly storyItems = computed(() => {
    this.version();
    const view = this.view();
    const inIf =
      !!view && openIfsAt(view.state.doc, view.state.selection.to) > 0;
    return inIf
      ? STORY_ITEMS
      : STORY_ITEMS.filter(({ kind }) => kind !== 'elseif' && kind !== 'else');
  });

  protected addStory(kind: StoryItem): void {
    if (kind === 'passage') {
      this.run(addPassage);
      return;
    }
    if (kind === 'else') {
      this.run(addElse);
      return;
    }
    this.run(kind === 'if' ? addIf : addStep(kind));
    if (!this.disabled()) this.stepAdded.emit();
  }

  /** Back to the text when the Story menu closes without a pick. */
  protected onStoryMenuClosed(reason: void | string): void {
    if (reason !== 'click') this.view()?.focus();
  }

  someoneNew(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement;
    this.addSomeone.emit(target.getBoundingClientRect());
  }

  private run(command: Command): void {
    const view = this.view();
    if (!view || this.disabled()) return;
    command(view.state, view.dispatch);
    view.focus();
  }
}
