/**
 * Run something while no other window of the app runs it under the same name.
 * Without https the browser has no locks that other windows see: then it runs
 * straight away.
 */
export function withLock<T>(name: string, run: () => Promise<T>): Promise<T> {
  const locks = navigator.locks as LockManager | undefined;
  return locks ? locks.request(name, run) : run();
}
