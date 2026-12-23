import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule } from '@jsverse/transloco';

/** What the card shows about an event or era. */
export interface TimelineItemDetails {
  kind: 'event' | 'era';
  id: string;
  title: string;
  /** Formatted date, or "start – end". */
  date: string;
  color: string;
  /** Events only: the name of its track. */
  trackName?: string;
  description?: string;
  /** Events only: the element it is about, when that still exists. */
  linkedElementName?: string;
}

/** Details of the selected event or era, with what can be done to it. */
@Component({
  selector: 'app-timeline-item-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkTrapFocus,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
  ],
  templateUrl: './timeline-item-card.component.html',
  styleUrl: './timeline-item-card.component.scss',
  host: { '(keydown.escape)': '$event.stopPropagation(); closed.emit()' },
})
export class TimelineItemCardComponent {
  readonly item = input.required<TimelineItemDetails>();
  readonly canWrite = input(false);

  readonly edit = output();
  readonly duplicate = output();
  readonly remove = output();
  readonly zoomTo = output();
  readonly openElement = output();
  readonly closed = output();
}
