import { CdkConnectedOverlay, OverlayModule } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import type { TimePoint, TimeSystem } from '@models/time-system';

import type { PickedDate } from '../picked-date';
import { TimePointPickerPanelComponent } from '../time-point-picker-panel/time-point-picker-panel.component';

/** A calendar button that opens the date picker next to it. */
@Component({
  selector: 'app-time-point-pick-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    OverlayModule,
    TimePointPickerPanelComponent,
    TooltipAriaLabelDirective,
  ],
  templateUrl: './time-point-pick-button.component.html',
  styleUrl: './time-point-pick-button.component.scss',
})
export class TimePointPickButtonComponent {
  /** Calendars to choose from; the picker offers a choice when several. */
  readonly systems = input.required<readonly TimeSystem[]>();
  /** The calendar to start in. */
  readonly systemId = input.required<string>();
  readonly value = input<TimePoint | null>(null);
  /** Offer "approximate" dates. */
  readonly allowCirca = input(false);
  readonly allowClear = input(false);
  readonly disabled = input(false);
  /** Tooltip and accessible name. */
  readonly label = input.required<string>();
  readonly testId = input('date-pick');

  readonly picked = output<PickedDate>();
  readonly cleared = output<void>();

  protected readonly open = signal(false);

  private readonly overlay = viewChild(CdkConnectedOverlay);

  /** Keep the picker on screen as it changes size. */
  protected reposition(): void {
    this.overlay()?.overlayRef?.updatePosition();
  }

  protected toggle(event: Event): void {
    // Inside a form field, a click on the suffix would focus the text input.
    event.stopPropagation();
    this.open.update(open => !open);
  }

  protected close(): void {
    this.open.set(false);
  }
}
