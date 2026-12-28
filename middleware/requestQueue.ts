/**
 * Runs requests in acceptance order for each key within one middleware instance.
 * The callback includes validation so it runs after all earlier requests finish.
 */
const tails = new Map<string, Promise<void>>();

export function enqueue<T>(key: string, execute: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const result = previous.then(execute);
  const tail = result.then(() => undefined, () => undefined);
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}

export function runWhenIdle<T>(key: string, execute: () => Promise<T>, whileBusy: () => T): Promise<T> {
  return tails.has(key) ? Promise.resolve(whileBusy()) : enqueue(key, execute);
}
