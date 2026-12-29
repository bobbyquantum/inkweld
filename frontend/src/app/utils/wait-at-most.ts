/**
 * Wait for `work`, but no longer than `ms`. The work itself goes on; if it
 * fails while it is still being waited for, so does this.
 */
export async function waitAtMost(
  work: Promise<unknown>,
  ms: number
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
