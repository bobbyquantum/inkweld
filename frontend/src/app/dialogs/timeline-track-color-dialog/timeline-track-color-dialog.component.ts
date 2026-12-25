import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TimelineColorPickerComponent } from '@components/timeline-color-picker/timeline-color-picker.component';
import { TranslocoModule } from '@jsverse/transloco';

export interface TimelineTrackColorDialogData {
  name: string;
  color: string;
}

/** Choose the colour of a timeline track. Closes with the colour if saved. */
@Component({
  selector: 'app-timeline-track-color-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatDialogModule,
    TimelineColorPickerComponent,
    TranslocoModule,
  ],
  templateUrl: './timeline-track-color-dialog.component.html',
  styleUrl: './timeline-track-color-dialog.component.scss',
})
export class TimelineTrackColorDialogComponent {
  protected readonly data =
    inject<TimelineTrackColorDialogData>(MAT_DIALOG_DATA);
  protected readonly color = signal(this.data.color);
}
