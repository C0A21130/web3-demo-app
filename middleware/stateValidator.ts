export type Operation = 'create' | 'update' | 'delete';

export type NFTState = {
  owner: string | null;
  version: bigint;
  deleted: boolean;
};

type ExecutionState = {
  operation: Operation | undefined;
  creatingOwner: string | null;
};

export function validateAdmissionState(
  nft: NFTState, execution: ExecutionState, operation: Operation, actor: string, targetVersion?: bigint,
) {
  if (nft.deleted || execution.operation === 'delete') {
    throw new Error('対象NFTは削除済み、または削除処理中です。');
  }
  if (operation === 'create') {
    if (nft.owner !== null || execution.operation !== undefined) {
      throw new Error('対象NFTは作成済み、または作成処理中です。');
    }
    return;
  }

  const owner = nft.owner ?? execution.creatingOwner;
  if (owner !== actor) throw new Error('対象NFTの所有者を確認できません。');
  if (operation === 'update') {
    // A request waiting for Create uses the initial version the mint will publish.
    const current = nft.owner === null ? 1n : nft.version;
    const target = targetVersion ?? current + 1n;
    validateUpdateVersion(current, target);
    return target;
  }
}

export function validateExecutionState(
  nft: NFTState, operation: Operation, actor: string, expected: bigint, requiresExactDeleteVersion = false,
): bigint {
  if (nft.deleted || (operation === 'create' ? nft.owner !== null : nft.owner !== actor)) {
    throw new Error('対象NFTの状態が変わりました。一覧を更新してください。');
  }
  if (operation === 'update') {
    validateUpdateVersion(nft.version, expected);
  } else if (requiresExactDeleteVersion && nft.version !== expected) {
    throw new Error('対象NFTのバージョンが変わりました。一覧を更新してください。');
  }
  return nft.version;
}

function validateUpdateVersion(current: bigint, target: bigint) {
  if (target <= current || target >= 2n ** 256n) {
    throw new Error('更新後のバージョンは現在より大きい範囲内の整数を指定してください。');
  }
}
