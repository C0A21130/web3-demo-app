import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyRetainedData } from '../src/components/token/managedEvidence.ts';
import { decideUploadFailure, safeErrorText, uploadMayBeAborted } from '../../middleware/recoveryState.ts';
import { enqueue } from '../../middleware/requestQueue.ts';
import { executionScope } from '../../middleware/pendingRequests.ts';

test('commit evidence requires a recursive application pin and readable bytes for both CIDs', async () => {
  const read = [];
  const check = { status: async () => new Map([['image', 'recursive'], ['metadata', 'recursive']]),
    read: async cid => { read.push(cid); if (cid === 'metadata') throw Error('missing block'); } };
  await assert.rejects(verifyRetainedData(check, ['image', 'metadata']), /missing block/);
  assert.deepEqual(read.sort(), ['image', 'metadata']);
  check.status = async () => new Map([['image', 'recursive'], ['metadata', 'direct']]);
  read.length = 0;
  await assert.rejects(verifyRetainedData(check, ['image', 'metadata']), /pin/);
  assert.deepEqual(read, []);
});

test('observed pin after loss is not evidence that the original pin request ended', () => {
  const unknown = decideUploadFailure('pin-writing', 'unknown');
  assert.equal(unknown, 'pin-unknown');
  assert.equal(uploadMayBeAborted(true, ['pinned', unknown]), false);
  assert.equal(uploadMayBeAborted(true, ['pinned', 'rejected']), true);
  assert.equal(uploadMayBeAborted(true, ['data-writing', 'not-started']), true);
  assert.equal(uploadMayBeAborted(true, []), false);
});

test('independent keys proceed while conflicting requests wait, including after failure', async () => {
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const order = [];
  const first = enqueue('nft-a', async () => { order.push('first'); await gate; throw Error('stop'); });
  const failed = assert.rejects(first, /stop/);
  const next = enqueue('nft-a', async () => order.push('revalidate'));
  await enqueue('nft-b', async () => { order.push('unrelated'); });
  assert.deepEqual(order, ['first', 'unrelated']);
  open();
  await Promise.all([failed, next]);
  assert.deepEqual(order, ['first', 'unrelated', 'revalidate']);
});

test('separate browser sessions get distinct scopes and an ordinary reload reuses the scope', () => {
  const makeStore = () => {
    const values = new Map();
    return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  };
  const a = makeStore();
  const b = makeStore();
  assert.equal(executionScope(a, () => 'first'), 'first');
  assert.equal(executionScope(a, () => 'same-tab-reload'), 'first');
  assert.equal(executionScope(b, () => 'second'), 'second');
});

test('recovery error text never includes the signed transaction payload', () => {
  const raw = '0x' + 'ab'.repeat(150);
  const message = safeErrorText(Error('failed transaction=' + raw));
  assert.equal(message, 'failed transaction=[redacted]');
});

test('queued update compares its fixed target with confirmed versions at both checks', async () => {
  const { validateAdmissionState, validateExecutionState } = await import('../../middleware/stateValidator.ts');
  const actor = 'owner';
  const before = { owner: actor, version: 1n, deleted: false };
  const after = { ...before, version: 3n };
  const execution = { operation: 'update', creatingOwner: null };

  assert.throws(() => validateAdmissionState(before, execution, 'update', actor, 1n), /バージョン/);
  const omitted = validateAdmissionState(before, execution, 'update', actor);
  assert.equal(omitted, 2n);
  assert.throws(() => validateExecutionState(after, 'update', actor, omitted), /バージョン/);
  assert.equal(validateAdmissionState(before, execution, 'update', actor, 4n), 4n);
  assert.equal(validateExecutionState(after, 'update', actor, 4n), 3n);
});

test('managed screen refresh preserves operation success, failure and unknown outcomes', async () => {
  const { ManagedFailure, describeFault, markFault, managedFailureText, runWithRefresh } =
    await import('../src/components/token/managedFault.ts');
  for (const result of ['compensated', 'held', 'complete']) {
    for (const refreshFails of [false, true]) {
      const original = new ManagedFailure({
        ...describeFault(markFault(Object.assign(new Error('ENOSPC: disk full'), { response: { status: 500 } }),
          { source: 'ipfs', step: 'save-metadata', phase: 'upload' })),
        result: result === 'complete' ? 'rejected' : result, error: 'ENOSPC: disk full',
      });
      const refreshError = Error('一覧取得失敗');
      const notifications = [];
      const work = runWithRefresh(async () => {
        if (result !== 'complete') throw original;
        notifications.push('CRUD成功');
      }, async () => {
        if (refreshFails) throw refreshError;
      }, error => notifications.push(error));
      if (result === 'complete') await work;
      else await assert.rejects(work, error => {
        assert.equal(error, original);
        assert.match(managedFailureText(error), /B3 · ipfs · save-metadata · upload/);
        assert.match(managedFailureText(error), /HTTP 500/);
        return true;
      });
      assert.deepEqual(notifications, [
        ...(result === 'complete' ? ['CRUD成功'] : []),
        ...(refreshFails ? [refreshError] : []),
      ]);
    }
  }
});

test('managed error display preserves site and cause while redacting secrets', async () => {
  const { ManagedFailure, describeFault, markFault, managedFailureText, recoveryResultText } =
    await import('../src/components/token/managedFault.ts');
  const raw = '0x' + 'ab'.repeat(80);
  const original = Error(`fault ${raw} token=rpcSecret Authorization: Bearer bearSecret https://alice:pw@kubo.local/pathKey`);
  const fault = describeFault(markFault(original, { source: 'blockchain', step: 'transaction-sign', phase: 'prepare' }));
  const error = new ManagedFailure({ ...fault, result: 'rejected', error: safeErrorText(original) });
  const displayed = managedFailureText(error);
  assert.match(displayed, /C4 · blockchain · transaction-sign · prepare/);
  assert.doesNotMatch(JSON.stringify(error) + displayed, /rpcSecret|bearSecret|alice|pathKey|abababab/);
  assert.match(recoveryResultText('id', 'create', 4n), /Create 操作失敗・補償済み/);
  assert.match(recoveryResultText('id', 'delete', 3n), /Delete 完了/);
});
