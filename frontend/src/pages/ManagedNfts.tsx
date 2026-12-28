import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Container, FileInput, Group, SimpleGrid, Stack, Text, TextInput, Textarea, Title } from '@mantine/core';
import { Link } from 'react-router-dom';
import { walletContext } from '../App';
import { managedFailureText, recoveryResultText, runWithRefresh } from '../components/token/managedFault';
import { connectManagedNfts, middlewareAddress, type CleanupWithReferences, type ManagedNft } from '../components/token/managedNfts';

export default function ManagedNfts() {
  const [wallet] = useContext(walletContext);
  const [items, setItems] = useState<ManagedNft[]>([]);
  const [cleanup, setCleanup] = useState<CleanupWithReferences[]>([]);
  const [editing, setEditing] = useState<ManagedNft | null>(null);
  const [pendingEdit, setPendingEdit] = useState<bigint | null>(null);
  const [managed, setManaged] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [creating, setCreating] = useState<Array<{ tokenId: bigint; name: string }>>([]);
  const [unavailableImages, setUnavailableImages] = useState<Set<string>>(() => new Set());
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [recipient, setRecipient] = useState('');
  const [targetVersion, setTargetVersion] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [refreshError, setRefreshError] = useState('');
  const [recoveryResults, setRecoveryResults] = useState<Record<string, string>>({});
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [pending, setPending] = useState<'blockchain' | 'ipfs' | 'waiting' | 'retry' | null>(null);
  const [queued, setQueued] = useState(0);
  const [managedPending, setManagedPending] = useState<{ phase: 'prepared' | 'cleanup' | 'verifying'; canAbort: boolean; blocking: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(0);
  const connection = useRef<{
    wallet: NonNullable<typeof wallet>;
    client: ReturnType<typeof connectManagedNfts>;
  } | null>(null);

  const refresh = useCallback(async (client: Awaited<ReturnType<typeof connectManagedNfts>>) => {
    setManaged(client.managed);
    setCreating(client.pendingCreates());
    setManagedPending(await client.managedStatus());
    const previous = await client.refreshPending();
    setPending(previous ? previous.verification ?? (previous.submitted ? 'blockchain' : 'ipfs') : null);
    setCleanup(await client.getCleanupWithReferences());
    const notice = client.getRecoveryNotice();
    if (notice) setRecoveryNotice(notice);
    setItems(await client.list());
  }, []);

  const run = useCallback(async (
    work?: (client: Awaited<ReturnType<typeof connectManagedNfts>>, onWaiting: (waiting: boolean) => void) => Promise<void>,
    acceptWhileBusy = false,
  ) => {
    if (!wallet || !middlewareAddress || (running.current > 0 && !acceptWhileBusy)) return;
    if (running.current === 0) {
      setErrors([]);
      setRefreshError('');
      setStatus('');
      setRecoveryNotice('');
      setRecoveryResults({});
    }
    running.current++;
    let waiting = false;
    const onWaiting = (next: boolean) => {
      if (waiting === next) return;
      waiting = next;
      setQueued(count => count + (next ? 1 : -1));
    };
    setBusy(true);
    try {
      if (connection.current?.wallet !== wallet) {
        const client = connectManagedNfts(wallet, middlewareAddress);
        connection.current = { wallet, client };
        void client.catch(() => {
          if (connection.current?.client === client) connection.current = null;
        });
      }
      const current = connection.current;
      const client = await current.client;
      if (connection.current !== current) return;
      const perform = async () => { await work?.(client, onWaiting); };
      const updateScreen = async () => {
        if (connection.current === current) await refresh(client);
      };
      if (client.managed) {
        await runWithRefresh(perform, updateScreen, cause => setRefreshError(managedFailureText(cause)));
      } else {
        try { await perform(); } finally { await updateScreen(); }
      }
    } catch (cause) {
      setErrors(previous => [...previous, managedFailureText(cause)]);
    } finally {
      running.current--;
      onWaiting(false);
      setBusy(running.current > 0);
    }
  }, [wallet, refresh]);

  const reportRecovery = useCallback((id: string, operation: string, phase: bigint) => {
    setRecoveryResults(previous => ({ ...previous, [id]: recoveryResultText(id, operation, phase) }));
  }, []);

  useEffect(() => {
    void run(client => client.recoverOnStartup(reportRecovery), true);
    return () => {
      const current = connection.current;
      if (!current || current.wallet !== wallet) return;
      connection.current = null;
      void current.client.then(client => client.close(), () => undefined);
    };
  }, [reportRecovery, run, wallet]);

  function edit(nft: ManagedNft | null) {
    setEditing(nft);
    setPendingEdit(null);
    setTargetVersion('');
    setName(nft?.name ?? '');
    setDescription(nft?.description ?? '');
    setImage(null);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async (client, onWaiting) => {
      const data = { name, description, image, recipient };
      const updating = editing !== null || pendingEdit !== null;
      const versionInput = targetVersion.trim();
      if (updating && versionInput && !/^\d+$/.test(versionInput)) {
        throw new Error('更新後のバージョンは整数で入力してください。');
      }
      const result = updating
        ? await client.execute('update', editing, data, onWaiting, pendingEdit ?? undefined,
          versionInput ? BigInt(versionInput) : undefined)
        : await (async () => {
          const accepted = await client.accept('create', null, data, onWaiting);
          setCreating(client.pendingCreates());
          return accepted.result;
        })();
      if (result === 'complete') setStatus(updating ? 'NFTを更新しました。' : 'NFTを作成しました。');
      if (running.current === 1) edit(null);
    }, true);
  }

  function remove(nft: ManagedNft | null, tokenId = nft?.id) {
    if (!window.confirm(`NFT #${tokenId} を削除しますか？`)) return;
    void run(async (client, onWaiting) => {
      const result = await client.execute('delete', nft, { name: '', description: '', image: null, recipient: '' }, onWaiting, tokenId);
      if (result === 'complete') setStatus('チェーン上でNFTを削除しました。');
      if (running.current === 1 && (editing?.id === tokenId || pendingEdit === tokenId)) edit(null);
    }, true);
  }

  const numericId = /^\d+$/.test(targetId.trim()) ? BigInt(targetId.trim()) : null;
  const selectedId = numericId !== null && numericId < 2n ** 256n ? numericId : null;

  return (
    <Container size="md" py="xl">
      <Stack>
        <Title order={1}>管理NFT</Title>
        {!middlewareAddress && <Alert color="yellow">VITE_MIDDLEWARE_ADDRESS を設定してください。</Alert>}
        {!wallet && <Alert><Link to="/user">ユーザー画面でウォレットを接続</Link>してください。</Alert>}
        {errors.length > 0 && <Alert color="red" style={{ whiteSpace: 'pre-line' }}>{errors.join('\n')}</Alert>}
        {refreshError && <Alert color="yellow">画面の更新に失敗しました。{refreshError}</Alert>}
        {Object.keys(recoveryResults).length > 0 && <Alert style={{ whiteSpace: 'pre-line' }}>{Object.values(recoveryResults).join('\n')}</Alert>}
        {recoveryNotice && <Alert color="yellow">{recoveryNotice}</Alert>}
        {status && <Alert color="green">{status}</Alert>}
        {queued > 0 && <Alert color="blue">先行する操作の完了を待っています。</Alert>}
        {(pending === 'waiting' || pending === 'retry') && (
          <Alert color="yellow" title={pending === 'retry' ? 'IPFSの再確認が必要' : 'Besu・IPFSの照合待ち'}>
            <Text size="sm">一覧を更新すると、確定済みの取引と対象CIDの状態を再確認できます。</Text>
            {pending === 'retry' && (
              <Button size="compact-sm" variant="light" mt="xs" disabled={busy}
                onClick={() => void run(client => client.repairPins())}>不足しているpinを再試行</Button>
            )}
          </Alert>
        )}
        {managedPending && (
          <Alert color="yellow" title={managedPending.phase === 'cleanup' ? 'CIDの補償・解除を確認中' : managedPending.phase === 'verifying' ? 'Besu・IPFSの照合待ち' : '未完了の処理があります'}>
            <Group>
              <Button disabled={busy && queued === 0} onClick={() => void run(client => client.resumeManaged(false, { name, description, image }, reportRecovery), true)}>
                状態を照合して再開
              </Button>
              {managedPending.canAbort && (
                <Button variant="light" disabled={busy && queued === 0} onClick={() => void run(client => client.resumeManaged(true, undefined, reportRecovery), true)}>処理を中止</Button>
              )}
            </Group>
          </Alert>
        )}
        {pending === 'blockchain' && (
          <Alert color="yellow" title="処理結果を確認中">
            <Text size="sm">一覧を更新すると確定状況を確認できます。</Text>
            <Button size="compact-sm" variant="light" mt="xs" disabled={busy}
              onClick={() => void run(client => client.rebroadcast())}>同じトランザクションを再送</Button>
          </Alert>
        )}
        {pending === 'ipfs' && (
          <Alert color="yellow" title="IPFSの保存結果を確認中">
            <Text size="sm">一覧を更新すると、記録済みのCIDのpin状態を再確認できます。</Text>
          </Alert>
        )}
        {cleanup.map(item => (
          <Alert key={`${item.tokenId}:${item.cid}`} color="yellow" title={item.reason === 'delete' ? '削除後のUnpin保留' : '中断された保存のUnpin保留'}>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>CID {item.cid}</Text>
            {item.pinObservation && (
              <Text size="sm">
                {item.pinObservation === 'pinned' ? '照合時にpinを確認' : '照合時に直接・再帰pinを確認できず'}
              </Text>
            )}
            <Text size="sm">
              {item.references
                ? `このコントラクト内の参照数は現在 ${item.references.active}、履歴 ${item.references.retained}`
                : 'このコントラクト内の参照数を確認できません。'}
            </Text>
          </Alert>
        ))}
        {middlewareAddress && wallet && (
          <>
            <Card withBorder>
              <form onSubmit={save}>
                <Stack>
                  <Title order={2} size="h3">{editing || pendingEdit !== null ? 'NFTを更新' : 'NFTを作成'}</Title>
                  {pendingEdit !== null && <Text>対象NFT #{pendingEdit.toString()}</Text>}
                  <TextInput required label="名前" value={name} onChange={event => setName(event.currentTarget.value)} />
                  <Textarea label="説明" value={description} onChange={event => setDescription(event.currentTarget.value)} />
                  <FileInput required label="画像" accept="image/*" value={image} onChange={setImage} />
                  {(editing || pendingEdit !== null) && (
                    <TextInput label="更新後のバージョン" inputMode="numeric" value={targetVersion}
                      placeholder={((editing?.version ?? 1n) + 1n).toString()}
                      description="空欄の場合は、現在のバージョンに1を加えます。"
                      onChange={event => setTargetVersion(event.currentTarget.value)} />
                  )}
                  {!editing && pendingEdit === null && (
                    <TextInput label="受取人アドレス" placeholder={wallet.address} value={recipient}
                      onChange={event => setRecipient(event.currentTarget.value)} />
                  )}
                  <Group>
                    <Button type="submit" disabled={Boolean(pending)}>{editing || pendingEdit !== null ? '更新する' : '作成する'}</Button>
                    {(editing || pendingEdit !== null) && <Button variant="default" onClick={() => edit(null)}>編集を取り消す</Button>}
                  </Group>
                </Stack>
              </form>
            </Card>
            {creating.map(item => (
              <Card key={item.tokenId.toString()} withBorder>
                <Text>作成処理中 {item.name} · NFT #{item.tokenId.toString()}</Text>
                <Group mt="xs">
                  <Button variant="light" onClick={() => { edit(null); setName(item.name); setPendingEdit(item.tokenId); }}>作成後に更新</Button>
                  <Button variant="light" color="red" onClick={() => remove(null, item.tokenId)}>作成後に削除</Button>
                </Group>
              </Card>
            ))}
            {managed && <Group align="end">
              <TextInput label="対象NFT ID" inputMode="numeric" value={targetId} onChange={event => setTargetId(event.currentTarget.value)} />
              <Button variant="light" disabled={selectedId === null} onClick={() => {
                if (selectedId === null) return;
                edit(items.find(item => item.id === selectedId) ?? null);
                if (!items.some(item => item.id === selectedId)) setPendingEdit(selectedId);
              }}>更新対象にする</Button>
              <Button variant="light" color="red" disabled={selectedId === null}
                onClick={() => { if (selectedId !== null) remove(null, selectedId); }}>削除する</Button>
            </Group>}
            <Group justify="space-between">
              <Title order={2} size="h3">自分の管理NFT</Title>
              <Button variant="default" onClick={() => void run()} disabled={busy}>一覧を更新</Button>
            </Group>
            {!items.length && !busy && !errors.length && !refreshError && <Text c="dimmed">表示できるNFTがありません。</Text>}
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              {items.map(nft => (
                <Card key={nft.id.toString()} withBorder>
                  <Stack gap="sm">
                    {nft.metadataUnavailable && <Text c="red" size="sm">IPFSからメタデータを取得できませんでした。</Text>}
                    {nft.image && (unavailableImages.has(nft.image)
                      ? <Text c="red" size="sm">IPFSから画像を取得できませんでした。</Text>
                      : <img src={nft.image} alt={nft.name} style={{ maxHeight: 220, objectFit: 'contain' }}
                        onError={() => setUnavailableImages(previous => new Set(previous).add(nft.image))} />)}
                    <Title order={3} size="h4">{nft.name}</Title>
                    {nft.description && <Text>{nft.description}</Text>}
                    <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>バージョン {nft.version.toString()} · {nft.uri}</Text>
                    <Group>
                      <Button variant="light" onClick={() => edit(nft)} disabled={Boolean(pending) || (!managed && busy)}>編集</Button>
                      <Button variant="light" color="red" onClick={() => remove(nft)} disabled={Boolean(pending)}>削除</Button>
                    </Group>
                  </Stack>
                </Card>
              ))}
            </SimpleGrid>
          </>
        )}
      </Stack>
    </Container>
  );
}
