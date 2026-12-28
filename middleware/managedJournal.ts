import type { UploadStage } from './recoveryState.ts';

const uploadStages = new Set<UploadStage>([
  'not-started', 'data-writing', 'data-written', 'data-unknown', 'pin-writing', 'pin-unknown', 'pinned', 'rejected',
]);
const attemptId = /^0x[0-9a-f]{64}$/i;

function readJson(raw: string | null): unknown {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function validStages(value: unknown): value is UploadStage[] {
  return Array.isArray(value) && value.length === 2 && value.every(stage => uploadStages.has(stage));
}

export function readUploadProgress(raw: string | null) {
  const value = readJson(raw);
  if (validStages(value)) return { stages: value };
  if (!value || typeof value !== 'object' || !('epoch' in value) || !('stages' in value)) return null;
  if (typeof value.epoch !== 'string' || !validStages(value.stages)) return null;
  const confirmed = 'confirmed' in value && typeof value.confirmed === 'string' && attemptId.test(value.confirmed)
    ? value.confirmed : undefined;
  return { epoch: value.epoch, stages: value.stages, confirmed };
}

export function readUnpinPreparation(raw: string | null) {
  const value = readJson(raw);
  if (!value || typeof value !== 'object' || !('epoch' in value) || !('attempt' in value)) return null;
  if (typeof value.epoch !== 'string' || typeof value.attempt !== 'string' || !attemptId.test(value.attempt)) return null;
  const confirmed = 'confirmed' in value && typeof value.confirmed === 'string' && attemptId.test(value.confirmed)
    ? value.confirmed : undefined;
  return { epoch: value.epoch, attempt: value.attempt, confirmed };
}

export function managedJournal(storage: Storage, scope: string) {
  const prefix = scope.slice(0, scope.lastIndexOf(':') + 1);
  const keys = () => Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((entry): entry is string => Boolean(entry?.startsWith(prefix)));

  function recorded(suffix: string, value: string) {
    return keys().some(entry => entry.endsWith(suffix) && storage.getItem(entry) === value);
  }

  function recoverableIds(): string[] {
    const requestId = /^0x[0-9a-f]{64}$/i;
    return keys().flatMap(entry => {
      if (entry.endsWith(':managed-request')) return [storage.getItem(entry) ?? ''];
      if (entry.endsWith(':waiting')) {
        const waiting: Array<{ requestId: string }> = JSON.parse(storage.getItem(entry) ?? '[]');
        return waiting.map(item => item.requestId);
      }
      return [entry.match(/:(?:compensation|unpin|repair):(0x[0-9a-f]{64})(?::|$)/i)?.[1] ?? ''];
    }).filter(id => requestId.test(id));
  }

  function clearProgress(id: string) {
    for (const entry of keys()) {
      if ((entry.endsWith(':managed-request') && storage.getItem(entry) === id) ||
        [':upload:', ':upload-details:', ':compensation:'].some(type => entry.endsWith(type + id)) ||
        [':unpin:', ':repair:'].some(type => entry.includes(type + id + ':'))) {
        storage.removeItem(entry);
      }
    }
  }

  return { keys, recorded, recoverableIds, clearProgress };
}
