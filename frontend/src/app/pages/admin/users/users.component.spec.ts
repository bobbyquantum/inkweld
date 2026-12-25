import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  Input,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { UserAvatarComponent } from '@components/user-avatar/user-avatar.component';
import { type User } from '@inkweld/model/user';
import { AdminService, type AdminUser } from '@services/admin/admin.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { of } from 'rxjs';
import { type MockedObject } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { overrideComponentOnce } from '../../../../testing/override-component-once';
import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AdminUsersComponent } from './users.component';

// Mock UserAvatarComponent to avoid HTTP calls
@Component({
  selector: 'app-user-avatar',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '',
})
class MockUserAvatarComponent {
  @Input() username?: string;
  @Input() size?: 'small' | 'medium' | 'large';
  @Input() hasAvatar?: boolean;
}

const MOCK_USERS: AdminUser[] = [
  {
    id: '1',
    username: 'admin',
    email: 'admin@test.com',
    enabled: true,
    approved: true,
    isAdmin: true,
    githubId: null,
  },
  {
    id: '2',
    username: 'user1',
    email: 'user1@test.com',
    enabled: true,
    approved: true,
    isAdmin: false,
    githubId: null,
  },
  {
    id: '3',
    username: 'disabled',
    email: 'disabled@test.com',
    enabled: false,
    approved: true,
    isAdmin: false,
    githubId: null,
  },
];

const MOCK_PENDING: AdminUser[] = [
  {
    id: '4',
    username: 'pending',
    email: 'pending@test.com',
    enabled: true,
    approved: false,
    isAdmin: false,
    githubId: null,
  },
];

const MOCK_REJECTED: AdminUser = {
  id: '5',
  username: 'rejected',
  email: 'rejected@test.com',
  enabled: true,
  approved: false,
  rejectedAt: 1_790_000_000,
  isAdmin: false,
  githubId: null,
};

const CURRENT_USER: User = {
  id: '1',
  username: 'admin',
  name: 'Admin User',
  enabled: true,
  isAdmin: true,
};

