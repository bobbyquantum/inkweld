import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  Input,
  Output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import type {
  Announcement,
  AnnouncementWithReadStatus,
} from '@services/announcement/announcement.service';

@Component({
  selector: 'app-announcement-card',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatChipsModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './announcement-card.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './announcement-card.component.scss',
})
export class AnnouncementCardComponent {
  @Input({ required: true }) announcement!:
    Announcement | AnnouncementWithReadStatus;
  @Input() showReadStatus = false;
  @Input() compact = false;

  @Output() markAsRead = new EventEmitter<string>();

  get isRead(): boolean {
    return 'isRead' in this.announcement ? this.announcement.isRead : true;
  }

  get typeIcon(): string {
    switch (this.announcement.type) {
      case 'maintenance':
        return 'build';
      case 'update':
        return 'update';
      case 'announcement':
      default:
        return 'campaign';
    }
  }

  /** Translation key of the announcement's kind */
  get typeLabel(): string {
    switch (this.announcement.type) {
      case 'maintenance':
        return 'home.announcements.type.maintenance';
      case 'update':
        return 'home.announcements.type.update';
      case 'announcement':
      default:
        return 'home.announcements.type.announcement';
    }
  }

  get priorityClass(): string {
    return `priority-${this.announcement.priority}`;
  }

  onMarkAsRead(): void {
    if (!this.isRead) {
      this.markAsRead.emit(this.announcement.id);
    }
  }
}
