import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AnimatedBackdropComponent } from '@components/animated-backdrop/animated-backdrop.component';
import { LegalLinksComponent } from '@components/legal-links/legal-links.component';
import { ServerInfoBubbleComponent } from '@components/server-info-bubble/server-info-bubble.component';
import { ThemeToggleComponent } from '@components/theme-toggle/theme-toggle.component';
import { TranslocoModule } from '@jsverse/transloco';
import { SystemConfigService } from '@services/core/system-config.service';

@Component({
  selector: 'app-approval-pending',
  imports: [
    AnimatedBackdropComponent,
    LegalLinksComponent,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    RouterLink,
    TranslocoModule,
    ServerInfoBubbleComponent,
    ThemeToggleComponent,
  ],
  templateUrl: './approval-pending.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './approval-pending.component.scss',
})
export class ApprovalPendingComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly systemConfigService = inject(SystemConfigService);

  username = '';
  name = '';
  userId = '';
  /** The registration was rejected by an administrator (not just pending). */
  rejected = false;

  ngOnInit(): void {
    const params = this.route.snapshot.queryParams;
    this.rejected = params['status'] === 'rejected';
    this.username = (params['username'] as string) || '';
    this.name = (params['name'] as string) || '';
    this.userId = (params['userId'] as string) || '';
  }

  get serverName(): string {
    return (
      this.systemConfigService.systemFeatures().defaultServerName || 'Inkweld'
    );
  }

  get displayName(): string {
    if (this.name?.trim()) {
      return this.name.trim();
    } else if (this.username?.trim()) {
      return this.username.trim();
    } else {
      return 'User';
    }
  }
}
