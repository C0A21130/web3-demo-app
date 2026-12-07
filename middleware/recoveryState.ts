import type { Observation } from '../frontend/src/components/token/managedFault.ts';

export type UploadStage =
  | 'not-started' | 'data-writing' | 'data-written' | 'data-unknown'
  | 'pin-writing' | 'pin-unknown' | 'pinned' | 'rejected';

export function decideUploadFailure(stage: 'data-writing' | 'pin-writing', outcome: Observation['outcome']): UploadStage {
  if (outcome === 'failed' || outcome === 'not-sent') return 'rejected';
  return stage === 'data-writing' ? 'data-unknown' : 'pin-unknown';
}

export function hasStorageFailure(causes: Observation['causes']) {
  return causes.some(({ code, name, message }) =>
    /ENOSPC|EDQUOT|EACCES|EPERM|no space left|disk quota|permission denied|access denied|read.only file system|insufficient storage/i
      .test(`${code ?? ''} ${name ?? ''} ${message}`));
}

function hasTemporaryCause(fault: Observation) {
  return fault.events.includes('A1') || fault.events.includes('A3') ||
    (fault.source === 'blockchain' || fault.source === 'ipfs') && fault.causes.some(({ code, name, message }) =>
      name === 'TimeoutError' ||
      /^(TIMEOUT|NETWORK_ERROR|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|UND_ERR_SOCKET)$/.test(String(code)) ||
      /fetch failed|failed to fetch|networkerror|network request failed|\bload failed|timed?\s*out|socket hang up|connection (?:reset|refused|closed)|temporary gateway failure/i.test(message));
}

type RecoveryContext = {
  retrySafe?: boolean;
  canCompensate?: boolean;
  pendingOutcome?: boolean;
  inCompensation?: boolean;
  settled?: boolean;
};

export function classifyFault(fault: Observation, context: RecoveryContext = {}) {
  const events = fault.events;
  let kind: 'temporary' | 'permanent' | 'order' | 'compensation-failed' | 'retry-exhausted' | 'undefined';
  if (context.inCompensation || events.includes('C2')) kind = 'compensation-failed';
  else if (events.includes('C3')) kind = 'retry-exhausted';
  else if (events.includes('C1')) kind = 'order';
  else if (events.some(event => event === 'B1' || event === 'B2' || event === 'B4')
    || events.includes('B3') && hasStorageFailure(fault.causes)) kind = 'permanent';
  else if (hasTemporaryCause(fault)) kind = 'temporary';
  else kind = 'undefined';

  const outcome = fault.receiptStatus === 0 ? 'failed' : fault.outcome;
  const action = kind === 'temporary' && context.retrySafe && !context.pendingOutcome && outcome !== 'failed' ? 'retry'
    : kind === 'compensation-failed' ? 'reconcile'
    : context.pendingOutcome ? 'reconcile'
    : context.canCompensate ? 'compensate'
    : outcome === 'unknown' && !context.settled ? 'reconcile'
    : 'propagate';
  return { kind, outcome, action };
}

export function uploadMayBeAborted(started: boolean, stages: UploadStage[]): boolean {
  return !started || (stages.length === 2 && stages.every(stage => stage !== 'pin-writing' && stage !== 'pin-unknown'));
}

export function safeErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/(?:0x|\b)[0-9a-f]{64,}\b/gi, '[redacted]')
    .replace(/\bBearer\s+[\w.+/=-]+/gi, 'Bearer [redacted]')
    .replace(/((?:["']?(?:authorization|private[_ -]?key|password|api[_ -]?key|access[_ -]?token|rpc[_ -]?token|token|secret|mnemonic)["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;}]+)/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s"']+/gi, url => {
      try { return new URL(url).origin; } catch { return '[redacted URL]'; }
    })
    .slice(0, 600);
}
