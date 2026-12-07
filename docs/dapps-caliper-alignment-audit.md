# DAppsとCaliperの競合制御監査

## 修正前の比較

Caliperは `/home/c0a22098ea/caliper-besu` を読み取り専用で参照。DAppsには作業開始時点で未コミット変更があり、その状態で選定回帰40件が成功した。

| 判定 | Caliperの根拠 | 修正前DApps |
| --- | --- | --- |
| 削除済み・削除処理中は全操作拒否 | `benchmarks/scenario/middleware/utils/token-context.js` の `_validateRequest`（298行付近） | 実行時に削除済みを検証。削除処理中も要求を待機に登録 |
| 既存・作成処理中の同一IDの作成を拒否 | 同 `_validateRequest` | 作成処理中の重複も待機に登録 |
| 未作成の更新・削除は拒否。作成中は待機可能 | 同 `_validateRequest` | 明示依存で実行時に成功要求を検証。受付時の状態判定なし |
| 更新版は確定版より大きいこと | 同 `_validateRequest`、`src/besu/middleware/middleware.sol` の `updateTokenURI` と `_updateTokenURIInternal` | 入力は更新後の版でなく期待現行版。現行版と一致した場合のみ更新し、版を1増やす |
| 有効な競合はFIFOに格納し、取り出し時に再検証 | `processOperation`（64行付近）と `_releaseLockAndProcessNext`（561行付近） | 対象別FIFOと実行時の状態再取得がある |
| 失敗時の処理 | `processOperation` の catch/finally はキャッシュ復元後に次へ進む | 結果不明・補償未完は実行記録で後続を保留。安全のため既存動作を維持 |

## 修正後の判定

Caliperの参照コミットは `4ccef9a`。根拠は `token-context.js` の `processOperation` 64行、`_validateRequest` 300行、`_commitLocalCache` 443行、`_releaseLockAndProcessNext` 561行、および上記コントラクトの `updateTokenURI` 66行と `deleteNFT` 111行。

