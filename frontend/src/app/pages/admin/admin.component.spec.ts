import { BreakpointObserver, type BreakpointState } from '@angular/cdk/layout';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  ChangeDetectionStrategy,
  Component,
  Input,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type User } from '@inkweld/model/user';
import { SystemConfigService } from '@services/core/system-config.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UserMenuComponent } from '../../components/user-menu/user-menu.component';
import { AdminComponent } from './admin.component';

// Mock UserMenuComponent to avoid UserAvatarComponent's HTTP calls
@Component({
  selector: 'app-user-menu',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockUserMenuComponent {
  @Input() miniMode?: boolean;
  @Input() user?: User | null;
}

const CURRENT_USER: User = {
  id: '1',
  username: 'admin',
  name: 'Admin User',
  enabled: true,
};

describe('AdminComponent', () => {
  let component: AdminComponent;
  let fixture: ComponentFixture<AdminComponent>;
  let narrow: BehaviorSubject<BreakpointState>;
  let userServiceMock: {
    currentUser: ReturnType<typeof signal<User | null>>;
    getMode: ReturnType<typeof vi.fn>;
  };
  let systemConfigMock: {
    isAiKillSwitchEnabled: ReturnType<typeof signal<boolean>>;
  };

  beforeEach(async () => {
    narrow = new BehaviorSubject<BreakpointState>({
      matches: false,
      breakpoints: {},
    });
    userServiceMock = {
      currentUser: signal<User | null>(CURRENT_USER),
      getMode: vi.fn().mockReturnValue('online'),
    };

    systemConfigMock = {
      isAiKillSwitchEnabled: signal(false),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AdminComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        provideRouter([
          { path: '', redirectTo: 'users', pathMatch: 'full' },
          { path: 'users', component: AdminComponent },
          { path: 'settings', component: AdminComponent },
        ]),
        { provide: UnifiedUserService, useValue: userServiceMock },
        { provide: SystemConfigService, useValue: systemConfigMock },
        {
          provide: BreakpointObserver,
          useValue: { observe: () => narrow.asObservable() },
        },
      ],
    })
      .overrideComponent(AdminComponent, {
        remove: { imports: [UserMenuComponent] },
        add: { imports: [MockUserMenuComponent] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(AdminComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should have current user from service', () => {
    expect(component.currentUser()).toEqual(CURRENT_USER);
  });

  it('should handle null current user', () => {
    userServiceMock.currentUser.set(null);
    expect(component.currentUser()).toBeNull();
  });

  it('should expose kill switch status', () => {
    expect(component.isAiKillSwitchEnabled()).toBe(false);
    systemConfigMock.isAiKillSwitchEnabled.set(true);
    expect(component.isAiKillSwitchEnabled()).toBe(true);
  });

  describe('navigation', () => {
    const byTestId = (id: string): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${id}"]`
      );
    const isOpen = (): boolean =>
      byTestId('admin-nav-users')!
        .closest('mat-sidenav')!
        .classList.contains('mat-drawer-opened');

    it('stays open beside the page on a wide screen', () => {
      expect(byTestId('admin-nav-toggle')).toBeNull();
      expect(isOpen()).toBe(true);
    });

    it('opens from a menu button on a narrow screen and closes on a choice', async () => {
      narrow.next({ matches: true, breakpoints: {} });
      await fixture.whenStable();
      expect(isOpen()).toBe(false);

      byTestId('admin-nav-toggle')!.click();
      await fixture.whenStable();
      expect(isOpen()).toBe(true);

      byTestId('admin-nav-settings')!.click();
      await fixture.whenStable();
      expect(isOpen()).toBe(false);
    });
  });
});
