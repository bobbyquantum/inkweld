import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ProjectStateService } from '../../services/project/project-state.service';
import { TagService } from '../../services/tag/tag.service';
import {
  TagEditorDialogComponent,
  type TagEditorDialogData,
} from './tag-editor-dialog.component';

describe('TagEditorDialogComponent', () => {
  let component: TagEditorDialogComponent;
  let fixture: ComponentFixture<TagEditorDialogComponent>;
  let dialogRefMock: { close: Mock };

  const canWrite = signal(true);

  const mockDialogData: TagEditorDialogData = {
    elementId: 'element-123',
    elementName: 'Test Element',
  };

  beforeEach(async () => {
    dialogRefMock = { close: vi.fn() };
    canWrite.set(true);

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TagEditorDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: MAT_DIALOG_DATA, useValue: mockDialogData },
        { provide: ProjectStateService, useValue: { canWrite } },
        {
          provide: TagService,
          useValue: {
            getTagsForElement: vi.fn().mockReturnValue([]),
            getAllTags: vi.fn().mockReturnValue([]),
            allTags: vi.fn().mockReturnValue([]),
            getResolvedTagsForElement: vi.fn().mockReturnValue([]),
            getAvailableTagsForElement: vi.fn().mockReturnValue([]),
            addTagToElement: vi.fn().mockResolvedValue(undefined),
            removeTagFromElement: vi.fn().mockResolvedValue(undefined),
            createTag: vi.fn().mockResolvedValue({ id: 'new-tag' }),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TagEditorDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should have dialog data', () => {
    expect(component.data.elementId).toBe('element-123');
    expect(component.data.elementName).toBe('Test Element');
  });

  it('should let only members who can write add tags', () => {
    const input = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="tag-chip-input"]'
      );
    expect(input()).not.toBeNull();

    canWrite.set(false);
    fixture.detectChanges();
    expect(input()).toBeNull();
  });

  it('should close dialog when close is called', () => {
    component.close();
    expect(dialogRefMock.close).toHaveBeenCalled();
  });
});
