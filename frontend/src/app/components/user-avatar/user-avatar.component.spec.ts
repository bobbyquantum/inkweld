import { inputBinding, signal, type WritableSignal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ProfilePictureService } from '@services/user/profile-picture.service';
import { generateFracticonDataURL } from 'fracticons';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UserAvatarComponent } from './user-avatar.component';

describe('UserAvatarComponent', () => {
  /** Where each person's picture can be shown from */
  let addresses: Map<string, WritableSignal<string | null | undefined>>;
  let look: Mock<ProfilePictureService['look']>;
  const username = signal('ada');
  const hasAvatar = signal<boolean | undefined>(undefined);
  const size = signal<'small' | 'large'>('small');
  let fixture: ComponentFixture<UserAvatarComponent>;

  const addressOf = (name: string) => {
    const address =
      addresses.get(name) ?? signal<string | null | undefined>(undefined);
    addresses.set(name, address);
    return address;
  };
  const page = () => fixture.nativeElement as HTMLElement;
  const image = () => page().querySelector('img');

  beforeEach(async () => {
    addresses = new Map();
    look = vi.fn<ProfilePictureService['look']>().mockImplementation(name => {
      addressOf(name)();
      return Promise.resolve();
    });
    username.set('ada');
    hasAvatar.set(undefined);
    size.set('small');
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), UserAvatarComponent],
      providers: [
        { provide: ProfilePictureService, useValue: { addressOf, look } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(UserAvatarComponent, {
      bindings: [
        inputBinding('username', username),
        inputBinding('hasAvatar', hasAvatar),
        inputBinding('size', size),
      ],
    });
    fixture.detectChanges();
  });

  it('looks for the picture once', async () => {
    await fixture.whenStable();

    expect(look.mock.calls).toEqual([['ada']]);
    expect(page().querySelector('.skeleton')).toBeTruthy();
    expect(image()).toBeNull();
  });

  it('shows the picture, and another one as soon as there is one', () => {
    addressOf('ada').set('blob:red');
    fixture.detectChanges();
    expect(image()?.getAttribute('src')).toBe('blob:red');
    expect(image()?.alt).toBe('ada avatar');

    addressOf('ada').set('blob:blue');
    fixture.detectChanges();
    expect(image()?.getAttribute('src')).toBe('blob:blue');
    // What has been found is no reason to look again
    expect(look).toHaveBeenCalledOnce();
  });

  it('draws a pattern from the name of somebody without a picture', () => {
    addressOf('ada').set(null);
    fixture.detectChanges();
    const adasPattern = image()?.getAttribute('src');
    expect(adasPattern).toMatch(/^data:image/);

    username.set('ben');
    addressOf('ben').set(null);
    fixture.detectChanges();
    expect(image()?.getAttribute('src')).toMatch(/^data:image/);
    expect(image()?.getAttribute('src')).not.toBe(adasPattern);
  });

  it.each([
    ['small', 64],
    ['large', 256],
  ] as const)('draws a round pattern for a %s one', (name, width) => {
    size.set(name);
    addressOf('ada').set(null);
    fixture.detectChanges();

    expect(image()?.getAttribute('src')).toBe(
      generateFracticonDataURL('ada', { size: width, circular: true })
    );
  });

  it('follows the name', () => {
    addressOf('ben').set('blob:ben');
    username.set('ben');
    fixture.detectChanges();

    expect(look.mock.calls).toEqual([['ada'], ['ben']]);
    expect(image()?.getAttribute('src')).toBe('blob:ben');
  });

  it('asks nobody about somebody who is known to have no picture', () => {
    look.mockClear();
    hasAvatar.set(false);
    username.set('ben');
    fixture.detectChanges();
    expect(look).not.toHaveBeenCalled();
    expect(image()?.getAttribute('src')).toMatch(/^data:image/);

    // They have just chosen their first one
    addressOf('ben').set('blob:first');
    hasAvatar.set(true);
    fixture.detectChanges();
    expect(look).toHaveBeenCalledWith('ben');
    expect(image()?.getAttribute('src')).toBe('blob:first');
  });

  it('names the placeholder drawing when there is no username to draw from', () => {
    look.mockClear();
    username.set('');
    fixture.detectChanges();

    const svg = page().querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.querySelector('title')?.textContent).toBe(' avatar');
    expect(look).not.toHaveBeenCalled();
  });
});
