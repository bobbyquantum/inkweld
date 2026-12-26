import {
  fitsUsernameRule,
  isReservedUsername,
  USERNAME_MAX_LENGTH,
  usernameProblem,
} from './username-rules';

describe('fitsUsernameRule', () => {
  it.each(['abc', 'Octo-Cat_42', 'a'.repeat(USERNAME_MAX_LENGTH)])(
    'accepts %j',
    name => {
      expect(fitsUsernameRule(name)).toBe(true);
    }
  );

  it.each([
    'ab',
    'a'.repeat(USERNAME_MAX_LENGTH + 1),
    'alice/bob',
    'alice:bob',
    'alice\\bob',
    'alice bob',
    'alice.bob',
    'josé',
  ])('rejects %j', name => {
    expect(fitsUsernameRule(name)).toBe(false);
  });
});

describe('isReservedUsername', () => {
  it.each(['admin', 'Settings', 'PUBLIC', 'worldbuilding'])(
    'is true for %j',
    name => {
      expect(isReservedUsername(name)).toBe(true);
    }
  );

  it.each(['anna', 'admin2', 'worldbuilder', ''])('is false for %j', name => {
    expect(isReservedUsername(name)).toBe(false);
  });
});

describe('usernameProblem', () => {
  it.each(['anna-lee', 'Octo-Cat_42', 'al'])('finds none in %j', name => {
    expect(usernameProblem(name)).toBeNull();
  });

  it.each(['Anna Lee', 'müller', '小明', 'a/b', 'a:b', '50%', ''])(
    'names the characters in %j',
    name => {
      expect(usernameProblem(name)).toBe('characters');
    }
  );

  it('names a reserved name', () => {
    expect(usernameProblem('Public')).toBe('reserved');
  });
});
