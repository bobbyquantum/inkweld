import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { ColorSwatchesComponent } from '@components/color-swatches/color-swatches.component';
import { TranslocoModule } from '@jsverse/transloco';

export interface CanvasColorDialogData {
  /** Dialog title */
  title: string;
  /** Whether to show fill color */
  showFill: boolean;
  /** Whether to show stroke color */
  showStroke: boolean;
  /** Current fill color */
  fill?: string;
  /** Current stroke color */
  stroke?: string;
  /** Whether the fill may be a gradient (closed shapes only) */
  allowGradientFill?: boolean;
  /** Whether the fill may be removed altogether */
  allowNoFill?: boolean;
}

/** What the user changed; a colour they left alone is absent. */
export interface CanvasColorDialogResult {
  /** The new fill, or null to remove it */
  fill?: string | null;
  stroke?: string;
}

@Component({
  selector: 'app-canvas-color-dialog',
  templateUrl: './canvas-color-dialog.component.html',
  styleUrls: ['./canvas-color-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    TranslocoModule,
    ColorSwatchesComponent,
  ],
})
export class CanvasColorDialogComponent {
  protected readonly data = inject<CanvasColorDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(
    MatDialogRef<CanvasColorDialogComponent, CanvasColorDialogResult>
  );

  protected selectedFill = this.data.fill ?? '';
  protected selectedStroke = this.data.stroke ?? '';

  onFillChange(color: string): void {
    this.selectedFill = color;
  }

  onNoFill(): void {
    this.selectedFill = '';
  }

  onStrokeChange(color: string): void {
    this.selectedStroke = color;
  }

  onCancel(): void {
    this.dialogRef.close();
  }

  onConfirm(): void {
    const result: CanvasColorDialogResult = {};
    if (this.selectedFill !== (this.data.fill ?? '')) {
      result.fill = this.selectedFill || null;
    }
    if (this.selectedStroke !== (this.data.stroke ?? '')) {
      result.stroke = this.selectedStroke;
    }
    this.dialogRef.close(result);
  }
}
