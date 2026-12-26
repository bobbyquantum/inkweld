import { Clipboard } from '@angular/cdk/clipboard';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { SetupService } from '@services/core/setup.service';
import { copyText } from '@utils/copy-text';

/**
 * The address an MCP app connects to, with a copy button. Only for an Inkweld
 * Server profile: the caller decides whether MCP is available.
 */
@Component({
  selector: 'app-mcp-endpoint',
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './mcp-endpoint.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './mcp-endpoint.component.scss',
})
export class McpEndpointComponent {
  private readonly clipboard = inject(Clipboard);
  private readonly setupService = inject(SetupService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  protected readonly url = computed(
    () => `${this.setupService.getServerUrl() ?? ''}/api/v1/ai/mcp`
  );

  protected async copyUrl(): Promise<void> {
    let messageKey = 'settings.mcp.urlCopied';
    try {
      await copyText(this.url(), this.clipboard);
    } catch {
      messageKey = 'settings.mcp.copyFailed';
    }
    this.snackBar.open(
      this.transloco.translate(messageKey),
      this.transloco.translate('close'),
      { duration: 2000 }
    );
  }
}