| 設計要求 | 修正後DAppsと試験結果 | 判定・残存課題 |
| --- | --- | --- |
| 削除済み・削除処理中の全要求と重複作成を拒否 | [validateAdmission](../frontend/src/components/token/managedNfts.ts#L80) が確定状態と同一実行中の要求を照合してから[受付記録](../frontend/src/components/token/managedNfts.ts#L451)に登録する。早期拒否時は待機通知・追加データ保存・確定nonceの変化がないことを確認。 | 適合。同一実行インスタンスが対象。 |
| 作成前の更新・削除 | 実行中または先行待機中の作成に明示的に依存可能。作成後の所有者と版を再検証する。C→U、C→Dの試験が成功。 | 適合。独立インスタンスの未確定な先行要求は参照できない。 |
| 待機・再検証 | [executeStored](../frontend/src/components/token/managedNfts.ts#L316) の対象別FIFOとウォレットの実行スコープを維持。受付判定から登録を対象別に直列化し、実行状態が非同期照会中に変化した場合は再照会する。実行時にはBesuの状態を取得し直す。 | 適合。同じウォレットの既存の直列化は維持。別ウォレット間の実環境での独立性は未確認。 |
| 版制御 | [readState](../frontend/src/components/token/managedProtocol.ts#L204) で確定版を取得。期待現行版の一致と現行版+1を維持。明示依存時は先行要求が正常完了した版を使う。 | 適合。Caliperの飛び版許可と版指定なしの削除には意図的な差がある。 |
| 結果不明と回復 | [実行状態と待機](../frontend/src/components/token/managedNfts.ts#L418) および[回復後の再開](../frontend/src/components/token/managedNfts.ts#L542)。先行正常、送信前失敗、pin結果不明を試験した。先行失敗時は依存削除を送らず、結果不明時は待機記録を維持。 | 部分適合。全停止点・実ブラウザの終了・記録消失は未確認。 |
| 独立インスタンス | [prepare](../contracts/contracts/managedMiddleware.sol#L66) は要求IDで識別し、同一NFTの複数要求を許す。[commit](../contracts/contracts/managedMiddleware.sol#L104) で確定時の競合を拒否する。独立実行9組と別のコントラクト試験を実行。 | 適合。NFT単位のオンチェーン事前排他を必須にする場合は別設計と承認が必要。 |
| 共有IPFS・操作別手順 | 既存のDAG保持ルート、処理中参照、解除予約、事後照合および署名済み取引の回復を利用する。保持応答消失・補償の既存回帰が成功。 | 部分適合。改訂2の実Besu・実Kuboの検証は未実施。 |

## 競合9パターン

Caliperの初期状態、入力版、受付順序は `benchmarks/scenario/middleware/nine_nine/case01.js`〜`case09.js` を参照した。全ケースは同一IDで先行処理を署名準備時に停止して後続を受付。Caliperの「更新後の版2」はDAppsでは「期待版1」、古い「更新後の版1」は「期待版0」に対応する。Caliperの削除の `nextVersion: 99` はABIに渡されない。Caliper側結果はコードからの判定で、ベンチマークの再計測は行っていない。

| ケース・初期状態 | Caliperの後続判定 | DApps同一実行の実測 | DApps独立実行の実測 |
| --- | --- | --- | --- |
| 01 C→C・未作成 | 作成中に遮断 | 受付で拒否 | 後続Cが先に確定。先行Cは拒否 |
| 02 C→U・未作成、更新後版2 | 待機後に更新 | 作成を明示依存として待機後に更新。版2 | 先行確定を確認できず後続を拒否 |
| 03 C→D・未作成 | 待機後に削除 | 作成を明示依存として待機後に削除 | 先行確定を確認できず後続を拒否 |
| 04 U→C・版1 | 作成済みで遮断 | 受付で拒否 | 受付で拒否 |
| 05 U→U・版1、後続の更新後版1 | 古い版で遮断 | 期待版0で受付拒否 | 期待版0で受付拒否 |
| 06 U→D・版1 | 待機後に削除 | 独立した版1指定は待機後に拒否。追加試験で先行更新への明示依存を指定すると版2で削除 | 後続Dが版1で先に確定。先行Uは拒否 |
| 07 D→C・版1 | 削除ロックで遮断 | 受付で拒否 | 確定状態が作成済みなので受付拒否 |
| 08 D→U・版1 | 削除ロックで遮断 | 受付で拒否 | 後続Uが先に版2で確定。先行Dは拒否 |
| 09 D→D・版1 | 削除ロックで遮断 | 受付で拒否 | 後続Dが先に確定。先行Dは拒否 |

同一・独立実行で受付結果、待機通知、外部データ保存件数、確定nonce、最終版・所有者・削除状態、回復対象の残存をテストした。送信RPCの厳密な件数、各ケースのCID参照数・pinと予約の全件採取は未実施。共有参照とCID予約は別テストで確認した。

## 試験・差分

- `contracts` で `./node_modules/.bin/hardhat test mocha test/ManagedLifecycle.ts test/ManagedMiddleware.ts test/Middleware.ts test/SsdlabToken.ts` を実行。修正前40件、修正後43件成功。CRUD各9組の試験に受付と書込みの観測を追加し、依存削除の先行成功・失敗確定・結果不明の3件を追加した。
- `frontend` で `node --test test/managed-audit.test.mjs` は5件成功。`./node_modules/.bin/tsc -p tsconfig.app.json --noEmit`、`./node_modules/.bin/eslint src/components/token/managedNfts.ts src/components/token/managedProtocol.ts`、`./node_modules/.bin/vite build` は成功。
- 変更箇所は [managedNfts.ts](../frontend/src/components/token/managedNfts.ts) の管理版の受付・対象状態・保留制御、[managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts) の状態照会、[ManagedLifecycle.ts](../contracts/test/ManagedLifecycle.ts) の競合・障害試験、および設計文書。Solidity・Caliper・依存パッケージ・配備設定は今回の対象外。
- 実Besu・実Kubo、強制終了とタブ複製、実ネットワーク分断と全停止点は今回未実施。FTA基本イベントの原本を確認できていない。

## FR・IC個別監査との関係

会話に提示されたFR-01〜20・IC-01〜07の個別根拠と判定は[既存監査記録](./middleware-audit.md#要求別の判定改修後)を参照。今回の追加根拠はFR-03（受付での状態判定）、FR-04（対象別の実行・保留管理）、FR-05（受付順と待機）、FR-06（版と先行結果の再検証）、FR-20（依存要求の保留）およびIC-03・IC-05・IC-07に対応する。部分適合または未確認としていた実機・異常終了・長期保持の判定を、今回の模擬環境の結果だけで引き上げていない。
