import { code, encode } from '@ipld/dag-cbor';
import type { KuboRPCClient } from 'kubo-rpc-client';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { atFaultSite, markFault } from './managedFault';
import { retryManaged } from './retryTemporary';

export function applicationPins(client: KuboRPCClient, chainId: bigint, contractAddress: string, signal: () => AbortSignal, endpoint?: string) {
  async function root(contentCID: string) {
    const bytes = encode({
      app: 'besu-managed-nft-pin-v1',
      chainId: chainId.toString(),
      contract: contractAddress.toLowerCase(),
      content: CID.parse(contentCID),
    });
    return { bytes, cid: CID.createV1(code, await sha256.digest(bytes)).toString() };
  }

  async function status(contentCIDs: string[]) {
    const roots = new Map(await Promise.all(
      [...new Set(contentCIDs)].map(async cid => [(await root(cid)).cid, cid] as const),
    ));
    const found = new Map<string, string>();
    for (const type of ['recursive', 'direct'] as const) {
      if (found.size === roots.size) break;
      const matches = await retryManaged(() => atFaultSite({ source: 'ipfs', rpc: 'pin/ls', endpoint }, async () => {
        const attempt = new Map<string, string>();
        for await (const pin of client.pin.ls({ type, signal: signal() })) {
          const data = roots.get(pin.cid.toString());
          if (data && !found.has(data)) attempt.set(data, pin.type);
          if (found.size + attempt.size === roots.size) break;
        }
        return attempt;
      }));
      for (const [cid, pinType] of matches) found.set(cid, pinType);
    }
    return found;
  }

  async function retain(contentCID: string) {
    const expected = await atFaultSite({ outcome: 'not-sent' }, () => root(contentCID));
    const received = await client.dag.put(expected.bytes, { inputCodec: 'dag-cbor', pin: true, signal: signal() });
    if (received.toString() !== expected.cid) {
      throw markFault(new Error('DApps用pinのCIDが一致しません。'),
        { expected: expected.cid, actual: received.toString() }, ['B4']);
    }
  }

  async function release(contentCID: string) {
    const target = await atFaultSite({ outcome: 'not-sent' }, () => root(contentCID));
    await client.pin.rm(target.cid, { recursive: true, signal: signal() });
  }

  return { root, status, retain, release };
}
