import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
} from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';

import { NovelDesignerStore } from '../../visual-novel/novel-designer.store';
import { NovelPlayComponent } from '../../visual-novel/play/novel-play.component';

/** Plays the visual novel of a publish plan, as its own tab does. */
@Component({
  selector: 'app-novel-preview',
  imports: [NovelPlayComponent, TranslocoModule],
  providers: [NovelDesignerStore],
  template: `
    @if (store.novel()) {
      <app-novel-play />
    } @else {
      <p>{{ 'publish.planEditor.novel.nothing' | transloco }}</p>
    }
  `,
  styles: `
    :host {
      display: block;
      flex: 1;
      height: 100%;
      min-height: min(560px, 80vh);
    }

    p {
      padding: 24px;
      color: var(--sys-on-surface-variant);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NovelPreviewComponent {
  protected readonly store = inject(NovelDesignerStore);

  /** Element id of the visual novel; empty when the plan has none. */
  readonly novelId = input.required<string>();

  constructor() {
    effect(() => this.store.elementId.set(this.novelId()));
  }
}
