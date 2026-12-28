import { JsonRpcProvider, ZeroAddress, ZeroHash, type Contract, type Provider } from 'ethers';
import type { NFTState } from '../../../../middleware/stateValidator';
import { atFaultSite, observationOrigin } from './managedFault';
import { retryManaged } from './retryTemporary';

export type ManagedRequest = {
  actor: string;
  recipient: string;
  tokenId: bigint;
  version: bigint;
  operation: bigint;
  phase: bigint;
  metadataCID: string;
  imageCID: string;
  uploadStarted: boolean;
  committed: boolean;
  metadataCleanup: bigint;
  imageCleanup: bigint;
  epoch: bigint;
  repairPending: boolean;
  repairAttempt: string;
};

export function managedBlockchainAdapter(provider: Provider, contract: Contract) {
  const endpoint = provider instanceof JsonRpcProvider
    ? observationOrigin(provider._getConnection().url) : undefined;
  const rpc = <T>(name: string, run: () => Promise<T>) =>
    atFaultSite({ source: 'blockchain', rpc: name, endpoint }, run);
  const readRpc = <T>(name: string, run: () => Promise<T>) => retryManaged(() => rpc(name, run));
  async function latestBlock() {
    const block = await readRpc('eth_getBlockByNumber', () => provider.getBlock('latest'));
    if (!block) throw new Error('Besuの最新状態を取得できません。');
    return { blockTag: block.number };
  }

  return {
    readRpc,
    request: (id: string): Promise<ManagedRequest> => readRpc('getRequest', () => contract.getRequest(id)),
    readToken: (tokenId: bigint): Promise<[string, bigint, boolean]> =>
      readRpc('getManagedState', () => contract.getManagedState(tokenId)),
    async readExecutionState(tokenId: bigint, predecessorId?: string) {
      const overrides = await latestBlock();
      const [[owner, version, deleted], lockedRequest] = await Promise.all([
        readRpc('getManagedState', () => contract.getManagedState(tokenId, overrides)) as Promise<[string, bigint, boolean]>,
        readRpc('activeRequestByToken', () => contract.activeRequestByToken(tokenId, overrides)) as Promise<string>,
      ]);
      const readRequest = (id: string) => readRpc('getRequest', () => contract.getRequest(id, overrides) as Promise<ManagedRequest>);
      const active = lockedRequest === ZeroHash ? undefined : await readRequest(lockedRequest);
      if (active && (active.tokenId !== tokenId || ![1n, 2n, 5n].includes(active.phase))) {
        throw new Error('NFTのロックと先行要求の状態を照合できません。');
      }
      const predecessor = predecessorId === lockedRequest ? active : predecessorId ? await readRequest(predecessorId) : undefined;
      const nft: NFTState = { owner: owner === ZeroAddress ? null : owner, version, deleted };
      return { nft, lockedRequest, active, predecessor };
    },
    async readCurrentContent(tokenId: bigint) {
      const overrides = await latestBlock();
      const [owner, version, deleted] = await readRpc(
        'getManagedState', () => contract.getManagedState(tokenId, overrides) as Promise<[string, bigint, boolean]>,
      );
      if (deleted || owner === ZeroAddress) return { owner, version, deleted, uri: null, cid: null };
      const [uri, cid] = await Promise.all([
        readRpc('tokenURI', () => contract.tokenURI(tokenId, overrides)) as Promise<string>,
        readRpc('getLatestCID', () => contract.getLatestCID(tokenId, overrides)) as Promise<string>,
      ]);
      return { owner, version, deleted, uri, cid };
    },
    async readFence(tokenId: bigint, id: string) {
      const overrides = await latestBlock();
      return Promise.all([
        readRpc('activeRequestByToken', () => contract.activeRequestByToken(tokenId, overrides)) as Promise<string>,
        readRpc('fencingEpoch', () => contract.fencingEpoch(tokenId, overrides)) as Promise<bigint>,
        readRpc('getRequest', () => contract.getRequest(id, overrides)) as Promise<ManagedRequest>,
      ]);
    },
    receipt: (hash: string) => readRpc('eth_getTransactionReceipt', () => provider.getTransactionReceipt(hash)),
    async submitAndConfirm(signed: string) {
      const response = await atFaultSite({ step: 'transaction-send', outcome: 'unknown' },
        () => rpc('eth_sendRawTransaction', () => provider.broadcastTransaction(signed)));
      return atFaultSite({ source: 'blockchain', step: 'transaction-confirm', outcome: 'unknown',
        endpoint }, () => response.wait(1, 30_000));
    },
  };
}
