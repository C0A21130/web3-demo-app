import { atFaultSite, requireOrder } from './managedFault.ts';

type HoldEvidence = {
  status(cids: string[]): Promise<Map<string, string>>;
  read(cid: string): Promise<void>;
};

export async function verifyRetainedData(adapter: HoldEvidence, cids: string[], commit?: { requestId: string }): Promise<void> {
  const required = [...new Set(cids)];
  const found = await adapter.status(required);
  const missing = required.find(cid => found.get(cid) !== 'recursive');
  if (missing) {
    const message = '必要なDApps用pinを確認できません。';
    if (commit) requireOrder(false, { ...commit, step: 'commit-prerequisite', phase: 'pre-commit', cid: missing }, message);
    throw new Error(message);
  }
  await Promise.all(required.map(cid => atFaultSite({ ...commit, source: 'ipfs', step: 'verify-content',
    phase: commit ? 'pre-commit' : 'verify', cid }, () => adapter.read(cid))));
}
