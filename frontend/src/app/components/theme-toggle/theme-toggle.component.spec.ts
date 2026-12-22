import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ThemeService } from '@themes/theme.service';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ThemeToggleComponent } from './theme-toggle.component';

describe('ThemeToggleComponent', () => {
  let component: ThemeToggleComponent;
  let fixture: ComponentFixture<ThemeToggleComponent>;
  let themeServiceMock: { update: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    themeServiceMock = {
      update: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ThemeToggleComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ThemeService, useValue: themeServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ThemeToggleComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('onThemeChange', () => {
    it('should call themeService.update with light-theme', () => {
      component.onThemeChange('light-theme');
      expect(themeServiceMock.update).toHaveBeenCalledWith('light-theme');
    });
  });
});
