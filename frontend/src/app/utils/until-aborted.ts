/**
 * Does something for as long as somebody waits for it. What has been begun goes
 * on when they give up, unless it looks at the signal itself.
 *
 * @throws The reason of the signal, as soon as that is aborted.
 */
export async function untilAborted<T>(
  work: () => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  signal.throwIfAborted();
  const over = new AbortController();
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), {
      signal: over.signal,
    });
  });
  try {
    const result = await Promise.race([work(), aborted]);
    signal.throwIfAborted();
    return result;
  } finally {
    over.abort();
  }
}
