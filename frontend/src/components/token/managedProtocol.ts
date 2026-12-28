import {
  Contract, getAddress, hexlify, isError, keccak256, MaxUint256, randomBytes, toUtf8Bytes, Transaction, ZeroAddress, ZeroHash,
  type HDNodeWallet, type TransactionRequest, type Wallet,
} from 'ethers';
import managed from '../../../abi/ManagedMiddleware.json';
import { retryManaged } from './retryTemporary';
import { managedIpfsAdapter } from './managedIpfsAdapter';
import { atFaultSite, describeFault, ManagedFailure, markFault, observationOrigin, requireOrder, type FailureObservation } from './managedFault';
import { verifyRetainedData } from './managedEvidence';
import { classifyFault, decideUploadFailure, safeErrorText, uploadMayBeAborted, type UploadStage } from '../../../../middleware/recoveryState';
import { managedJournal, readUnpinPreparation, readUploadProgress } from '../../../../middleware/managedJournal';
import { managedBlockchainAdapter, type ManagedRequest as Request } from './managedBlockchainAdapter';

const operations = { create: 0, update: 1, delete: 2 } as const;
type Operation = keyof typeof operations;
type Phase = 'prepared' | 'cleanup' | 'verifying';
type Outbox = { hash: string; signed: string; requestId?: string; method?: string };
export type RecoveryNotice = (requestId: string, operation: string, phase: bigint) => void;
export type UploadInput = { name: string; description: string; image: File | null };
class InvalidRecoveryRecord extends Error {}
class StartupRecoveryFailure extends Error {
  readonly cause: unknown;

  constructor(readonly failures: unknown[]) {
    super(`起動時の回復を保留しています。 ${[...new Set(failures.map(safeErrorText))].join(' ')}`);
    this.cause = failures[0];
  }
}