describe('AdminUsersComponent', () => {
  overrideComponentOnce(AdminUsersComponent, {
    remove: { imports: [UserAvatarComponent, MatSnackBarModule] },
    add: { imports: [MockUserAvatarComponent] },
  });

  let component: AdminUsersComponent;
  let fixture: ComponentFixture<AdminUsersComponent>;
  let adminServiceMock: {
    users: ReturnType<typeof signal<AdminUser[]>>;
    pendingUsers: ReturnType<typeof signal<AdminUser[]>>;
    totalUsers: ReturnType<typeof signal<number>>;
    hasMoreUsers: ReturnType<typeof signal<boolean>>;
    isLoading: ReturnType<typeof signal<boolean>>;
    isLoadingMore: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<Error | null>>;
    listUsers: ReturnType<typeof vi.fn>;
    listPendingUsers: ReturnType<typeof vi.fn>;
    loadAllUsers: ReturnType<typeof vi.fn>;
    approveUser: ReturnType<typeof vi.fn>;
    rejectUser: ReturnType<typeof vi.fn>;
    enableUser: ReturnType<typeof vi.fn>;
    disableUser: ReturnType<typeof vi.fn>;
    setUserAdmin: ReturnType<typeof vi.fn>;
    deleteUser: ReturnType<typeof vi.fn>;
  };
  let userServiceMock: {
    currentUser: ReturnType<typeof signal<User | null>>;
    getMode: ReturnType<typeof vi.fn>;
  };
  let snackBarMock: MockedObject<MatSnackBar>;
  let dialogMock: {
    open: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    adminServiceMock = {
      users: signal<AdminUser[]>(MOCK_USERS),
      pendingUsers: signal<AdminUser[]>(MOCK_PENDING),
      totalUsers: signal(MOCK_USERS.length),
      hasMoreUsers: signal(false),
      isLoading: signal(false),
      isLoadingMore: signal(false),
      error: signal<Error | null>(null),
      listUsers: vi.fn().mockResolvedValue({
        users: MOCK_USERS,
        total: MOCK_USERS.length,
        hasMore: false,
      }),
      listPendingUsers: vi.fn().mockResolvedValue(undefined),
      loadAllUsers: vi.fn().mockResolvedValue(undefined),
      approveUser: vi.fn().mockResolvedValue(undefined),
      rejectUser: vi.fn().mockResolvedValue(undefined),
      enableUser: vi.fn().mockResolvedValue(undefined),
      disableUser: vi.fn().mockResolvedValue(undefined),
      setUserAdmin: vi.fn().mockResolvedValue(undefined),
      deleteUser: vi.fn().mockResolvedValue(undefined),
    };

    userServiceMock = {
      currentUser: signal<User | null>(CURRENT_USER),
      getMode: vi.fn().mockReturnValue('online'),
    };

    snackBarMock = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;

    dialogMock = {
      open: vi.fn().mockReturnValue({
        afterClosed: () => of(true),
      }),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AdminUsersComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: AdminService, useValue: adminServiceMock },
        { provide: UnifiedUserService, useValue: userServiceMock },
        { provide: MatSnackBar, useValue: snackBarMock },
        { provide: MatDialog, useValue: dialogMock },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    })
      // MatSnackBarModule provides MatSnackBar at component level, which would
      // out-rank the TestBed mock — drop the module so the root mock is used.
      .compileComponents();

    fixture = TestBed.createComponent(AdminUsersComponent);
    component = fixture.componentInstance;
  }, 10000);

  it('should load users on init', { timeout: 5000 }, async () => {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));

    // Component now uses loadAllUsers which combines listUsers and listPendingUsers
    expect(adminServiceMock.loadAllUsers).toHaveBeenCalled();
  });

  it('keeps the total of everyone while a search is on', async () => {
    await component.loadUsers();
    expect(component.allUsersCount()).toBe(3);

    component.searchQuery.set('user1');
    adminServiceMock.totalUsers.set(1);
    await component.loadUsers();
    expect(component.allUsersCount()).toBe(3);
    expect(component.totalUsers()).toBe(1);
  });

  it('counts a deleted user out while a search is on', async () => {
    await component.loadUsers();
    component.searchQuery.set('user1');
    adminServiceMock.totalUsers.set(0);

    await component.deleteUser(MOCK_USERS[1]);

    expect(component.allUsersCount()).toBe(2);
  });

  it('should compute active users correctly', { timeout: 5000 }, () => {
    fixture.detectChanges();

    const activeUsers = component.activeUsers();
    expect(activeUsers).toHaveLength(2); // admin and user1
    expect(activeUsers.every(u => u.approved && u.enabled)).toBe(true);
  });

  it('should compute disabled users correctly', { timeout: 5000 }, () => {
    fixture.detectChanges();

    const disabledUsers = component.disabledUsers();
    expect(disabledUsers).toHaveLength(1);
    expect(disabledUsers[0].username).toBe('disabled');
  });

  it('should compute admin users correctly', { timeout: 5000 }, () => {
    fixture.detectChanges();

    const adminUsers = component.adminUsers();
    expect(adminUsers).toHaveLength(1);
    expect(adminUsers[0].username).toBe('admin');
  });

  it('should identify current user', { timeout: 5000 }, () => {
    fixture.detectChanges();

    expect(component.isCurrentUser(MOCK_USERS[0])).toBe(true); // admin
    expect(component.isCurrentUser(MOCK_USERS[1])).toBe(false); // user1
  });

  it('should return correct status class for users', { timeout: 5000 }, () => {
    fixture.detectChanges();

    expect(component.getUserStatusClass(MOCK_USERS[0])).toBe('admin');
    expect(component.getUserStatusClass(MOCK_USERS[1])).toBe('active');
    expect(component.getUserStatusClass(MOCK_USERS[2])).toBe('disabled');
    expect(component.getUserStatusClass(MOCK_PENDING[0])).toBe('pending');
    expect(component.getUserStatusClass(MOCK_REJECTED)).toBe('rejected');
  });

  it('should return correct status label for users', { timeout: 5000 }, () => {
    fixture.detectChanges();

    expect(component.getUserStatusLabel(MOCK_USERS[0])).toBe('Admin');
    expect(component.getUserStatusLabel(MOCK_USERS[1])).toBe('Active');
    expect(component.getUserStatusLabel(MOCK_USERS[2])).toBe('Disabled');
    expect(component.getUserStatusLabel(MOCK_PENDING[0])).toBe('Pending');
    expect(component.getUserStatusLabel(MOCK_REJECTED)).toBe('Rejected');
  });

  it('shows a rejected user in the all-users list with a Rejected chip', async () => {
    adminServiceMock.users.set([...MOCK_USERS, MOCK_REJECTED]);
    component.selectedTab.set(1);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const card = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="user-card-rejected"]'
    );
    expect(card?.classList).toContain('rejected');
    expect(
      card?.querySelector('[data-testid="user-status-chip"]')?.textContent
    ).toContain('Rejected');
  });

  it('should still offer approval for a rejected user', async () => {
    fixture.detectChanges();

    await component.approveUser(MOCK_REJECTED);

    expect(adminServiceMock.approveUser).toHaveBeenCalledWith('5');
  });

  it('should approve user after confirmation', { timeout: 5000 }, async () => {
    fixture.detectChanges();

    await component.approveUser(MOCK_PENDING[0]);

    expect(dialogMock.open).toHaveBeenCalled();
    expect(adminServiceMock.approveUser).toHaveBeenCalledWith('4');
  });

  it(
    'should not approve user if dialog cancelled',
    { timeout: 5000 },
    async () => {
      dialogMock.open.mockReturnValue({
        afterClosed: () => of(false),
      });
      fixture.detectChanges();

      await component.approveUser(MOCK_PENDING[0]);

      expect(adminServiceMock.approveUser).not.toHaveBeenCalled();
    }
  );

  it('should reject user after confirmation', { timeout: 5000 }, async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    });
    fixture.detectChanges();

    await component.rejectUser(MOCK_PENDING[0]);

    expect(adminServiceMock.rejectUser).toHaveBeenCalledWith('4');
  });

  it('should enable user', { timeout: 5000 }, async () => {
    fixture.detectChanges();

    await component.enableUser(MOCK_USERS[2]); // disabled user

    expect(adminServiceMock.enableUser).toHaveBeenCalledWith('3');
  });

  it('should disable user after confirmation', { timeout: 5000 }, async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    });
    fixture.detectChanges();

    await component.disableUser(MOCK_USERS[1]); // user1, not current user

    expect(adminServiceMock.disableUser).toHaveBeenCalledWith('2');
  });

  it('should not allow disabling current user', { timeout: 5000 }, async () => {
    fixture.detectChanges();

    await component.disableUser(MOCK_USERS[0]); // admin = current user

    expect(adminServiceMock.disableUser).not.toHaveBeenCalled();
  });

  it(
    'should toggle admin status after confirmation',
    { timeout: 5000 },
    async () => {
      dialogMock.open.mockReturnValue({
        afterClosed: () => of(true),
      });
      fixture.detectChanges();

      await component.toggleAdmin(MOCK_USERS[1]); // user1, grant admin

      expect(adminServiceMock.setUserAdmin).toHaveBeenCalledWith('2', true);
    }
  );

  it(
    'should not allow changing own admin status',
    { timeout: 5000 },
    async () => {
      fixture.detectChanges();

      await component.toggleAdmin(MOCK_USERS[0]); // admin = current user

      expect(adminServiceMock.setUserAdmin).not.toHaveBeenCalled();
    }
  );

  it('should delete user after confirmation', { timeout: 5000 }, async () => {
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    });
    fixture.detectChanges();

    await component.deleteUser(MOCK_USERS[1]); // user1

    expect(adminServiceMock.deleteUser).toHaveBeenCalledWith('2');
  });

  it('should not allow deleting current user', { timeout: 5000 }, async () => {
    fixture.detectChanges();

    await component.deleteUser(MOCK_USERS[0]); // admin = current user

    expect(adminServiceMock.deleteUser).not.toHaveBeenCalled();
  });

  it('should handle error when approving user fails', async () => {
    adminServiceMock.approveUser.mockRejectedValue(new Error('Failed'));
    fixture.detectChanges();

    await component.approveUser(MOCK_PENDING[0]);

    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Failed to approve user',
      'Close',
      expect.any(Object)
    );
  });

  it('should handle error when rejecting user fails', async () => {
    adminServiceMock.rejectUser.mockRejectedValue(new Error('Failed'));
    dialogMock.open.mockReturnValue({
      afterClosed: () => of(true),
    });
    fixture.detectChanges();

    await component.rejectUser(MOCK_PENDING[0]);

    expect(snackBarMock.open).toHaveBeenCalledWith(
      'Failed to reject user',
      'Close',
      expect.any(Object)
    );
  });
});
