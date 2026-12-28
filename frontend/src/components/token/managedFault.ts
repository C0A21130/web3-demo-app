import { hasStorageFailure, safeErrorText } from '../../../../middleware/recoveryState.ts';

type EventId = 'A1' | 'A2' | 'A3' | 'B1' | 'B2' | 'B3' | 'B4' | 'C1' | 'C2' | 'C3' | 'C4';

type FaultSite = {
  source?: 'blockchain' | 'ipfs' | 'middleware';
  step?: string;
  rpc?: string;
  endpoint?: string;
  phase?: string;
  operation?: string;
  tokenId?: string;
  cid?: string;
  requestId?: string;
  hash?: string;
  outcome?: 'not-sent' | 'failed' | 'unknown';
  expected?: string;
  actual?: string;
  completedCids?: string[];
  remainingCids?: string[];
  receiptStatus?: number | null;
};

type RetryTrace = { limit: number; attempts: { error?: unknown }[] };
type FaultDetails = { site: FaultSite; events: EventId[]; retry?: RetryTrace; prior?: unknown };
const details = new WeakMap<object, FaultDetails>();

function object(error: unknown): Record<string, unknown> | undefined {
  return error && typeof error === 'object' ? error as Record<string, unknown> : undefined;
}

function chain(error: unknown): unknown[] {
  const result: unknown[] = [];
  while (error !== undefined && error !== null && !result.includes(error) && result.length < 8) {
    result.push(error);
    const info = object(error);
    error = info?.cause ?? object(info?.info)?.error ?? info?.error;
  }
  return result;
}

export function markFault(error: unknown, site: FaultSite = {}, events: EventId[] = [], retry?: RetryTrace, prior?: unknown) {
  const failure = object(error) ? error as object : Object.assign(new Error(safeErrorText(error)), { cause: error });
  const current = chain(failure).flatMap(cause => {
    const key = object(cause);
    const found = key && details.get(key);
    return found ? [found] : [];
  })[0];
  details.set(failure, {
    site: { ...site, ...current?.site, ...(site.outcome === 'failed' ? { outcome: 'failed' } : {}) },
    events: [...new Set([...(current?.events ?? []), ...events])],
    retry: retry ?? current?.retry,
    prior: prior ?? current?.prior,
  });
  return failure;
}

export async function atFaultSite<T>(site: FaultSite, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw markFault(error, site);
  }
}

export function requireOrder(condition: boolean, site: FaultSite, message: string) {
  if (!condition) throw markFault(new Error(message), { source: 'middleware', outcome: 'not-sent', ...site }, ['C1']);
}

export function observationOrigin(url: string) {
  try { return new URL(url).origin; } catch { return undefined; }
}

function snapshot(error: unknown) {
  const info = object(error);
  const response = object(info?.response);
  const status = response?.status ?? response?.statusCode ?? info?.status ?? info?.statusCode;
  return {
    name: typeof info?.name === 'string' ? safeErrorText(info.name) : undefined,
    code: typeof info?.code === 'string' ? safeErrorText(info.code) : typeof info?.code === 'number' ? info.code : undefined,
    status: typeof status === 'number' ? status : undefined,
    message: typeof info?.message === 'string' ? safeErrorText(info.message) : safeErrorText(error),
  };
}

function signals(error: unknown) {
  return chain(error).map(snapshot);
}

function networkFailure(error: unknown) {
  return signals(error).some(({ name, code, status, message }) =>
    name === 'TimeoutError' || /^(TIMEOUT|NETWORK_ERROR|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|UND_ERR_SOCKET)$/.test(String(code))
    || [408, 502, 503, 504].includes(status ?? 0)
    || /(?:fetch failed|failed to fetch|networkerror|network request failed|timed?\s*out|socket hang up|HTTP (?:502|503|504)|connection (?:reset|refused|closed))/i.test(message));
}

export type Observation = FaultSite & {
  events: EventId[];
  causes: ReturnType<typeof snapshot>[];
  retry?: { limit: number; count: number; attempts: ReturnType<typeof snapshot>[] };
  prior?: Observation;
};