export async function connectManagedProtocol(wallet: Wallet | HDNodeWallet, address: string, endpoint: string, key: string) {
  if (!wallet.provider) return null;
  const provider = wallet.provider;
  const contract = new Contract(address, managed.abi, wallet);
  const blockchain = managedBlockchainAdapter(provider, contract);
  let scope: string;
  try {
    scope = await blockchain.readRpc('ipfsScope', () => contract.ipfsScope());
  } catch (error) {
    if (isError(error, 'CALL_EXCEPTION') || isError(error, 'BAD_DATA')) return null;
    throw error;
  }
  const chainId = (await blockchain.readRpc('eth_chainId', () => provider.getNetwork())).chainId;
  const ipfs = managedIpfsAdapter(endpoint, chainId, address);
  const requestKey = `${key}:managed-request`;
  const outboxKey = `${key}:managed-send`;
  const errorKey = `${key}:managed-error`;
  const readOutbox = (): Outbox | null => JSON.parse(localStorage.getItem(outboxKey) ?? 'null');
  const hasLocalExecutionRecord = () => Boolean(readOutbox() || localStorage.getItem(requestKey));
  const { keys: storageKeys, recorded, recoverableIds, clearProgress } = managedJournal(localStorage, key);

  // Tabs can share a saved session scope. Recovery needs exclusive access to that
  // scope before using a checkpoint that still permits its original caller to write.
  async function withExecution<T>(
    run: (exclusive: boolean) => Promise<T>, executionKey = key, onBusy: () => T = () => {
      throw new Error('同じ実行記録を使用中の処理があります。回復を保留します。');
    },
  ): Promise<T> {
    const locks = globalThis.navigator?.locks;
    if (!locks) return run(false);
    return await locks.request(executionKey, { ifAvailable: true }, lock => lock ? run(true) : onBusy());
  }

  async function checkOtherOutboxes(recoverConfirmed = false) {
    for (const entry of storageKeys()) {
      if (entry === outboxKey || !entry.endsWith(':managed-send')) continue;
      const raw = localStorage.getItem(entry);
      if (!raw) continue;
      const pending: Outbox = JSON.parse(raw);
      const signed = Transaction.from(pending.signed);
      if (signed.hash !== pending.hash || signed.from !== wallet.address
        || signed.chainId !== chainId || signed.to !== getAddress(address)) {
        throw new Error('別の実行記録の取引内容を確認できません。');
      }
      const receipt = await blockchain.receipt(pending.hash);
      if (receipt && recoverConfirmed) {
        const executionKey = entry.slice(0, -':managed-send'.length);
        const tx = contract.interface.parseTransaction({ data: signed.data });
        const id = pending.requestId ?? localStorage.getItem(`${executionKey}:managed-request`);
        if (!tx || typeof id !== 'string' || tx.args[0] !== id || signed.value !== 0n ||
          (pending.method !== undefined && tx.name !== pending.method)) continue;
        await withExecution(async exclusive => {
          if (exclusive && localStorage.getItem(entry) === raw) {
            await finalizeOutbox({ ...pending, requestId: id, method: tx.name }, receipt.status, executionKey);
          }
        }, executionKey, () => undefined);
      } else if (!receipt && await blockchain.readRpc('eth_getTransactionCount',
        () => provider.getTransactionCount(wallet.address, 'latest')) <= signed.nonce) {
        throw new Error('別の実行記録に未確定のBesu取引があります。先に元の取引を照合してください。');
      }
    }
  }

  function uploadProgress(id: string, executionKey = key) {
    return readUploadProgress(localStorage.getItem(`${executionKey}:upload-details:${id}`));
  }

  function uploadCheckpoint(id: string, item: Request, executionKey: string) {
    if (localStorage.getItem(`${executionKey}:managed-request`) !== id || item.actor !== wallet.address) return;
    const progress = uploadProgress(id, executionKey);
    if (progress?.epoch === item.epoch.toString() && progress.confirmed && progress.stages.every(stage =>
      stage === 'not-started' || stage === 'data-written' || stage === 'pinned' || stage === 'rejected')) {
      return progress.confirmed;
    }
  }

  function canAbortUpload(id: string, item: Request) {
    return !item.uploadStarted || recorded(`:upload:${id}`, 'acknowledged');
  }

  function clearUpload(id: string) {
    localStorage.removeItem(`${key}:upload:${id}`);
    localStorage.removeItem(`${key}:upload-details:${id}`);
  }

  async function protocolRevision(): Promise<bigint> {
    return blockchain.readRpc('protocolRevision', () => contract.protocolRevision()).catch(error => {
      if (isError(error, 'CALL_EXCEPTION') || isError(error, 'BAD_DATA')) {
        throw Object.assign(new Error('安全監査後のManagedMiddlewareを接続してください。現在のアドレスでは書き込みを保留します。'), { cause: error });
      }
      throw error;
    });
  }

  async function checkNode() {
    const revision = await protocolRevision();
    if (revision !== 4n && revision !== 5n && revision !== 6n) throw new Error('接続先のManagedMiddlewareの改訂に対応していません。');
    if (await ipfs.identify() !== scope) throw new Error('登録されたKuboと接続先が一致しません。');
    return revision;
  }

  async function committedVersion(id: string, item: Request) {
    if (item.operation === BigInt(operations.update) && await protocolRevision() >= 5n) {
      const target: bigint = await blockchain.readRpc('updateTargetVersion', () => contract.updateTargetVersion(id));
      if (target !== 0n) return target;
    }
    return item.version + 1n;
  }

  async function send(build: () => Promise<TransactionRequest>) {
    const request = await retryManaged(() =>
      atFaultSite({ source: 'blockchain', step: 'transaction-build', outcome: 'not-sent' }, build));
    if (readOutbox()) throw new Error('先に元のチェーン取引を照合してください。');
    await checkOtherOutboxes();
    const unsigned = request.data ? contract.interface.parseTransaction({ data: request.data }) : null;
    const context = { source: 'blockchain' as const, outcome: 'not-sent' as const,
      phase: unsigned?.name, requestId: unsigned?.args[0] as string | undefined };
    const populated = await retryManaged(() =>
      atFaultSite({ ...context, step: 'transaction-populate', rpc: 'wallet.populateTransaction' },
        () => wallet.populateTransaction(request)));
    const signed = await retryManaged(() =>
      atFaultSite({ ...context, step: 'transaction-sign' }, () => wallet.signTransaction(populated)));
    const pending = await atFaultSite({ ...context, step: 'transaction-record' }, async () => {
      const parsed = contract.interface.parseTransaction({ data: Transaction.from(signed).data });
      if (!parsed) throw new Error('管理対象のBesu取引を識別できません。');
      const record = { hash: keccak256(signed), signed, requestId: parsed.args[0] as string, method: parsed.name };
      localStorage.setItem(outboxKey, JSON.stringify(record));
      return record;
    });
    const { hash } = pending;
    const site = { source: 'blockchain' as const, requestId: pending.requestId, hash, phase: pending.method };
    let failedWait: unknown;
    const submission = blockchain.submitAndConfirm(signed).then(receipt => {
      if (receipt) return receipt;
      throw markFault(new Error('取引の確定を確認できません。'), { step: 'transaction-confirm' });
    });
    const receipt = await submission.catch(async error => {
      failedWait = markFault(error, { ...site, outcome: 'unknown' });
      if (isError(error, 'CALL_EXCEPTION') && error.receipt?.hash === hash) return error.receipt;
      const decision = classifyFault(describeFault(failedWait), { pendingOutcome: true });
      if (decision.action === 'reconcile') {
        return blockchain.receipt(hash).catch(reconcileError => {
          throw markFault(reconcileError, { ...site, step: 'transaction-confirm', outcome: 'unknown' }, [], undefined, failedWait);
        });
      }
      throw failedWait;
    });
    if (receipt?.status !== 0 && receipt?.status !== 1) {
      throw failedWait ?? markFault(new Error('取引の確定を確認できません。'),
        { ...site, step: 'transaction-confirm', outcome: 'unknown' });
    }
    await finalizeOutbox(pending, receipt.status);
    if (receipt.status === 0) throw revertedTransaction(pending, failedWait);
  }

  function revertedTransaction(pending: Outbox, cause?: unknown) {
    return markFault(Object.assign(new Error('チェーン取引が拒否されました。'), { cause }),
      { source: 'blockchain', requestId: pending.requestId, hash: pending.hash, phase: pending.method,
        step: 'transaction-confirm', outcome: 'failed', receiptStatus: 0 });
  }

  async function finalizeOutbox(pending: Outbox, status: number | null, executionKey = key) {
    if (status !== 0 && status !== 1) throw new Error('元の取引結果を確定できません。');
    if (status === 1 && pending.requestId) {
      if (pending.method === 'markUploadStarted' && localStorage.getItem(`${executionKey}:managed-request`) === pending.requestId) {
        const detailsKey = `${executionKey}:upload-details:${pending.requestId}`;
        if (localStorage.getItem(detailsKey) === null) {
          const item = await request(pending.requestId);
          if (item.actor === wallet.address && item.phase === 1n && item.uploadStarted) {
            localStorage.setItem(detailsKey, JSON.stringify({
              epoch: item.epoch.toString(), confirmed: pending.hash, stages: ['not-started', 'not-started'],
            }));
          }
        }
      }
      if (pending.method === 'markCleanupSent') {
        const tx = contract.interface.parseTransaction({ data: Transaction.from(pending.signed).data });
        const item = await request(pending.requestId);
        const image = tx?.args[1] === true;
        const state = image ? item.imageCleanup : item.metadataCleanup;
        if (item.actor === wallet.address && item.phase === 2n && state === 2n) {
          const suffix = await unpinSuffix(pending.requestId, image ? item.imageCID : item.metadataCID);
          const pinKey = executionKey + suffix;
          const preparation = readUnpinPreparation(localStorage.getItem(pinKey));
          if (preparation && preparation.epoch === item.epoch.toString() && preparation.attempt === tx?.args[2]) {
            localStorage.setItem(pinKey, JSON.stringify({ ...preparation, confirmed: pending.hash }));
          }
        }
      }
    }
    localStorage.removeItem(`${executionKey}:managed-send`);
  }

  async function reconcileOutbox(rebroadcast = true) {
    const pending = readOutbox();
    if (!pending) return;
    const signed = Transaction.from(pending.signed);
    const parsed = contract.interface.parseTransaction({ data: signed.data });
    if (signed.hash !== pending.hash || signed.chainId !== chainId || signed.from !== wallet.address
      || signed.to !== getAddress(address) || signed.value !== 0n || !parsed || typeof parsed.args[0] !== 'string'
      || (pending.requestId ?? localStorage.getItem(requestKey)) !== parsed.args[0]
      || (pending.method !== undefined && pending.method !== parsed.name)) {
      throw new InvalidRecoveryRecord('保存された取引の署名者・チェーン・宛先・要求IDを照合できません。');
    }
    const observed = await blockchain.receipt(pending.hash);
    if (observed) {
      await finalizeOutbox(pending, observed.status);
      return observed.status === 0 ? { ...pending, requestId: parsed.args[0], method: parsed.name } : undefined;
    }
    const nonce = signed.nonce;
    const block = await blockchain.readRpc('eth_getBlockByNumber', () => provider.getBlock('latest'));
    if (!block) throw new Error('Besuの最新状態を取得できません。');
    const confirmedNonce = await blockchain.readRpc('eth_getTransactionCount', () => provider.getTransactionCount(wallet.address, block.number));
    if (confirmedNonce > nonce) {
      // The original bytes can no longer be accepted. Subsequent reconciliation reads the on-chain request.
      localStorage.removeItem(outboxKey);
      return;
    }
    if (!rebroadcast) throw new Error('元のBesu取引が確定するまで、自動補償を保留します。');
    const received = await blockchain.readRpc('eth_getTransactionByHash', () => provider.getTransaction(pending.hash));
    if (!received) {
      const item = await request(parsed.args[0]);
      const expected: Record<string, bigint> = {
        prepare: 0n, prepareUpdate: 0n, markUploadStarted: 1n, commit: 1n, abort: 1n, abortUnstarted: 1n, confirmCommit: 5n,
        markRepairStarted: 5n, confirmRepair: 5n,
        reserveCleanup: 2n, markCleanupSent: 2n, confirmCleanup: 2n, confirmCleanupUnsent: 2n,
      };
      if (expected[parsed.name] !== item.phase || (item.phase !== 0n && item.actor !== wallet.address)
        || confirmedNonce !== nonce || await blockchain.readRpc('eth_getTransactionCount',
          () => provider.getTransactionCount(wallet.address, 'pending')) !== nonce) {
        throw new Error('元の取引の段階またはnonceが再送可能な状態と一致しません。');
      }
      if (parsed.name === 'commit' && item.operation !== 2n) {
        await verifyRetainedData(ipfs, [item.imageCID, item.metadataCID], pending.requestId ? { requestId: pending.requestId } : undefined);
      }
      if (parsed.name === 'confirmCleanup' || parsed.name === 'confirmCleanupUnsent') {
        await checkCleanupState(item, parsed.args[0], parsed.args[1]);
      }
      // Check callers' phase-specific conditions without changing either system.
      await blockchain.readRpc('eth_call', () => provider.call({ from: wallet.address, to: address, data: signed.data }));
    }
    const tx = received ?? await provider.broadcastTransaction(pending.signed);
    const receipt = await tx.wait(1, 30_000).catch(async error => {
      if (isError(error, 'CALL_EXCEPTION') && error.receipt?.hash === pending.hash) return error.receipt;
      const known = await blockchain.receipt(pending.hash).catch(() => null);
      if (!known) throw error;
      return known;
    });
    if (!receipt) throw new Error('元の取引を確認中です。');
    await finalizeOutbox(pending, receipt.status);
    return receipt.status === 0 ? { ...pending, requestId: parsed.args[0], method: parsed.name } : undefined;
  }

  const { request } = blockchain;
  const activeRequest = (): Promise<string> =>
    blockchain.readRpc('activeRequest', () => contract.activeRequest(wallet.address));

  async function verifyExecution(id: string, item: Request, phase: bigint) {
    const [locked, epoch, current] = await blockchain.readFence(item.tokenId, id);
    if (locked !== id || epoch !== item.epoch || current.actor !== wallet.address || current.phase !== phase) {
      throw new Error('NFTの共有実行権または実行段階を確認できません。');
    }
  }

  async function confirmedPreparation(hash: string, id: string, method: 'markUploadStarted' | 'markCleanupSent',
    cleanup?: { image: boolean; attempt: string }) {
    const receipt = await blockchain.receipt(hash);
    if (receipt?.status !== 1) return false;
    const tx = await blockchain.readRpc('eth_getTransactionByHash', () => provider.getTransaction(hash));
    if (!tx || tx.hash !== hash || tx.from !== wallet.address || tx.to !== getAddress(address) ||
      tx.chainId !== chainId || tx.value !== 0n) return false;
    const call = contract.interface.parseTransaction({ data: tx.data });
    return call?.name === method && call.args[0] === id &&
      (!cleanup || call.args[1] === cleanup.image && call.args[2] === cleanup.attempt);
  }

  async function dependencyVersion(id: string, tokenId: bigint) {
    const earlier = await request(id);
    if (earlier.actor !== wallet.address || earlier.tokenId !== tokenId || earlier.operation === 2n
      || earlier.phase !== 3n || !earlier.committed) {
      throw new Error('先行要求の対象、または成功結果を確認できません。');
    }
    return committedVersion(id, earlier);
  }

  async function matchesIntent(id: string, item: Request) {
    const [owner, version, deleted] = await blockchain.readToken(item.tokenId);
    if (deleted || (item.operation === 0n ? owner !== ZeroAddress : owner !== wallet.address)) return false;
    return item.operation === BigInt(operations.update)
      ? await committedVersion(id, item) > version : version === item.version;
  }

  const pins = ipfs.status;
  const unpinSuffix = async (id: string, cid: string) => `:unpin:${id}:${(await ipfs.root(cid)).cid}`;

  async function verifyCleanupReservation(cid: string, id: string) {
    const [active, retained] = await blockchain.readRpc('getCIDReferences', () => contract.getCIDReferences(cid));
    const pending = await blockchain.readRpc('pendingCIDReferences', () => contract.pendingCIDReferences(cid));
    const reservation = await blockchain.readRpc('cidCleanupLock', () => contract.cidCleanupLock(cid));
    if (reservation !== id || active !== 0n || retained !== 0n || pending !== 0n) {
      throw new Error('CIDの解除予約と参照状態を確認できません。');
    }
  }

  async function checkCleanupState(item: Request, id: string, image: boolean) {
    const cid = image ? item.imageCID : item.metadataCID;
    const state = image ? item.imageCleanup : item.metadataCleanup;
    await verifyCleanupReservation(cid, id);
    const pin = (await pins([cid])).get(cid);
    if ((state === 2n && !recorded(await unpinSuffix(id, cid), 'acknowledged')) || pin) {
      throw new Error('Unpin後の保持と参照状態を照合できません。CIDの予約を保持しています。');
    }
  }

  async function dispatchUnpin(id: string, item: Request, image: boolean, suffix: string, executionKey: string, justPrepared = false) {
    const pinKey = executionKey + suffix;
    const preparation = readUnpinPreparation(localStorage.getItem(pinKey));
    if (!preparation?.confirmed || preparation.epoch !== item.epoch.toString() || recorded(suffix, 'acknowledged')) return;
    if (!justPrepared &&
      !await confirmedPreparation(preparation.confirmed, id, 'markCleanupSent', { image, attempt: preparation.attempt })) return;

    const cid = image ? item.imageCID : item.metadataCID;
    await verifyExecution(id, item, 2n);
    await verifyCleanupReservation(cid, id);
    const pin = (await pins([cid])).get(cid);
    if (pin === 'recursive') {
      localStorage.setItem(pinKey, 'dispatched');
      try {
        await atFaultSite({ requestId: id, step: 'unpin', phase: 'cleanup' }, () => ipfs.release(cid));
      } catch (error) {
        if (describeFault(error).outcome === 'not-sent') localStorage.setItem(pinKey, JSON.stringify(preparation));
        throw error;
      }
    } else if (pin && pin !== 'indirect') {
      throw new Error('対象CIDに管理対象外の直接pinがあります。解除を保留しています。');
    }
    localStorage.setItem(pinKey, 'acknowledged');
  }

  async function cleanup(id: string, executionKey?: string) {
    const completedCids: string[] = [];
    let targetCids: string[] = [];
    try {
      for (const image of [false, true]) {
        let item = await request(id);
        if (item.phase !== 2n) break;
        targetCids = [...new Set([item.metadataCID, item.imageCID])];
        if (image && item.imageCID === item.metadataCID) continue;
        const cid = image ? item.imageCID : item.metadataCID;
        requireOrder(item.operation !== 2n || item.committed,
          { requestId: id, step: 'unpin-prerequisite', phase: 'cleanup', cid },
          'Blockchain上の削除確定前にはUnpinできません。');
        const suffix = await unpinSuffix(id, cid);
        const pinKey = key + suffix;
        const state = () => image ? item.imageCleanup : item.metadataCleanup;
        if (state() === 0n) {
          await send(() => contract.reserveCleanup.populateTransaction(id, image));
          item = await request(id);
        }
        if (state() === 3n) {
          completedCids.push(cid);
          continue;
        }

        let justPrepared = false;
        if (state() === 1n) {
          const pin = (await pins([cid])).get(cid);
          if (!pin || pin === 'indirect') {
            await send(() => contract.confirmCleanupUnsent.populateTransaction(id, image));
            completedCids.push(cid);
            continue;
          }
          if (pin !== 'recursive') {
            throw new Error('対象CIDに管理対象外の直接pinがあります。解除を保留しています。');
          }
          const attempt = hexlify(randomBytes(32));
          localStorage.setItem(pinKey, JSON.stringify({ epoch: item.epoch.toString(), attempt }));
          await send(() => contract.markCleanupSent.populateTransaction(id, image, attempt));
          item = await request(id);
          justPrepared = true;
        }
        if (state() === 2n && !recorded(suffix, 'acknowledged')) {
          if (justPrepared) {
            await dispatchUnpin(id, item, image, suffix, key, true);
          } else if (executionKey) {
            const entry = storageKeys().find(candidate => {
              if (!candidate.endsWith(suffix)) return false;
              const preparation = readUnpinPreparation(localStorage.getItem(candidate));
              return preparation?.confirmed && preparation.epoch === item.epoch.toString();
            });
            if (entry) {
              const originalKey = entry.slice(0, -suffix.length);
              if (originalKey === key || originalKey === executionKey) await dispatchUnpin(id, item, image, suffix, originalKey);
              else await withExecution(async locked => {
                if (locked) await dispatchUnpin(id, item, image, suffix, originalKey);
              }, originalKey);
            }
          }
        }
        if (!recorded(suffix, 'acknowledged')) {
          const pin = (await pins([cid])).get(cid);
          const observed = pin && pin !== 'indirect' ? '保持指定あり' : '直接の保持指定なし';
          throw new Error(`Unpinの送信結果が不明です。${observed}。安全のためCIDの予約を保持しています。`);
        }
        await checkCleanupState(item, id, image);
        await send(() => contract.confirmCleanup.populateTransaction(id, image));
        localStorage.removeItem(pinKey);
        completedCids.push(cid);
      }
    } catch (error) {
      const remainingCids = targetCids.filter(cid => !completedCids.includes(cid));
      throw markFault(error, { requestId: id, phase: 'cleanup', step: 'cleanup', completedCids, remainingCids },
        completedCids.length && remainingCids.length ? ['C2'] : []);
    }
  }

  async function compensate(id: string, trigger?: ReturnType<typeof describeFault>, executionKey?: string) {
    const record = `${key}:compensation:${id}`;
    localStorage.setItem(record, JSON.stringify({ phase: 'checking', trigger }));
    try {
      await checkNode();
      const item = await request(id);
      if (item.phase === 1n) {
        if (!canAbortUpload(id, item)) {
          const confirmed = executionKey && uploadCheckpoint(id, item, executionKey);
          if (!confirmed || !await confirmedPreparation(confirmed, id, 'markUploadStarted')) {
            throw new Error('元のIPFS保存の終了を確認できないため、補償を保留します。');
          }
        }
        const abort = item.uploadStarted ? contract.abort : contract.abortUnstarted;
        await send(() => abort.populateTransaction(id));
      }
      if ((await request(id)).phase === 2n) await cleanup(id, executionKey);
      const result = await request(id);
      if (result.phase !== 3n && result.phase !== 4n) throw new Error('補償の完了をBesuで確認できません。');
      clearProgress(id);
      return result.phase;
    } catch (error) {
      const fault = describeFault(error, { requestId: id, phase: 'compensation' });
      localStorage.setItem(record, JSON.stringify({
        phase: 'pending', error: safeErrorText(error), trigger, fault, classification: classifyFault(fault, { inCompensation: true }),
      }));
      throw markFault(error, { requestId: id, phase: 'compensation', step: 'compensation' });
    }
  }

  async function recoverOnStartup(exclusive: boolean, onlyLocal = false, notify?: RecoveryNotice) {
    await reconcileOutbox(false);
    await checkOtherOutboxes(exclusive && !onlyLocal);
    const local = localStorage.getItem(requestKey);
    const ids = new Set(local ? [local] : []);
    if (!onlyLocal) {
      try {
        const active: string[] = await blockchain.readRpc('getActiveRequests', () => contract.getActiveRequests(wallet.address));
        active.forEach(id => ids.add(id));
      } catch (error) {
        if (!isError(error, 'CALL_EXCEPTION') && !isError(error, 'BAD_DATA')) throw error;
        ids.add(await activeRequest());
      }
      recoverableIds().forEach(id => ids.add(id));
    }
    const errors: unknown[] = [];
    for (const id of ids) {
      if (id === ZeroHash) continue;
      try {
        const item = await request(id);
        let terminal: bigint | undefined;
        if (item.phase === 0n) {
          if (localStorage.getItem(requestKey) === id) localStorage.removeItem(requestKey);
        } else if (item.phase === 3n || item.phase === 4n) {
          clearProgress(id);
          terminal = item.phase;
        } else if (item.phase === 5n) {
          await checkNode();
          await verifyCommitted(item, true, id);
          await send(() => contract.confirmCommit.populateTransaction(id));
          clearProgress(id);
          terminal = 3n;
        } else if (item.phase === 2n) {
          if (item.operation === 2n && item.committed) await verifyCommitted(item, false, id);
          terminal = await compensate(id, undefined, exclusive ? key : undefined);
        } else if (item.phase === 1n) {
          const suffix = ':managed-request';
          const origin = exclusive && item.actor === wallet.address && storageKeys()
            .filter(entry => entry.endsWith(suffix) && localStorage.getItem(entry) === id)
            .map(entry => entry.slice(0, -suffix.length))
            .find(executionKey => !item.uploadStarted || uploadCheckpoint(id, item, executionKey));
          if (origin && origin !== key) {
            terminal = await withExecution(async locked => {
              if (locked) return compensate(id, undefined, origin);
            }, origin);
          } else if (id === local || origin || recorded(`:upload:${id}`, 'acknowledged')) {
            terminal = await compensate(id, undefined, exclusive ? key : undefined);
          }
        }
        if (terminal !== undefined) notify?.(id, Object.keys(operations)[Number(item.operation)], terminal);
      } catch (error) {
        errors.push(markFault(error, { requestId: id, phase: 'startup' }));
        if (readOutbox()) break;
      }
    }
    if (errors.length) {
      throw new StartupRecoveryFailure(errors);
    }
  }

  async function prepareUpload(input: UploadInput) {
    const image = input.image;
    if (!image || !input.name.trim()) throw new Error('元の名前と画像を入力してください。');
    const imageCID = await atFaultSite({ step: 'hash-image', phase: 'prepare-upload' }, () => ipfs.hash(image));
    const metadata = JSON.stringify({ name: input.name.trim(), description: input.description, image: `ipfs://${imageCID}` });
    const metadataCID = await atFaultSite({ step: 'hash-metadata', phase: 'prepare-upload' }, () => ipfs.hash(metadata));
    return { image, imageCID, metadata, metadataCID };
  }

  async function upload(id: string, item: Request, data: Awaited<ReturnType<typeof prepareUpload>>) {
    if (data.imageCID !== item.imageCID || data.metadataCID !== item.metadataCID) {
      const image = data.imageCID !== item.imageCID;
      throw markFault(new Error('画像またはメタデータのCIDが元の要求と一致しません。'),
        { requestId: id, source: 'middleware', step: 'verify-input-cid', phase: 'upload',
          expected: image ? item.imageCID : item.metadataCID, actual: image ? data.imageCID : data.metadataCID }, ['B4']);
    }
    const uploadKey = `${key}:upload:${id}`;
    if (item.uploadStarted) {
      throw new Error('元のIPFS保存がまだ実行中の可能性があります。保存結果を確認できるまで再送を保留します。');
    }
    if (item.operation === BigInt(operations.update)) {
      await verifyExecution(id, item, 1n);
      const previous = await blockchain.readCurrentContent(item.tokenId);
      if (previous.deleted || previous.owner !== item.actor || await committedVersion(id, item) <= previous.version
        || !previous.cid || previous.uri !== `ipfs://${previous.cid}`) {
        throw new Error('更新前のNFT状態とCIDを確認できません。');
      }
    }
    const detailsKey = `${key}:upload-details:${id}`;
    const stages: UploadStage[] = ['not-started', 'not-started'];
    await send(() => contract.markUploadStarted.populateTransaction(id, hexlify(randomBytes(32))));
    const progress = uploadProgress(id);
    if (progress?.epoch !== item.epoch.toString() || !progress.confirmed) {
      throw new Error('IPFS保存開始の実行記録を確認できません。');
    }
    const recordStage = (index: number, stage: UploadStage) => {
      stages[index] = stage;
      localStorage.setItem(detailsKey, JSON.stringify({ ...progress, stages }));
    };
    const entries = [[data.imageCID, data.image], [data.metadataCID, data.metadata]] as const;
    try {
      const found = await pins([item.imageCID, item.metadataCID]);
      localStorage.setItem(uploadKey, 'dispatched');
      for (const [index, [cid, content]] of entries.entries()) {
        if (found.get(cid) === 'recursive') {
          recordStage(index, 'pinned');
          continue;
        }
        recordStage(index, 'data-writing');
        await verifyExecution(id, item, 1n);
        let actual: string;
        try {
          actual = await atFaultSite({ requestId: id, phase: 'upload', step: index === 0 ? 'save-image' : 'save-metadata', cid },
            () => ipfs.save(content));
        } catch (error) {
          recordStage(index, decideUploadFailure('data-writing', classifyFault(describeFault(error)).outcome));
          throw error;
        }
        if (actual !== cid) throw markFault(new Error('保存結果のCIDが元の要求と一致しません。'),
          { requestId: id, source: 'ipfs', rpc: 'add', step: index === 0 ? 'save-image' : 'save-metadata',
            phase: 'upload', cid, expected: cid, actual, outcome: 'unknown', endpoint: observationOrigin(endpoint) }, ['B4']);
        recordStage(index, 'data-written');
        await verifyExecution(id, item, 1n);
        recordStage(index, 'pin-writing');
        try {
          await atFaultSite({ requestId: id, step: index === 0 ? 'pin-image' : 'pin-metadata', phase: 'upload' },
            () => ipfs.retain(cid));
        } catch (error) {
          const decision = classifyFault(describeFault(error));
          recordStage(index, decideUploadFailure('pin-writing', decision.outcome));
          if (decision.action !== 'reconcile') throw error;
          const observation = (await pins([cid]).catch(() => null))?.get(cid);
          throw Object.assign(new Error(observation === 'recursive'
            ? 'pinは観測できましたが、元の保持要求の終了を確認できないため保留します。'
            : '元の保持要求の結果を確認できないため保留します。'), { cause: error });
        }
        recordStage(index, 'pinned');
      }
    } catch (error) {
      if (uploadMayBeAborted(true, stages)) localStorage.setItem(uploadKey, 'acknowledged');
      throw error;
    }
    localStorage.setItem(uploadKey, 'acknowledged');
  }

  async function verifyCommitted(item: Request, repair: boolean, requestId: string) {
    if (item.operation === 2n) {
      const [, , deleted] = await blockchain.readToken(item.tokenId);
      if (!deleted) throw new Error('Besu上の削除状態が処理記録と一致しません。');
      return;
    }
    const { owner, version, deleted, cid, uri } = await blockchain.readCurrentContent(item.tokenId);
    const expectedVersion = await committedVersion(requestId, item);
    if (version > expectedVersion || deleted) return;
    if (owner === ZeroAddress || version !== expectedVersion
      || cid !== item.metadataCID || uri !== `ipfs://${item.metadataCID}`) {
      throw new Error('Besu上のNFT状態が処理記録と一致しません。');
    }
    const required = [...new Set([item.imageCID, item.metadataCID])];
    if (item.repairPending) {
      const cid = required.find(value => recorded(`:repair:${requestId}:${item.repairAttempt}:${value}`, 'acknowledged'));
      if (!cid) throw new Error('元の修復処理の終了を確認できないため保留します。');
      await verifyRetainedData(ipfs, [cid]);
      await send(() => contract.confirmRepair.populateTransaction(requestId, item.repairAttempt));
    }
    if (repair) {
      const found = await pins(required);
      for (const cid of required) {
        if (found.get(cid) !== 'recursive') {
          const attempt = hexlify(randomBytes(32));
          const repairKey = `${key}:repair:${requestId}:${attempt}:${cid}`;
          await verifyExecution(requestId, item, 5n);
          await ipfs.read(cid);
          await send(() => contract.markRepairStarted.populateTransaction(requestId, attempt));
          localStorage.setItem(repairKey, 'dispatched');
          await ipfs.retain(cid);
          localStorage.setItem(repairKey, 'acknowledged');
          await verifyRetainedData(ipfs, [cid]);
          await send(() => contract.confirmRepair.populateTransaction(requestId, attempt));
          localStorage.removeItem(repairKey);
        }
      }
    }
    await verifyRetainedData(ipfs, required);
  }

  async function resume(repair = true, input?: UploadInput, exclusive = false, notify?: RecoveryNotice) {
    await checkNode();
    const reverted = await reconcileOutbox();
    if (reverted) {
      const error = revertedTransaction(reverted);
      if (reverted.method === 'commit') await handlePreparedFailure(reverted.requestId, 'commit', error);
      throw error;
    }
    const local = localStorage.getItem(requestKey);
    const id = local ?? await activeRequest();
    if (id === ZeroHash) return;
    const item = await request(id);
    if (item.phase === 0n || item.phase === 3n || item.phase === 4n) {
      if (item.phase === 3n) await verifyCommitted(item, false, id);
      if (local) localStorage.removeItem(requestKey);
      if (item.phase !== 0n) notify?.(id, Object.keys(operations)[Number(item.operation)], item.phase);
      return;
    }
    localStorage.setItem(requestKey, id);
    if (item.phase === 1n) {
      if (!await matchesIntent(id, item)) {
        if (!canAbortUpload(id, item)) {
          throw new Error('対象NFTの状態が変わりました。元のIPFS保存結果を確認できるまで補償を保留します。');
        }
        const terminal = await compensate(id);
        notify?.(id, Object.keys(operations)[Number(item.operation)], terminal);
        return;
      }
      if (item.operation !== 2n) {
        if (item.uploadStarted && !canAbortUpload(id, item)) {
          throw new Error('元のIPFS保持要求の終了を確認できないため保留します。');
        }
        const found = await pins([item.imageCID, item.metadataCID]);
        if (!item.uploadStarted || found.get(item.imageCID) !== 'recursive' || found.get(item.metadataCID) !== 'recursive') {
          if (item.uploadStarted) {
            await compensate(id);
            throw new Error('中断した保存を補償しました。新しい要求として再度操作してください。');
          }
          if (!input?.image) throw new Error('保存完了を確認できません。元と同じ名前・説明・画像を入力して再開してください。');
          await withPreparedRecovery(id, 'upload', async () => upload(id, item, await prepareUpload(input)));
        }
        await withPreparedRecovery(id, 'upload', () =>
          verifyRetainedData(ipfs, [item.imageCID, item.metadataCID], { requestId: id }));
      }
      await withPreparedRecovery(id, 'commit', () => send(() => contract.commit.populateTransaction(id)));
    }
    const current = await request(id);
    if (current.committed) await verifyCommitted(current, repair && current.phase === 5n, id);
    if (current.phase === 5n) await send(() => contract.confirmCommit.populateTransaction(id));
    const terminal = current.phase === 2n ? await compensate(id, undefined, exclusive ? key : undefined) : current.phase;
    clearUpload(id);
    localStorage.removeItem(requestKey);
    if (terminal === 3n || terminal === 4n || terminal === 5n) {
      notify?.(id, Object.keys(operations)[Number(item.operation)], terminal === 5n ? 3n : terminal);
    }
  }

  type Intent = { operation: Operation; tokenId: bigint };

  async function handlePreparedFailure(id: string, phase: 'upload' | 'commit', error: unknown, intent?: Intent) {
    const fault = describeFault(error, {
      requestId: id, phase, operation: intent?.operation, tokenId: intent?.tokenId.toString(),
    });
    if (readOutbox() || fault.rpc === 'getRequest' && fault.events.includes('C3')) return;
    const item = await request(id).catch(() => null);
    if (!item || item.phase !== 1n || item.committed || !canAbortUpload(id, item)) return;

    fault.operation ??= Object.keys(operations)[Number(item.operation)];
    fault.tokenId ??= item.tokenId.toString();
    const { kind, outcome } = classifyFault(fault);
    // Create and Update can settle IPFS writes once commit is known to be unsent or reverted.
    const safeCommitFailure = outcome === 'failed' ||
      outcome === 'not-sent' && (item.operation !== 2n || kind === 'permanent' || kind === 'retry-exhausted' || kind === 'order');
    const canCompensate = phase === 'upload' || safeCommitFailure ||
      await matchesIntent(id, item).then(valid => !valid).catch(() => false);
    if (classifyFault(fault, { canCompensate }).action === 'compensate') {
      await compensate(id, fault).catch(recoveryError => {
        throw markFault(recoveryError, {}, [], undefined, error);
      });
    }
  }

  async function withPreparedRecovery<T>(id: string, phase: 'upload' | 'commit', work: () => Promise<T>, intent?: Intent) {
    try {
      return await work();
    } catch (error) {
      await handlePreparedFailure(id, phase, error, intent);
      throw error;
    }
  }

  async function execute(
    operation: Operation,
    tokenId: bigint,
    version: bigint,
    data: { name: string; description: string; image: File | null; recipient: string },
    id = hexlify(randomBytes(32)),
    targetVersion?: bigint,
  ) {
    const recipient = operation === 'create' ? getAddress(data.recipient || wallet.address) : ZeroAddress;
    if (operation === 'create' && recipient === ZeroAddress) throw new Error('受取人はゼロアドレスにできません。');
    if (operation !== 'delete' && (!data.image || !data.name.trim())) throw new Error('名前と画像を入力してください。');
    const revision = await atFaultSite({ phase: 'preflight' }, checkNode);
    await reconcileOutbox();
    if (localStorage.getItem(requestKey)) {
      throw new Error('このブラウザの未完了の要求があります。先に状態を照合してください。');
    }
    const [owner, latestVersion, deleted] = await blockchain.readToken(tokenId);
    if (deleted || (operation !== 'update' && latestVersion !== version)
      || (operation === 'create' ? owner !== ZeroAddress : owner !== wallet.address)) {
      return 'revalidate';
    }
    if (operation === 'update' && (targetVersion === undefined || targetVersion <= latestVersion || targetVersion > MaxUint256)) {
      return 'revalidate';
    }
    const usePrepareUpdate = operation === 'update' && (revision === 6n || targetVersion !== latestVersion + 1n);
    if (usePrepareUpdate && revision === 4n) throw new Error('このバージョンを指定するにはManagedMiddleware改訂5以降が必要です。');
    const content = operation === 'delete' ? null : await prepareUpload(data);
    localStorage.setItem(requestKey, id);
    try {
      await send(() => usePrepareUpdate && content
        ? contract.prepareUpdate.populateTransaction(id, tokenId, latestVersion, targetVersion, content.metadataCID, content.imageCID)
        : contract.prepare.populateTransaction(
          id, operations[operation], tokenId, latestVersion, recipient, content?.metadataCID ?? '', content?.imageCID ?? '',
        ));
    } catch (error) {
      if (!readOutbox() && (await request(id).catch(() => null))?.phase === 0n) {
        localStorage.removeItem(requestKey);
        if (describeFault(error).events.includes('B2')) {
          const latest = await blockchain.readExecutionState(tokenId).catch(() => null);
          if (latest && (latest.lockedRequest !== ZeroHash || latest.nft.version !== latestVersion
            || (latest.nft.owner ?? ZeroAddress) !== owner || latest.nft.deleted !== deleted)) {
            return 'revalidate';
          }
        }
      }
      throw error;
    }
    if (content) {
      await withPreparedRecovery(id, 'upload', async () => {
        await upload(id, await request(id), content);
        await verifyRetainedData(ipfs, [content.imageCID, content.metadataCID], { requestId: id });
      }, { operation, tokenId });
    }
    await withPreparedRecovery(id, 'commit', () => send(() => contract.commit.populateTransaction(id)), { operation, tokenId });
    await resume(false);
    return 'complete';
  }

  async function abort(notify?: RecoveryNotice) {
    await reconcileOutbox();
    const id = localStorage.getItem(requestKey) ?? await activeRequest();
    if (id === ZeroHash) return;
    const item = await request(id);
    if (item.phase !== 1n || !canAbortUpload(id, item)) {
      throw new Error('IPFSへの保存結果が不明です。保存処理が終了したことを確認できるまで中止できません。');
    }
    await checkNode();
    localStorage.setItem(requestKey, id);
    const terminal = await compensate(id);
    notify?.(id, Object.keys(operations)[Number(item.operation)], terminal);
  }

  async function status(): Promise<{ phase: Phase; canAbort: boolean; blocking: boolean } | null> {
    const local = localStorage.getItem(requestKey);
    const blocking = hasLocalExecutionRecord();
    const id = local ?? await activeRequest();
    if (id === ZeroHash) return blocking ? { phase: 'prepared', canAbort: false, blocking } : null;
    const item = await request(id);
    return {
      phase: item.phase === 2n ? 'cleanup' : item.phase === 5n ? 'verifying' : 'prepared',
      canAbort: item.phase === 1n && canAbortUpload(id, item),
      blocking,
    };
  }

  function failureResult(
    error: unknown, fault: ReturnType<typeof describeFault>, item: Request | null, pending: Outbox | null, unresolvedRequest: boolean,
  ): FailureObservation['result'] {
    if (error instanceof InvalidRecoveryRecord) return 'unrecoverable';
    if (item?.phase === 4n) return 'compensated';
    if (unresolvedRequest || (pending && fault.outcome !== undefined) || item && item.phase !== 0n && item.phase !== 3n) return 'held';
    return 'rejected';
  }

  async function observe<T>(
    action: string, run: () => Promise<T>, intent?: { operation: Operation; tokenId: bigint; requestId: string },
  ): Promise<T> {
    try {
      const value = await run();
      localStorage.removeItem(errorKey);
      return value;
    } catch (error) {
      const pending = readOutbox();
      const localRequest = localStorage.getItem(requestKey);
      const fault = describeFault(error, { source: 'middleware' });
      const requestId = fault.requestId ?? intent?.requestId ?? pending?.requestId ?? localRequest;
      const relatedOutbox = pending?.requestId === requestId || !pending?.requestId ? pending : null;
      const requestLookupExhausted = fault.rpc === 'getRequest' && fault.events.includes('C3');
      const item = requestId && !requestLookupExhausted ? await request(requestId).catch(() => null) : null;
      const unresolvedRequest = !item && localRequest !== null && requestId === localRequest;
      fault.requestId = requestId ?? undefined;
      fault.hash ??= relatedOutbox?.hash;
      fault.phase ??= item?.phase.toString() ?? action;
      if (relatedOutbox) fault.outcome ??= 'unknown';
      const result = failureResult(error, fault, item, relatedOutbox, unresolvedRequest);
      const currentIntent = intent?.requestId === requestId ? intent : undefined;
      const observation = {
        ...fault, result, committed: item?.committed, classification: classifyFault(fault, {
          pendingOutcome: Boolean(relatedOutbox) || unresolvedRequest, settled: item?.phase === 3n || item?.phase === 4n,
        }),
        requestId, actor: wallet.address,
        operation: currentIntent?.operation ?? (item ? Object.keys(operations)[Number(item.operation)] : fault.operation),
        tokenId: (currentIntent?.tokenId ?? item?.tokenId)?.toString() ?? fault.tokenId, step: fault.step ?? fault.rpc ?? relatedOutbox?.method ?? action,
        metadataCID: item?.metadataCID, imageCID: item?.imageCID,
        uploads: requestId ? uploadProgress(requestId)?.stages ?? [] : [],
        error: safeErrorText(error),
      };
      localStorage.setItem(errorKey, JSON.stringify(observation));
      const related = error instanceof StartupRecoveryFailure ? error.failures.map(cause => describeFault(cause, { source: 'middleware' })) : [];
      throw new ManagedFailure(observation, related);
    }
  }

  function executeObserved(operation: Operation, tokenId: bigint, version: bigint,
    data: UploadInput & { recipient: string }, id: string, targetVersion?: bigint) {
    return observe('execute', () => execute(operation, tokenId, version, data, id, targetVersion), { operation, tokenId, requestId: id });
  }

  return {
    runQueued: (run: (execute: typeof executeObserved) => Promise<void>) =>
      withExecution(() => run(executeObserved), key, () => undefined),
    resume: (repair = true, input?: UploadInput, notify?: RecoveryNotice) =>
      withExecution(exclusive => observe('resume', () => resume(repair, input, exclusive, notify))),
    abort: (notify?: RecoveryNotice) => withExecution(() => observe('abort', () => abort(notify))),
    status,
    hasLocalExecutionRecord,
    recoverOnStartup: (notify?: RecoveryNotice) => withExecution(exclusive => observe('startup', () => recoverOnStartup(exclusive, false, notify))),
    recoverForQueue: () => withExecution(exclusive => recoverOnStartup(exclusive, true)),
    dependencyVersion,
    readExecutionState: blockchain.readExecutionState,
    async inputHash(entry: { operation: string; tokenId: string; version: string | null; afterRequestId?: string; targetVersion?: string; predecessorId?: string;
      data: Omit<UploadInput, 'image'> & { recipient: string } }, image: File | null) {
      const { name, description, recipient } = entry.data;
      const fields = [entry.operation, entry.tokenId, entry.version, entry.afterRequestId ?? null,
        wallet.address, name, description, recipient, image ? keccak256(new Uint8Array(await image.arrayBuffer())) : null];
      if (entry.targetVersion !== undefined) fields.push(entry.targetVersion);
      if (entry.predecessorId !== undefined) fields.push(entry.predecessorId);
      return keccak256(toUtf8Bytes(JSON.stringify(fields)));
    },
  };
}
