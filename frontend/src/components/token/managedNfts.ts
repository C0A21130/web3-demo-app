import { Contract, getAddress, hexlify, isError, keccak256, randomBytes, Transaction, ZeroAddress, ZeroHash, type HDNodeWallet, type Wallet } from 'ethers';
import { create } from 'kubo-rpc-client';
import { enqueue, runWhenIdle } from '../../../../middleware/requestQueue';
import { validateAdmissionState, validateExecutionState, type Operation } from '../../../../middleware/stateValidator';
import { executionScope, pendingRequests } from '../../../../middleware/pendingRequests';
import { connectManagedProtocol, type RecoveryNotice, type UploadInput } from './managedProtocol';
import { retryTemporary } from './retryTemporary';
import middleware from '../../../abi/Middleware.json';

export const middlewareAddress = import.meta.env.VITE_MIDDLEWARE_ADDRESS?.trim();
const ipfsRpc = import.meta.env.VITE_MANAGED_IPFS_RPC_URL || 'http://localhost:5001';
const gateway = (import.meta.env.VITE_MANAGED_IPFS_GATEWAY || 'http://localhost:8080').replace(/\/+$/, '');

type OperationInput = UploadInput & { recipient: string };
type StoredRequest = {
  requestId: string;
  phase: 'queued' | 'running';
  operation: Operation;
  tokenId: string;
  version: string | null;
  afterRequestId?: string;
  predecessorId?: string;
  targetVersion?: string;
  inputHash?: string;
  data: Omit<OperationInput, 'image'>;
};
type RequestOptions = { tokenId?: bigint; targetVersion?: bigint };
type WaitingResult = {
  image: File | null;
  onWaiting?: (waiting: boolean) => void;
  resolve: (result: 'complete') => void;
  reject: (error: unknown) => void;
};
const operationNames = ['create', 'update', 'delete'] as const;
type ActiveTarget = { entry: StoredRequest; actor: string; scope: string; held: boolean };
const activeTargets = new Map<string, ActiveTarget>();
export type Metadata = { name: string; description: string; image: string };
export type ManagedNft = Metadata & { id: bigint; version: bigint; uri: string; metadataUnavailable: boolean };
type Pending = {
  operation: Operation;
  tokenId: string;
  expectedVersion?: string;
  uri?: string;
  imageCID?: string;
  ipfsAttempt?: 'image' | 'metadata';
  ipfsEndpoint?: string;
  hash?: string;
  signed?: string;
  submitted: boolean;
  verification?: 'waiting' | 'retry';
};
type PinObservation = 'pinned' | 'not-found';
export type Cleanup = { tokenId: string; cid: string; reason: 'delete' | 'failed'; pinObservation?: PinObservation };
export type CleanupWithReferences = Cleanup & { references: { active: string; retained: string } | null };

export function gatewayUrl(uri: string) {
  const match = /^ipfs:\/\/([a-zA-Z0-9]+)$/.exec(uri);
  if (!match) throw new Error('IPFS URIが無効です。');
  return `${gateway}/ipfs/${match[1]}`;
}

