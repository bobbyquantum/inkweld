import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  type Announcement,
  type AnnouncementWithReadStatus,
} from '@services/announcement/announcement.service';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AnnouncementCardComponent } from './announcement-card.component';

describe('AnnouncementCardComponent', () => {
  let component: AnnouncementCardComponent;
  let fixture: ComponentFixture<AnnouncementCardComponent>;

  const mockAnnouncement: Announcement = {
    id: '1',
    title: 'Test Announcement',
    content: 'Test content',
    type: 'announcement',
    priority: 'normal',
    isPublic: true,
    publishedAt: '2025-01-01T00:00:00Z',
    expiresAt: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    createdBy: 'admin',
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AnnouncementCardComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    fixture = TestBed.createComponent(AnnouncementCardComponent);
    component = fixture.componentInstance;
    component.announcement = mockAnnouncement;
    fixture.detectChanges();
  });

  describe('isRead', () => {
    it('should return true for announcement without isRead property', () => {
      component.announcement = mockAnnouncement;
      expect(component.isRead).toBe(true);
    });
  });

  describe('typeLabel', () => {
    it('should return Maintenance for maintenance type', () => {
      component.announcement = { ...mockAnnouncement, type: 'maintenance' };
      expect(component.typeLabel).toBe('home.announcements.type.maintenance');
    });

    it('should return Update for update type', () => {
      component.announcement = { ...mockAnnouncement, type: 'update' };
      expect(component.typeLabel).toBe('home.announcements.type.update');
    });

    it('should return Announcement for announcement type', () => {
      component.announcement = { ...mockAnnouncement, type: 'announcement' };
      expect(component.typeLabel).toBe('home.announcements.type.announcement');
    });

    it('should return Announcement for unknown type', () => {
      component.announcement = {
        ...mockAnnouncement,
        type: 'unknown' as any,
      };
      expect(component.typeLabel).toBe('home.announcements.type.announcement');
    });
  });

  describe('priorityClass', () => {
    it('should return priority-normal for normal priority', () => {
      component.announcement = { ...mockAnnouncement, priority: 'normal' };
      expect(component.priorityClass).toBe('priority-normal');
    });
  });

  describe('onMarkAsRead', () => {
    it('should emit markAsRead when announcement is unread', () => {
      const announcementWithStatus: AnnouncementWithReadStatus = {
        ...mockAnnouncement,
        isRead: false,
        readAt: null,
      };
      component.announcement = announcementWithStatus;

      const emitSpy = vi.spyOn(component.markAsRead, 'emit');
      component.onMarkAsRead();

      expect(emitSpy).toHaveBeenCalledWith('1');
    });

    it('should not emit markAsRead when announcement is already read', () => {
      const announcementWithStatus: AnnouncementWithReadStatus = {
        ...mockAnnouncement,
        isRead: true,
        readAt: '2025-01-01T00:00:00Z',
      };
      component.announcement = announcementWithStatus;

      const emitSpy = vi.spyOn(component.markAsRead, 'emit');
      component.onMarkAsRead();

      expect(emitSpy).not.toHaveBeenCalled();
    });
  });
});
