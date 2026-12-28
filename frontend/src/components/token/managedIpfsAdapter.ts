import { keccak256, toUtf8Bytes } from 'ethers';
import { create } from 'kubo-rpc-client';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { atFaultSite, markFault, observationOrigin } from './managedFault';
import { applicationPins } from './applicationPins';
import { retryManaged } from './retryTemporary';

export function managedIpfsAdapter(endpoint: string, chainId: bigint, address: string) {
  const timeout = 12_000;
  const client = create({ url: endpoint, timeout });
  const signal = () => AbortSignal.timeout(timeout);
  const origin = observationOrigin(endpoint);
  const pinStore = applicationPins(client, chainId, address, signal, origin);

  async function add(content: File | string, onlyHash: boolean) {
    // Repeating the same content-addressed add with pin:false does not change retention.
    const result = await retryManaged(() => atFaultSite({
      source: 'ipfs', rpc: 'add', endpoint: origin, outcome: onlyHash ? 'not-sent' : 'unknown',
    }, () => client.add(content, { cidVersion: 1, onlyHash: onlyHash || undefined, pin: false, signal: signal() })));
    return result.cid.toString();
  }

  return {
    root: pinStore.root,
    status: pinStore.status,
    retain: (cid: string) => atFaultSite({ source: 'ipfs', rpc: 'dag/put', endpoint: origin, cid, outcome: 'unknown' },
      () => pinStore.retain(cid)),
    release: (cid: string) => atFaultSite({ source: 'ipfs', rpc: 'pin/rm', endpoint: origin, cid, outcome: 'unknown' },
      () => pinStore.release(cid)),
    async identify() {
      const peer = await retryManaged(() =>
        atFaultSite({ source: 'ipfs', rpc: 'id', endpoint: origin }, () => client.id({ signal: signal() })));
      return keccak256(toUtf8Bytes(peer.id.toString()));
    },
    hash: (content: File | string) => add(content, true),
    save: (content: File | string) => add(content, false),
    async read(cid: string) {
      await retryManaged(() => atFaultSite({ source: 'ipfs', rpc: 'cat', endpoint: origin, cid }, async () => {
        const expected = CID.parse(cid);
        // Raw blocks can be verified directly. For DAG-backed files Kubo verifies the block hashes.
        const raw = expected.code === 0x55 && expected.multihash.code === sha256.code;
        const chunks: Uint8Array<ArrayBufferLike>[] = [];
        let size = 0;
        for await (const chunk of client.cat(cid, { signal: signal() })) {
          if (raw) {
            chunks.push(chunk);
            size += chunk.length;
          }
        }
        if (!raw) return;
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        const actual = CID.create(expected.version, expected.code, await sha256.digest(bytes));
        if (expected.toString() !== actual.toString()) {
          throw markFault(new Error('取得したコンテンツのハッシュが一致しません。'),
            { expected: cid, actual: actual.toString() }, ['B4']);
        }
      }));
    },
  };
}
