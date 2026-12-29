/**
 * Runs the action behind a slide toggle, then shows the value that was
 * actually saved.
 *
 * A toggle moves as soon as it is clicked. When the user then cancels the
 * confirmation, or the save fails, the bound value never changed, so Angular
 * has nothing to write back and the toggle would stay in the wrong position.
 */
export async function settleToggle(
  toggle: { checked: boolean },
  action: Promise<void>,
  saved: () => boolean
): Promise<void> {
  await action;
  toggle.checked = saved();
}

/** The same for a drop-down list that saves a choice at once. */
export async function settleSelect<T>(
  select: { value: T },
  action: Promise<void>,
  saved: () => T
): Promise<void> {
  await action;
  select.value = saved();
}
