type Entry = { requestId: string; phase: 'queued' | 'running' };
type LocalStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function executionScope(storage: Pick<Storage, 'getItem' | 'setItem'>, generate: () => string) {
  const key = 'managed-nfts:execution-scope';
  const existing = storage.getItem(key);
  if (existing) return existing;
  const scope = generate();
  storage.setItem(key, scope);
  return scope;
}

export function pendingRequests<T extends Entry>(storage: LocalStore, key: string) {
  function list(): T[] {
    return JSON.parse(storage.getItem(key) ?? '[]') as T[];
  }

  function save(entries: T[]) {
    if (entries.length) storage.setItem(key, JSON.stringify(entries));
    else storage.removeItem(key);
  }

  function accept(entry: T) {
    try {
      save([...list(), entry]);
    } catch {
      throw new Error('待機要求を保存できません。画像のサイズまたはブラウザの保存容量を確認してください。');
    }
  }

  function start(id: string) {
    save(list().map(entry => entry.requestId === id ? { ...entry, phase: 'running' } : entry));
  }

  function wait(id: string) {
    save(list().map(entry => entry.requestId === id ? { ...entry, phase: 'queued' } : entry));
  }

  function finish(id: string) {
    save(list().filter(entry => entry.requestId !== id));
  }

  return { list, accept, start, wait, finish };
}
