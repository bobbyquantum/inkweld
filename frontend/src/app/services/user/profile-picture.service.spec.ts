import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UsersService } from '@inkweld/index';
import { LoggerService } from '@services/core/logger.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { defer, of, Subject, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { ProfilePictureService } from './profile-picture.service';
import { UnifiedUserService } from './unified-user.service';
import { UserService } from './user.service';

const RED = new Blob(['red'], { type: 'image/png' });
const BLUE = new Blob(['blu'], { type: 'image/png' });

/** How the server says that somebody has no picture. */
const NONE = new HttpErrorResponse({
  status: 404,
  error: new Blob(['{"error":"Avatar not found"}']),
});

describe('ProfilePictureService', () => {
  let service: ProfilePictureService;
  /** What this browser keeps, by username */
  let kept: Map<string, Blob>;
  let ask: Mock<(username: string) => unknown>;
  const mode = signal<'local' | 'cloud' | 'server'>('server');
  const isVisitor = signal(false);
  const profile = signal('srv:1:');

  const localStorage = {
    getUserAvatar: vi.fn<LocalStorageService['getUserAvatar']>(),
    saveUserAvatar: vi.fn<LocalStorageService['saveUserAvatar']>(),
    deleteUserAvatar: vi.fn<LocalStorageService['deleteUserAvatar']>(),
  };
  const userService = {
    uploadAvatar: vi.fn<UserService['uploadAvatar']>(),
    deleteAvatar: vi.fn<UserService['deleteAvatar']>(),
  };
  const updateUser = vi.fn<UnifiedUserService['updateUser']>();
  const currentUser = vi.fn();
  const warn = vi.fn<LoggerService['warn']>();
  /** Which file each address belongs to */
  let files: Map<string, Blob>;

  beforeEach(() => {
    vi.resetAllMocks();
    kept = new Map();
    files = new Map();
    mode.set('server');
    isVisitor.set(false);
    profile.set('srv:1:');
    localStorage.getUserAvatar.mockImplementation(name =>
      Promise.resolve(kept.get(name) ?? null)
    );
    localStorage.saveUserAvatar.mockImplementation((name, file) => {
      kept.set(name, file);
      return Promise.resolve();
    });
    localStorage.deleteUserAvatar.mockImplementation(name => {
      kept.delete(name);
      return Promise.resolve();
    });
    userService.uploadAvatar.mockReturnValue(of({}));
    userService.deleteAvatar.mockReturnValue(of({}));
    updateUser.mockResolvedValue();
    currentUser.mockReturnValue({ username: 'ada' });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(file => {
      const address = `blob:${files.size}`;
      files.set(address, file as Blob);
      return address;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(address => {
      files.delete(address);
    });
    ask = vi.fn<(username: string) => unknown>(() => throwError(() => NONE));
    TestBed.configureTestingModule({
      providers: [
        { provide: UsersService, useValue: { getUserAvatar: ask } },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: LoggerService, useValue: { warn } },
        {
          provide: PublicProjectContextService,
          useValue: { active: isVisitor, serverUrl: () => 'https://ink.test' },
        },
        {
          provide: StorageContextService,
          useValue: { prefixKey: (key: string) => profile() + key },
        },
        {
          provide: UnifiedUserService,
          useValue: { currentUser, getMode: mode, updateUser },
        },
        { provide: UserService, useValue: userService },
      ],
    });
    service = TestBed.inject(ProfilePictureService);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** The picture that is shown: null for none, undefined when nobody knows. */
  const shown = (name = 'ada') => {
    const address = service.addressOf(name)();
    return address ? files.get(address) : address;
  };

  /** Let as much time go by as the server's answer counts. */
  const later = () => vi.setSystemTime(Date.now() + 5 * 60_000);

  it('knows nothing before it has looked', () => {
    expect(shown()).toBeUndefined();
  });

  describe('without a server', () => {
    beforeEach(() => mode.set('local'));

    it('shows the picture that is on the device', async () => {
      kept.set('ada', RED);
      await service.look('ada');

      expect(shown()).toBe(RED);
      expect(ask).not.toHaveBeenCalled();
    });

    it.each(['local', 'cloud'] as const)(
      'shows none when there is none (%s)',
      async profileMode => {
        mode.set(profileMode);
        await service.look('ada');

        expect(shown()).toBeNull();
        expect(ask).not.toHaveBeenCalled();
      }
    );

    it('shows none when the device cannot be read', async () => {
      localStorage.getUserAvatar.mockRejectedValue(new Error('no storage'));
      await service.look('ada');

      expect(shown()).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it('changes and removes it on the device alone', async () => {
      const file = new File([RED], 'me.png', { type: 'image/png' });
      await service.change(file);
      expect(kept.get('ada')).toBe(file);
      expect(shown()).toBe(file);
      expect(updateUser).toHaveBeenLastCalledWith({ hasAvatar: true });

      await service.change(null);
      expect(kept.size).toBe(0);
      expect(shown()).toBeNull();
      expect(updateUser).toHaveBeenLastCalledWith({ hasAvatar: false });
      expect(userService.uploadAvatar).not.toHaveBeenCalled();
      expect(userService.deleteAvatar).not.toHaveBeenCalled();
    });

    it('says when the device does not take it, and keeps the earlier one', async () => {
      kept.set('ada', RED);
      await service.look('ada');
      localStorage.saveUserAvatar.mockRejectedValue(new Error('full'));

      await expect(service.change(new File([BLUE], 'me.png'))).rejects.toThrow(
        'full'
      );
      expect(shown()).toBe(RED);
      expect(updateUser).not.toHaveBeenCalled();
    });
  });

  describe('with a server', () => {
    it('shows its copy at once and asks the server meanwhile', async () => {
      kept.set('ada', RED);
      const answer = new Subject<Blob>();
      ask.mockReturnValue(answer);
      const look = service.look('ada');
      await vi.waitFor(() => expect(ask).toHaveBeenCalledWith('ada'));
      expect(shown()).toBe(RED);

      answer.next(BLUE);
      answer.complete();
      await look;
      expect(shown()).toBe(BLUE);
      expect(kept.get('ada')).toBe(BLUE);
      // The earlier address isn't needed any more
      expect([...files.values()]).toEqual([BLUE]);
    });

    it('leaves everything alone when the picture is still the same', async () => {
      kept.set('ada', RED);
      ask.mockReturnValue(of(new Blob(['red'], { type: 'image/png' })));
      await service.look('ada');

      expect(shown()).toBe(RED);
      expect(files.size).toBe(1);
      expect(localStorage.saveUserAvatar).not.toHaveBeenCalled();
    });

    it.each(['reb', 'red and more'])(
      'sees that another one is another one, although it begins the same: %s',
      async content => {
        const other = new Blob([content], { type: 'image/png' });
        kept.set('ada', RED);
        ask.mockReturnValue(of(other));
        await service.look('ada');

        expect(shown()).toBe(other);
      }
    );

    it('takes the picture away when its owner has removed it', async () => {
      kept.set('ada', RED);
      await service.look('ada');

      expect(shown()).toBeNull();
      expect(kept.size).toBe(0);
      expect(files.size).toBe(0);
    });

    it('keeps a picture that it has not seen before', async () => {
      ask.mockReturnValue(of(RED));
      const look = service.look('ada');
      // Neither a picture nor a pattern until the answer is there
      expect(shown()).toBeUndefined();
      await look;

      expect(shown()).toBe(RED);
      expect(kept.get('ada')).toBe(RED);
    });

    it('deletes nothing for somebody who never had one', async () => {
      await service.look('ada');

      expect(shown()).toBeNull();
      expect(localStorage.deleteUserAvatar).not.toHaveBeenCalled();
    });

    it.each([
      ['there is no connection', new HttpErrorResponse({ status: 0 })],
      ['it is stopped', new HttpErrorResponse({ status: 502 })],
      [
        'it has a fault',
        new HttpErrorResponse({
          status: 500,
          error: new Blob(['{"error":"Internal server error"}']),
        }),
      ],
      [
        'a proxy answers for it',
        new HttpErrorResponse({
          status: 404,
          error: new Blob(['404 page not found']),
        }),
      ],
      [
        'a proxy answers in JSON',
        new HttpErrorResponse({ status: 404, error: new Blob(['{}']) }),
      ],
    ])('keeps the copy when %s, and asks again', async (_why, error) => {
      kept.set('ada', RED);
      ask.mockReturnValue(throwError(() => error));
      await service.look('ada');
      await service.look('ada');

      expect(shown()).toBe(RED);
      expect(kept.get('ada')).toBe(RED);
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'the sign-in page of a network',
        new Blob(['<p>'], { type: 'text/html' }),
      ],
      ['nothing', new Blob([], { type: 'image/png' })],
    ])('does not take %s for a picture', async (_what, answer) => {
      kept.set('ada', RED);
      ask.mockReturnValue(of(answer));
      await service.look('ada');
      expect(shown()).toBe(RED);

      await service.look('ben');
      expect(shown('ben')).toBeNull();
      expect(kept.has('ben')).toBe(false);
    });

    it('draws the pattern for a name that the API refuses', async () => {
      ask.mockImplementation(() => {
        throw new Error('Not a URL path segment');
      });
      await service.look('..');
      expect(shown('..')).toBeNull();
    });

    it('asks once for everybody who waits, and again after a while', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      let requests = 0;
      ask.mockImplementation(() =>
        defer(() => {
          requests++;
          return of(RED);
        })
      );
      await Promise.all([service.look('ada'), service.look('ada')]);
      await service.look('ada');
      expect(requests).toBe(1);

      later();
      await service.look('ada');
      expect(requests).toBe(2);
    });

    it('shows a picture although this browser cannot keep a copy', async () => {
      localStorage.saveUserAvatar.mockRejectedValue(new Error('full'));
      ask.mockReturnValue(of(RED));
      await service.look('ada');

      expect(shown()).toBe(RED);
      expect(warn).toHaveBeenCalled();
    });

    it('uploads another picture and shows it everywhere', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      kept.set('ada', RED);
      ask.mockReturnValue(of(RED));
      await service.look('ada');
      later();
      const file = new File([BLUE], 'me.png', { type: 'image/png' });
      await service.change(file);

      expect(userService.uploadAvatar).toHaveBeenCalledWith(file);
      expect(shown()).toBe(file);
      expect(kept.get('ada')).toBe(file);
      expect(updateUser).toHaveBeenCalledWith({ hasAvatar: true });
      // The server has just had its say
      await service.look('ada');
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('is not undone by an answer from before the change', async () => {
      const answer = new Subject<Blob>();
      ask.mockReturnValue(answer);
      const look = service.look('ada');
      await vi.waitFor(() => expect(ask).toHaveBeenCalled());
      const file = new File([BLUE], 'me.png', { type: 'image/png' });
      await service.change(file);
      answer.next(RED);
      answer.complete();
      await look;

      expect(shown()).toBe(file);
      expect(kept.get('ada')).toBe(file);
    });

    it('is not undone by an answer that is still being compared', async () => {
      kept.set('ada', RED);
      const old = new Blob(['old'], { type: 'image/png' });
      let finish = (): void => {};
      const read = vi.spyOn(old, 'arrayBuffer').mockReturnValue(
        new Promise(resolve => {
          finish = () => resolve(new ArrayBuffer(3));
        })
      );
      ask.mockReturnValue(of(old));
      const look = service.look('ada');
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      const file = new File([BLUE], 'me.png', { type: 'image/png' });
      await service.change(file);
      finish();
      await look;

      expect(shown()).toBe(file);
      expect(kept.get('ada')).toBe(file);
    });

    it('is not undone by an answer that comes while it is being kept', async () => {
      const answer = new Subject<Blob>();
      ask.mockReturnValue(answer);
      const look = service.look('ada');
      await vi.waitFor(() => expect(ask).toHaveBeenCalled());
      let finish = (): void => {};
      localStorage.saveUserAvatar.mockImplementationOnce((name, copy) => {
        kept.set(name, copy);
        return new Promise(resolve => {
          finish = resolve;
        });
      });
      const file = new File([BLUE], 'me.png', { type: 'image/png' });
      const change = service.change(file);
      await vi.waitFor(() => expect(kept.size).toBe(1));
      answer.next(RED);
      answer.complete();
      await look;
      finish();
      await change;

      expect(shown()).toBe(file);
      expect(kept.get('ada')).toBe(file);
    });

    it('is not undone by a copy that was read before the change', async () => {
      let finish = (_copy: Blob | null): void => {};
      localStorage.getUserAvatar.mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve;
        })
      );
      const look = service.look('ada');
      await service.change(null);
      finish(RED);
      await look;

      expect(shown()).toBeNull();
    });

    it('has another picture although this browser cannot keep a copy', async () => {
      localStorage.saveUserAvatar.mockRejectedValue(new Error('full'));
      const file = new File([BLUE], 'me.png', { type: 'image/png' });
      await service.change(file);

      expect(shown()).toBe(file);
      expect(updateUser).toHaveBeenCalledWith({ hasAvatar: true });
    });

    it('removes the picture from the server and the device', async () => {
      kept.set('ada', RED);
      ask.mockReturnValue(of(RED));
      await service.look('ada');
      await service.change(null);

      expect(userService.deleteAvatar).toHaveBeenCalled();
      expect(userService.uploadAvatar).not.toHaveBeenCalled();
      expect(shown()).toBeNull();
      expect(kept.size).toBe(0);
      expect(updateUser).toHaveBeenCalledWith({ hasAvatar: false });
    });

    it.each([
      ['uploadAvatar', new File([BLUE], 'me.png')],
      ['deleteAvatar', null],
    ] as const)('changes nothing when %s fails', async (method, file) => {
      kept.set('ada', RED);
      ask.mockReturnValue(of(RED));
      await service.look('ada');
      userService[method].mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 500 }))
      );

      await expect(service.change(file)).rejects.toThrow();
      expect(shown()).toBe(RED);
      expect(kept.get('ada')).toBe(RED);
      expect(updateUser).not.toHaveBeenCalled();
    });

    it('needs somebody whose picture it is', async () => {
      currentUser.mockReturnValue(null);
      await expect(service.change(null)).rejects.toThrow('No user logged in');
      expect(userService.deleteAvatar).not.toHaveBeenCalled();
    });

    it('tells two profiles apart when it goes on in another one', async () => {
      const answer = new Subject<Blob>();
      ask.mockReturnValueOnce(answer);
      const look = service.look('ada');
      await vi.waitFor(() => expect(ask).toHaveBeenCalled());
      profile.set('srv:2:');
      answer.next(RED);
      answer.complete();
      await look;

      // It was the answer of the other profile's server
      expect(shown()).toBeUndefined();
      expect(kept.size).toBe(0);
      await service.look('ada');
      expect(shown()).toBeNull();
    });
  });

  it("asks a public project's server and keeps nothing of it", async () => {
    isVisitor.set(true);
    ask.mockReturnValue(of(RED));
    await service.look('ada');

    expect(shown()).toBe(RED);
    expect(localStorage.getUserAvatar).not.toHaveBeenCalled();
    expect(localStorage.saveUserAvatar).not.toHaveBeenCalled();

    // Somebody else can have that name on the server of this profile
    isVisitor.set(false);
    expect(shown()).toBeUndefined();
  });
});