export function describeFault(error: unknown, defaults: FaultSite = {}, includePrior = true): Observation {
  const observed = chain(error).flatMap(cause => {
    const key = object(cause);
    const found = key && details.get(key);
    return found ? [found] : [];
  })[0];
  const site = { ...defaults, ...observed?.site };
  const receipt = chain(error).map(cause => object(object(cause)?.receipt)).find(value => typeof value?.status === 'number');
  if (site.receiptStatus === undefined && typeof receipt?.status === 'number') site.receiptStatus = receipt.status;
  const causes = signals(error);
  const events = new Set<EventId>(observed?.events);
  const matches = (pattern: RegExp) => causes.some(cause => pattern.test(`${cause.code ?? ''} ${cause.name ?? ''} ${cause.message}`));
  if (site.source === 'blockchain') {
    const timedOut = site.rpc && matches(/\b(?:TIMEOUT|TimeoutError|ETIMEDOUT)\b|timed?\s*out|deadline exceeded/i);
    if (timedOut) events.add('A1');
    if (matches(/insufficient_funds|insufficient funds|out of gas|intrinsic gas too low|gas required exceeds|exceeds block gas limit/i)) {
      events.add('B1');
      events.delete('B2');
    } else if (site.receiptStatus === 0 || (!timedOut && matches(/CALL_EXCEPTION|execution reverted|\brevert(?:ed)?\b/i))) {
      events.add('B2');
    }
  }
  if (site.source === 'ipfs') {
    if (networkFailure(error) && (matches(/TIMEOUT|NETWORK_ERROR|TimeoutError|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|UND_ERR_SOCKET|timed?\s*out|fetch failed|failed to fetch|networkerror|socket|connection/i)
      || causes.some(cause => cause.status === 408))) events.add('A2');
    if (hasStorageFailure(causes)
      || causes.some(cause => cause.status === 401 || cause.status === 403)) events.add('B3');
    if (matches(/hash mismatch|hash verification failed|ERR_HASH_MISMATCH|block.*hash.*mismatch/i)) events.add('B4');
  }
  const retry = observed?.retry;
  if (retry) {
    events.add('C3');
    if (retry.attempts.every(attempt => networkFailure(attempt.error))) events.add('A3');
  }
  if (!events.size) events.add('C4');
  return {
    ...site,
    events: [...events],
    causes,
    retry: retry && { limit: retry.limit, count: retry.attempts.length - 1,
      attempts: retry.attempts.map(attempt => ({ ...snapshot(attempt.error), causes: signals(attempt.error) })) },
    prior: includePrior && observed?.prior ? describeFault(observed.prior, defaults, false) : undefined,
  };
}


export type FailureObservation = Omit<Observation, 'requestId' | 'operation'> & {
  requestId?: string | null;
  operation?: string | null;
  result: 'unrecoverable' | 'compensated' | 'held' | 'rejected';
  committed?: boolean;
  error: string;
  classification: ReturnType<typeof import('../../../../middleware/recoveryState.ts').classifyFault>;
};

export class ManagedFailure extends Error {
  readonly cause: unknown;
  readonly observation: FailureObservation;
  readonly related: Observation[];

  constructor(observation: FailureObservation, related: Observation[] = []) {
    const { result, committed, operation, outcome } = observation;
    const label = result === 'held'
      ? committed ? operation === 'delete' ? '削除確定・後処理未完了' : 'チェーン確定・確認未完了'
        : outcome === 'failed' || outcome === 'not-sent' ? '操作失敗・回復未完了' : '結果不明・処理保留'
      : { unrecoverable: '実行記録を確認できません', compensated: '操作失敗・補償済み', rejected: '操作を拒否しました' }[result];
    super(`${label}。${observation.error}`);
    this.cause = observation.prior ?? observation.causes[0];
    this.observation = observation;
    this.related = related;
  }
}

export function managedFailureText(error: unknown): string {
  if (!(error instanceof ManagedFailure)) return safeErrorText(error);
  const format = (fault: Observation | FailureObservation): string => {
    const location = [fault.requestId, fault.operation, fault.tokenId && `NFT #${fault.tokenId}`,
      fault.events.join('/'), fault.source, fault.step, fault.rpc === fault.step ? undefined : fault.rpc, fault.phase].filter(Boolean);
    const causes = fault.causes.map(cause => [cause.code, cause.status && `HTTP ${cause.status}`, cause.message].filter(Boolean).join(' '));
    return [...location, ...new Set(causes), fault.retry && `再試行 ${fault.retry.count}/${fault.retry.limit}`,
      fault.prior && `元の障害 ${format(fault.prior)}`].filter(Boolean).join(' · ');
  };
  return [safeErrorText(error), ...(error.related.length ? error.related : [error.observation]).map(format)].filter(Boolean).join('\n');
}

export async function runWithRefresh(
  work: () => Promise<void>, refresh: () => Promise<void>, onRefreshFailure: (error: unknown) => void,
) {
  try {
    await work();
  } finally {
    try { await refresh(); } catch (error) { onRefreshFailure(error); }
  }
}

export function recoveryResultText(requestId: string, operation: string, phase: bigint) {
  const label = { create: 'Create', update: 'Update', delete: 'Delete' }[operation] ?? operation;
  return `${requestId} ${label} ${phase === 4n ? '操作失敗・補償済み' : '完了'}`;
}
