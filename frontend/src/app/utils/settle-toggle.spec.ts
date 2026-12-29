import { settleSelect, settleToggle } from './settle-toggle';

describe('settleToggle', () => {
  it('moves the toggle back when the value was not saved', async () => {
    const toggle = { checked: false };

    await settleToggle(toggle, Promise.resolve(), () => true);

    expect(toggle.checked).toBe(true);
  });

  it('reads the saved value only after the action is done', async () => {
    const toggle = { checked: true };
    let saved = false;
    const action = Promise.resolve().then(() => {
      saved = true;
    });

    await settleToggle(toggle, action, () => saved);

    expect(toggle.checked).toBe(true);
  });
});

describe('settleSelect', () => {
  it('goes back to the saved choice when the new one was refused', async () => {
    const select = { value: 'off' };

    await settleSelect(select, Promise.resolve(), () => 'enforce');

    expect(select.value).toBe('enforce');
  });
});