export async function connectManagedNfts(wallet: Wallet | HDNodeWallet, address: string) {
  if (!wallet.provider) throw new Error('ウォレットがネットワークに接続されていません。');
  const provider = wallet.provider;
  const contractAddress = getAddress(address);
  const chain = await provider.getNetwork();
  if (await provider.getCode(contractAddress) === '0x') {
    throw new Error('接続中のネットワークにMiddlewareがありません。');
  }
  const contract = new Contract(contractAddress, middleware.abi, wallet);
  const baseKey = `managed-nfts:${chain.chainId}:${contractAddress}:${wallet.address}`;
  const scopedKey = `${baseKey}:${executionScope(sessionStorage, () => hexlify(randomBytes(16)))}`;
  const managedProtocol = await connectManagedProtocol(wallet, contractAddress, ipfsRpc, scopedKey);
  const key = managedProtocol ? scopedKey : baseKey;
  const waitingKey = `${key}:waiting`;
  const saved = JSON.parse(localStorage.getItem(waitingKey) ?? '[]') as (StoredRequest & { image?: unknown })[];
  if (saved.some(entry => 'image' in entry)) {
    for (const entry of saved) delete entry.image;
    localStorage.setItem(waitingKey, JSON.stringify(saved));
  }
  const journal = pendingRequests<StoredRequest>(localStorage, waitingKey);
  const selectedImages = new Map<string, File>();
  const waitingResults = new Map<string, WaitingResult>();
  let closed = false;
  let managedDrain: Promise<void> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const readPending = (): Pending | null => JSON.parse(localStorage.getItem(key) ?? 'null');
  const savePending = (pending: Pending) => localStorage.setItem(key, JSON.stringify(pending));
  const cleanupKey = `${key}:unpin`;
  const getCleanup = (): Cleanup[] => JSON.parse(localStorage.getItem(cleanupKey) ?? '[]');

  let recoveryNotice = '';
  const targetKey = (id: string) => `managed-nft-target:${chain.chainId}:${contractAddress}:${id}`;
  const pendingCreates = () => managedProtocol ? journal.list()
    .filter(entry => entry.operation === 'create' && getAddress(entry.data.recipient || wallet.address) === wallet.address)
    .map(entry => ({ tokenId: BigInt(entry.tokenId), name: entry.data.name })) : [];

  function hasActiveExecution(active: ActiveTarget, phase?: bigint) {
    return !active.held || (phase !== undefined && isPendingPhase(phase)) ||
      (phase === 0n && localStorage.getItem(`${active.scope}:managed-request`) === active.entry.requestId);
  }

  async function validateAdmission(entry: StoredRequest, target: string) {
    if (!managedProtocol) return;
    const tokenId = BigInt(entry.tokenId);
    if (entry.operation === 'create' && getAddress(entry.data.recipient || wallet.address) === ZeroAddress) {
      throw new Error('受取人はゼロアドレスにできません。');
    }
    for (;;) {
      const active = activeTargets.get(target);
      const { nft, lockedRequest, active: leader, predecessor } = await managedProtocol.readExecutionState(
        tokenId, active?.held ? active.entry.requestId : undefined,
      );
      const queued = journal.list().filter(item => item.tokenId === entry.tokenId && item.phase === 'queued');
      const local = active && hasActiveExecution(active, predecessor?.phase) ? active : undefined;
      const first = local?.entry ?? queued[0];
      if (activeTargets.get(target) !== active) continue;
      const operation = leader ? operationNames[Number(leader.operation)] : first?.operation;
      const creatingOwner = operation === 'create' && leader && leader.phase === 1n ? leader.recipient
        : !leader && first?.operation === 'create' ? getAddress(first.data.recipient || local?.actor || wallet.address) : null;
      const version = validateAdmissionState(nft, {
        operation,
        creatingOwner,
      }, entry.operation, wallet.address, entry.targetVersion === undefined ? undefined : BigInt(entry.targetVersion));
      return { version, predecessorId: leader ? lockedRequest : first?.requestId };
    }
  }

  async function getCleanupWithReferences(): Promise<CleanupWithReferences[]> {
    const items = getCleanup();
    if (!items.length) return [];
    const block = await provider.getBlock('latest');
    return Promise.all(items.map(async item => {
      try {
        if (!block) return { ...item, references: null };
        const [active, retained] = await contract.getCIDReferences(item.cid, { blockTag: block.number });
        return { ...item, references: { active: String(active), retained: String(retained) } };
      } catch {
        return { ...item, references: null };
      }
    }));
  }

  async function readTokenState(tokenId: string, blockTag: number) {
    if (await contract.getDeleted(tokenId, { blockTag })) {
      return { description: '削除済み', currentCID: null, version: null, deleted: true };
    }
    try {
      await contract.ownerOf(tokenId, { blockTag });
    } catch (error) {
      const data = error instanceof Error && 'data' in error && typeof error.data === 'string' ? error.data : null;
      const revert = isError(error, 'CALL_EXCEPTION') ? error.revert : null;
      if ((revert ?? (data ? contract.interface.parseError(data) : null))?.name === 'ERC721NonexistentToken') {
        return { description: '未発行', currentCID: null, version: null, deleted: false };
      }
      throw error;
    }
    const [version, currentCID] = await Promise.all([
      contract.getCurrentMetadataVersion(tokenId, { blockTag }) as Promise<bigint>,
      contract.getLatestCID(tokenId, { blockTag }) as Promise<string>,
    ]);
    return { description: `存在（バージョン ${version}、CID ${currentCID}）`, currentCID, version, deleted: false };
  }

  function recordCleanup(tokenId: string, cid: string, reason: Cleanup['reason'], pinObservation?: PinObservation) {
    const cleanups = getCleanup();
    const index = cleanups.findIndex(item => item.tokenId === tokenId && item.cid === cid);
    if (index === -1) cleanups.push({ tokenId, cid, reason, pinObservation });
    else if (pinObservation) cleanups[index] = { ...cleanups[index], pinObservation };
    else return;
    localStorage.setItem(cleanupKey, JSON.stringify(cleanups));
  }

  async function recordFailedUpload(pending: Pending) {
    const cids = new Set<string>();
    if (pending.imageCID) cids.add(pending.imageCID);
    if (pending.uri) cids.add(pending.uri.slice('ipfs://'.length));
    const pinned = await readPins(cids, pending.ipfsEndpoint).catch(() => null);
    for (const cid of cids) {
      recordCleanup(pending.tokenId, cid, 'failed', pinned ? (pinned.has(cid) ? 'pinned' : 'not-found') : undefined);
    }
  }

  async function readPins(expected: Set<string>, endpoint = ipfsRpc) {
    const client = create({ url: endpoint, timeout: 8_000 });
    const pinned = new Set<string>();
    for (const type of ['recursive', 'direct'] as const) {
      if (pinned.size === expected.size) break;
      // Listing local pins avoids resolving a missing CID over the IPFS network.
      for await (const pin of client.pin.ls({ type })) {
        const cid = pin.cid.toString();
        if (expected.has(cid)) pinned.add(cid);
        if (pinned.size === expected.size) break;
      }
    }
    return pinned;
  }

  async function reconcileUpload(pending: Pending): Promise<Pending | null> {
    const attempted = new Set<string>();
    if (pending.imageCID) attempted.add(pending.imageCID);
    if (pending.uri && pending.ipfsAttempt !== 'image') attempted.add(pending.uri.slice('ipfs://'.length));

    if (attempted.size) {
      let pinned: Set<string>;
      try {
        pinned = await readPins(attempted, pending.ipfsEndpoint);
      } catch {
        recoveryNotice = 'IPFSのpin状態を確認できません。保存先の接続を確認し、一覧を更新してください。';
        return pending;
      }
      for (const cid of attempted) {
        // Keep the candidate even if a delayed add has not appeared in the pin list yet.
        recordCleanup(pending.tokenId, cid, 'failed', pinned.has(cid) ? 'pinned' : 'not-found');
      }
      recoveryNotice = '中断した保存のCIDを照合しました。チェーンへの送信前に中断しているため、フォームから操作をやり直せます。';
    }
    localStorage.removeItem(key);
    return null;
  }

  async function reconcile() {
    const pending = readPending();
    if (!pending?.submitted) return pending;
    if (!pending.hash) return pending;

    let receipt = await provider.getTransactionReceipt(pending.hash);
    if (!receipt) {
      if (!pending.signed) return pending;
      const { nonce } = Transaction.from(pending.signed);
      const block = await provider.getBlock('latest');
      if (!block || await provider.getTransactionCount(wallet.address, block.number) <= nonce) return pending;

      // Recheck the original hash after observing that the nonce was consumed.
      receipt = await provider.getTransactionReceipt(pending.hash);
      if (!receipt) {
        const state = await readTokenState(pending.tokenId, block.number);
        if (pending.uri !== `ipfs://${state.currentCID}`) await recordFailedUpload(pending);
        recoveryNotice = `前の送信は同じnonceが使用済みのため再送できません。元の取引の確定は確認できませんでした。対象NFTのチェーン上の状態は「${state.description}」です。`;
        localStorage.removeItem(key);
        return null;
      }
    }
    if (receipt.status === 1) {
      pending.verification = 'waiting';
      savePending(pending);
      try {
        const state = await readTokenState(pending.tokenId, receipt.blockNumber);
        if (pending.operation === 'delete') {
          if (!state.deleted) {
            recoveryNotice = '削除のレシートは確定しました。NFTの削除状態を再確認してください。';
            return pending;
          }
        } else if (pending.expectedVersion && pending.uri && pending.imageCID) {
          const expected = BigInt(pending.expectedVersion);
          if (state.deleted || (state.version !== null && state.version > expected)) {
            recoveryNotice = '元の取引は確定しました。同じブロックで対象NFTがさらに更新または削除されています。';
            localStorage.removeItem(key);
            return null;
          }
          const metadataCID = pending.uri.slice('ipfs://'.length);
          if (state.version !== expected || state.currentCID !== metadataCID) {
            recoveryNotice = '取引は確定しましたが、NFTのバージョンまたはCIDが記録と一致しません。';
            return pending;
          }
          const required = new Set([pending.imageCID, metadataCID]);
          const pinned = await readPins(required, pending.ipfsEndpoint);
          if (pinned.size !== required.size) {
            pending.verification = 'retry';
            savePending(pending);
            recoveryNotice = 'Besuでは確定済みですが、IPFSで対象CIDのpinが揃っていません。IPFSの状態を確認してから一覧を更新してください。';
            return pending;
          }
        }
      } catch {
        recoveryNotice = '取引は確定しました。BesuとIPFSの照合が終わっていないため、一覧を更新して再確認してください。';
        return pending;
      }
    }
    if (receipt.status === 1 && pending.operation === 'delete') {
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        const event = contract.interface.parseLog(log);
        if (event?.name !== 'IPFSUnpinRequested' || event.args.tokenId.toString() !== pending.tokenId) continue;
        recordCleanup(pending.tokenId, event.args.cid, 'delete');
      }
    } else if (receipt.status === 0) {
      await recordFailedUpload(pending);
      recoveryNotice = '取引の失敗が確定しました。最新のNFT状態を確認したうえで操作をやり直せます。';
    } else if (receipt.status === 1) {
      recoveryNotice = 'BesuとIPFSの照合が完了しました。';
    }
    localStorage.removeItem(key);
    return null;
  }

  async function list(): Promise<ManagedNft[]> {
    const blockTag = await provider.getBlockNumber();
    const count: bigint = await contract.balanceOf(wallet.address, { blockTag });
    const items: ManagedNft[] = [];
    for (let index = 0n; index < count; index++) {
      const id: bigint = await contract.tokenOfOwnerByIndex(wallet.address, index, { blockTag });
      const [version, uri] = await Promise.all([
        contract.getCurrentMetadataVersion(id, { blockTag }) as Promise<bigint>,
        contract.tokenURI(id, { blockTag }) as Promise<string>,
      ]);
      let metadata = { name: `NFT #${id}`, description: '', image: '' };
      let metadataUnavailable = false;
      try {
        const response = await fetch(gatewayUrl(uri), { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`IPFS HTTP ${response.status}`);
        const data = await response.json();
        metadata = {
          name: typeof data?.name === 'string' ? data.name : metadata.name,
          description: typeof data?.description === 'string' ? data.description : '',
          image: typeof data?.image === 'string' ? gatewayUrl(data.image) : '',
        };
      } catch {
        metadataUnavailable = true;
      }
      items.push({ id, version, uri, ...metadata, metadataUnavailable });
    }
    return items;
  }

  async function executeStored(
    entry: StoredRequest,
    onWaiting?: (waiting: boolean) => void,
  ) {
    const { operation } = entry;
    const id = BigInt(entry.tokenId);
    const nft = entry.version === null ? null : { id, version: BigInt(entry.version) };
    const target = targetKey(entry.tokenId);
    const run = async (data: OperationInput) => {
      const previous = await reconcile();
      if (previous?.submitted) throw new Error('前の操作の結果を確認中です。');
      if (previous && await reconcileUpload(previous)) {
        throw new Error('前のIPFS保存の結果を確認中です。');
      }
      const recipient = operation === 'create' ? getAddress(data.recipient || wallet.address) : wallet.address;
      try {
        await contract.getCIDReferences('');
      } catch (error) {
        if (isError(error, 'CALL_EXCEPTION') || isError(error, 'BAD_DATA')) {
          throw new Error('CID参照管理に対応する新しいMiddlewareのアドレスを設定してください。');
        }
        throw error;
      }
      if (operation !== 'delete' && (!data.image || !data.name.trim())) {
        throw new Error('名前と画像を入力してください。');
      }
      if (nft) {
        const blockTag = await provider.getBlockNumber();
        const deleted = await contract.getDeleted(nft.id, { blockTag });
        if (deleted) throw new Error('待機中に対象のNFTが削除されました。一覧を更新してください。');
        const [owner, version] = await Promise.all([
          contract.ownerOf(nft.id, { blockTag }),
          contract.getCurrentMetadataVersion(nft.id, { blockTag }),
        ]);
        if (owner !== wallet.address || version !== nft.version) {
          throw new Error('NFTの状態が変わりました。一覧を更新してください。');
        }
      }

      const pending: Pending = {
        operation, tokenId: id.toString(), submitted: false,
        expectedVersion: nft ? (nft.version + (operation === 'delete' ? 0n : 1n)).toString() : '1',
      };
      savePending(pending);
      let transaction;
      if (operation === 'delete') {
        transaction = await contract.deleteNFT.populateTransaction(id, pending.expectedVersion);
      } else {
        const client = create({ url: ipfsRpc, timeout: 30_000 });
        const image = data.image!;
        const imageCID = (await retryTemporary(() => client.add(image, { onlyHash: true, pin: false }))).cid.toString();
        const imageURI = `ipfs://${imageCID}`;
        const metadata = JSON.stringify({ name: data.name.trim(), description: data.description, image: imageURI });
        const metadataCID = (await retryTemporary(() => client.add(metadata, { onlyHash: true, pin: false }))).cid.toString();
        pending.imageCID = imageCID;
        pending.uri = `ipfs://${metadataCID}`;
        pending.ipfsEndpoint = ipfsRpc;
        pending.ipfsAttempt = 'image';
        savePending(pending);
        const storedImage = await retryTemporary(() => client.add(image, { pin: true }));
        if (storedImage.cid.toString() !== imageCID) {
          recordCleanup(pending.tokenId, storedImage.cid.toString(), 'failed', 'pinned');
          throw new Error('画像のCIDが事前計算と一致しません。');
        }

        pending.ipfsAttempt = 'metadata';
        savePending(pending);
        const storedMetadata = await retryTemporary(() => client.add(metadata, { pin: true }));
        if (storedMetadata.cid.toString() !== metadataCID) {
          recordCleanup(pending.tokenId, storedMetadata.cid.toString(), 'failed', 'pinned');
          throw new Error('メタデータのCIDが事前計算と一致しません。');
        }
        transaction = operation === 'create'
          ? await contract.safeMint.populateTransaction(id, recipient, pending.uri, imageURI)
          : await contract.updateTokenURI.populateTransaction(id, pending.uri, imageURI, pending.expectedVersion);
      }
      const request = await wallet.populateTransaction(transaction);
      const signed = await wallet.signTransaction(request);
      pending.hash = keccak256(signed);
      pending.signed = signed;
      pending.submitted = true;
      savePending(pending);
      const response = await provider.broadcastTransaction(signed);
      const receipt = await response.wait(1, 30_000);
      if (!receipt || receipt.status !== 1) throw new Error('トランザクションの成功を確認できません。');
      return await reconcile() ? 'verification-pending' : 'complete';
    };
    onWaiting?.(true);
    return enqueue(target, () => enqueue(key, async () => {
      onWaiting?.(false);
      if (!journal.list().some(request => request.requestId === entry.requestId && request.phase === 'queued')) {
        return 'verification-pending';
      }
      if (await hasUnresolvedOperation()) {
        throw new Error('先行操作の結果を確認するまで、要求を待機状態で保存しています。');
      }
      const earlier = journal.list().find(request => request.phase === 'queued' && request.tokenId === entry.tokenId);
      if (earlier?.requestId !== entry.requestId) {
        throw new Error('同じNFTの先行待機要求があるため、要求を待機状態で保存しています。');
      }
      const image = selectedImages.get(entry.requestId) ?? null;
      if (operation !== 'delete' && !image) {
        journal.finish(entry.requestId);
        throw new Error('画像保存前に中断した要求は実行していません。元の画像を選び直して、もう一度操作してください。');
      }
      journal.start(entry.requestId);
      selectedImages.delete(entry.requestId);
      try {
        return await run({ ...entry.data, image });
      } finally {
        if (!await hasUnresolvedOperation()) {
          journal.finish(entry.requestId);
        }
      }
    }));
  }

  async function hasUnresolvedOperation() {
    return Boolean(readPending() || managedProtocol?.hasLocalExecutionRecord());
  }

  function isPendingPhase(phase: bigint) {
    return phase !== 0n && phase !== 3n && phase !== 4n;
  }

  async function tryQueuedRequest(entry: StoredRequest) {
    if (!managedProtocol) return;
    const target = targetKey(entry.tokenId);
    const tokenId = BigInt(entry.tokenId);
    await enqueue(target, () => enqueue(key, () => managedProtocol.runQueued(async execute => {
      if (closed || managedProtocol.hasLocalExecutionRecord()) return;
      const head = journal.list().find(value => value.tokenId === entry.tokenId);
      if (head?.requestId !== entry.requestId || head.phase !== entry.phase) return;
      if (head.phase === 'running') {
        const active = activeTargets.get(target);
        if (active && !active.held) return;
        const state = await managedProtocol.readExecutionState(tokenId, entry.requestId).catch(() => null);
        if (!state?.predecessor || isPendingPhase(state.predecessor.phase)) return;
        journal.finish(entry.requestId);
        if (active?.entry.requestId === entry.requestId) activeTargets.delete(target);
        return;
      }

      const active = activeTargets.get(target);
      if (active && !active.held) return;
      const predecessorId = active?.entry.requestId ?? entry.predecessorId;
      const state = await managedProtocol.readExecutionState(tokenId, predecessorId).catch(() => null);
      if (!state || state.lockedRequest !== ZeroHash || (state.predecessor && isPendingPhase(state.predecessor.phase))) return;
      if (active && hasActiveExecution(active, state.predecessor?.phase)) return;

      const result = waitingResults.get(entry.requestId);
      const image = result?.image ?? null;
      let waitingAgain = false;
      let started = false;
      result?.onWaiting?.(false);
      try {
        if (entry.operation !== 'delete' && !image) {
          throw new Error('画像保存前に中断した要求は実行していません。元の画像を選び直して、もう一度操作してください。');
        }
        if (entry.inputHash && entry.inputHash !== await managedProtocol.inputHash(entry, image)) {
          throw new Error('受付時の入力と一致しません。');
        }
        const dependencyVersion = entry.afterRequestId
          ? await managedProtocol.dependencyVersion(entry.afterRequestId, tokenId) : undefined;
        const targetVersion = entry.operation === 'update'
          ? entry.targetVersion === undefined
            ? (dependencyVersion ?? BigInt(entry.version ?? '1')) + 1n
            : BigInt(entry.targetVersion)
          : undefined;
        const version = validateExecutionState(state.nft, entry.operation, wallet.address,
          targetVersion ?? dependencyVersion ?? 0n, entry.operation === 'delete' && dependencyVersion !== undefined);
        if (closed) return;
        journal.start(entry.requestId);
        started = true;
        activeTargets.set(target, { entry, actor: wallet.address, scope: key, held: false });
        const outcome = await execute(entry.operation, tokenId, version, { ...entry.data, image }, entry.requestId, targetVersion);
        if (outcome === 'revalidate') {
          journal.wait(entry.requestId);
          waitingAgain = true;
          result?.onWaiting?.(true);
        } else {
          result?.resolve('complete');
        }
      } catch (error) {
        if (result) result.reject(error);
        else recoveryNotice = error instanceof Error ? error.message : '復元した待機要求を実行できませんでした。';
      } finally {
        const unresolved = started && managedProtocol.hasLocalExecutionRecord();
        if (unresolved) {
          const entryInProgress = activeTargets.get(target);
          if (entryInProgress?.entry.requestId === entry.requestId) entryInProgress.held = true;
        } else {
          if (activeTargets.get(target)?.entry.requestId === entry.requestId) activeTargets.delete(target);
          if (!waitingAgain && (!closed || started)) journal.finish(entry.requestId);
        }
        if (!waitingAgain) waitingResults.delete(entry.requestId);
      }
    })));
  }

  async function drainManagedQueue() {
    if (!managedProtocol || closed) return;
    if (managedProtocol.hasLocalExecutionRecord() && journal.list().some(entry => entry.phase === 'queued')) {
      await enqueue(key, async () => {
        if (!closed && managedProtocol.hasLocalExecutionRecord()) await managedProtocol.recoverForQueue();
      }).catch(() => undefined);
    }
    if (closed || managedProtocol.hasLocalExecutionRecord()) return;
    const heads = new Map<string, StoredRequest>();
    const entries = journal.list();
    const waitingTargets = new Set(entries.filter(entry => entry.phase === 'queued').map(entry => entry.tokenId));
    for (const entry of entries) {
      if ((!waitingTargets.size || waitingTargets.has(entry.tokenId)) && !heads.has(entry.tokenId)) heads.set(entry.tokenId, entry);
    }
    await Promise.all([...heads.values()].map(tryQueuedRequest));
  }

  function wakeQueue() {
    if (!managedProtocol || closed || managedDrain) return;
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
    managedDrain = drainManagedQueue().catch(error => {
      recoveryNotice = error instanceof Error ? error.message : '待機要求の状態を確認できませんでした。';
    }).finally(() => {
      managedDrain = undefined;
      if (!closed && journal.list().some(entry => entry.phase === 'queued')) retryTimer = setTimeout(wakeQueue, 500);
    });
  }

  function close() {
    closed = true;
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    for (const result of waitingResults.values()) {
      result.onWaiting?.(false);
      result.reject(new Error('実行画面が終了しました。'));
    }
    waitingResults.clear();
  }

  async function accept(
    operation: Operation, nft: ManagedNft | null, { image, ...data }: OperationInput,
    onWaiting?: (waiting: boolean) => void,
    options: RequestOptions = {},
  ) {
    if (closed) throw new Error('実行画面が終了しました。');
    if (operation !== 'create' && !nft && (!managedProtocol || options.tokenId === undefined)) {
      throw new Error('対象のNFTを選択してください。');
    }
    if (operation !== 'delete' && (!image || !data.name.trim())) throw new Error('名前と画像を入力してください。');
    const { targetVersion } = options;
    if (targetVersion !== undefined && (!managedProtocol || operation !== 'update')) {
      throw new Error('更新後のバージョンは管理版の更新で指定してください。');
    }
    const tokenId = nft?.id ?? options.tokenId ?? BigInt(hexlify(randomBytes(32)));
    const target = targetKey(tokenId.toString());
    return enqueue(managedProtocol ? `${target}:accept` : `${key}:accept`, async () => {
      const entry: StoredRequest = {
        requestId: hexlify(randomBytes(32)),
        phase: 'queued',
        operation,
        tokenId: tokenId.toString(),
        version: nft?.version.toString() ?? null,
        targetVersion: targetVersion?.toString(),
        data,
      };
      let result: Promise<string>;
      if (managedProtocol) {
        const admission = await validateAdmission(entry, target);
        if (admission?.version !== undefined) entry.targetVersion = admission.version.toString();
        entry.predecessorId = admission?.predecessorId;
        entry.inputHash = await managedProtocol.inputHash(entry, image ?? null);
        if (closed) throw new Error('実行画面が終了しました。');
        journal.accept(entry);
        result = new Promise<'complete'>((resolve, reject) => {
          waitingResults.set(entry.requestId, { resolve, reject, image, onWaiting });
        });
        onWaiting?.(true);
        wakeQueue();
      } else {
        journal.accept(entry);
        if (image) selectedImages.set(entry.requestId, image);
        result = executeStored(entry, onWaiting);
      }
      void result.catch(() => undefined); // The caller receives the original rejection via result.
      return { requestId: entry.requestId, tokenId: BigInt(entry.tokenId), result };
    });
  }

  async function execute(operation: Operation, nft: ManagedNft | null, data: OperationInput,
    onWaiting?: (waiting: boolean) => void, tokenId?: bigint, targetVersion?: bigint) {
    return (await accept(operation, nft, data, onWaiting, { tokenId, targetVersion })).result;
  }

  async function refreshPending() {
    return runWhenIdle(key, async () => {
      const pending = await reconcile();
      return pending && !pending.submitted ? reconcileUpload(pending) : pending;
    }, readPending);
  }

  async function rebroadcast() {
    await enqueue(key, async () => {
      const pending = await reconcile();
      if (!pending?.signed || !pending.hash || pending.verification) return;
      if (!await provider.getTransaction(pending.hash)) {
        await provider.broadcastTransaction(pending.signed);
      }
      await reconcile();
    });
    await drainQueuedRequests();
  }

  async function repairPins() {
    await enqueue(key, async () => {
      const pending = await reconcile();
      if (pending?.verification !== 'retry' || !pending.imageCID || !pending.uri || !pending.expectedVersion) return;

      const block = await provider.getBlock('latest');
      if (!block) throw new Error('Besuの最新状態を取得できません。');
      const state = await readTokenState(pending.tokenId, block.number);
      const metadataCID = pending.uri.slice('ipfs://'.length);
      if (state.deleted || (state.version !== null && state.version > BigInt(pending.expectedVersion))) {
        recoveryNotice = 'NFTがその後に更新または削除されたため、元のバージョンのpin再試行を終了しました。';
        localStorage.removeItem(key);
        return;
      }
      if (state.version !== BigInt(pending.expectedVersion) || state.currentCID !== metadataCID) {
        throw new Error('現在のNFT状態と記録が一致しないため、pinを変更できません。');
      }

      const required = new Set([pending.imageCID, metadataCID]);
      const pinned = await readPins(required, pending.ipfsEndpoint);
      const client = create({ url: pending.ipfsEndpoint ?? ipfsRpc, timeout: 8_000 });
      for (const cid of required) {
        if (!pinned.has(cid)) await retryTemporary(() => client.pin.add(cid));
      }
      await reconcile();
    });
    await drainQueuedRequests();
  }

  async function resumeManaged(abort = false, input?: UploadInput, notify?: RecoveryNotice) {
    if (!managedProtocol) throw new Error('管理トランザクションを操作できません。');
    try {
      await enqueue(key, () => abort ? managedProtocol.abort(notify) : managedProtocol.resume(true, input, notify));
    } finally {
      wakeQueue();
    }
  }

  async function drainQueuedRequests() {
    if (managedProtocol) {
      wakeQueue();
      return;
    }
    if (await hasUnresolvedOperation()) return;
    for (const entry of journal.list()) {
      if (entry.phase === 'running') {
        // Its existing transaction state was reconciled. Never replay a started request.
        journal.finish(entry.requestId);
        continue;
      }
      try {
        await executeStored(entry);
      } catch (error) {
        if (await hasUnresolvedOperation()) throw error;
        recoveryNotice = error instanceof Error ? error.message : '復元した待機要求を実行できませんでした。';
      }
      if (await hasUnresolvedOperation()) break;
    }
  }

  async function recoverOnStartup(notify?: RecoveryNotice) {
    if (managedProtocol) {
      try {
        await enqueue(key, () => managedProtocol.recoverOnStartup(notify));
      } finally {
        wakeQueue();
      }
    } else {
      await refreshPending();
      await drainQueuedRequests();
    }
  }

  return { managed: Boolean(managedProtocol), list, execute, accept, refreshPending, getCleanup, getCleanupWithReferences, rebroadcast, repairPins, resumeManaged,
    recoverOnStartup, pendingCreates, close, managedStatus: async () => managedProtocol ? managedProtocol.status() : null,
    getRecoveryNotice: () => recoveryNotice };
}
