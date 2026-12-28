import { classifyFault } from '../../../../middleware/recoveryState.ts';
import { describeFault, markFault } from './managedFault.ts';

function isTemporaryFailure(error: unknown): boolean {
  if (error instanceof Error && 'code' in error && ['TIMEOUT', 'NETWORK_ERROR', 'SERVER_ERROR'].includes(String(error.code))) return true;
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
    return true;
  }
  if ('response' in error && error.response instanceof Response) {
    const { status } = error.response;
    return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
  }
  return false;
}

export function retryTemporary<T>(work: () => Promise<T>): Promise<T> {
  // The direct-operation comparison uses its existing retry policy.
  return runWithRetry(work, error => isTemporaryFailure(error) ? [] : null);
}

export function retryManaged<T>(work: () => Promise<T>): Promise<T> {
  return runWithRetry(work, error => {
    const fault = describeFault(error);
    if (classifyFault(fault, { retrySafe: true }).action !== 'retry') return null;
    return fault.events.filter(event => event === 'A1' || event === 'A2');
  });
}

async function runWithRetry<T>(
  work: () => Promise<T>, retryEvents: (error: unknown) => ReturnType<typeof describeFault>['events'] | null,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const events = retryEvents(error);
    if (!events) throw error;
    await new Promise(resolve => setTimeout(resolve, 500));
    try {
      return await work();
    } catch (last) {
      throw markFault(last, {}, events, { limit: 1, attempts: [{ error }, { error: last }] });
    }
  }
}
