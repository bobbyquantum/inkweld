import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule } from '@jsverse/transloco';

import type { TimelineItemDetails } from '../item-card/timeline-item-card.component';

/** Everything on the timeline in order, to search and jump to. */
@Component({
  selector: 'app-timeline-event-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
  ],
  templateUrl: './timeline-event-list.component.html',
  styleUrl: './timeline-event-list.component.scss',
})
export class TimelineEventListComponent {
  /** Events and eras, earliest first. */
  readonly items = input.required<readonly TimelineItemDetails[]>();
  readonly selectedId = input<string | null>(null);

  readonly picked = output<TimelineItemDetails>();
  readonly closed = output();

  protected readonly query = signal('');

  protected readonly matches = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return this.items();
    return this.items().filter(item => {
      const text = [
        item.title,
        item.date,
        item.trackName,
        item.linkedElementName,
        item.description,
      ]
        .join(' ')
        .toLowerCase();
      return words.every(word => text.includes(word));
    });
  });
}
