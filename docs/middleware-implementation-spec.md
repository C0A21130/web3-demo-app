# 統合トランザクション管理ミドルウェア 実装監査結果

初回監査日 2026年12月3日（日本時間）。DAppsの作業ツリー（Git基点 `e451b6f`、監査時点の未コミット変更を含む）と、そのソースからビルドした `ManagedMiddleware` 改訂5の監査結果を基準とする。第1〜第8段階は改訂6を対象とし、順序管理を§8、エラー観測を§9、分類・再試行を§10、Create・Update補償を§11、Delete補償とフェールセーフを§12、状態参照とキューを§13、エラー伝播を§14、最終検証を§15で報告する。第8段階の監査日は2026年12月5日（日本時間）。

個別に明確な不足がある場合はFAIL、実装不備を確定できず必要な動作試験が不足する場合はUNVERIFIED、該当する動作のコード・試験根拠を確認した場合はPASS。機能全体はFAILの条件を一つでも含む場合はFAIL、FAILなしで未確認を含む場合はUNVERIFIED。ReadはF02とF09、FTAはF11〜F15に含める。確認はローカルの模擬環境で実施し、実環境の配備・移行・データ変更は行っていない。

## 1. 全16機能の判定

| ID | 機能 | 判定 | 合格条件数 | 合格数 | 不合格数 | 未確認数 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| [F01](#f01-統合トランザクション管理) | 統合トランザクション管理 | **PASS** | 6 | 6 | 0 | 0 |
| [F02](#f02-状態管理) | 状態管理 | **PASS** | 7 | 7 | 0 | 0 |
| [F03](#f03-状態参照バリデーション) | 状態参照バリデーション | **PASS** | 8 | 8 | 0 | 0 |
| [F04](#f04-排他ロック) | 排他ロック | **PASS** | 7 | 7 | 0 | 0 |
| [F05](#f05-リクエストキュー) | リクエストキュー | **PASS** | 8 | 8 | 0 | 0 |
| [F06](#f06-create操作制御) | Create操作制御 | **PASS** | 7 | 7 | 0 | 0 |
| [F07](#f07-update操作制御) | Update操作制御 | **PASS** | 7 | 7 | 0 | 0 |
| [F08](#f08-delete操作制御) | Delete操作制御 | **PASS** | 8 | 8 | 0 | 0 |
| [F09](#f09-フェンシング機構) | フェンシング機構 | **PASS** | 6 | 6 | 0 | 0 |
| [F10](#f10-順序管理機構) | 順序管理機構 | **PASS** | 7 | 7 | 0 | 0 |
| [F11](#f11-エラー観測) | エラー観測 | **PASS** | 14 | 14 | 0 | 0 |
| [F12](#f12-エラー分類) | エラー分類 | **PASS** | 6 | 6 | 0 | 0 |
| [F13](#f13-再試行処理) | 再試行処理 | **PASS** | 8 | 8 | 0 | 0 |
| [F14](#f14-補償処理) | 補償処理 | **PASS** | 9 | 9 | 0 | 0 |
| [F15](#f15-エラー伝播) | エラー伝播 | **PASS** | 6 | 6 | 0 | 0 |
| [F16](#f16-フェールセーフ) | フェールセーフ | **PASS** | 10 | 10 | 0 | 0 |

総機能数は16。PASS **16機能**、FAIL **0機能**、UNVERIFIED **0機能**。全124条件がPASS。

第8段階でF02-07の13試験項目とIC01〜IC07を確認した。判定範囲はソースコードとローカルチェーン・模擬Kuboによる試験。

## 2. 合格条件ごとの詳細

### F01 統合トランザクション管理

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F01-01 | 一つのDApps要求が一つの論理トランザクションとして識別される。 | 受付で乱数IDを採番し、対象・操作とともに保存。実行時に同じIDを渡す。 | [managedNfts.ts accept](../frontend/src/components/token/managedNfts.ts#L565) · [managedProtocol.ts executeObserved](../frontend/src/components/token/managedProtocol.ts#L886) | T1の要求IDからBesuの段階を参照。 | PASS |
| F01-02 | BlockchainとIPFSの処理が同じ論理要求に関連付けられる。 | 署名取引の第1引数が要求ID。保存・保持段階は同一IDのキーで記録。 | [managedProtocol.ts send](../frontend/src/components/token/managedProtocol.ts#L139) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) | T1、T5は同じIDの両システムの結果を確認。 | PASS |
| F01-03 | 複合操作制御、操作別制御、回復機構が一連の処理として呼び出される。 | 受付・キュー・取り出し後の検証から実行、条件付き補償へ接続。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | T2の競合とT1の補償経路。 | PASS |
| F01-04 | 部分的な処理成功のみで論理トランザクションを正常終了としない。 | 保持と取得を確認し、commit後も事後照合。Deleteは解除の完了まで結果を返さない。 | [managedEvidence.ts verifyRetainedData](../frontend/src/components/token/managedEvidence.ts#L8) · [managedProtocol.ts resume](../frontend/src/components/token/managedProtocol.ts#L662) · [managedMiddleware.sol confirmCommit](../contracts/contracts/managedMiddleware.sol#L157) | T1の取得不可、T5の未完了Unpinでは正常応答なし。 | PASS |
| F01-05 | 同一論理要求の再処理によって意図しない状態変更が重複しない。 | 同じIDの再登録と終端段階からの再コミットを拒否。元取引のハッシュを照合。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedProtocol.ts finalizeOutbox](../frontend/src/components/token/managedProtocol.ts#L191) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | T7でmintは1回、X1で更新・確認の段階を確認。 | PASS |
| F01-06 | 同一要求IDに異なる入力内容が割り当てられない。 | 受付入力ハッシュを実行前に再計算。再開時は登録済みCIDと照合。オンチェーンの同一IDを書き換えない。 | [managedNfts.ts accept](../frontend/src/components/token/managedNfts.ts#L565) · [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedProtocol.ts inputHash](../frontend/src/components/token/managedProtocol.ts#L903) · [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) | X6で同じID・別対象・別CIDの再登録を拒否し、元のCIDと供給を確認。 | PASS |

### F02 状態管理

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F02-01 | 対象NFTの確定状態を取得できる。 | 確定ブロックに合わせて所有者・版・削除とURI/CIDを読み出し、保存前にも旧状態を照合する。 | [managedBlockchainAdapter.ts readCurrentContent](../frontend/src/components/token/managedBlockchainAdapter.ts#L56) · [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) · [middleware.sol getManagedState](../contracts/contracts/middleware.sol#L143) | T3、X1で確定版とURI/CIDを確認。 | PASS |
| F02-02 | 対象NFTに対して実行中の操作を識別できる。 | 実行中はactiveTargetsに操作を記録。共有ロックを保持する要求から操作と段階を読み取る。 | [managedNfts.ts validateAdmission](../frontend/src/components/token/managedNfts.ts#L103) · [managedBlockchainAdapter.ts readExecutionState](../frontend/src/components/token/managedBlockchainAdapter.ts#L41) · [managedMiddleware.sol getRequest](../contracts/contracts/managedMiddleware.sol#L59) | T2・T4、§13試験2・6。 | PASS |
| F02-03 | ロック状態と処理中の要求が対応している。 | 要求IDとロックを結び付け、書込み前に世代・主体・段階を照合。 | [managedBlockchainAdapter.ts readFence](../frontend/src/components/token/managedBlockchainAdapter.ts#L68) · [managedProtocol.ts verifyExecution](../frontend/src/components/token/managedProtocol.ts#L287) · [managedMiddleware.sol _owned](../contracts/contracts/managedMiddleware.sol#L264) | T4、T8の旧世代拒否。 | PASS |
| F02-04 | 確定状態と未確定状態を区別する。 | Preparedの新CIDとNFTの確定URIは別。作成予定の所有者は受付に使い、一覧の確定NFTには加えない。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) | X1、T2のCreate後続。 | PASS |
| F02-05 | 処理成功後は確定結果を状態管理へ反映する。 | 確定処理でNFTと参照を変更し、ブラウザがその結果を照合する。 | [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | T3、X1の版・CID確認。 | PASS |
| F02-06 | 処理失敗時は未確定の予測状態を確定状態として残さない。 | 失敗した新CIDは要求側で扱い、確定CIDはコミットされるまで変わらない。 | [managedMiddleware.sol _abort](../contracts/contracts/managedMiddleware.sol#L189) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) · [managedProtocol.ts withPreparedRecovery](../frontend/src/components/token/managedProtocol.ts#L744) | X2で旧URIを保持。 | PASS |
| F02-07 | 各制御機構が矛盾した状態に基づいて判断しない。 | 同一ブロックを指定して外部状態を照会。待機を取り出した時点と排他取得後に最新版・所有者・CID・要求段階を照合し、結果不明のロックは終端を確認するまで保持。 | [managedBlockchainAdapter.ts readExecutionState](../frontend/src/components/token/managedBlockchainAdapter.ts#L41) · [managedBlockchainAdapter.ts readCurrentContent](../frontend/src/components/token/managedBlockchainAdapter.ts#L56) · [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedProtocol.ts verifyExecution](../frontend/src/components/token/managedProtocol.ts#L287) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | §15のF02-07試験1〜13。読取中の別インスタンスのコミット、受付後の実際の所有者移転、未採掘・補償中の待機を含む。 | PASS |

### F03 状態参照バリデーション

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F03-01 | 作成済みNFTへの重複Createを拒否する。 | 確定所有者、または進行中のCreate・Updateを確認し、同じIDのCreateを拒否。 | [stateValidator.ts validateAdmissionState](../middleware/stateValidator.ts#L14) · [managedNfts.ts validateAdmission](../frontend/src/components/token/managedNfts.ts#L103) | §13試験1・6。 | PASS |
| F03-02 | 未作成NFTへの不正なUpdate・Deleteを拒否する。 | 未作成へのUpdate・Deleteは、有効な先行Createと作成予定所有者を確認できる場合に待機として受理。 | [stateValidator.ts validateAdmissionState](../middleware/stateValidator.ts#L14) · [managedNfts.ts validateAdmission](../frontend/src/components/token/managedNfts.ts#L103) | §13試験1〜3・7。 | PASS |
| F03-03 | 削除済みNFTへの不正なCreate・Update・Deleteを拒否する。 | 削除中と確定済み削除を検証する。burn後も削除済みフラグを参照。 | [stateValidator.ts validateAdmissionState](../middleware/stateValidator.ts#L14) · [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) | §13試験1・6・16。 | PASS |
| F03-04 | 不正な所有者による操作を拒否する。 | 確定所有者または作成予定所有者を確認し、取り出し後は確定所有者で再検証。 | [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §13試験2・16。別ウォレットの作成予定所有者を確認。 | PASS |
| F03-05 | 古いバージョンの更新要求を拒否する。 | 更新後の指定版が最新確定版以下の場合は受付時または実行前に拒否。 | [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) | §8試験1〜5、§13試験4・11。 | PASS |
| F03-06 | 待機可能な要求を不正要求と混同しない。 | 同一確定ブロックのロック・先行要求・NFT状態を用い、有効な後続操作を自身のキューに登録。 | [managedNfts.ts validateAdmission](../frontend/src/components/token/managedNfts.ts#L103) · [managedNfts.ts accept](../frontend/src/components/token/managedNfts.ts#L565) · [managedBlockchainAdapter.ts readExecutionState](../frontend/src/components/token/managedBlockchainAdapter.ts#L41) | §13試験1〜8・15。 | PASS |
| F03-07 | 待機後に最新状態を再検証する。 | 先行要求の終端とロックを確認し、取得し直した状態で存在・所有者・削除・指定版を再検証。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) | §13試験4・5・7・8・11。 | PASS |
| F03-08 | 実行不可能と判断した要求について外部書込みを行わない。 | 明確に実行不可能な要求は外部書込み前に拒否。受付後にロック競合を確認した未開始要求は同じIDで待機に戻す。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) | §13試験1・6・7・11・12。 | PASS |

### F04 排他ロック

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F04-01 | 対象NFT単位でロックを識別できる。 | NFT IDをキーに稼働中要求を保持し、ブラウザのキューもチェーン・アドレス・ID単位。 | [managedMiddleware.sol activeRequestByToken](../contracts/contracts/managedMiddleware.sol#L32) · [managedNfts.ts targetKey](../frontend/src/components/token/managedNfts.ts#L93) | T2、T8。 | PASS |
| F04-02 | 状態変更を伴う処理の実行前にロックを取得する。 | 準備取引でNFTロックを確定し、保存前に実行権と世代を確認。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) · [managedProtocol.ts verifyExecution](../frontend/src/components/token/managedProtocol.ts#L287) | §11試験12、§12試験15。 | PASS |
| F04-03 | 同一NFTへの競合操作を同時に実行しない。 | 単一インスタンスのキューと共有ロック・実行確認で同じNFTの副作用を直列化。 | [managedMiddleware.sol _owned](../contracts/contracts/managedMiddleware.sol#L264) · [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) | T2・T4・T8、§13試験1・12。 | PASS |
| F04-04 | ロック状態の確認と取得の間の競合によって二重実行が発生しない。 | ロック確認・設定は一つの取引。受付後の競合でも後続ロックを二重取得できない。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) · [managedMiddleware.sol _owned](../contracts/contracts/managedMiddleware.sol#L264) | T8の競合取得拒否。 | PASS |
| F04-05 | 正常終了後にロックを解除する。 | 既存の終端処理でロックを解放。DeleteではCID別処理の完了後に解放。 | [managedMiddleware.sol _finish](../contracts/contracts/managedMiddleware.sol#L288) · [managedProtocol.ts resume](../frontend/src/components/token/managedProtocol.ts#L662) | §12試験7・13・15。 | PASS |
| F04-06 | 失敗時も安全性を確認してロックを解除する。 | 安全な未送信・失敗確定を照合し、既存の中止・補償を終えてからロックを解放。 | [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) · [managedMiddleware.sol _finish](../contracts/contracts/managedMiddleware.sol#L288) | §12試験3・4・8・13。 | PASS |
| F04-07 | 処理結果不明時に不正な後続実行を許さない。 | 結果不明の場合は実行権・CID予約を保持し、同じ実行記録の稼働中処理を継続させる。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts dispatchUnpin](../frontend/src/components/token/managedProtocol.ts#L344) · [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) | §12試験9・10。 | PASS |

### F05 リクエストキュー

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F05-01 | 待機可能な要求をキューに登録できる。 | 待機可能な要求の入力と指定版を既存の待機記録に保存。 | [managedNfts.ts accept](../frontend/src/components/token/managedNfts.ts#L565) · [pendingRequests.ts accept](../middleware/pendingRequests.ts#L23) | §13試験1〜5。 | PASS |
| F05-02 | 対象NFTごとに待機要求を管理する。 | チェーン・コントラクト・NFTをキーに、対象ごとに先頭要求を照会。 | [managedNfts.ts targetKey](../frontend/src/components/token/managedNfts.ts#L93) · [managedNfts.ts drainManagedQueue](../frontend/src/components/token/managedNfts.ts#L526) | §13試験13。 | PASS |
| F05-03 | 同一実行インスタンス内で同一NFTへの待機要求をFIFOで取り出す。 | 各NFTの先頭要求を受付順に既存Promiseキューへ渡す。競合による再待機も元の位置を保持。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [requestQueue.ts enqueue](../middleware/requestQueue.ts#L7) · [pendingRequests.ts wait](../middleware/pendingRequests.ts#L35) | §13試験1・11・12。 | PASS |
| F05-04 | 先行処理が終了するまで後続要求を実行しない。 | 先行要求の安全な終端と、オンチェーンロック・未解決記録の解消を確認してから進む。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedNfts.ts drainManagedQueue](../frontend/src/components/token/managedNfts.ts#L526) | §13試験2〜5・9・14。 | PASS |
| F05-05 | 取り出した後続要求を再検証する。 | 取り出し時に最新の所有者・存在・削除・指定版を共通バリデーションで再検証。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) | §13試験4・5・7・8。 | PASS |
| F05-06 | 実行可能な後続要求を自動的に処理する。 | 待機対象の共通再評価でロック解放を確認。自スコープの未確定取引は既存回復を呼び、確定を確認した後に後続を進める。 | [managedNfts.ts wakeQueue](../frontend/src/components/token/managedNfts.ts#L543) · [managedProtocol.ts recoverForQueue](../frontend/src/components/token/managedProtocol.ts#L900) | §13試験2〜5・8〜10・12。 | PASS |
| F05-07 | 実行不可能となった後続要求を拒否する。 | 待機後に対象が存在しない、削除済み、所有者不一致、指定版が確定版以下の場合は外部書込み前に拒否。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) | §13試験4・7・11。 | PASS |
| F05-08 | 拒否された後続要求によって、それ以降の有効な要求が不要に停止しない。 | 拒否した先頭要求を終了し、後続の有効な要求を同じキューで再検証。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedNfts.ts wakeQueue](../frontend/src/components/token/managedNfts.ts#L543) · [requestQueue.ts enqueue](../middleware/requestQueue.ts#L7) | §13試験11。修正前と修正後の両方で確認。 | PASS |

### F06 Create操作制御

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F06-01 | IPFSへの実際のデータ保存を行う。 | onlyHashで求めたCIDを登録後、画像・JSONを保存してアプリ用ルートをpinする。 | [managedProtocol.ts prepareUpload](../frontend/src/components/token/managedProtocol.ts#L536) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedIpfsAdapter.ts managedIpfsAdapter](../frontend/src/components/token/managedIpfsAdapter.ts#L9) | T2の作成成功は2 add。T1で保持と取得を観測。 | PASS |
| F06-02 | 保存結果とCIDの妥当性を確認する。 | 保存時の応答CIDを事前CIDと比較し、発行前は両ルートと取得を確認する。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedEvidence.ts verifyRetainedData](../frontend/src/components/token/managedEvidence.ts#L8) | T1・U1の保持済みデータ取得不可を拒否。保存応答の不一致注入は未実施。 | PASS |
| F06-03 | IPFS保存成功後にNFTを発行する。 | ブラウザの通常経路では保持・取得を確認した後だけmintをコミット。 | [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) · [managedEvidence.ts verifyRetainedData](../frontend/src/components/token/managedEvidence.ts#L8) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | T1のIPFS異常時に発行件数ゼロ、T7の成功は1件。 | PASS |
| F06-04 | Blockchain取引の確定を確認する。 | コミットレシートに加え、確定したURIと保持を照合する。 | [managedProtocol.ts send](../frontend/src/components/token/managedProtocol.ts#L139) · [managedBlockchainAdapter.ts submitAndConfirm](../frontend/src/components/token/managedBlockchainAdapter.ts#L77) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | T7の確定済み取引の再照合。 | PASS |
| F06-05 | Blockchain上のCIDとIPFS上のコンテンツが対応する。 | 画像CIDをメタデータに埋め、両CIDと取得を確認しmetadataCIDをNFTに確定。 | [managedProtocol.ts prepareUpload](../frontend/src/components/token/managedProtocol.ts#L536) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | T1、X1の対応。模擬RPCのバイト取得を使用。 | PASS |
| F06-06 | IPFS保存失敗時にNFTを発行しない。 | 保存・保持・読取り確認で失敗すればcommitに進まない。 | [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) · [managedProtocol.ts withPreparedRecovery](../frontend/src/components/token/managedProtocol.ts#L744) | T1、T5で総供給ゼロ。 | PASS |
| F06-07 | Blockchain登録失敗時に補償処理が呼び出される。 | commit未送信または失敗確定で、保持の終了が確認できる場合に既存補償を呼ぶ。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11 試験2・3・7・8。発行ゼロ・不要pinゼロを確認。 | PASS |

### F07 Update操作制御

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F07-01 | 更新前の確定状態を取得する。 | ロックを確認し、同一確定ブロックの旧URI・CID・版・所有者を読み、新保存前に比較。 | [managedProtocol.ts verifyExecution](../frontend/src/components/token/managedProtocol.ts#L287) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedBlockchainAdapter.ts readCurrentContent](../frontend/src/components/token/managedBlockchainAdapter.ts#L56) | T3の時点観測と照合失敗時addゼロ。 | PASS |
| F07-02 | 新しいデータをIPFSへ保存する。 | 更新先データを実際に保存して保持する。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedIpfsAdapter.ts managedIpfsAdapter](../frontend/src/components/token/managedIpfsAdapter.ts#L9) | X1でコミット送信前にaddが2増加。 | PASS |
| F07-03 | 新CIDと保存結果を確認する。 | 保存CIDと計算CIDを比較し、保持と取得を検証。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedEvidence.ts verifyRetainedData](../frontend/src/components/token/managedEvidence.ts#L8) | X1の更新成功とU1の取得確認。保存応答不一致の専用試験は未実施。 | PASS |
| F07-04 | IPFS保存成功後にBlockchain上の参照を更新する。 | 新データの保持・取得を確認後にURI・CIDを更新。 | [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | X1で書込み後・送信前と送信後・未採掘のReadは旧URI。 | PASS |
| F07-05 | URI、CID、バージョンが整合した状態で確定する。 | 単一取引でURI・参照・版を変更し、事後照合する。 | [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | X1とA4、T3の指定版更新。 | PASS |
| F07-06 | Blockchain更新失敗時に旧状態を維持する。 | 更新拒否時に旧URI・旧版を変更せず、補償は新CID側を対象とする。 | [managedProtocol.ts withPreparedRecovery](../frontend/src/components/token/managedProtocol.ts#L744) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | X2の旧URI不変と旧pin2件保持。 | PASS |
| F07-07 | 更新失敗時に新データの補償処理が呼び出される。 | 通常実行・resumeの共通判定から、新CIDだけを既存の補償へ渡す。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11 試験5〜8。旧版・URI・CID・保持を確認。 | PASS |

### F08 Delete操作制御

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F08-01 | 削除前に対象CIDを取得する。 | Deleteの準備取引で削除前の画像・メタデータCIDを記録。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) | §12試験7・12。 | PASS |
| F08-02 | Blockchain上の参照を先に遮断する。 | 先にNFTを削除し現在参照を更新する。CID別の解除はCleanup段階で実行。 | [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §12試験3・7。 | PASS |
| F08-03 | Blockchain上の削除確定後にUnpinする。 | 削除レシートと状態を照合し、CID解除予約を確認した後にUnpinする。 | [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) · [managedProtocol.ts verifyCleanupReservation](../frontend/src/components/token/managedProtocol.ts#L325) | §12試験1〜3・7。 | PASS |
| F08-04 | 実際のIPFS Unpin処理を実行する。 | アプリ専用DAGルートについてKuboのpin.rmを実行する。 | [applicationPins.ts release](../frontend/src/components/token/applicationPins.ts#L49) · [managedProtocol.ts dispatchUnpin](../frontend/src/components/token/managedProtocol.ts#L344) | §12試験2・3・7。 | PASS |
| F08-05 | 他の有効参照を誤って破壊しない。 | 現在・履歴・処理中の参照とCID解除予約を確認し、対象の保持を保護。 | [managedMiddleware.sol reserveCleanup](../contracts/contracts/managedMiddleware.sol#L199) · [managedProtocol.ts verifyCleanupReservation](../frontend/src/components/token/managedProtocol.ts#L325) | §12試験12。 | PASS |
| F08-06 | Blockchain削除失敗時にIPFSの保持を解除しない。 | 未確定Deleteの中止は既存のabortで終了し、保持を解除しない。 | [managedMiddleware.sol _abort](../contracts/contracts/managedMiddleware.sol#L189) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §12試験1。採掘済みrevertでUnpin 0、旧状態維持。 | PASS |
| F08-07 | Unpin失敗時に回復機構が呼び出される。 | 開始取引と未送信記録を照合し、Delete確定後に安全な未完了Unpinだけを実行。 | [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | §12試験2・3・7・8。 | PASS |
| F08-08 | 必要な後処理が未完了の場合に全処理完了と報告しない。 | 未完了時は保留し、要求・解除予約・記録を維持する。 | [managedProtocol.ts dispatchUnpin](../frontend/src/components/token/managedProtocol.ts#L344) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §12試験9・10。 | PASS |

### F09 フェンシング機構

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F09-01 | 更新前には旧CIDを最新として返す。 | Readは確定ブロックのtokenURIを取得し、対応するゲートウェイURLを使う。 | [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) · [managedBlockchainAdapter.ts readCurrentContent](../frontend/src/components/token/managedBlockchainAdapter.ts#L56) | X1の更新開始前に旧CID相当URI。 | PASS |
| F09-02 | IPFSへの新データ保存後も、Blockchain確定前は旧CIDを返す。 | 新データと新CIDは保持・要求側にあり、確定NFTのURIは変更されない。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) | X1の保存後・送信前に旧URI。 | PASS |
| F09-03 | 更新中のReadによって未確定の新データが最新として返されない。 | Readは待機・準備中要求のCIDを参照しない。 | [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | X1の送信済み・receipt null・version 1で旧URI。 | PASS |
| F09-04 | Blockchain確定後に新CIDへ切り替わる。 | 確定後は同じReadが確定URIと版を読み直す。 | [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) · [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | X1で新URIと版3。 | PASS |
| F09-05 | Blockchain更新失敗時に旧CIDが維持される。 | コミット拒否時に確定状態と旧URIは不変。 | [managedProtocol.ts withPreparedRecovery](../frontend/src/components/token/managedProtocol.ts#L744) · [managedNfts.ts list](../frontend/src/components/token/managedNfts.ts#L297) | X2で旧URIと旧pinを確認。 | PASS |
| F09-06 | 失敗した更新の新データについて補償処理が呼び出される。 | F07-07の共通補償により、失敗したUpdateの新データだけを対象とする。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11 試験5〜7・12。補償完了後もReadは旧URIを返す。 | PASS |

### F10 順序管理機構

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F10-01 | NFTごとのバージョンをBlockchain上に保持する。 | 確定版をNFTごとに保存して取得可能にする。 | [middleware.sol getManagedState](../contracts/contracts/middleware.sol#L143) | §8 試験1、2、7。 | PASS |
| F10-02 | 要求された更新後バージョンと現在版を比較する。 | 受付と待機後に、固定された更新後の版を最新の確定版と比較する。 | [stateValidator.ts validateAdmissionState](../middleware/stateValidator.ts#L14) · [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) | §8 試験1、2、5。 | PASS |
| F10-03 | 現在版以下の更新要求を拒否する。 | 指定版が確定版以下のとき受付・実行直前・コントラクトで拒否する。 | [stateValidator.ts validateExecutionState](../middleware/stateValidator.ts#L38) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §8 試験1、2、4、6。 | PASS |
| F10-04 | 現在版より大きい有効な更新要求を受理できる。 | 確定版3・画面版1・指定版4で他条件を満たす場合に版4を確定する。 | [managedNfts.ts validateAdmission](../frontend/src/components/token/managedNfts.ts#L103) · [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) | §8 試験3、5B。 | PASS |
| F10-05 | 順序検証をスマートコントラクトでも実行する。 | 準備時に指定版を保存し、確定直前に指定版が現在の確定版より大きいことを検証する。 | [managedMiddleware.sol _prepare](../contracts/contracts/managedMiddleware.sol#L88) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §8 試験6。 | PASS |
| F10-06 | 遅延した古い要求によって最新状態が巻き戻らない。 | 版3が確定すると、遅延した版2や受付時に固定した省略値の版2を拒否する。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §8 試験4、5A。 | PASS |
| F10-07 | URI、CID、バージョンを一貫して更新する。 | 旧CIDはロック下で最新の確定状態から読み、更新時にURI・CID参照・版を同時に変更する。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedBlockchainAdapter.ts readCurrentContent](../frontend/src/components/token/managedBlockchainAdapter.ts#L56) · [managedMiddleware.sol commit](../contracts/contracts/managedMiddleware.sol#L132) | §8 試験3、7、8。 | PASS |

### F11 エラー観測

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F11-01 | A1を個別に検出する。 | BesuのRPC境界で期限切れを観測。取引の確定待ち期限とは別の段階として記録。 | [managedBlockchainAdapter.ts readRpc](../frontend/src/components/token/managedBlockchainAdapter.ts#L29) · [managedBlockchainAdapter.ts submitAndConfirm](../frontend/src/components/token/managedBlockchainAdapter.ts#L77) | §9 試験1・13。 | PASS |
| F11-02 | A2を個別に検出する。 | Kuboの実接続切断とクライアント期限切れを観測し、応答がない書込みの結果は不明とする。 | [managedIpfsAdapter.ts add](../frontend/src/components/token/managedIpfsAdapter.ts#L16) · [managedIpfsAdapter.ts retain](../frontend/src/components/token/managedIpfsAdapter.ts#L27) | §9 試験2。 | PASS |
| F11-03 | A3を個別に検出する。 | 既存の再試行を使い切り、全試行で通信障害だった場合にA3を検出。 | [retryTemporary.ts retryManaged](../frontend/src/components/token/retryTemporary.ts#L22) · [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験3。 | PASS |
| F11-04 | B1を個別に検出する。 | 送信準備・送信・確定確認時のエラーからgas等リソース不足を示す根拠を取得。 | [managedProtocol.ts send](../frontend/src/components/token/managedProtocol.ts#L139) · [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験4。 | PASS |
| F11-05 | B2を個別に検出する。 | revertや失敗レシートの情報を保持して、論理エラーを識別。 | [managedProtocol.ts revertedTransaction](../frontend/src/components/token/managedProtocol.ts#L185) · [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験5。 | PASS |
| F11-06 | B3を個別に検出する。 | 保存領域・権限の原因とHTTP応答を保持。状態コード400・500だけで断定しない。 | [managedIpfsAdapter.ts retain](../frontend/src/components/token/managedIpfsAdapter.ts#L27) · [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験6。 | PASS |
| F11-07 | B4を個別に検出する。 | 保存・保持ルートの返却CID、rawデータの実測ハッシュ、Kuboが報告するハッシュエラーを観測する。 | [managedIpfsAdapter.ts read](../frontend/src/components/token/managedIpfsAdapter.ts#L38) · [applicationPins.ts retain](../frontend/src/components/token/applicationPins.ts#L40) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) | §9 試験7。 | PASS |
| F11-08 | C1を個別に検出する。 | Create/Updateの確定前の保持確認、DeleteのUnpin前の確定確認で、必要な先行条件が欠けるとC1を検出して停止する。 | [managedEvidence.ts verifyRetainedData](../frontend/src/components/token/managedEvidence.ts#L8) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §9 試験8。 | PASS |
| F11-09 | C2を個別に検出する。 | 補償中の完了CID・未完了CIDを別々に保持し、部分失敗を検出。 | [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §9 試験9。 | PASS |
| F11-10 | C3を個別に検出する。 | 設定上限と実行した再試行回数、最後の例外を保持する。通信障害継続時はA3も同時に保持する。 | [retryTemporary.ts retryManaged](../frontend/src/components/token/retryTemporary.ts#L22) · [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験10。 | PASS |
| F11-11 | C4を個別に検出する。 | FTAの定義に当てはまらない例外をC4として観測し、元の情報を保持。 | [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) | §9 試験11。 | PASS |
| F11-12 | どの論理トランザクションで発生した障害か識別できる。 | 発生した要求IDと操作種別、NFT IDを結び付け、異なる要求の取引ハッシュを流用しない。 | [managedProtocol.ts observe](../frontend/src/components/token/managedProtocol.ts#L847) | §9 試験12。 | PASS |
| F11-13 | 障害発生箇所と処理段階を識別できる。 | RPC境界の観測元・処理名と実行段階を、原因の連鎖とともに保持。 | [managedBlockchainAdapter.ts submitAndConfirm](../frontend/src/components/token/managedBlockchainAdapter.ts#L77) · [managedIpfsAdapter.ts add](../frontend/src/components/token/managedIpfsAdapter.ts#L16) · [managedFault.ts markFault](../frontend/src/components/token/managedFault.ts#L42) | §9 試験13。 | PASS |
| F11-14 | 観測した情報がエラー分類および回復処理に渡される。 | 失敗結果の判定と既存の補償経路に同じ観測情報を渡し、補償の原因と補償自体の失敗を残す。 | [managedProtocol.ts observe](../frontend/src/components/token/managedProtocol.ts#L847) · [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §9 試験14。 | PASS |

### F12 エラー分類

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F12-01 | 一時障害と恒久障害を区別する。 | FTAと元の原因から分類し、外部操作結果の判定に送信・応答記録を使う。 | [recoveryState.ts classifyFault](../middleware/recoveryState.ts#L34) · [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) | §10 試験1 | PASS |
| F12-02 | 障害分類に応じた再試行・補償処理が選択される。 | 安全な再試行、結果照合、既存の補償、保留・エラー伝達へ接続。 | [recoveryState.ts classifyFault](../middleware/recoveryState.ts#L34) · [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) | §10 試験2 | PASS |
| F12-03 | 順序制約違反を通常の通信障害と区別する。 | C1で後続処理を停止し、必要な補償を呼び出す。 | [managedFault.ts requireOrder](../frontend/src/components/token/managedFault.ts#L66) · [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) | §10 試験3 | PASS |
| F12-04 | 補償失敗と再試行上限超過を識別する。 | C2はCID別の既存回復経路に接続し、C3は試行情報を保持して回復可否を判定。 | [recoveryState.ts classifyFault](../middleware/recoveryState.ts#L34) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §10 試験4 | PASS |
| F12-05 | 未定義エラーの処理経路が存在する。 | C4の元の詳細と段階を保持し、既存の伏字化とエラー伝達を使用。 | [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) · [managedProtocol.ts observe](../frontend/src/components/token/managedProtocol.ts#L847) | §10 試験5 | PASS |
| F12-06 | 結果不明と失敗確定を区別する。 | 未送信、採掘済みの失敗、送信後の不明を区別し、判明したレシートで判断を更新。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts finalizeOutbox](../frontend/src/components/token/managedProtocol.ts#L191) | §10 試験6 | PASS |

### F13 再試行処理

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F13-01 | 一時的なBlockchain障害を再試行できる。 | 読み取りRPCや未送信の取引準備を呼出し単位で再試行。 | [managedBlockchainAdapter.ts readRpc](../frontend/src/components/token/managedBlockchainAdapter.ts#L29) · [managedProtocol.ts send](../frontend/src/components/token/managedProtocol.ts#L139) | §10 試験7・11 | PASS |
| F13-02 | 一時的なIPFS障害を再試行できる。 | 取得・照会・CID計算と、同一データをpinせず保存する操作を再試行。 | [managedIpfsAdapter.ts add](../frontend/src/components/token/managedIpfsAdapter.ts#L16) · [managedIpfsAdapter.ts read](../frontend/src/components/token/managedIpfsAdapter.ts#L38) · [applicationPins.ts status](../frontend/src/components/token/applicationPins.ts#L19) | §10 試験8 | PASS |
| F13-03 | 安全に再試行可能な場合は自動的に実行する。 | 一時障害時に安全性を確認した呼出しを自動で一度再試行。 | [retryTemporary.ts retryManaged](../frontend/src/components/token/retryTemporary.ts#L22) | §10 試験7・8 | PASS |
| F13-04 | 再試行成功後に論理トランザクションを継続する。 | 再試行の戻り値から既存の保存検証・取引確定へ進む。 | [managedProtocol.ts execute](../frontend/src/components/token/managedProtocol.ts#L753) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) | §10 試験7・8 | PASS |
| F13-05 | 再試行回数の上限を管理する。 | 初回と再試行1回、計2回が上限。 | [retryTemporary.ts retryManaged](../frontend/src/components/token/retryTemporary.ts#L22) | §10 試験9 | PASS |
| F13-06 | 上限超過を障害として検出する。 | 第2段階のC3検出と試行情報を使用し、先行試行のA1・A2も引き渡す。 | [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) · [retryTemporary.ts retryManaged](../frontend/src/components/token/retryTemporary.ts#L22) | §10 試験9 | PASS |
| F13-07 | 上限超過後に必要な補償またはエラー伝播を行う。 | 未実行は伝達、部分成功は既存の補償、結果不明は照合して不明が続けば保留。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) | §10 試験10 | PASS |
| F13-08 | 確定済みの処理による状態変更を重複させない。 | 取引ハッシュとレシート・nonceを利用し、確定を確認した操作から処理を継続。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts finalizeOutbox](../frontend/src/components/token/managedProtocol.ts#L191) | §10 試験11・12 | PASS |

### F14 補償処理

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F14-01 | Createの部分保存失敗に対する補償処理が存在する。 | 画像保持後にメタデータ保存が失敗した場合、終了確認済みの不要保持を解除する。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11試験1、§12試験5・15。 | PASS |
| F14-02 | CreateのBlockchain登録失敗に対する補償処理が存在する。 | F06-07の共通判定から既存abortと保持解除を実行する。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11試験2・3・7・8、§12試験5・15。 | PASS |
| F14-03 | Updateの部分保存失敗に対する補償処理が存在する。 | 新データの部分保存を既存補償へ渡し、旧データの保持を維持する。 | [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11試験4、§12試験6・15。 | PASS |
| F14-04 | UpdateのBlockchain更新失敗に対する補償処理が存在する。 | F07-07の共通判定から、失敗した要求の新CIDに既存補償を実行する。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §11試験5〜8、§12試験6・15。 | PASS |
| F14-05 | Delete確定後のUnpin失敗に対する補償処理が存在する。 | Delete確定後、予約・開始取引・実送信記録を照合して、安全な未完了解除を補償。 | [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | §12試験2・3・7。 | PASS |
| F14-06 | 補償処理の部分失敗を検出し、未完了部分を管理できる。 | CIDごとの完了、予約、応答を保持し、部分失敗は未完了として記録。 | [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §12試験8・11。 | PASS |
| F14-07 | 安全に補償できる場合は実際に自動補償を実行する。 | Create・Update実行中の共通補償を維持し、起動時に安全な中止・残りの補償を自動実行。 | [managedProtocol.ts handlePreparedFailure](../frontend/src/components/token/managedProtocol.ts#L721) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | §11試験1〜8、§12試験2〜8・13。 | PASS |
| F14-08 | 補償後に不整合が解消されたことを確認する。 | 保持と参照を照合してCIDごとに確定し、終端を観測して進行記録を整理。 | [managedProtocol.ts checkCleanupState](../frontend/src/components/token/managedProtocol.ts#L334) · [managedMiddleware.sol _settle](../contracts/contracts/managedMiddleware.sol#L304) · [managedJournal.ts clearProgress](../middleware/managedJournal.ts#L57) | §12試験7・8・13・14。 | PASS |
| F14-09 | 他の有効なCID参照を破壊しない。 | 現在・履歴・処理中の参照と解除予約を使い、有効な保持を保護。 | [managedMiddleware.sol reserveCleanup](../contracts/contracts/managedMiddleware.sol#L199) · [managedProtocol.ts verifyCleanupReservation](../frontend/src/components/token/managedProtocol.ts#L325) | §11試験9、§12試験12。 | PASS |

### F15 エラー伝播

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F15-01 | ミドルウェアで捕捉したエラーが必要に応じてDAppsへ伝わる。 | 元の操作例外を保持し、画面更新失敗を別に通知。 | [ManagedNfts.tsx run](../frontend/src/pages/ManagedNfts.tsx#L50) · [managedFault.ts runWithRefresh](../frontend/src/components/token/managedFault.ts#L189) | §14試験1〜3、14。 | PASS |
| F15-02 | 障害発生箇所を識別できる情報を伝える。 | イベント・発生元・処理段階・元のコードやHTTP状態を既存の観測から伝達。 | [managedProtocol.ts observe](../frontend/src/components/token/managedProtocol.ts#L847) · [managedFault.ts managedFailureText](../frontend/src/components/token/managedFault.ts#L177) | §14試験4〜6、15。 | PASS |
| F15-03 | 未定義エラーを捕捉し、詳細を伝える。 | 既存のC4判定と伏字化した元の原因を返す。 | [managedFault.ts describeFault](../frontend/src/components/token/managedFault.ts#L104) · [recoveryState.ts safeErrorText](../middleware/recoveryState.ts#L59) | §14試験7、15。 | PASS |
| F15-04 | 補償成功と元の操作成功を区別する。 | Abortedを操作失敗・補償済みとし、確定したCRUD成功と区別。 | [managedProtocol.ts resume](../frontend/src/components/token/managedProtocol.ts#L662) · [managedFault.ts recoveryResultText](../frontend/src/components/token/managedFault.ts#L199) | §14試験9、11〜13。 | PASS |
| F15-05 | 補償未完了と処理完了を区別する。 | 補償未完了、Delete後処理未完了、外部操作結果不明を伝達。 | [managedProtocol.ts failureResult](../frontend/src/components/token/managedProtocol.ts#L838) · [managedFault.ts ManagedFailure](../frontend/src/components/token/managedFault.ts#L159) | §14試験10〜13。 | PASS |
| F15-06 | 実際に失敗した操作について誤った成功応答を返さない。 | 回復終端と既存CRUD完了判定を利用。キュー登録時や結果不明時に成功を通知しない。 | [managedNfts.ts tryQueuedRequest](../frontend/src/components/token/managedNfts.ts#L451) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) · [managedFault.ts recoveryResultText](../frontend/src/components/token/managedFault.ts#L199) | §14試験3、8〜14。 | PASS |

### F16 フェールセーフ

| 合格条件ID | 要求内容 | 実際のコードの動作 | ファイル・関数・行番号 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| F16-01 | 異常終了後の回復に必要な情報を記録する。 | 既存の記録に確定した開始取引、外部操作の送信直前・応答・終了段階を保存。 | [managedProtocol.ts finalizeOutbox](../frontend/src/components/token/managedProtocol.ts#L191) · [managedProtocol.ts upload](../frontend/src/components/token/managedProtocol.ts#L545) · [managedProtocol.ts dispatchUnpin](../frontend/src/components/token/managedProtocol.ts#L344) | §12試験3・4・10・11。 | PASS |
| F16-02 | ミドルウェア起動時に未完了記録を自動確認する。 | ウォレット接続時に取引と要求を照合し、未完了処理を自動確認。 | [ManagedNfts.tsx useEffect](../frontend/src/pages/ManagedNfts.tsx#L103) · [managedNfts.ts recoverOnStartup](../frontend/src/components/token/managedNfts.ts#L698) · [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) | §12試験3〜8。 | PASS |
| F16-03 | 記録とBlockchain・IPFSの実際の状態を照合する。 | レシート・署名者・要求段階・世代・CID保有状況を照合。 | [managedProtocol.ts confirmedPreparation](../frontend/src/components/token/managedProtocol.ts#L294) · [managedProtocol.ts verifyCleanupReservation](../frontend/src/components/token/managedProtocol.ts#L325) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | §12試験3・4・7・9・14。 | PASS |
| F16-04 | Createの途中状態について安全な自動補償を実行できる。 | 保存未開始、安全な部分保存、登録失敗を既存補償で終了し、登録成功時は保持を確認。 | [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) · [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) | §12試験4・5・9。 | PASS |
| F16-05 | Updateの途中状態について安全な自動補償を実行できる。 | 未送信・失敗確定時は旧状態を維持して新保持のみ補償し、更新成功時は確定版とCIDを照合。 | [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) · [managedProtocol.ts verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L621) | §12試験4・6・9。 | PASS |
| F16-06 | Deleteの途中状態について安全な自動補償を実行できる。 | 未送信・失敗確定は安全に中止し、削除確定後は未送信・応答済みの段階に応じて解除を進める。 | [managedProtocol.ts recoverOnStartup](../frontend/src/components/token/managedProtocol.ts#L476) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §12試験1〜3・7・9。 | PASS |
| F16-07 | 補償処理途中の異常終了から回復できる。 | 完了済みCIDを飛ばし、未送信が確認できる残りの補償を実行。 | [managedProtocol.ts dispatchUnpin](../frontend/src/components/token/managedProtocol.ts#L344) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §12試験8。Create・Update・Deleteで確認。 | PASS |
| F16-08 | 確定済みの処理を重複実行しない。 | 元の署名済み取引とレシートで処理結果を照合し、応答・完了済みのCIDを再送しない。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §12試験7〜9。 | PASS |
| F16-09 | 結果不明の場合に不整合を拡大させない。 | 送信の可能性が残る場合は、必要な予約・ロック・記録を維持する。 | [managedProtocol.ts reconcileOutbox](../frontend/src/components/token/managedProtocol.ts#L223) · [managedProtocol.ts cleanup](../frontend/src/components/token/managedProtocol.ts#L369) | §12試験9・10・12。 | PASS |
| F16-10 | 補償完了前に回復に必要な記録を削除しない。 | 未完了時は進行記録を維持し、終端を照合してから不要記録を整理。 | [managedProtocol.ts compensate](../frontend/src/components/token/managedProtocol.ts#L446) · [managedJournal.ts clearProgress](../middleware/managedJournal.ts#L57) | §12試験8・10・11・14。 | PASS |

## 3. 実行経路と検証範囲

管理NFT画面の `save`・`remove` が `accept` / `execute` を呼ぶ。受付で要求IDを割り当て、`validateAdmission`、対象NFTのキュー、`validateExecutionState` を通る。改訂5の接続では管理プロトコルが要求登録・排他・保存・確定・回復を制御する。画面の一覧は確定ブロックのNFTとURIを読み、ゲートウェイで対応するデータを読む。[画面](../frontend/src/pages/ManagedNfts.tsx#L95) · [受付](../frontend/src/components/token/managedNfts.ts#L456) · [一覧](../frontend/src/components/token/managedNfts.ts#L284)

管理版の処理順は `None → Prepared → Verifying → Complete`（Create/Update）または `None → Prepared → Cleanup → Complete`（Delete）。安全な中止では `Prepared → Cleanup → Aborted` または未確定Deleteの `Prepared → Aborted`。別のNFT排他世代やUnpin試行IDは内部実装として扱う。F09の判定は、確定前後のReadのCIDに基づく。[状態遷移](../contracts/contracts/managedMiddleware.sol#L130) · [補償](../frontend/src/components/token/managedProtocol.ts#L270)

実行構成はブラウザ、Besu用RPC、単一Kubo用RPCとゲートウェイ、Besuの要求状態とブラウザストレージ。外部DBに状態を保存する呼出しは管理経路にない。接続画面から別実装の直接操作版へフォールバックする分岐があるため、監査時の接続先は改訂5。第1段階の順序判定の適合範囲は改訂6。実配備の接続先、Kuboがプライベートであること、実Besuのファイナリティと実クライアントの通信・強制終了は未確認。[接続分岐](../frontend/src/components/token/managedNfts.ts#L53) · [接続・改訂確認](../frontend/src/components/token/managedProtocol.ts#L73)

### 検証記録の参照記号

| 記号 | 確認内容 |
| --- | --- |
| T1 | 保持済みバイトの取得失敗。発行ゼロ、即時補償でAborted、Unpin 2回、起動後に再解除なし。[試験](../contracts/test/ManagedLifecycle.ts#L1584) |
| T2 | 同一・独立インスタンス各9組。明示assertionは先行・後続結果、早期拒否時のnonce/add不変、待機通知、最後の版・所有者・削除状態、URI書式、add回数、active要求なし。組ごとの実際の保持・CID同値はX5で補った。[試験](../contracts/test/ManagedLifecycle.ts#L2809) |
| T3 | 旧CIDをロック取得後・保存前に確認し、失敗時addゼロ、旧CID/版維持。指定版4での確定後に再起動し、確認処理のみ再開。[旧CID](../contracts/test/ManagedLifecycle.ts#L1628) · [指定版](../contracts/test/ManagedLifecycle.ts#L1664) |
| T4 | 別インスタンスで先行するロックがある同一NFTのCreateを受付で拒否。nonce・add不変、ロック維持。[試験](../contracts/test/ManagedLifecycle.ts#L2888) |
| T5 | pin応答消失、Unpin応答消失、メタデータpin HTTP 400。応答不明状態を保持して誤った確定・再解除を避ける。[保持応答消失](../contracts/test/ManagedLifecycle.ts#L2537) · [解除応答消失](../contracts/test/ManagedLifecycle.ts#L2553) · [HTTP 400](../contracts/test/ManagedLifecycle.ts#L2587) |
| T6 | 先行Updateの正常終了・送信前失敗・pin結果不明で、待機Deleteの成功・成功・保留をそれぞれ確認。[更新の成功・失敗](../contracts/test/ManagedLifecycle.ts#L659) · [保留](../contracts/test/ManagedLifecycle.ts#L2537) |
| T7 | 準備後の中止、保存済み・送信前の中断と確定済みコミットの照合、解除予約と応答記録からの再開、保持修復、outboxの保護。[停止点](../contracts/test/ManagedLifecycle.ts#L883) · [outbox](../contracts/test/ManagedLifecycle.ts#L2569) |
| T8 | 管理コントラクトの排他、主体・旧世代拒否、共有・履歴・処理中参照保護、指定版検証。[試験](../contracts/test/ManagedMiddleware.ts) |
| T9 | 基礎コントラクトの版・CID履歴、削除済みID、共有参照、旧版の拒否。[試験](../contracts/test/Middleware.ts) |
| U1 | 既存単体。保持＋取得の証拠、pin不明、FIFO、セッション、伏字、待機更新の版再検証。[試験](../frontend/test/managed-audit.test.mjs) |
| U2 | 一時スクリプトで `retryTemporary` を呼び出し、TIMEOUT後に2回目で正常値、2回連続失敗なら元の例外を受け、総呼出し回数2を確認。 |
| X1 | 一時試験で保存前・保存済み送信前・mempool未採掘・採掘後の `list` を呼出し、旧URI・旧URI・旧URI・新URIを確認。採掘前はreceiptなし、Prepared、版1。採掘後は確定CIDとの一致、版3。 |
| X2 | 一時試験でUpdateコミットのgas見積もり段階に `CALL_EXCEPTION` を注入。旧URI維持、新pin 2件解除、旧pin 2件保持、Aborted、補償済みとしてreject。実ネットワークのrevert試験とは区別。 |
| X3 | 一時試験でDelete確定、`markCleanupSent` 確定、KuboのUnpin呼出し前で中断。ローカルは `arming`、チェーンはSent（2）、Unpinゼロ。再接続回復もUnpinゼロでCleanup継続。 |
| X4 | 一時試験で現在版1に対する1/2/3、現在版3に対する1/2/3/4の全組合せと遅延1→2を確認。同時にCaliperの状態参照関数へ現在版3・更新後4を与え、DAppsの古い期待版1付きの同要求の拒否と比較。 |
| X5 | 一時試験で9組を先行コミット直前のロック確認付きで実行。成功したReadのメタデータ取得を模擬ゲートウェイで確認。結果は次表。 |
| X6 | 一時試験でCreate/Updateの保存開始取引が確定した後、最初の保持状態照会を失敗させた。データaddゼロ、2件とも `not-started`、`:upload` の送信記録なし。照会を正常に戻して再接続してもPreparedで停止。別ケースで完了IDに異なる対象・CIDを指定する再登録が拒否され、元のCIDと供給1件が維持されることを確認。 |

既存試験は `contracts` で `./node_modules/.bin/hardhat test mocha test/ManagedLifecycle.ts test/ManagedMiddleware.ts test/Middleware.ts`（50成功）、`frontend` で `node --test test/managed-audit.test.mjs`（6成功）と `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit`（成功）。追加の統合確認は一時試験16件で実施した。既存ハーネスを一時ファイルに複製し、終了後に削除した。停止点試験の成功は、期待どおり不適合を再現できた場合も含む。

### CRUD競合9組・Caliper比較

CはCreate、UはUpdate、DはDelete。X5は同一インスタンスで先行が既にBesuロックを保持した条件。初期状態はC先行なら未作成、U/D先行なら所有者が同じNFTの版1。U→Uは両要求が版1に基づき、通常更新として目標版2。先行9件はすべて完了した。下表のadd・Unpin・nonce増分は先行要求前から両要求終了まで（初期データ設定を除く）。各ケースで後続が拒否または待機した時点のnonceとaddは不変、終了時はロックなしをassertした。実測CIDは表の記号と対応する。

| 先行→後続 | Caliperの判定（コード比較） | DAppsの後続結果 | 最終CID | 版 | 削除 | add / Unpin / nonce増分 | 最終保持 |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| C→C | 重複拒否 | 受付拒否 | A | 1 | いいえ | 2 / 0 / 4 | 2 |
| C→U | 待機、版2が有効 | 待機、再検証後に完了 | B | 2 | いいえ | 4 / 0 / 8 | 4 |
| C→D | 待機、生成後に削除 | 待機、再検証後に完了 | 参照なし | 1 | はい | 2 / 2 / 12 | 0 |
| U→C | 作成済みとして拒否 | 受付拒否 | A | 2 | いいえ | 2 / 0 / 4 | 4 |
| U→U | 待機、目標版2は更新後に拒否 | 監査時は旧期待版で拒否。改訂6は固定の指定版が確定版以下なので拒否 | A | 2 | いいえ | 2 / 0 / 4 | 4 |
| U→D | 待機、更新済み対象を削除 | 待機、再検証後に完了 | 参照なし | 2 | はい | 2 / 2 / 12 | 2（履歴分） |
| D→C | 削除中として拒否 | 受付拒否 | 参照なし | 1 | はい | 0 / 2 / 8 | 0 |
| D→U | 削除中として拒否 | 受付拒否 | 参照なし | 1 | はい | 0 / 2 / 8 | 0 |
| D→D | 削除中として拒否 | 受付拒否 | 参照なし | 1 | はい | 0 / 2 / 8 | 0 |

Aは `bafkreigz34nc6i7i3cmk2vage4rbexfdjfbrq5xt2lt5yxgpn667fr4viu`、Bは `bafkreif67o5glsuaa2wzylmr5uubsdi22lugqprhbk77vmpgiukpexacti`。U/D先行の初期CIDは `bafkreihuj4lozd67ifz354jbyla5xfksu7avpfv3wdzcdcgctkxu5bhs5y`。保持数は今回の模擬Kuboにある再帰pinルートの数。Add回数はonlyHashを除く。成功行のReadではmockゲートウェイからメタデータを取得し、名前・最新CID・取得状態を検証した。

Caliper側は `caliper-besu` の `4ccef9a`。 `benchmarks/scenario/middleware/utils/token-context.js` の `processOperation`（64行）、`_validateRequest`（300行）、`_releaseLockAndProcessNext`（561行）を参照した。判定後にトークン別ロックを取り、待機した後続をFIFOから取り出して同じ関数へ戻す。上表の同一インスタンス条件におけるCaliperの期待結果はコードから導出した。Caliperの9シナリオ自体の再実行は行っていない。バージョンの比較は同パスの関数と `src/besu/middleware/middleware.sol` の `updateTokenURI`（66行、`newVersion <= currentVersion` で拒否）を確認した。

| 比較時点と入力 | Caliper | DAppsの結果 |
| --- | --- | --- |
| 版1で更新先1/2/3 | 1は拒否、2と3は有効。 | 同じ。X4で2と3は別のNFTを版1から更新して成功。 |
| 版3で更新先1/2/3/4、DAppsの期待現行版3 | 1/2/3は拒否、4は有効。 | 同じ。X4で4を確定し、他は拒否。 |
| 版1→3が確定した後の遅延1→2 | 確定版3に対して2を拒否。 | 拒否。X4で版3が維持された。 |
| 版1→3確定後、旧画面の期待現行版1で対象同一・更新先4 | 期待現行版の引数を持たず、4>3で受理。X4で状態参照判定を呼出して確認。 | 監査時の改訂5は拒否。改訂6は指定版4を受理し、旧CIDは版3の状態から確認する（§8 試験3）。 |
| 別インスタンスで同じNFTの先行要求が既にBesuロックを保持、所有者が有効なU→D | 同じTokenContextに到着する後続Deleteは待機・再検証。Caliperの独立ワーカーの厳密FIFOは監査対象外。 | 別インスタンスではロック所有者の要求IDを検出すると受付拒否する。共有キューの順序とは別の、受付時の待機可否の差。T4は実ロック保持中のCreateでの拒否を検証。 |

### 必須試験の未確認範囲

| 停止点 | 観測した結果と残る確認 |
| --- | --- |
| IPFS保存前 | T7で準備取引だけを中止。X6では保存開始取引が確定していても書込み段階が双方 `not-started` なのに自動中止できなかった。 |
| IPFS部分保存後 | T5はpin応答不明を保留。元の要求が終了したと観測できる部分保存からの実ブラウザ強制終了・自動補償は未確認。 |
| IPFS保存完了後・Blockchain送信前 | T7で署名前中断の段階を再現。X2は見積もりでの確定拒否を同じ実行中に補償。強制終了後の一般の自動補償は未確認。 |
| Blockchain送信後・確定前 | X1は未採掘中のRead。T7は未確定outboxの検知と二重送信防止。送信後に実ブラウザを落として安全に自動再開する試験は未実施。 |
| Blockchain確定後 | T3/T7で確定済みの取引を再発行せずに事後確認・不足pin修復。 |
| Delete確定後・Unpin前 | T7はReservedから成功。X3はSent確定済み・Kubo未送信で保留。 |
| 補償処理途中 | T7で応答確認済みUnpinを再送せず次の解除・確認へ進む。T5の応答消失は保留。X3で確認した送信前の穴が残る。 |

### 初回監査時点のシステム全体の整合性条件

現行のIC01〜IC07の再検証結果は§15を参照。

| ID | 判定 | 実装根拠と試験 |
| --- | --- | --- |
| IC01 | PASS | 管理版DAppsの確定経路は保持とデータ取得を先行確認する。X1/X5、T1。Kuboの外部変更やコントラクト単独呼出しの保証は対象経路外。F06/F07/F09。 |
| IC02 | FAIL | 安全な場合の補償はT1/X2で成功。X3/X6の未送信と識別可能な段階は保留し、不要な実行権や保持解除が残る。F04/F08/F14/F16。 |
| IC03 | PASS | 同一取引でURI、CID参照、版を変更し、Update確定後に照合する。X1/X4/X5、T3/T9。F02/F07/F10。 |
| IC04 | PASS | 削除フラグと所有者確認に基づく拒否。T2/X5、T9の削除済みID確認。F03/F08。 |
| IC05 | PASS | 管理経路でNFT単位の排他と確定時チェックを行う。T2/T4/T8、X5。待機受付や解放の不足はF03/F04/F05で報告。 |
| IC06 | PASS | 現在、履歴、処理中の参照と予約を見て解除し、他用途の保持ルートを対象にしない。T8/T9、X5のU→Dで歴史版pinが2件残る。F08/F14。 |
| IC07 | PASS | 結果不明の書込みを繰り返さず、確定済み取引・Unpinの識別情報と段階を使う。T5/T7、X3/X6。安全な再開漏れはIC02に記載。F04/F13/F16。 |

## 4. FTA障害イベント

以下は初回監査時点の検出からDAppsへの伝達までの評価。第2段階の現行の検出結果は§9に記す。実装に不足が確定した行をFAIL、専用試験や分類根拠が不足する行をUNVERIFIEDとした。指示書にある過去の「11件検出・10件自動復旧」は本監査の実績に加えていない。

| 障害ID | 検出処理 | 分類処理 | 再試行・補償処理 | エラー伝播 | 試験結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | RPC例外と取引待ちのタイムアウトを扱う。 | 一時障害候補と結果不明を処理段階で扱う。 | 安全な照会を一度再試行。署名済み送信はレシート照合へ。 | 例外または保留表示。 | U2はヘルパーのみ。規定時間を超えるRPC試験なし。 | UNVERIFIED |
| A2 | Kuboの期限と接続例外。 | 安全なRPCとpinの結果不明を区別。 | cat・照会・pinなしaddの再試行。副作用不明なら保留。 | 例外と保存保留。 | T5はHTTP 502等。実際の切断とタイムアウトは未実施。 | UNVERIFIED |
| A3 | 通信エラー自体を受け取る。反復する通信障害の個別観測なし。 | 上限時に単発の例外との区別なし。 | ヘルパーは一回再試行して打切り。 | 反復情報を含まず元例外。 | U2で打切りのみ確認。 | FAIL |
| B1 | gas等のリソース不足を個別に取り出す検出なし。 | 汎用例外。 | 処理段階依存。B1に応じた回復は未確認。 | メッセージのみ。 | リソース不足の注入なし。 | FAIL |
| B2 | 拒否レシート・CALL_EXCEPTIONを観測。 | 確定拒否を未確定と区別。 | 停止し、安全な新CIDを補償。 | X2で操作失敗・補償済み。 | T8の実revertとX2の模擬見積もりrevert。 | PASS |
| B3 | pinエラーのcatchで元のHTTP詳細を捨てる。 | 容量・権限等の個別判定なし。 | pinの観測で保留。 | 汎用の保持結果不明。 | T5のHTTP 400は分類を立証しない。 | FAIL |
| B4 | 期待CID対実CID、DAGルートCIDを照合。 | 比較失敗を例外化。 | 書込み状況から安全な場合に補償を試みる。 | CID不一致メッセージ。 | 返却CIDを改変する試験未実施。 | UNVERIFIED |
| C1 | 順序違反を抑止するガードは存在。個別観測なし。 | 通信障害と区別する順序イベントなし。 | 後続停止はするがC1を分類して回復する経路なし。 | 汎用の拒否・保留。 | 順序制約の注入試験未実施。 | FAIL |
| C2 | CID段階と補償pendingを記録。 | 結果不明を保留にするが未送信の判別が不足。 | T7の応答確認済み経路を再開。X3は未送信でも停止。 | 補償・解除確認中、保留エラー。 | T7・X3で再現。 | FAIL |
| C3 | 上限到達の独立した検出なし。 | 2回目の失敗を元例外として処理。 | 一回後に打切り、呼出元に伝播。専用の回復分岐なし。 | 上限到達を識別できない。 | U2で元例外に戻ることを確認。 | FAIL |
| C4 | 一般例外を捕捉。 | 処理段階と記録に基づく汎用処理。 | 外部状態に応じて停止・保留。 | 伏字化した例外文を伝える。 | T7の例外伝播、U1の伏字。複合刷新失敗はF15-01の別課題。 | PASS |

観測・分類の参照箇所。[取引とレシート](../frontend/src/components/token/managedProtocol.ts#L97) · [保存・CID検証](../frontend/src/components/token/managedProtocol.ts#L369) · [再試行](../frontend/src/components/token/retryTemporary.ts#L14) · [補償結果](../frontend/src/components/token/managedProtocol.ts#L270) · [エラー伝播](../frontend/src/components/token/managedProtocol.ts#L585)

## 5. 不適合機能の修正内容

以下は修正案。監査作業では実装に反映していない。

### 修正対象 F03 状態参照バリデーション

第6段階で、別インスタンスの先行要求を確定ブロック上の共有ロックから特定し、実行可能・待機可能・拒否を判定するようにした。F03-06の試験根拠は§13を参照。

### 修正対象 F04 排他ロック

第5段階で、確認済みの未送信・補償完了からCID予約とNFTロックを解放する処理を確認した。X3・X6と結果不明時の維持は§12を参照。

### 修正対象 F05 リクエストキュー

第6段階で、安全な終端・ロック解放後の再評価を共通化した。F05-08は修正前から成立していた。F05-06・F05-08の試験根拠は§13を参照。

### 修正対象 F06 Create操作制御

第4段階でF06-07を修正し、未送信・採掘済みrevert・送信後の結果不明を分けて再試験した。発行・保持・終端状態は§11を参照。

### 修正対象 F07 Update操作制御

第4段階でF07-07を修正し、通常実行とresumeの共通経路で新CIDだけを補償することを確認した。実装と試験根拠は§11を参照。

### 修正対象 F08 Delete操作制御

第5段階でF08-06の採掘済み削除失敗を確認し、F08-07の未完了Unpinを修正した。削除確定後の参照保護と再開の根拠は§12を参照。

### 修正対象 F09 フェンシング機構

第4段階でF07と共通の補償をF09-06にも適用し、更新前から補償後までの参照を再試験した。実装と試験根拠は§11を参照。

### 修正対象 F12 エラー分類

第3段階でF12-01〜F12-04を修正し、F12-05〜F12-06の経路を再確認した。修正前の分岐、現行実装、試験根拠は[第3段階の修正結果](#10-第3段階の修正結果f12f13)を参照。

### 修正対象 F13 再試行処理

第2段階で実装したC3検出を用い、第3段階で上限到達後の分岐を接続した。再試行成功後の論理要求の継続を含む8条件の試験結果は[第3段階の修正結果](#10-第3段階の修正結果f12f13)を参照。

### 修正対象 F14 補償処理

Create・Update実行中の補償は§11、Deleteと異常終了後の補償は§12を参照。既存のCID別補償を共通で使用する。

### 修正対象 F15 エラー伝播

第7段階で、元の障害情報を保持したまま画面更新の結果を別に通知し、既存の回復終端を要求IDごとに伝達するよう修正した。試験根拠は§14を参照。

### 修正対象 F16 フェールセーフ

第5段階で、保存・解除の開始と実送信を区別し、確認可能な途中状態から自動回復するよう修正した。停止点別の判定は§12を参照。

## 6. 未確認機能

最終検証の範囲では0件。第8段階の検証環境と実装上の制約は§15を参照。

## 7. 段階的修正計画

第1〜第6段階の実施結果は§8〜§13を参照。以下は後続段階に残る修正計画。

| 修正段階 | 対象機能 | 不合格条件ID | 修正対象 | 具体的な修正内容 | 完了条件 |
| --- | --- | --- | --- | --- | --- |
| 7 | F15 | F15-01、F15-02、F15-06 | managedProtocol.ts・managedFault.ts・ManagedNfts.tsx | 既存観測と回復終端を伝達し、画面更新失敗を別に通知。 | §14。 |
| 8 | F02ほか全16機能 | F02-07、全124条件、IC01〜IC07 | 第8段階で実装と試験根拠を再照合。 | §15。 |

## 8. 第1段階の修正結果（F10・F03-06の版判定）

対象版は ManagedMiddleware 改訂6。更新は受付・デキュー後・要求準備・確定直前で、更新後の指定版と現在の確定版を比較する。版の省略時は受付で確定版+1を算出し、受付時の入力ハッシュとともに待機要求に保存する。作成中に待機する更新は、作成時の初期版1を基準に版2を固定する。開始済み要求の再開は、要求IDに紐付くオンチェーンの指定版を使う。

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [stateValidator.ts](../middleware/stateValidator.ts#L14) | validateAdmissionState、validateExecutionState | 期待現行版を比較 | 固定した更新後の版が確定版より大きいことを検証 | 有効な目標版を古い画面版で拒否しない |
| [managedNfts.ts](../frontend/src/components/token/managedNfts.ts#L85) | accept、validateAdmission、executeStored | 画面版を独立した条件に使い、省略時は実行時まで目標版が未固定 | 確定状態を読み、受付で目標版を決めて永続化し、待機後に同じ値を検証 | 待機による目標版の変更を防ぐ |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L342) | execute、upload、matchesIntent、resume | 旧版が一致する場合に保存・再開し、通常更新と版指定更新で登録を分岐 | 改訂6の更新をprepareUpdateに統一。保存前にロック下で現行の版・CID・URIを照合し、再開は記録済み目標版を使う | 最新の更新前データに基づく保存と回復 |
| [managedMiddleware.sol](../contracts/contracts/managedMiddleware.sol#L81) | prepareUpdate、_prepare、commit | 期待現行版一致と目標版の比較を組み合わせた | 準備時と確定直前に目標版>確定版を検証し、確定時にURI・CID参照・版を更新 | コントラクト上で巻き戻りを防ぐ |

### 削除した不要な処理

| 削除対象 | 削除理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| 更新の受付・待機解除・確定における期待現行版の一致条件 | 確定版3、旧画面版1、指定版4を拒否していた | 指定版>確定版を適用 | 所有者・存在・削除・ロックは別条件として維持 |
| 実行時に期待版から暗黙の次版を決める経路 | 待機中に先行更新が確定すると目標が動く | 受付時の目標版を要求に関連付ける | 待機・再開で同じ版を使用 |
| 改訂6の通常更新と版指定更新の登録分岐 | 両者を同じ登録と確定のアルゴリズムで処理可能 | 省略値も明示値と同じ目標版として送信 | 改訂4・5との互換経路は残す |

### 維持した処理

| 対象 | 必要な理由 | 使用機能 |
| --- | --- | --- |
| 画面版を含む旧受付記録、実行権取得時の確定版 | 既存ローカル記録のハッシュ・旧要求の目標版の復元・互換オプションの照合に使用する | 要求の同一性、回復、既存の依存Delete |
| Deleteの確定時の版照合 | 別の版での削除を防ぐ | Delete処理 |
| 既存のprepareとprepareUpdateのシグネチャ、改訂4・5との分岐 | 呼出しABIと署名済み取引からの回復に必要。prepareの旧Update呼出しは渡された版+1を目標版とする | 既存利用者、回復、後方互換 |

### 必須試験結果

| 試験 | 期待結果 | 確認結果 | 判定 |
| --- | --- | --- | --- |
| 1 | 現在版1に対する1拒否、2・3成功 | 各初期状態を別NFTで用意し、拒否時のnonce・add・版・CID不変と、成功時の確定版を確認 | PASS |
| 2 | 現在版3に対する1・2・3拒否、4成功 | 各初期状態を別NFTで用意し、全4組が期待結果に一致 | PASS |
| 3 | 画面版1・確定版3・指定版4を受理し、版3の旧CIDを参照 | ロック取得済み、IPFS保存前に版3のCIDの読出しを観測し、版4と旧CIDの履歴参照を確認 | PASS |
| 4 | 版3確定後の遅延版2を拒否 | 受付拒否、版3とCIDは不変 | PASS |
| 5 | 版3確定後、待機版2は拒否し版4は実行 | 受付記録が指定版2/4を保持し、成功側のチェーン上の目標も4。省略して受付時に決めた版2も拒否 | PASS |
| 6 | コントラクトが現在版以下を拒否 | 直接prepareUpdateを試験。ローカルチェーンで準備済み要求の目標版まで確定版が進んだ状態を作り、commit自体の拒否とCIDの不変も確認 | PASS |
| 7 | 版・URI・CID・IPFSコンテンツが対応し、拒否時は状態を保持 | Besu状態、管理Read、模擬ゲートウェイから取得したコンテンツを照合 | PASS |
| 8 | 競合9組、排他・待機・保存順序、確定前後のRead、CID参照保護 | 同一・独立実行それぞれの9組、採掘前の旧CIDと採掘後の新CID、履歴pin、既存の補償・回復試験を確認 | PASS |

[試験1・2・7](../contracts/test/ManagedLifecycle.ts#L218) · [試験3・4](../contracts/test/ManagedLifecycle.ts#L260) · [試験5](../contracts/test/ManagedLifecycle.ts#L303) · [試験6](../contracts/test/ManagedMiddleware.ts#L172) · [試験8の参照切替](../contracts/test/ManagedLifecycle.ts#L359)

### 最終判定

Hardhatのローカルチェーンと模擬Kuboで57件、フロントエンドの単体試験で6件が成功。対象ファイルのLint、TypeScript型検査、Vite本番ビルドも成功した。

**第1段階は完了。F10-01〜F10-07はすべてPASS。F03-06のバージョン判定部分はPASS。** 機能単位のF03は別インスタンスの待機判定を残すためFAILのまま。その他の監査不適合は今回の対象外。実環境へのデプロイ・移行と実データの変更は行っていない。

## 9. 第2段階 エラー観測機構（F11）

対象はManagedMiddleware改訂6のDApps側。観測情報を既存の異常結果判定と補償の入口に渡し、元の例外を保持する。障害IDを再試行・補償の選択条件に追加する作業は後続段階。現在の再試行条件、回数（1回）、待機（500ms）、確定結果が不明な要求の保留を維持した。

### 修正・削除・維持した処理

| ファイル・関数 | 修正前 | 修正後と理由 |
| --- | --- | --- |
| [managedFault.ts](../frontend/src/components/token/managedFault.ts) | RPCと原因・処理段階を共通の観測情報として取得していなかった。 | 既存の例外に付随する観測情報をメモリに保持し、FTA 11事象、原因チェーン、試行・CID・外部結果を抽出する。副作用が判明するまで原因と結果を区別する。 |
| [managedBlockchainAdapter.ts](../frontend/src/components/token/managedBlockchainAdapter.ts) / [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts) のsend・observe | 送信記録がなければ発生段階がexecute等になる。 | トランザクション構築、見積もり等の準備、署名、送信、確定待ちとRPC呼出しの境界を観測。存在する要求ID・取引ハッシュ・結果を関連付ける。 |
| [managedIpfsAdapter.ts](../frontend/src/components/token/managedIpfsAdapter.ts) / [applicationPins.ts](../frontend/src/components/token/applicationPins.ts) / [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts) のupload・cleanup | pinエラーを一般の保持不明エラーに置き換えていた。ライブラリ設定だけではKuboのクライアント期限が効かないケースがあった。 | 原因を保持し、従来設定の12秒を各RPCの中断シグナルに適用。保存応答や保持ルートの期待CIDと実測CID、rawブロックのSHA-256差を取得する。DAG-backedコンテンツではKuboが報告するブロック検証エラーを観測する。 |
| [retryTemporary.ts](../frontend/src/components/token/retryTemporary.ts) | 再試行後は最後の例外だけが戻った。 | 初回と再試行の例外、上限、実行回数を保持。通信障害が継続して上限に達した場合はA3・C3を併記する。 |
| [managedEvidence.ts](../frontend/src/components/token/managedEvidence.ts) / [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts) のexecute・resume・cleanup・compensate | 先行条件を満たせない場合の発生段階と補償対象ごとの結果を個別障害として渡していなかった。 | 既存の処理順序の確認箇所でC1を観測。補償対象の完了・未完了CIDを識別し、部分失敗はC2として記録。初期障害と補償時の障害の両方を既存の回復記録へ渡す。 |

| 削除した処理 | 理由と影響 |
| --- | --- |
| `:history:<ID>` の追記処理と履歴専用の試験アサーション | 読出し元を調べた結果、参照していたのは履歴の追記を検証する試験のみ。分類、再試行、補償、異常終了後の回復、実行結果の取得はいずれも当該履歴を参照しない。試験では操作結果と直近の観測情報を取得する。保存済み履歴への一括削除は実行していない。 |
| 元の原因を破棄するpinエラーのcatch | 利用者向け保留表示は維持し、元のHTTP・通信例外を原因として関連付ける。 |
| 旧試験 `contracts/test/databaseTransaction.test.ts` | 現行仕様にない旧ABIと旧URI動作を前提としていたため、利用者の確認を得て削除した。現行ABIでのCRUD・権限・CID・バージョンの検証は [Middleware.ts](../contracts/test/Middleware.ts) にあり、更新・削除イベントの確認とバッチ更新のロールバック検証も同ファイルにまとめた。 |

| 維持した処理 | 理由 |
| --- | --- |
| `:waiting`・`:managed-request`・`:managed-send`・保存段階・解除・修復・未完了補償の記録 | 実行中・未確定の要求、署名済み取引、外部操作の送信・応答を再起動時に照合するため。 |
| `:managed-error` と例外文の伏字 | 直近の失敗結果を既存画面・回復で扱うため。署名済み取引は出力に含めず、接続先は取得できる場合にオリジンを記録する。 |
| 既存の再試行・補償・起動時照合と第1段階の版判定 | 今回の対象はエラー観測と引渡し。既存の結果不明時の保留と回復方法を維持する。 |

### FTAの検出結果とF11の判定

| 試験 | 障害ID／合格条件 | 発生方法と取得した情報 | 検出箇所 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | A1／F11-01 | Besu RPCの期限切れ例外を注入。RPC名、要求ID、準備段階を確認。送信後の確定待ち期限はA1に数えない。 | Besuアダプター、トランザクション送信 | PASS |
| 2 | A2／F11-02 | 保持RPCのソケット切断と応答を返さないサーバーを別に試験。後者は実際の12秒期限で終了。元例外、`dag/put`、CID、結果不明を確認。 | Kuboアダプター、upload | PASS |
| 3 | A3／F11-03 | Besu RPC期限切れを連続注入し、Kuboデータ保存では502を連続返却。初回と再試行の原因を保持し、再試行成功時にA3が残らないことを確認。 | retryTemporary、障害観測 | PASS |
| 4 | B1／F11-04 | 取引準備で `INSUFFICIENT_FUNDS` とgas不足の詳細を注入。B2・C4へ集約せず、未送信と区別。 | send、障害観測 | PASS |
| 5 | B2／F11-05 | `CALL_EXCEPTION` の注入に加え、実際に所有権をチェーン上で移転して更新のコミット見積もりをrevertさせた。元のrevert理由、版維持、同一要求IDを確認。 | send、障害観測 | PASS |
| 6 | B3／F11-06 | Kuboが容量不足（ENOSPC・500）と権限拒否（EACCES・400）の原因を返す。元のHTTP・原因・CID・保持段階を取得し、外部結果は不明として扱った。 | Kuboアダプター、upload | PASS |
| 7 | B4／F11-07 | addが異なるCIDを返す場合とcatが異なるrawデータを返す場合で、期待CID・実測CIDを確認。発行はどちらもゼロ。 | upload、Kuboアダプター | PASS |
| 8 | C1／F11-08 | Create/Updateの保持前提を不成立とし、確定取引に進まないことを確認。Deleteで確定条件のない要求スナップショットを与え、Unpinゼロを確認。 | 保存証拠の照合、Unpin前の照合 | PASS |
| 9 | C2／F11-09 | 先行補償CIDを解除し、2件目のUnpinを失敗させた。完了・未完了CID、元の障害と補償の障害、pendingを確認。 | cleanup、compensate | PASS |
| 10 | C3／F11-10 | 再試行1回の上限を使い切る障害を注入。上限、回数、元例外、同時に成立したA3を検証。成功時は観測エラーが残らない。 | retryTemporary、障害観測 | PASS |
| 11 | C4／F11-11 | 未定義のウォレット例外を発生させ、元の原因が返ることを確認。 | send、observe | PASS |
| 12 | F11-12 | 同一実行スコープで失敗・成功する別IDの要求を順に処理。失敗側のID・操作種別・NFT IDが一致し、架空の取引ハッシュが記録されないことを確認。 | observe、要求状態 | PASS |
| 13 | F11-13 | RPC・取引準備・送信・確定確認、画像保存の応答CID、メタデータ保存の通信、保持RPC、Unpinの障害を個別に観測。上位catch後も段階と元の原因を取得。 | Besu・Kuboアダプター、send、upload、cleanup | PASS |
| 14 | F11-14 | 各障害の観測情報から既存の結果判定を通って異常を返す。部分補償の試験で、回復側が渡された取得確認失敗の要求ID・段階と、補償失敗のCID・段階・原因を保持することを確認。 | execute、compensate、observe | PASS |
| 15 | 回帰 | 管理版・直接操作版のローカル試験、F10、同一・独立インスタンスのCRUD競合各9組、フェンシング、再試行、補償、起動時の回復、参照保護。 | ローカルチェーンと模擬Kubo | PASS |

[障害注入および回帰試験](../contracts/test/ManagedLifecycle.ts) · [コントラクト試験](../contracts/test/ManagedMiddleware.ts) · [直接操作版試験](../contracts/test/Middleware.ts) · [単体試験](../frontend/test/managed-audit.test.mjs)

### 最終判定

#### 2026年12月3日の指示書照合と再検証

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L569) | execute | 補償開始時の観測情報に要求IDと段階を渡していた。 | 保存・コミットの失敗時に、操作種別とNFT IDも補償へ渡す。 | 補償の入口で元の障害を対象NFTに関連付けるため。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L646) | observe | 失敗結果と外部操作結果の判定に別要求の送信記録が影響する場合があった。 | 障害が発生した要求に対応する送信記録を判定に使う。 | 別要求の送信結果を誤って関連付けることを防ぐため。 |

[障害注入試験](../contracts/test/ManagedLifecycle.ts)で、部分補償の記録に元の操作種別とNFT IDが届くこと、別要求の送信記録があってもIPFSの事前確認失敗が当該要求に帰属することを確認した。現行コードの追記型監査履歴は、生成・参照とも確認できなかった。署名済み取引やCIDごとの進行記録は起動時回復で、直近の障害観測は障害注入試験で使用している。

F11はローカルで **PASS（14条件中14合格）**。FTAは11事象すべてを検出した。旧試験の整理後に実施したHardhatのローカル全件試験は102件成功、失敗0件。フロントエンドの単体試験6件、TypeScript型検査、対象Lint、Vite本番ビルドも成功した。管理版のF01・F10、CRUD競合、フェンシング、再試行、補償、起動時回復、CID参照保護の回帰は成功した。

**第2段階は完了。** 全16機能の集計はPASS 3、FAIL 12、UNVERIFIED 1。F01・F10は回帰確認を実施し、F11以外の機能別判定は従前の監査から引き継いだ。実Besu・実Kubo環境への配備、移行、既存データの削除は実施していない。

## 10. 第3段階の修正結果（F12・F13）

対象はManagedMiddleware改訂6の管理経路。第2段階の観測情報にある障害ID、要求ID、操作種別、発生元・箇所、段階、元の例外と試行情報を使う。外部操作の結果は、未送信の観測、レシート、署名済み取引、IPFSの保存・保持段階、応答記録から判定する。部分成功と完了は既存の要求段階・CIDの実行記録から判断する。

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [recoveryState.ts](../middleware/recoveryState.ts#L33) | classifyFault、decideUploadFailure | 保存段階の変換と伏字化を担当。 | 観測済みのFTAと原因から障害の性質を分類し、外部結果と再実行・補償の安全性に応じて回復先を返す。 | 通信障害、恒久障害、C1〜C4と外部結果を別々に判断する。 |
| [retryTemporary.ts](../frontend/src/components/token/retryTemporary.ts#L22)・[managedFault.ts](../frontend/src/components/token/managedFault.ts) | retryManaged、runWithRetry、describeFault | 管理版の再試行可否を例外コードとHTTPステータスで個別に判定。 | 管理版は共通の分類を使い、既存の1回・500msで再試行する。最初のA1・A2と最後の障害、既存のC3・試行記録を引き渡す。 | 初回と再試行で異なる障害が成立する場合も原因を保持する。 |
| [managedBlockchainAdapter.ts](../frontend/src/components/token/managedBlockchainAdapter.ts)・[managedIpfsAdapter.ts](../frontend/src/components/token/managedIpfsAdapter.ts)・[applicationPins.ts](../frontend/src/components/token/applicationPins.ts) | readRpc、add、read、status | 複数RPCをまとめて再試行する箇所があった。 | 安全な呼出しごとに分類し、失敗したRPCだけを再試行する。pinなしの同一データ保存を再実行できる。 | 成功済みの読み取りを再試行対象に含めず、保持・解除の安全条件を維持する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L98) | send、reconcileOutbox、resume | 送信失敗後の確認は単発のレシート照会。再開時に失敗レシートを取得しても段階処理へ進む場合があった。 | 未送信の構築・署名は安全な場合に再試行。送信済みは元の取引を照合し、確定成功なら継続、確定したcommit失敗なら補償可否を判定、不明なら保留する。 | 新しい取引での再発行を防ぎ、レシート照会の上限超過と元の送信エラーを保持する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L560) | handlePreparedFailure、execute、upload、compensate、observe | 補償の入口でrevert等を個別判定。保持失敗は一律の不明扱い。 | 作成・更新の保存後に失敗した場合、分類と既存記録から安全な補償を選ぶ。保持のエラーは原因と結果を別に保持する。補償失敗はCID別の既存回復経路へ渡す。 | 恒久障害・順序違反・上限超過を既存回復に接続する。 |
| [managedNfts.ts](../frontend/src/components/token/managedNfts.ts#L453) | hasUnresolvedOperation | ブラウザの実行記録の有無を確認するために要求状態RPCも呼び出していた。 | 同じブラウザの未完了判定を既存の記録から取得する。 | 要求状態RPCが上限に達した直後に、キューの終了確認が同じRPCを再試行して元の障害を置き換えることを防ぐ。 |

### 削除・共通化した処理

| 削除対象 | 削除理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| 管理経路の独立した再試行可否判定 | 分類結果と再試行判断が一致するよう共通化。 | F11の観測からF12の分類を経由して再試行を選択。 | 比較用直接操作版は従来の判定を使用。実行ヘルパーは共通。 |
| commit捕捉時の個別revert判定と保持段階の固定値 | 取引結果・発生段階・保留条件を共通の分類に集約。 | 既存の補償可否、照合、結果通知を選択。 | 補償本体とCID保護は従来どおり。 |
| 複数RPCのまとめ直しとキュー終了時の重複照会 | 成功済みRPCの反復や、上限到達直後の再照会を防止。 | 必要な呼出しだけを上限内で再試行。 | 排他・FIFOとブラウザ内の未完了判定を維持。 |

### 維持した処理

| 対象 | 維持理由 | 使用機能 |
| --- | --- | --- |
| FTA 11事象の検出条件、C3と原因履歴、伏字化 | 第2段階で観測した情報を分類の入力として使用。 | F11・F12・F13 |
| 署名済み取引・ハッシュ・nonce照合、同一署名済み取引の条件付き再送 | 結果確認と確定処理の重複防止に使用。 | F01・F13・F16 |
| 保持・解除の送信と応答の記録、要求段階、CID参照保護 | 外部操作の終了が判明するまで保留し、安全な残作業を識別する。 | F08・F13・F14・F16 |
| 順序管理、CRUD順序、既存の補償・起動時回復の手順 | 第1段階の版判定と既存データ保護を維持する。 | F06〜F10・F14・F16 |

### FTA事象ごとの分類結果

| 障害ID | 観測情報 | 分類結果 | 回復方法と条件 | 試験結果 |
| --- | --- | --- | --- | --- |
| A1 | RPC名・TIMEOUT・試行情報 | 一時 | 読み取り・未送信の準備は再試行。取引送信後は元のレシートを照合。 | PASS、試験1・7・11 |
| A2 | ソケット切断・期限・IPFS操作名 | 一時 | 安全な操作は再試行。保持・解除の結果が不明なら照合・保留。 | PASS、試験1・6・8 |
| A3 | 反復した通信異常と試行結果 | 通信異常の継続。C3と併存時は上限超過を処理 | 部分成功と安全性から補償、照合、伝播を選択。 | PASS、試験9・10 |
| B1 | 構築前後のリソース不足コード・詳細 | 恒久 | チェーン未送信で補償対象がなければ伝播。保存済みなら安全性を確認して補償。 | PASS、試験1・2 |
| B2 | CALL_EXCEPTION・失敗レシート | 恒久 | 失敗が確定し、部分成功の補償が安全なら補償。 | PASS、試験1・2・6 |
| B3 | ENOSPC・EACCES等の元の原因とHTTP応答 | 恒久 | 保持の結果不明は既存の照合へ移し、終了の証拠が不足すれば保留。部分保存の補償が安全なら補償。 | PASS、試験1・6 |
| B4 | 期待CID、返却CID・ハッシュ不一致 | 恒久 | 後続commitを停止し、安全な範囲で補償。 | PASS、試験2・12 |
| C1 | 保存・保持・削除確定の前提違反 | 処理順序制約違反 | 不正な後続処理を停止し、部分成功の補償が安全なら既存処理を呼ぶ。 | PASS、試験3 |
| C2 | 完了済み・未完了CIDと元の補償エラー | 補償失敗 | CID別の照合へ移り、既存回復で安全と確認した残作業のみ実行。 | PASS、試験4 |
| C3 | 上限1回・実行2回・各試行結果 | 再試行上限超過 | 未実行は伝播、既知の部分成功は安全な補償、結果不明は照合・保留。 | PASS、試験4・9・10 |
| C4 | 未知の例外・元の原因・段階 | 未定義 | 元の詳細を保って伝播する。既存記録に保留中の処理があれば保持する。 | PASS、試験5 |

### 必須試験

| 試験 | 確認した結果 | 判定 |
| --- | --- | --- |
| 1 一時・恒久 | RPC期限切れ・IPFS切断と、B1・B2・容量／権限エラーを区別。同じHTTP 502でも、通信障害の詳細がある場合だけ再試行し、ENOSPCは恒久、根拠不足は未定義。保持操作の結果不明は各分類で独立して確認。 | PASS |
| 2 回復経路 | 一時障害の再試行、未送信の恒久障害の中止、保存後の採掘済みrevertの補償、送信結果の照合と保留、C4の伝播を実際の呼出し・副作用で確認。 | PASS |
| 3 C1 | Create／Updateで保持の前提不成立時にcommitを停止し、保存分を補償。Deleteの未確定状態でUnpinゼロ。F10の版判定も再実行。 | PASS |
| 4 C2とC3 | 部分補償で完了・未完了CIDを識別し、次回起動時に安全な未送信分だけを解除。C3は2回で発生し、元の失敗を保持したまま補償可否を判定。 | PASS |
| 5 C4 | 未知のウォレット例外は1回の呼出しで停止し、元のコード・メッセージと未送信段階を返す。 | PASS |
| 6 外部結果 | ウォレット準備とIPFSのCID計算で未送信、採掘済みrevertで失敗確定、取引送信とIPFS保持の応答消失で結果不明を確認。結果不明時の再送はゼロ。 | PASS |
| 7 Blockchainの自動回復 | 初回RPC期限切れから利用者の操作なしで回復し、同じ論理要求が完了。NFT発行は1件。 | PASS |
| 8 IPFSの自動回復 | 最初のデータ保存を失敗させ、同じ操作の再試行後に保存2件・保持2件、NFT発行1件と、参照されたメタデータの一致を確認。 | PASS |
| 9 上限 | 連続したRPC・IPFSの失敗で初回と再試行の計2回を計測。C3・A3と元の原因を取得。初回A1、再試行B2の場合は両方を保持。 | PASS |
| 10 上限後 | Aは未実行でエラー伝播。Bは部分保存・commit未送信の双方で既存補償が終了し、新規pinを解除。Cは送信後のレシート照合を2回で停止し保留。準備済み要求の状態照会上限でも実行記録を保持。 | PASS |
| 11 重複防止 | CreateとUpdateの採掘後に応答を消失させ、初回レシート照会も失敗させた。元の取引を照合して同じ要求を完了し、commit各1回、供給量・確定版の一致を確認。 | PASS |
| 12 回帰 | F01・F10・F11、FTA 11事象、同一／独立インスタンスのCRUD競合各9組、フェンシングの参照切替、CID参照保護、補償、起動時回復。 | PASS |

[障害注入・管理操作の統合試験](../contracts/test/ManagedLifecycle.ts) · [管理版コントラクト試験](../contracts/test/ManagedMiddleware.ts) · [フロントエンドの単体試験](../frontend/test/managed-audit.test.mjs)

### 後続段階に残る不適合

| 合格条件ID | 問題 | 第3段階との関係 | 対応段階 |
| --- | --- | --- | --- |
| F06-07、F07-07、F09-06、F14-02・04・07 | 保存後の失敗や異常終了境界の補償、自動復旧の網羅。 | 分類から補償を呼ぶ経路を確認。補償・起動回復全体の判定は前回から引き継いだ。 | 第4・第5段階の補償、後続の異常終了回復 |
| F08-07、F14-05、F16-04〜07 | 保存・解除の開始記録後から実RPC送信前までの停止点で回復に不足。 | 照合・安全な保留は確認。送信境界を保存する方式は既存のものを使用。 | 第4・第5段階の補償、後続の異常終了回復 |
| F03-06、F05-06 | 別インスタンスの待機扱いと、先行要求の回復後の待機解除。 | 第1段階の版判定と既存の競合挙動を回帰確認。 | 第6段階の別インスタンス待機と後続のキュー修正 |
| F15-01・02 | UIの再取得失敗による元エラーの置換と詳細表示不足。 | 既存の例外伝達経路までを確認。 | 第7段階 |

### 最終判定

**第3段階の実装修正は完了。** F12は **PASS（合格6、不合格0、未確認0）**、F13は **PASS（合格8、不合格0、未確認0）**。F13-07では上限後の補償呼出しと対象ケースの補償完了を確認した。全16機能はPASS 5、FAIL 10、UNVERIFIED 1。他機能の判定は前回監査から引き継いだ。

Hardhatのローカルチェーンと模擬Kuboを使った全件回帰試験は114件成功、失敗0件。フロントエンド単体試験6件、TypeScript型検査、対象Lint、Vite本番ビルドも成功した。実Besu・Kuboでの試験と再配備、コントラクト移行、既存データの削除は実施していない。

## 11. 第4段階の修正結果（Create・Update補償）

### 修正前の再監査

第3段階のコードで、障害注入・参照保護・Readの対象試験を実施した。20件が成功し、8件が失敗した。8件はCreate・Updateそれぞれの構築・署名・resume中の署名失敗、保存前の保持照会失敗、署名済みcommitの記録失敗だった。部分保存後の補償、Gas見積もりのrevert、採掘済みrevert、確定結果の照合と不明時の保留はすでに機能していた。

| 条件ID | 第3段階までの判定 | 修正前コードの再試験結果 | 修正の必要性 |
| --- | --- | --- | --- |
| F06-07 | FAIL | 採掘済みrevertは補償。構築・署名の一般例外でPreparedとpinが残る。 | あり。送信済みかどうかを基準に補償を選ぶ。 |
| F07-07 | FAIL | 採掘済みrevertでは新pinを解除。構築・署名やresume中の未送信失敗では新pinが残る。 | あり。通常とresumeの共通判定を修正。 |
| F09-06 | FAIL | 更新失敗時のReadは旧CIDを維持。未送信の一般例外では新pinが残る。 | F07-07と共通対応。Readの変更は不要。 |
| F14-01 | UNVERIFIED | 画像保存・保持後のメタデータ保存失敗でUnpin 1回、発行ゼロ、ロック解除。 | 部分保存後の補償は修正不要。 |
| F14-02 | FAIL | 採掘済みrevertから既存補償は完了。未送信の一般例外には補償が呼ばれない。 | F06-07と共通対応。補償本体の変更は不要。 |
| F14-03 | UNVERIFIED | 新画像保持後のメタデータ保存失敗で新画像だけをUnpin。旧データを取得可能。 | 部分保存後の補償は修正不要。 |
| F14-04 | FAIL | 採掘済みrevertの補償では新pinだけを解除。未送信一般例外は保留。 | F07-07と共通対応。補償本体の変更は不要。 |
| F14-07 | FAIL | 安全な部分保存失敗と、C1・C3や確定revertからの既存補償は動作。未送信の構築・署名等、保持照会の失敗で保留が残る。 | Create・Update実行中に該当する分岐を修正。 |

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L563) | handlePreparedFailure | commit前の一般例外を、対象状態に異常がなければ保留した。 | Create・Updateのcommitが未送信、またはレシートから失敗確定であり、保存の終了が確認できる場合は、共通の補償を呼ぶ。通常実行とresumeで同じ判断を使う。 | 例外の種類で安全な自動補償が妨げられていた。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L99) | send | 署名済み取引の記録に失敗した場合、送信前である情報が付かない。 | 署名済み取引の記録を送信前の観測に含める。 | 未送信を確認できる失敗を、既存の分類・補償へ渡す。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L395) | upload | 保存前の保持照会が失敗すると、保持操作を開始していなくても終了確認が残らない。 | 保持照会も既存の保存段階の捕捉範囲に含める。保存・保持が未着手であることを確認して補償へ進む。 | 書込み開始前の失敗から安全に中止できるようにする。 |
| [ManagedLifecycle.ts](../contracts/test/ManagedLifecycle.ts#L238) | Create・Updateの統合試験 | 一部の段階・参照条件の確認が不足。 | 送信前、採掘済みrevert、応答消失、resume、共有CID、終端とロックを確認。既存の起動回復試験は送信結果不明として準備し、元の署名済み取引を使う。 | 確定した未送信失敗と起動時に照合する未確定状態を試験で再現する。 |

### 削除・維持した処理

| 削除対象 | 削除理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| Create・Updateのcommit未送信で、既知の恒久障害・C1・C3だけを補償候補にする制限 | 一般例外でも未送信と安全な保持状態を確認できた。 | 既存の外部結果と安全確認に基づく補償へ統合。 | Deleteの条件、送信済み結果不明時の保留を維持。 |

| 維持した対象 | 理由 | 使用機能 |
| --- | --- | --- |
| 共通のcompensate・cleanup、abort・予約・照合・終端のコントラクトAPI | CID別の解除と完了確認が既存APIで成立する。 | F06・F07・F09・F14 |
| DAG-CBOR保持ルートと現在・履歴・処理中のCID参照 | 解除対象を失敗要求の不要な保持に限定する。 | F08・F14・F16 |
| 署名済みの元取引、レシート・nonce、応答・補償段階 | 結果不明と部分補償の安全な照合に使用する。 | F11〜F14・F16 |
| 正常CRUDの順序、版判定、Readの確定参照、既存の起動回復 | 統合トランザクションと旧データの参照を維持する。 | F01・F06〜F10・F16 |

補償時にNFTを削除する取引や旧CIDを再登録する取引は、現行の共通経路に存在しなかった。補償は既存の論理要求のabortとCID別の解除で行う。

### 操作別の補償試験結果

| 操作 | 障害箇所 | Blockchainの状態 | IPFSの補償結果 | ロック状態 | 判定 |
| --- | --- | --- | --- | --- | --- |
| Create | 初回の保持照会 | 発行0、Aborted | 書込み0、Unpin 0 | 解除 | PASS |
| Create | 画像保持後のメタデータ保存 | 発行0、Aborted | 不要な画像をUnpin 1回、不要pin 0件 | 解除 | PASS |
| Create | 構築・見積もり・署名・記録失敗、resume中の署名失敗 | commit未送信、発行0、Aborted | 不要な画像・メタデータをUnpin 2回 | 解除 | PASS |
| Create | 採掘済みrevert、即時照会・応答消失・resume照合 | commit 1回、レシートstatus 0、発行0、Aborted | Unpin 2回 | 解除 | PASS |
| Update | 新画像保持後のメタデータ保存 | 供給1、旧版1・URI・CIDを維持、Aborted | 新画像だけをUnpin 1回、旧pin 2件保持 | 解除 | PASS |
| Update | 構築・見積もり・署名失敗、resume中の署名失敗 | commit未送信、旧版1・URI・CIDを維持、Aborted | 新データだけをUnpin 2回、旧pin 2件保持 | 解除 | PASS |
| Update | 採掘済みrevert、即時照会・応答消失・resume照合 | commit 1回、レシートstatus 0、旧版1・URI・CIDを維持、Aborted | 新データだけをUnpin 2回、旧データを取得可能 | 解除 | PASS |
| Create・Update | commit結果不明 | Prepared・未完了 | Unpin 0、送信前に確認した保持を維持 | 維持 | PASS |
| Create | 他のNFT・履歴・処理中要求と同じ画像CID | 現在参照・履歴参照・処理中予約をケース別に維持 | 専有メタデータだけをUnpin 1回、共有画像を取得可能 | 現在・履歴参照時は解除。処理中予約時は当該CIDを保護して保留 | PASS |
| Create | 他用途の直接pinと同じ画像CID | 発行0、Aborted | アプリ専用ルートだけをUnpin 2回、他用途の直接pinを維持 | 解除 | PASS |
| Create | 補償の2件目のUnpin失敗 | Cleanup、CID別に完了・未完了を区別 | 1件目は解除済み、2件目は保留。未完了記録を保持 | 維持 | PASS |

### 必須試験

| 試験 | 確認内容 | 期待結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | Create部分保存 | 発行せず不要な画像の保持を解除 | Unpin 1回、発行0、Aborted、ロック解除 | PASS |
| 2 | Create送信前失敗 | 構築・見積もり・署名失敗で自動補償 | 各ケースでcommit送信0、Unpin 2回。署名済み記録失敗も補償 | PASS |
| 3 | Create登録失敗確定 | 採掘済みrevertから補償 | status 0を取得し、Unpin 2回・発行0、ロック解除 | PASS |
| 4 | Update部分保存 | 新画像のみ解除し旧状態を維持 | Unpin 1回、旧版1・URI・CID・pin 2件維持 | PASS |
| 5 | Update送信前失敗 | 未送信を確認して自動補償 | 各ケースでcommit送信0、新pinのみUnpin 2回 | PASS |
| 6 | Update更新失敗確定 | 採掘済みrevertから新データを補償 | status 0、旧版・URI・CIDを照合し、旧メタデータを取得 | PASS |
| 7 | resume中の失敗 | 通常実行と同じ補償 | 両操作で未送信の署名失敗と照合で判明したrevertを補償。新pin 2件解除 | PASS |
| 8 | 送信後の応答消失 | 確定成功は保持、確定失敗は補償、不明は保留 | 両操作で成功時Unpin 0、失敗時2回、不明時0。完了状態とロックを確認 | PASS |
| 9 | 他の参照 | 現在・履歴・処理中・他用途のデータを保護 | 4ケースで該当の保持・取得を維持。処理中予約では未完了記録を維持 | PASS |
| 10 | 部分補償失敗 | 完了・未完了を別々に保持 | 2件目のUnpin失敗でC2・未完了CIDを記録。既存の安全な再開も再試験 | PASS |
| 11 | 補償結果照合 | NFT状態・保持状態・要求終端・ロックが整合 | Createは未発行・未削除、Updateは旧状態。不要pin消失、CID別Settled・Aborted、CID予約とNFTロック解除 | PASS |
| 12 | フェンシング | 確定前と失敗後は旧CID、成功確定後に新CID | 開始前、保存前、保存後・送信前、送信後・未採掘、成功確定後、失敗補償後のReadを確認 | PASS |
| 13 | 既存回帰 | F01・F10〜F13、CRUD競合・正常処理、排他・キュー・CID保護・起動時回復を維持 | Hardhat全138件、フロントエンド単体6件が成功 | PASS |

[管理経路の補償試験](../contracts/test/ManagedLifecycle.ts#L238) · [フェンシング試験](../contracts/test/ManagedLifecycle.ts#L705) · [部分補償試験](../contracts/test/ManagedLifecycle.ts#L962) · [コントラクトの参照保護試験](../contracts/test/ManagedMiddleware.ts#L107)

### 対象機能の適合判定

| 機能 | 合格条件数 | 合格 | 不合格 | 未確認 | 判定 |
| --- | ---: | ---: | ---: | ---: | --- |
| F06 | 7 | 7 | 0 | 0 | PASS |
| F07 | 7 | 7 | 0 | 0 | PASS |
| F09 | 6 | 6 | 0 | 0 | PASS |
| F14 | 9 | 7 | 2 | 0 | FAIL |

第4段階の対象8条件は対象範囲でPASS。F14-07はCreate・Update実行中をPASSとし、Delete・異常終了後を含む条件全体はFAIL。変更した条件の実装箇所と試験根拠、および維持した各条件の根拠は§2の[F06](#f06-create操作制御)・[F07](#f07-update操作制御)・[F09](#f09-フェンシング機構)・[F14](#f14-補償処理)に記載した。

### 第5段階以降に残る不適合

| 条件ID | 残っている問題 | 第4段階との関係 | 対応段階 |
| --- | --- | --- | --- |
| F04-06 | 異常終了後に未完了の保持・解除がある場合のロック解放 | 通常の補償完了時の解放を確認。異常終了判定は従来のまま。 | 第5段階 |
| F08-07、F14-05 | Delete確定後、解除開始記録と実際のUnpinの間で停止した場合の回復 | 既存のDelete処理は回帰確認。 | 第5段階 |
| F14-07のDelete・異常終了後 | 未送信と結果不明を照合して安全な残作業を自動補償する経路に不足 | Create・Update実行中の不足を解消。 | 第5段階 |
| F16-04〜F16-07 | Create・Update・Deleteおよび補償途中の異常終了からの自動回復 | 既存の起動時回復を回帰確認。停止点ごとの修正は残る。 | 第5段階 |
| F03-06、F05-06、F15-01・02 | 別インスタンスの待機、先行回復後のキュー再開、DAppsへの詳細伝播 | 前回判定を引き継いだ。 | 第6・第7段階および後続のキュー修正 |

### 最終結果

**第4段階は完了。** F06・F07・F09はPASS、F14は全体としてFAIL。全16機能はPASS 8、FAIL 7、UNVERIFIED 1（8 + 7 + 1 = 16）。今回の対象外は前回の機能別判定を引き継いだ。

Hardhatのローカルチェーンと模擬Kuboによる全138件、フロントエンド単体6件、TypeScript型検査、対象Lint、Vite本番ビルドが成功した。実Besu・実Kubo環境での試験、再デプロイ、コントラクト移行、既存データの削除は実施していない。

## 12. 第5段階の修正結果（Delete補償・フェールセーフ）

### 修正前の再確認

第4段階のコードで対象の初回試験を実行し、採掘済みDelete失敗、解除開始取引前に止まった部分補償、応答を失ったUnpinの安全な保留が成功した。X3のDelete 1件とX6のCreate・Update各1件は、未送信の停止点でもロック・要求が残り失敗した。

| 条件ID | 修正前 | 現行コードの修正前確認 | 修正の必要性 |
| --- | --- | --- | --- |
| F04-06 | FAIL | X3・X6で終端に達せずロックを保持。 | あり。安全な場合だけ既存終端へ接続。 |
| F08-06 | UNVERIFIED | 採掘済み削除失敗でUnpin 0、従前のNFT・URI・CID・版・保持を維持し、ロックを解放。 | なし。既存処理でPASS。 |
| F08-07 | FAIL | 予約だけなら再開可能。開始取引確定後のX3は実Unpin 0のまま停止。 | あり。開始取引と実送信を照合。 |
| F14-05 | FAIL | X3の開始済み・未送信の解除を実行できない。 | あり。既存のCID別補償へ接続。 |
| F14-07 | FAIL | 通常Create・Updateと一部の未開始補償は成功。X3・X6は保留。 | あり。起動回復の対象を確認済み未送信へ広げる。 |
| F16-04 | FAIL | X6 Createでnot-startedのまま発行・補償とも未実行。 | あり。確定した開始記録と保存段階を照合。 |
| F16-05 | FAIL | X6 Updateで旧データは維持されたが、要求がPreparedのまま。 | あり。Createと同じ共通回復で中止。 |
| F16-06 | FAIL | X3で削除は確定済み、保持・ロックは残る。 | あり。安全な未完了Unpinを再開。 |
| F16-07 | FAIL | 解除開始取引前に止まった残作業と応答済み解除は処理可能。確定後・未送信の境界は停止。 | あり。対応する開始取引と送信段階を照合。 |

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L183) | finalizeOutbox、upload、uploadCheckpoint | `uploadStarted` と終了記録に依存し、途中の保存段階を回復根拠に使わなかった。 | 既存の保存段階記録に開始取引ハッシュと世代を保存。画像・メタデータの両段階が安全と確認できた場合に中止する。 | 開始取引確定後の未送信と、画像のみ・両方保持済みの境界を識別する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L336) | dispatchUnpin、cleanup、checkCleanupState | 解除のSentを、応答記録のない場合には結果不明とした。 | 同じ要求・世代・CID・試行IDの開始取引を照合。未送信を確認したCIDだけを解除し、応答済みは保持照合へ進める。 | X3と部分補償の残りを回復し、同一CIDへの二重Unpinを防ぐ。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L44) | withExecution、checkOtherOutboxes、recoverOnStartup | 別セッションの記録を確認できても、元の書込み処理が稼働しているかを確認できなかった。 | 同じオリジン・ブラウザ内の実行記録への排他的なアクセスをWeb Locksで確認する。元の取引が確定している場合は署名とレシートを照合し、安全に使える記録から回復する。 | 元の書込み処理と回復の同時実行を防ぐ。オンチェーンの実行権を再利用する。 |
| [managedJournal.ts](../middleware/managedJournal.ts#L15)・[managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L438) | readUploadProgress、readUnpinPreparation、clearProgress、compensate | 以前の実行スコープの進行記録が終端後も残る場合があった。 | 記録内容を検証し、オンチェーンの終端を確認した要求の進行記録を整理する。 | 未完了時の記録を保持し、終端済みの取引やUnpinを繰り返さない。 |

### 削除・維持した処理

| 削除対象 | 理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| 保存開始済み・終了未記録、またはSent・応答未記録を一律に保留する条件 | 保存段階・開始取引・実行主体を確認して、安全な停止点を識別できた。 | 既存の補償を自動実行し、CID予約・NFTロックを既存の終端処理で解放する。 | 結果不明時の保留と第4段階の実行中補償を維持。 |
| 終端後に当該要求の進行記録が残る経路 | 確定した終端を確認した時点で、当該要求の進行記録が不要になる。 | 要求単位で終了処理に接続。 | 待機キューおよび未完了の送信・応答・補償記録を保持。 |

| 維持した対象 | 理由 | 使用機能 |
| --- | --- | --- |
| 試行ID、署名済み取引、レシートとハッシュ | 実際に確定した開始取引を識別し、失敗・成功・結果不明を判定する。解除試行IDは元の取引引数と照合。 | F08・F14・F16 |
| 実行権、世代番号、CID解除予約と既存のコントラクトAPI | 同じ要求・実行主体に結び付け、古い処理と有効参照への誤解除を防ぐ。既存の `_settle` と `_finish` で解除を確定する。 | F04・F08・F14・F16 |
| アプリ専用DAG-CBOR保持ルート、CID参照と保留条件 | 現在・履歴・処理中・他用途の保持を保護する。 | F08・F14・F16 |
| 既存の状態遷移、通常のCreate・Update・Deleteの順序、Read、キュー、観測・分類・再試行 | 回復の判定と接続に既存の制御を使う。 | F01・F05〜F13 |

古い単独の `arming`、開始取引を照合できない保存段階、`dispatched` 以降で応答記録のない操作は、未送信の根拠にできない。元の処理が同じ記録を利用中、またはブラウザがWeb Locksを提供せず排他を確認できない場合も、未送信の記録に基づく再開は保留する。取得済みのレシート、従来の応答確認済み記録やオンチェーンの終端は引き続き照合できる。記録と実際の外部送信の間で異常終了した境界について、安全な保留は回復完了に数えない。

### 異常終了箇所ごとの結果

| 操作 | 異常終了箇所 | 記録状態 | BC状態 | IPFS状態 | 選択した回復方法 | 回復結果 | ロック | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create・Update | X6、保存開始後・最初の保存前 | 開始レシート、両段階not-started | Prepared、commit未送信 | 新規保存・保持0 | 確認済み未送信としてabort | Aborted。Create発行0、Update旧状態維持。Unpin 0 | 解除 | PASS |
| Create・Update | 画像保持後／両CID保持後 | pinned／not-started、または双方pinned | Prepared、commit未送信 | 新規保持1件または2件 | 既存のCID別補償 | 不要分を1回または2回解除、Aborted。旧データ維持 | 解除 | PASS |
| Create・Update・Delete | commit応答消失、失敗確定 | 元の署名・ハッシュ、status 0 | commit失敗、元のNFT状態を維持 | Create・Updateは新規保持2件、Deleteは旧保持 | 既存のabort・補償 | Create・Updateの新規保持だけ解除。DeleteのUnpin 0 | 解除 | PASS |
| Create・Update | commit応答消失、成功確定 | 元の署名・ハッシュ、status 1 | Verifying | 確定CIDが保持済み | 確定版・CID・取得状態を照合 | Complete、重複発行・更新・Unpin 0 | 解除 | PASS |
| Delete | commit未送信／成功確定・予約前 | 要求記録のみ／削除レシート | Prepared／Cleanup | 元の保持2件 | 未送信は中止、成功なら既存の解除 | 未送信は旧NFT・保持維持。成功はUnpin 2回でComplete | 解除 | PASS |
| Delete | 予約後／X3の開始確定後・Unpin前 | Reserved、または試行・開始取引を照合できる準備記録 | 削除確定、CID予約あり | 対象保持あり、Unpin未送信 | 対象CIDの安全なUnpinを実行 | Unpin各CID 1回、双方Settled、Complete | CID・NFTとも解除 | PASS |
| Create・Update・Delete | 1件目の補償完了、2件目の開始確定後 | Settled＋照合可能な未送信記録 | Cleanup | 1件解除済み | 未完了CIDだけを解除 | 累計2回、再送0。CompleteまたはAborted | 解除 | PASS |
| Delete | Unpin応答後・確認前／終端処理後・記録整理前 | acknowledged／双方Settled | Sent／Complete | 対象は解除済み | 保持照合と確認／進行記録だけ整理 | 完了済みUnpinを再送しない | 解除済みまたは完了時解除 | PASS |
| Create・Update・Delete | commitが未採掘、IPFSの結果不明、または実行主体・記録が未確認 | 未確定取引、dispatched、証拠不足、稼働中など | PreparedまたはCleanup | 保持・解除の結果を断定できない | 照合・保留 | 回復未完了。二重送信・新規Unpin 0 | 維持 | PASS（保留） |
| Delete | 別要求が同じCIDを処理中 | 対象CIDに処理中参照あり | Cleanup | 共有保持あり | 共有CIDを保護し、照合・保留 | 専有CIDだけを解除。共有コンテンツを取得可能 | 維持 | PASS（保留） |

### 必須試験結果

| 試験 | 期待結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- |
| 1 Blockchain削除失敗 | 保持と旧NFTを維持 | 採掘済みstatus 0、Unpin 0、URI・CID・版・保持を維持、Aborted、ロック解除 | PASS |
| 2 Delete後の安全な解除再開 | 削除を維持し不要な保持を解除 | 解除の記録書込み前で停止し、起動回復でUnpin 2回、再発行0 | PASS |
| 3 X3 | 開始確定後・未送信の解除を回復 | 元の開始レシート・試行・予約を照合。開始レシートが別セッションの送信記録に残ったケースも回復 | PASS |
| 4 X6 | 保存開始後、未送信なら安全に中止 | 両操作で保存・Unpin 0、Aborted、旧版・CID維持、ロック解除 | PASS |
| 5 Create | 未開始、部分・両保持、commit結果別に回復 | 未送信・確定失敗を補償、成功は1回の発行を確認、未採掘は保留 | PASS |
| 6 Update | 未確定・失敗時は旧状態を維持 | 旧URI・CID・版・保持を確認。確定時は新CIDと版の整合、未採掘は保留 | PASS |
| 7 Delete | 削除結果、予約、開始、応答、終端に応じて回復 | 未送信・revertではUnpin 0。削除確定後は予約の前後・開始の前後・応答済み・終端後を回復。CIDの最終確定と論理要求の終端は同じ取引で確定し、終端後に残ったローカル記録を整理 | PASS |
| 8 部分補償 | 完了済みを飛ばし残りを解除 | 3操作で2件目の解除を再開。累計2回・対象ごと1回、終端とロック解除を確認 | PASS |
| 9 送信後の応答消失 | 確定結果に従って回復、不明は保留 | 3操作で未採掘・revert・成功を確認。IPFS保持とUnpinの応答消失で重複操作なし | PASS |
| 10 判定根拠 | 稼働中・欠落・不整合・送信可能性ありでは保留 | 別インスタンスからの同時回復を拒否。欠落・破損・旧形式・異なる世代／試行・dispatchedを保留 | PASS |
| 11 記録保持 | 保存できなければ副作用を開始せず、未完了記録を維持 | 開始確定の書込み・送信直前・署名済み記録の保存失敗で新外部書込み0。終端後だけ進行記録を整理 | PASS |
| 12 参照保護 | 現在・履歴・処理中参照と他用途pinを維持 | Delete起動回復とCreate補償で4種の参照を維持。処理中参照は当該CIDを保留 | PASS |
| 13 ロック解除 | 安全な完了後にCID予約とNFTロックを解除 | 3操作の完了後にゼロ、結果不明時には維持 | PASS |
| 14 回復結果照合 | NFT・版・CID・保持・要求と進行記録が整合 | 旧データの参照と取得、不要ルートの解除、終端段階、予約、記録を確認 | PASS |
| 15 回帰 | 既存PASS 8機能と競合・通常処理を維持 | Hardhat全168件、フロントエンド6件成功。F01・F06・F07・F09〜F13を回帰確認 | PASS |

[第5段階の管理経路統合試験](../contracts/test/ManagedLifecycle.ts#L250) · [応答消失試験](../contracts/test/ManagedLifecycle.ts#L1836) · [応答済み解除の再開試験](../contracts/test/ManagedLifecycle.ts#L1958) · [コントラクトの参照保護試験](../contracts/test/ManagedMiddleware.ts#L107)

### 適合判定

| 機能 | 合格条件数 | 合格 | 不合格 | 未確認 | 判定 |
| --- | ---: | ---: | ---: | ---: | --- |
| F04 | 7 | 7 | 0 | 0 | PASS |
| F08 | 8 | 8 | 0 | 0 | PASS |
| F14 | 9 | 9 | 0 | 0 | PASS |
| F16 | 10 | 10 | 0 | 0 | PASS |

条件ごとの実装・試験根拠は§2の[F04](#f04-排他ロック)・[F08](#f08-delete操作制御)・[F14](#f14-補償処理)・[F16](#f16-フェールセーフ)を参照。全16機能はPASS 12、FAIL 3、UNVERIFIED 1（12 + 3 + 1 = 16）。今回対象外の機能別判定は前回から引き継いだ。

### 第6段階以降の残存条件

| 条件 | 残っている問題 | 対応段階 |
| --- | --- | --- |
| F03-06 | 別インスタンスの待機要求判定 | 第6段階 |
| F05-06、F05-08 | 照合後のキュー再開、独立実行時の待機確認 | 第6段階または最終検証 |
| F15-01、F15-02、F15-06 | エラーの詳細と回復結果の伝播 | 第7段階 |
| F02-07 | 並行時の確定状態・実行状態の参照整合 | 第8段階 |

### 最終結果

**第5段階は完了。** X3・X6で安全な未送信から自動回復し、F04・F08・F14・F16の全条件がPASS。ローカルチェーン・模擬KuboによるHardhat全168件、フロントエンド単体6件、型検査、対象Lint、本番ビルドが成功した。

異常終了の統合試験では、中断した処理の実行中のPromiseに依存せず、別モジュールの新しい実行インスタンスが永続化済みの記録から回復した。Web Locksについては、ローカルChromiumの別タブで稼働中の取得を拒否し、元のタブを閉じると取得できることを別途確認した。実Besu・実Kuboでの試験、再デプロイ、コントラクト移行、既存データの削除は実施していない。

## 13. 第6段階の修正結果（状態参照バリデーション・リクエストキュー）

### 修正前の再確認

| 条件 | 修正前判定 | 修正前コードの実測 | 修正の必要性 |
| --- | --- | --- | --- |
| F03-06 | FAIL | 別インスタンスでロックを確保したCreateに対し、有効なUpdateが受付で「作成中のNFTを確認できません」と拒否された。 | あり。確定ブロック上の先行要求と作成予定所有者を参照する。 |
| F05-06 | FAIL | 応答を失った先行Updateを後から採掘しても、後続UpdateのPromiseは既に保留エラーで終了していた。 | あり。待機を継続し、照合と終端の確認から共通の再評価に接続する。 |
| F05-08 | UNVERIFIED | 版3・版2・版4を順に受け付け、版2の拒否後に版4が確定した。版2のオンチェーン要求・保存はなかった。 | 個別の例外対策は不要。既存のPromiseキューの失敗後の継続を維持する。 |

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [managedBlockchainAdapter.ts](../frontend/src/components/token/managedBlockchainAdapter.ts#L41) | readExecutionState | 同一ブロックのNFT確定状態とロックIDを取得。 | 同じブロックでロック保持要求と待機対象の要求状態を読み、NFT IDと処理段階を照合。 | 別インスタンスの先行操作と確定状態を、対応が取れる状態で判定する。 |
| [managedNfts.ts](../frontend/src/components/token/managedNfts.ts#L103) | validateAdmission、accept | 別インスタンスのロックやローカルCreate記録がない場合に早期拒否。 | 先行操作・段階・作成予定所有者を既存のバリデーションへ渡し、有効な待機要求を自身の記録に登録。先行要求IDを内部で関連付ける。 | 未作成・不正所有者・削除中の拒否を維持し、待機可能性を判定する。 |
| [managedNfts.ts](../frontend/src/components/token/managedNfts.ts#L451)・[pendingRequests.ts](../middleware/pendingRequests.ts#L35) | tryQueuedRequest、drainManagedQueue、wakeQueue、wait | 後続のPromiseが保留で終了し、手動または起動時の呼出しまで再評価されない。 | 既存の対象別FIFOの先頭だけを再検証する。閉じていない接続で待機が残る間だけ、共通処理から500ms間隔で照会する。競合で先行が変わった場合は同じ位置・ID・入力で待機に戻す。 | 保留中の待機と確定拒否を区別し、同じ要求の二重実行を防止する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L768) | execute、runQueued、recoverForQueue | 準備前の競合が通常の失敗経路へ出る。ローカルで保留した先行要求に後続キューから接続がない。 | 未送信・確定失敗で自分の要求が未開始と確認でき、対象状態が変化した場合はキューへ再検証を返す。自スコープの未完了要求について既存の起動回復・照合を呼び、同じ署名済み取引の確定結果を確認する。 | 既存の補償・Web Locks・確定判定と、後続の実行を安全に接続する。 |
| [ManagedNfts.tsx](../frontend/src/pages/ManagedNfts.tsx) | 対象選択・接続の終了 | 確定一覧または自スコープの作成中カードから対象を選択。 | 管理版ではNFT IDからも通常のUpdate・Deleteを選べる。画面・接続の終了時に待機照会を停止する。 | 別インスタンスの作成中NFTを、確定済み一覧に加えず操作対象に指定できるようにする。 |

### 削除・維持した処理

| 削除対象 | 理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| 新規受付の明示的な `afterRequestId` と `deleteAfterCurrentUpdate` | 呼出側に先行IDや特殊なDeleteを要求する必要がなくなった。 | 通常のCRUD受付で、先行操作と待機可否を自動判定。 | 過去の保存済み要求では従来の依存情報と入力ハッシュの照合を維持。 |
| 別インスタンスのロックと、自スコープにCreateがないことによる一律拒否 | 共有ロックと先行要求から判断できる。 | 有効な待機と早期拒否を分ける。 | 明確な不正要求への拒否は継続。 |
| 保留時の待機Promiseのエラー終了と、実行・回復経路ごとの再開処理 | 終端の判明後も同じ待機要求を処理するため。 | 共通の再評価に接続。 | 結果不明時にロックを解放する処理は追加せず、既存の保護を維持。 |

| 維持した対象 | 理由 | 使用機能 |
| --- | --- | --- |
| 旧記録の依存要求ID、要求ID、入力ハッシュ、指定版 | 既存の要求内容と回復時の照合を維持するため。新規要求の先行IDは内部で記録。 | F01・F03・F05・F10・F16 |
| 既存のPromiseキューとローカル待機記録 | NFT別・同一実行インスタンス内のFIFO、再評価、拒否後の継続に使用。 | F05 |
| 共有実行権、Web Locks、補償・照合手順、取引送信記録 | 同じ要求の二重実行防止と、結果不明時の保留に使用。別インスタンスの待機側は先行要求の実行権を取得せず、ロックの安全な終端を確認する。 | F04・F11〜F14・F16 |

500msはこの実装の待機照会間隔。照会に失敗した場合は待機を維持し、待機がなくなるか接続が終了すると停止する。別ブラウザ・端末では各実行環境のローカルキューを使い、共有ロックが外れた時点で再検証する。自スコープに未確定の署名済み取引がある場合は既存の安全条件が適用される。待機入力の画像は実行中メモリに保持し、画像が失われた要求は既存の再入力案内で終了する。

### CRUD競合試験結果

| 先行 | 後続 | インスタンス | 受付 | 先行結果 | 再検証 | 後続・最終状態 | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Create | Create | 同一 | 拒否 | 成功 | 対象外 | 発行1件・版1 | PASS |
| Create | Update | 同一 | 待機 | 成功 | 作成済み・版有効 | 更新・版2 | PASS |
| Create | Delete | 同一 | 待機 | 成功 | 確定所有者が一致 | 削除確定・保持解除 | PASS |
| Update | Create | 同一 | 拒否 | 成功 | 対象外 | 先行の更新のみ・版2 | PASS |
| Update | Update | 同一 | 待機 | 成功 | 指定版3が確定版2より大きい | 更新・版3 | PASS |
| Update | Delete | 同一 | 待機 | 成功 | 更新後の確定CIDを取得 | 削除確定 | PASS |
| Delete | Create | 同一 | 拒否 | 成功 | 対象外 | 削除済み | PASS |
| Delete | Update | 同一 | 拒否 | 成功 | 対象外 | 削除済み | PASS |
| Delete | Delete | 同一 | 拒否 | 成功 | 対象外 | 削除1件 | PASS |
| Create | Create | 別 | 拒否 | 成功 | 対象外 | 発行1件・版1 | PASS |
| Create | Update | 別 | 待機 | 成功 | 作成済み・指定版有効 | 更新・版2。別ウォレットの作成予定所有者でも確認 | PASS |
| Create | Delete | 別 | 待機 | 成功 | 確定所有者が一致 | 削除確定・保持解除 | PASS |
| Update | Create | 別 | 拒否 | 成功 | 対象外 | 先行の更新のみ・版2 | PASS |
| Update | Update | 別 | 待機 | 成功 | 最新版と固定指定版を比較 | 先行版3の確定後に指定版4を確定。指定版2は拒否 | PASS |
| Update | Delete | 別 | 待機 | 成功または補償完了 | 成功時は新CID、失敗時は旧CIDを取得 | 対応する確定状態を削除 | PASS |
| Delete | Create | 別 | 拒否 | 成功 | 対象外 | 削除済み | PASS |
| Delete | Update | 別 | 拒否 | 成功 | 対象外 | 削除済み | PASS |
| Delete | Delete | 別 | 拒否 | 成功 | 対象外 | 削除1件 | PASS |

### キュー自動再開の試験結果

| 先行要求の状態 | 後続要求の状態 | 再開の契機 | 再検証結果 | 後続処理結果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 同一または別インスタンスで正常終了 | 有効なUpdate／Deleteが待機 | ロック解放を共通再評価で取得 | 確定版・所有者・CIDを照合 | 通常のCRUDを自動実行 | PASS |
| Create失敗・補償終了 | Update／Deleteが待機 | 安全な終端・ロック解放を取得 | NFTが未作成 | 外部書込み前に拒否 | PASS |
| 元のUpdate送信後、応答消失・成功確定 | 指定版4が待機 | ローカルの定期照会とレシートによる既存回復 | 版3から版4が有効 | 手動操作なしで版4を確定 | PASS |
| 元のUpdate送信後、応答消失・失敗確定 | 指定版2が待機 | ローカルの定期照会、失敗レシート、既存補償 | 旧版1から版2が有効 | 手動操作なしで版2を確定 | PASS |
| 補償一部未完了 | 指定版2が待機 | 既存のresume／起動時回復を呼び、補償を完了 | 旧版1から版2が有効 | 後続は追加入力・再開操作なしで実行。複数通知でも1回 | PASS |
| IPFS保持の結果不明 | Deleteが待機 | 安全な終端を確認できない | 継続待機 | 新規書込みなし、既存ロックと記録を保持 | PASS（保留） |

### 必須試験結果

| 試験 | 期待結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- |
| 1 同一インスタンスの9パターン | 有効な後続を待機、不正要求を早期拒否 | 9組を確認。待機・拒否時に後続の取引nonceとIPFS保存は不変 | PASS |
| 2 別インスタンスのCreate→Update | 作成予定所有者の有効な更新を待機 | 作成予定所有者を読み、別ウォレットから登録。無関係な所有者は拒否し、発行後に指定版・CID・URIが一致 | PASS |
| 3 別インスタンスのCreate→Delete | 発行確定後に再検証・削除 | 発行完了まで待機し、削除確定後に対象pinを解除 | PASS |
| 4 別インスタンスのUpdate→Update | 先行版3のあと、指定版4は成功・2は拒否 | 有効版と失効版を確認。失効側の取引・追加保存なし、巻き戻りなし | PASS |
| 5 別インスタンスのUpdate→Delete | 成功時は新CID、失敗時は維持された旧CIDで削除 | 実際に削除要求のCID・版を照合。更新履歴の保持を確認 | PASS |
| 6 別インスタンスの不正競合5組 | 早期拒否、外部書込みなし | 重複CreateとDelete先行の5組で拒否。先行分を除く変更なし | PASS |
| 7 Create失敗後 | NFT未作成の場合に後続を拒否 | 補償完了後にUpdate・Deleteを個別に拒否。後続の要求phase 0・追加保存0 | PASS |
| 8 Update失敗後 | 旧版1に対する指定版2を実行 | 先行版3の確定revertを補償し、同じ待機要求で版2を確定 | PASS |
| 9 結果不明からの自動再開 | 未採掘中は待機し、確定後に自動処理 | 未採掘中はロック・保持・要求を維持。成功・失敗の両ケースで手動操作なしに再開 | PASS |
| 10 部分補償後 | 補償完了後に後続を再検証 | 2件目のUnpin前では待機。既存の回復手順で補償完了後、追加のキュー操作なしに後続を実行 | PASS |
| 11 拒否後の後続処理 | 版3→版2拒否→版4、最終版4 | 修正前と修正後のDApps管理経路で確認。版2のphase 0、保存は初期と成功2件のみ、待機記録・ロック解消 | PASS |
| 12 重複防止 | 再評価が重なっても同じ要求を重複実行しない | 複数の回復通知を同時に発生させても更新は1回。受付後のロック競合では同じID・指定版で再待機 | PASS |
| 13 独立したNFT | Aの待機中でもBの有効な処理を継続 | Aのロックと照会の一時失敗を維持し、Bは確定。接続終了後は待機照会を停止 | PASS |
| 14 結果不明の保護 | 再送・誤解除・後続実行なし | 先行のIPFS応答消失で後続のphase 0、待機・実行記録を維持。第5段階の応答消失・X3・X6も回帰確認 | PASS |
| 15 専用API整理後 | 通常CRUDで4種類の待機可能な関係を処理 | 明示的な先行要求IDと専用Delete引数を使わず、同一・別インスタンスで成功 | PASS |
| 16 回帰 | 合格済み12機能を維持 | Hardhat全181件、フロントエンド単体6件、型検査、対象Lint、本番ビルドが成功 | PASS |

[第6段階の管理経路試験](../contracts/test/ManagedLifecycle.ts#L571) · [CRUD競合の18ケース](../contracts/test/ManagedLifecycle.ts#L2809) · [第5段階の回復試験](../contracts/test/ManagedLifecycle.ts) · [キューの単体試験](../frontend/test/managed-audit.test.mjs)

### 適合判定と残存条件

| 機能 | 合格条件数 | 合格 | 不合格 | 未確認 | 判定 |
| --- | ---: | ---: | ---: | ---: | --- |
| F03 | 8 | 8 | 0 | 0 | PASS |
| F05 | 8 | 8 | 0 | 0 | PASS |

各条件の実装箇所と試験根拠は§2の[F03](#f03-状態参照バリデーション)・[F05](#f05-リクエストキュー)を参照。全16機能はPASS 14、FAIL 1、UNVERIFIED 1（14 + 1 + 1 = 16）。F02・F15の判定は前回から引き継いだ。

| 条件 | 残っている問題 | 対応段階 |
| --- | --- | --- |
| F15-01・02・06 | 詳細エラーと回復結果の伝播 | 第7段階 |
| F02-07 | 並行時の確定状態・実行状態の参照整合 | 第8段階 |

**第6段階は完了。** F03-06・F05-06を修正し、F05-08は修正前と修正後の両方で確認した。試験はローカルチェーンと模擬Kuboによる管理経路で実施した。実Besu・実Kuboでの試験、再デプロイ、コントラクト移行、既存データの削除は実施していない。

## 14. 第7段階の修正結果（エラー伝播）

### 修正前の再確認

| 条件 | 修正前判定 | 修正前の動作 | 修正の必要性 |
| --- | --- | --- | --- |
| F15-01 | FAIL | 操作のreject後に画面のfinallyで一覧取得がrejectすると後者を表示。先行例外がfinallyで置き換わる。 | 操作結果と画面更新結果を独立して捕捉する。 |
| F15-02 | FAIL | causeや既存観測は取得済みだが、画面は外側の短いメッセージのみ使用。 | 観測の発生元・段階・元情報を呼出元に渡す。 |
| F15-06 | UNVERIFIED | 初期試験4件で補償後のrejectと更新・キューの成否を再確認。起動時回復・手動再開は画面に要求単位の結果を返さない。 | 通常CRUDの成功条件を維持し、終端の通知を回復経路に接続する。 |

### 修正箇所

| ファイル | 関数 | 修正前 | 修正後 | 理由 |
| --- | --- | --- | --- | --- |
| [ManagedNfts.tsx](../frontend/src/pages/ManagedNfts.tsx#L50) | run、既存アラート、回復呼出し | 一覧更新の例外と操作の例外を同じアラートで扱う。 | 画面更新専用のアラートで独立に通知。管理経路の操作結果と回復結果は既存画面上に表示。 | 先行例外を保持し、CRUD成功後の一覧失敗も識別する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L847) | observe | 構造化観測は従来の記録だけに保持。 | 既存の観測と回復判定を伏字化済みの例外としてDAppsへ渡す。起動時の複数の失敗は要求IDを付けて保持。 | 別の要求の障害や回復結果との混同を防ぐ。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts#L476)・[managedNfts.ts](../frontend/src/components/token/managedNfts.ts#L667) | recoverOnStartup、resume、abort、resumeManaged | 成功・補償済みの分岐に呼出元向けの完了通知がない。 | 確認済みの終端を既存の要求ID・操作・段階で通知する。 | 確定完了と補償済みを区別し、保留には完了を出さない。 |
| [managedFault.ts](../frontend/src/components/token/managedFault.ts#L152)・[recoveryState.ts](../middleware/recoveryState.ts#L59) | ManagedFailure、managedFailureText、safeErrorText | 元原因を汎用エラー文の表示時に読み取れない。 | 既存観測からイベント、発生元、処理、段階、コード、HTTP状態、元の原因と再試行情報を表示。秘密情報を伏せた原因を渡す。 | 障害箇所を特定でき、機密値を表示しない。 |

### 削除・維持した処理

| 削除対象 | 理由 | 提案手法との関係 | 他機能への影響 |
| --- | --- | --- | --- |
| 管理画面のfinallyから一覧取得の例外をそのまま再送出する処理 | 元の操作失敗を置き換えるため。 | 操作結果の保持と画面更新を独立させる。 | 一覧の取得自体とエラー表示は継続。 |
| 既存観測を一般のErrorと短文だけで通知する変換 | 発生元・段階・HTTP状態などが画面に届かなかった。 | 既存観測を直接使用。 | 回復記録の保存項目と伏字化は維持。 |

| 維持した対象 | 理由 | 使用機能 |
| --- | --- | --- |
| 障害観測、分類、再試行、補償、終端判定、ロック・予約 | 通知は既存判定を利用する。 | F08・F11〜F14・F16 |
| 要求ID、観測記録、署名済み取引の内部記録、CID別回復記録 | 回復と研究評価に必要。公開する例外は伏字化済みの観測を持つ。 | F01・F11・F14・F16 |
| NFT別FIFO、受付・再検証、500ms照会、待機Promise | 成否を既存の要求ごとに返す。 | F03・F05・F10 |

### FTA基本障害の伝達結果

| 障害ID | 発生箇所 | 元の障害情報 | 回復結果 | DAppsへの伝達内容 | 判定 |
| --- | --- | --- | --- | --- | --- |
| A1 | Blockchain RPC | TIMEOUT・期限超過 | 安全な再試行で回復、または照合・拒否 | 完遂時は成功、未解決時はRPCと原因 | PASS |
| A2 | IPFS保持 | 応答消失・接続切断 | 元の応答結果を照合 | 保留、画像保持・uploadと元の原因 | PASS |
| A3 | RPC／IPFSの反復通信失敗 | 各回のタイムアウト・HTTP 502 | 再試行上限到達 | イベントと試行回数、元の原因 | PASS |
| B1 | 取引構築・準備 | INSUFFICIENT_FUNDS | 送信前拒否 | コード、発生処理、要求ID | PASS |
| B2 | 取引構築・コミット | CALL_EXCEPTION・revert | 拒否または確定失敗の補償 | コード・理由と補償結果 | PASS |
| B3 | IPFS保持・保存 | HTTP 500／400、ENOSPC／EACCES | 確定不能な保持は保留 | HTTP状態と元の原因、対象処理と段階 | PASS |
| B4 | IPFS保存・取得確認 | CIDまたはハッシュの不一致 | 条件に従って保留・補償 | 不一致の観測と回復結果 | PASS |
| C1 | 実行順序 | 保持・削除確定の前提条件違反 | 不正な後続処理を停止 | 順序違反イベントと前提の原因 | PASS |
| C2 | CID別補償 | 2件目の処理失敗と元の障害 | 回復未完了、後から補償完了 | 未完了と原因を通知し、回復後は要求IDと補償終端 | PASS |
| C3 | RPC／IPFSの再試行 | 上限と試行ごとの原因 | 障害と状態に従い拒否・照合・補償 | 試行回数、原因、最終結果 | PASS |
| C4 | 未定義例外 | 非定型の元メッセージ | 既存の結果判定に従う | C4、発生箇所と伏字化済みの原因 | PASS |

### 操作結果と回復結果の試験

| 経路 | 元の操作結果 | 回復結果 | DAppsへの結果 | 判定 |
| --- | --- | --- | --- | --- |
| 通常Create・Update・Delete | 成功 | 処理完了 | 要求の完了後に成功 | PASS |
| Blockchain／IPFS再試行 | 成功 | 全処理完了 | 最終成功 | PASS |
| Create・Updateの補償 | 失敗 | 補償済み | エラー、または回復通知に要求IDと失敗・補償済み | PASS |
| 補償未完了／外部操作結果不明 | 失敗／不明 | 回復未完了 | 処理保留。成功通知を出さない | PASS |
| DeleteでUnpin未完了 | チェーン上の削除確定 | 解除待ち | 削除確定・後処理未完了 | PASS |
| 手動再開 | 確定済みCreate・Update・Delete | 必要な照合・後処理完了 | 要求IDと完了 | PASS |
| 手動再開 | 失敗・結果不明 | 補償済み・回復未完了・保留 | 元のCRUDの成功通知なし | PASS |
| 起動時回復 | 完了・失敗・結果不明が混在 | 確定終端または保留 | 同じ起動処理で各要求IDを対応付け | PASS |
| 待機と自動再開 | 先行版3成功、対象版2拒否、対象版4成功 | 最終版4 | 各Promiseの結果を独立に通知、受付時点は待機 | PASS |

### 画面更新失敗の試験

| 元の操作結果 | 画面更新結果 | 伝達した操作結果 | 元の障害情報の保持 | 判定 |
| --- | --- | --- | --- | --- |
| 成功 | 成功または失敗 | 成功。更新失敗時は別に通知 | 対象外 | PASS |
| 失敗・補償済み | 成功または失敗 | 操作失敗・補償済み。更新失敗時は別に通知 | 同じ例外と要求ID・発生箇所を維持 | PASS |
| 結果不明 | 成功または失敗 | 結果不明・処理保留。更新失敗時は別に通知 | 同じ例外を維持 | PASS |

### 必須試験結果

| 試験 | 期待結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- |
| 1 CRUDの失敗 | 元原因と補償結果を通知 | Create・Update補償、Delete失敗・保留を管理経路で確認 | PASS |
| 2 操作と更新の同時失敗 | 元の例外を維持 | 実際のCreateの失敗・補償後に画面用関数の一覧取得を失敗させ、元の要求ID・原因を確認 | PASS |
| 3 操作成功後の更新失敗 | 成功と画面更新失敗を区別 | 同じ画面用関数でCreate完了維持。発行1件と書込み回数を確認 | PASS |
| 4 発生箇所 | 取引・IPFS各段階を識別 | 構築・署名・送信・確認、画像・メタデータ保存・保持・解除の故障試験を確認 | PASS |
| 5 IPFSの元の障害 | B3・HTTP状態・原因 | 実際の管理経路のrejectにHTTP 500／400とENOSPC／EACCESを確認 | PASS |
| 6 FTA情報 | 11事象を識別し、正常回復は成功 | 上記FTA表。既存観測を再利用 | PASS |
| 7 未定義 | C4と元の障害 | 取引構築時の例外が要求ID・段階とともにreject | PASS |
| 8 再試行成功 | 全処理完了後の成功 | RPCとIPFS一時障害後に要求終端・成功を確認 | PASS |
| 9 補償成功 | Create・Update失敗、旧状態を維持 | 確定失敗と補償済みを区別。Updateの旧版・CIDと保持を確認 | PASS |
| 10 回復未完了 | 成功を通知せず、記録保持 | 部分補償、取引・保持・解除の応答消失を確認 | PASS |
| 11 Delete後処理 | 解除確認後に完了 | 手動再開でDeleteのIDと終端。解除前は未完了 | PASS |
| 12 手動再開 | 終端と保留を識別 | Create・Update・Deleteの回復済み通知、確定失敗後のreject、保留を確認 | PASS |
| 13 起動時回復 | 各要求IDに対応する結果 | 1回の起動回復で補償済み・Delete完了・保留を区別 | PASS |
| 14 待機と拒否 | A成功、B拒否、C成功 | 指定版3→2拒否→4、別インスタンスの待機も維持 | PASS |
| 15 機密情報 | イベント・段階を維持し、機密値を伏せる | 署名済みデータ・トークン・接続認証を模擬し、例外の表示・構造化情報から除外 | PASS |
| 16 回帰 | 既存14機能を維持 | Hardhat全184件、フロントエンド試験8件、型検査、対象Lint、本番ビルド | PASS |

フロントエンドの変更対象ファイルはLintに合格した。全体Lintには変更範囲外の既存指摘（29エラー、11警告）が残る。

[管理経路の試験](../contracts/test/ManagedLifecycle.ts) · [画面と伏字化の試験](../frontend/test/managed-audit.test.mjs)

### 適合判定と残存条件

F15の全6条件の根拠は[§2 F15](#f15-エラー伝播)を参照。6件中6件合格、不合格・未確認は0件。全16機能はPASS 15、FAIL 0、UNVERIFIED 1。

| 条件 | 残っている問題 | 対応予定 |
| --- | --- | --- |
| F02-07 | 各制御機構の確定状態・実行状態の参照整合 | 第8段階 |

第7段階は完了。試験はローカルチェーンと模擬Kuboで実施した。実Besu・実Kuboでの評価、再デプロイ、移行、既存データ削除は実施していない。

## 15. 第8段階の最終監査

### 監査対象と試験環境

| 項目 | 確認範囲 |
| --- | --- |
| 監査日・Git基点 | 2026年12月5日（日本時間）、`e451b6fbd6329c3c2415696d3831596e4a672b4b`、未コミット変更を含む作業ツリー |
| 対象 | ManagedMiddleware改訂6、管理NFT画面、ブラウザ側ミドルウェア、Besu・Kuboアダプター、要求・回復記録 |
| 管理経路の統合試験 | Hardhatローカルチェーンと、HTTP応答・切断を注入する模擬Kubo。取引の送信、採掘、レシート、ロック、要求ID、IPFS保存・保持・解除回数を照合 |
| 画面処理の試験 | 画面から呼ぶ管理APIと `runWithRefresh` を直接実行。画面取得失敗と元の操作結果を照合し、表示文言は単体試験で確認 |
| 直接操作版等の既存試験 | localhostの一時Hardhatノードに既存のテスト用コントラクトを配置してJestを実行。管理版の適合判定には管理経路の結果を使用 |
| 実環境 | 実Besu・実Kuboの評価は未実施。実環境への再デプロイ、移行、データ削除は実施していない |

### F02-07の試験結果

| 試験 | 確認内容 | 期待結果 | 実際の結果 | 根拠 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 1 | 別インスタンスの古い選択状態 | 最新版・所有者・URI・CIDに従う | 版1の選択を維持した別インスタンスが、版3確定後に版3のCIDを保存前に再取得し、版4を確定。版3のCIDは履歴に残る | 同一ブロック境界試験・`readCurrentContent` | PASS |
| 2 | 読取中の別インスタンスのコミット | 同一ブロックのNFT・ロック・先行要求を参照してから最新状態を再検証 | 読取途中で先行コミットを完了。元ブロックの所有者・版1・ロック・先行Preparedを確認し、後続は版3のURI/CIDで再検証 | 同一ブロック境界試験・`readExecutionState` | PASS |
| 3 | Createの保存・登録・解放 | 作成予定所有者と確定NFTを区別し、ロック解放後に後続を実行 | 2件のpin後も所有者なし・表示なし。登録後は確定所有者・版1・URIを表示し、確認中は後続phase 0。ロック解放後に版2を確定。別ウォレットの作成予定所有者も既存試験で確認 | Create境界試験、§13試験2・3 | PASS |
| 4 | Create失敗後 | 未作成を確認し、後続には書き込ませない | 別インスタンスのUpdate・Deleteを補償完了後に拒否。mintなし、後続phase 0、追加保存なし、ロック・不要な待機記録を解消 | 独立Create失敗後の2ケース、§13試験7 | PASS |
| 5 | Update版3成功後の版4と版2 | 固定の指定版を使い、4を実行・2を拒否 | 別インスタンスの2ケースで、4が確定。2はphase 0・追加保存なし | 独立Update版3→4／2、§13試験4 | PASS |
| 6 | Update版3失敗後 | 旧版1・旧URI・旧CIDを維持し、後続版2を実行 | 未採掘中と補償中の両時点で旧URI・CIDを確認し、後続はphase 0。補償は新pin2件のみ解除し、版2を確定 | 別インスタンスのrevert・補償境界試験 | PASS |
| 7 | Deleteの送信・確定・部分解除 | 採掘前は削除前状態、必要な解除完了後に終端 | 当初と未採掘中は旧URI、Unpin 0。削除確定・部分解除時に一覧から消え、phase 2・ロック保持。最終phase 3・Unpin 2・ロック解放。不正Update・Createを拒否 | Delete境界試験・`cleanup` | PASS |
| 8 | 受付後の所有権変更 | 実行前に元所有者を拒否し、外部書込みを発生させない | 取り出し時の照会に実際のERC721転送を挟んだ。旧所有者のnonce・add・Unpinは不変で新所有者・CIDを維持 | 実際の所有権移転試験・`verifyExecution` | PASS |
| 9 | 受付後のロック競合 | 同じ要求ID・指定版・入力で待機に戻す | 他方がロック取得後はphase 0・追加保存0。再待機して解放後に同じIDの版4を確定 | ロック取得競合試験、§13試験12 | PASS |
| 10 | 結果不明 | 未採掘・送信不明の間は旧状態、記録、ロックと有効pinを保持 | 別インスタンスの後続を保留し、失敗レシート・補償後に再評価。IPFS保持・解除の応答消失では重複書込み・解除なし | 別インスタンスのrevert試験、§12試験9・10、§13試験9・14 | PASS |
| 11 | 補償とCID参照 | 対象要求とCIDを照合し、有効参照を守る | 部分補償中は後続が待機。現在・履歴・処理中の共有参照を保護し、安全な終端後に解除予約・ロックを解消 | 部分補償・共有参照の試験、§12試験12〜15、§13試験10 | PASS |
| 12 | 別NFT | Aが待機中でもBの有効操作を処理 | Aのロックと未解決状態を維持しながらBを確定。共有CID保護は現在・履歴・処理中の参照で確認 | 別NFTの進行・共有参照の試験、§13試験13 | PASS |
| 13 | 状態と結果通知 | 待機・保留・補償・成功を区別 | 画面に流す管理APIの結果はチェーン終端に対応。画面更新が失敗しても完了・補償済みの結果が維持され、保留を完了にしない | 操作結果と画面更新の試験、§14試験2・3・10〜14 | PASS |

[追加したF02-07試験](../contracts/test/ManagedLifecycle.ts#L276) · [既存の待機と回復](../contracts/test/ManagedLifecycle.ts#L571) · [ブロック指定の状態取得](../frontend/src/components/token/managedBlockchainAdapter.ts#L41) · [取り出し後の再検証](../frontend/src/components/token/managedNfts.ts#L451) · [画面の失敗と元の操作](../frontend/src/pages/ManagedNfts.tsx#L50)

### 16機能と124条件の根拠

全16機能、全124条件がPASS。不合格と未確認はそれぞれ0件。機能別の合格条件数と判定は§1、全124条件の要求・現在の動作・関数と行番号・試験根拠は§2に記載した。§3〜§14に残る過去段階での未確認・不合格・途中集計は、その段階の履歴を示す。

管理NFT画面の保存・削除は `save`・`remove` から管理APIの `accept`・`execute` を通る。`validateAdmission` と `tryQueuedRequest` が受付、対象別待機、取り出し後の検証を行い、`executeObserved` から取引の準備・保存・確定へ進む。失敗は `handlePreparedFailure` と `observe` を通り、既存の補償と画面通知につながる。起動時は `recoverOnStartup`、手動回復は `resumeManaged` を使用する。Readは `list` が同じブロック番号で所有NFT、版、URIを読み、対応するゲートウェイからメタデータを取得する。更新中の保存CIDで確定URIを置き換える処理はない。

[管理画面](../frontend/src/pages/ManagedNfts.tsx#L104) · [管理API](../frontend/src/components/token/managedNfts.ts#L565) · [Read](../frontend/src/components/token/managedNfts.ts#L297) · [プロトコル](../frontend/src/components/token/managedProtocol.ts#L753) · [オンチェーンの確定](../contracts/contracts/managedMiddleware.sol#L132)

### 横断的な整合性条件

| ID | 確認内容 | 試験結果 | 判定 |
| --- | --- | --- | --- |
| IC01 | 有効なオンチェーンCIDから取得できる | Createの確定URIと後続Readのデータを照合。取得不能の新規データはコミット前に検出し補償 | PASS |
| IC02 | 安全な場合に失敗要求の不要な保持を解消 | X3・X6とCreate／Update補償で対象保持を解除。結果不明の保留は解除成功に数えない | PASS |
| IC03 | URI・CID・版 | 別インスタンスで旧URI→版3のURI/CID→版4を照合。失敗した版3のデータは確定状態に残さない | PASS |
| IC04 | 削除済みNFTの不正操作拒否 | Delete後のCreate・Update・Deleteを拒否。Delete途中から削除済みを識別 | PASS |
| IC05 | 同一NFTの不整合防止 | CRUD18組、受付後の競合、要求ID・対象別ロック・指定版の維持 | PASS |
| IC06 | 他の有効なCID参照を保護 | 現在・履歴・処理中の共有CIDを保持。予約・参照状態を照合して必要なCIDだけ解除 | PASS |
| IC07 | 回復時の重複や不整合拡大を防止 | 旧実行権、確定済み署名取引、応答確認済みUnpin、二重通知、結果不明を確認 | PASS |

### CRUD競合と異常終了時の回復

CRUD試験は§13の18行を全件再実行した。同一・別インスタンス各9件が成功。有効な後続の再検証、失敗後のキュー継続、結果不明中の待機も再実行した。Caliperは変更していない。

| 操作 | 異常終了箇所 | 実行記録 | Blockchain | IPFS | 実際の回復とロック | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| Create | 保存前（X6） | 送信前を裏付ける開始記録 | Prepared | 追加保存なし | 安全に中止し解放 | PASS |
| Create | 一部保持または全保持・登録前 | 各対象の確認済み段階 | 未発行 | 確認済み新pinあり | 不要な新pinを補償しロック・予約を解放 | PASS |
| Create | 採掘成功後・確認前 | 元取引ハッシュ・レシート | 登録確定 | 確認対象pinあり | 事後処理を完了、mint再実行なし、ロック解放 | PASS |
| Update | 一部保持または全保持・更新前（X6も再実行） | 新CIDごとの保存・保持段階 | 旧版・旧URI | 新pinの一部／全部 | 新pinのみ補償し旧参照を保持、ロック解放 | PASS |
| Update | 更新確定後・確認前 | 元取引と確定版 | 新版 | 新・履歴pinあり | 新版を維持し確認だけ完了、ロック解放 | PASS |
| Delete | 取引失敗確定後 | 失敗レシートと要求 | 削除なし | 旧保持を維持 | 安全に中止しロック解放 | PASS |
| Delete | 確定後・Unpin前（X3） | 確定済み準備・未送信の証拠 | 削除確定 | 未解除 | 必要な解除だけ実施しロックと予約を解消 | PASS |
| 補償 | 一部解除完了後 | CID別の完了・未送信 | Cleanup | 一部解除済み | 未完了分のみ処理してロック解放 | PASS |
| 共通 | 取引・保持・解除の結果不明 | 元取引、要求、実行段階を保持 | 未確定またはCleanup | 外部処理の終了を確定できない | 再送・強制中止をせず照会と保留。必要なロック・予約を維持 | PASS（保留） |

### FTA基本障害イベント

| ID | 検出・分類 | 回復方法 | 代表ケースの結果と最終状態 | エラー伝播・根拠 | 判定 |
| --- | --- | --- | --- | --- | --- |
| A1 | RPCタイムアウト・一時障害 | 読取りの再試行 | 2回目の呼出し成功後にCreate完了 | 最終成功。[試験](../contracts/test/ManagedLifecycle.ts#L1896) | PASS |
| A2 | Kuboの切断・一時障害、保持結果不明 | 照合 | 保留。未発行、元要求・ロック維持 | 保持段階・切断原因。[試験](../contracts/test/ManagedLifecycle.ts#L1940) | PASS |
| A3 | RPC通信障害の反復・再試行上限 | 2回目で打切り | Prepare前で安全に停止、phase 0 | RPC、2試行の原因。[試験](../contracts/test/ManagedLifecycle.ts#L1896) | PASS |
| B1 | 取引構築時のガス不足・恒久 | 送信前拒否 | 安全に停止、外部処理なし | 元コード・発生箇所。[試験](../contracts/test/ManagedLifecycle.ts#L2186) | PASS |
| B2 | 採掘済みrevert・恒久 | 確定失敗の補償 | 旧版・旧pinを保ち、失敗した更新の新pinを解除 | revert・補償済み。[試験](../contracts/test/ManagedLifecycle.ts#L2303) | PASS |
| B3 | 容量不足・HTTP 500／権限エラー・恒久 | 保持結果を照合 | 保留。未発行、保持試行の記録を維持 | HTTP状態、ENOSPC／EACCES。[試験](../contracts/test/ManagedLifecycle.ts#L1940) | PASS |
| B4 | 取得バイトのハッシュ不一致・恒久 | 確定前に補償 | 未発行、不要なpin2件を解除 | CID不一致・補償済み。[試験](../contracts/test/ManagedLifecycle.ts#L2080) | PASS |
| C1 | Deleteの解除前提違反・順序違反 | Unpinを停止 | 保留。削除確定、Unpin 0、ロック・pinを維持 | 段階、前提違反。[試験](../contracts/test/ManagedLifecycle.ts#L2505) | PASS |
| C2 | 部分補償失敗 | 起動時に未送信の残りだけ補償 | Aborted、保持ゼロ、処理済みCIDは再送なし | 最初に部分失敗、回復後は操作失敗・補償済み。[試験](../contracts/test/ManagedLifecycle.ts#L2149) | PASS |
| C3 | メタデータ保存HTTP 502の反復・再試行上限 | 既存の保存失敗補償 | 未発行、先に成功した画像保持を解除 | 試行上限・HTTP状態と補償結果。[試験](../contracts/test/ManagedLifecycle.ts#L1998) | PASS |
| C4 | 取引構築の非定型エラー・未定義 | 送信前拒否 | 安全に停止、外部処理なし | 元の安全な原因とC4。[試験](../contracts/test/ManagedLifecycle.ts#L2186) | PASS |

集計は障害IDごとに上表の代表ケースを1件として11件。検出と分類の試験は11/11件で合格した。最終結果は再試行で正常完了1件、補償完了4件（起動時に自動補償したC2を含む）、外部書込み前の安全停止3件、安全な保留3件、期待に反する回復失敗0件。再試行と補償を合わせた自動回復の完了は5/11件。A1は同じ障害を再試行上限まで持続させる別ケースでも検出を確認した。残る10件は失敗・保留として診断情報が伝達される経路であり、通知や保留を回復完了には加えていない。この件数はローカル試験の代表例の集計で、実環境での発生頻度や復旧率を示さない。

### 不要機能の再点検

| 対象 | 存在・判断 | 理由と他機能への影響 |
| --- | --- | --- |
| 古いexpectedVersionによる独立拒否 | 管理経路では削除済み | 現在の確定版と受付時の指定版を比較。オンチェーン準備時に使う実際の現行版と直接操作版の既存処理は維持 |
| 永続的な監査用履歴 | 管理経路では削除済み | 回復記録、最新観測と実行に必要な記録は使用中 |
| 重複する分類・再試行 | 削除対象なし | `classifyFault` と `retryManaged` の共通経路を使用。表示は既存の分類を利用し、安全に再試行できる境界に限定 |
| Create・Updateの個別補償 | 共通化済み | `handlePreparedFailure` から `compensate` に接続。Deleteも既存のCID別解除を使用 |
| 無条件の保留・重複する回復 | 削除対象なし | 安全に終了を証明できる段階は回復する。結果不明と取得できない排他は安全のため保持 |
| 新規受付の明示的なafterRequestId・deleteAfterCurrentUpdate | 削除済み | 通常のCRUDに統合。保存済み旧データのafterRequestId参照だけ互換性のため維持 |
| 重複したキュー再開 | 共通化済み | 受付・回復終了から `wakeQueue` へ接続 |
| 元の障害を捨てる汎用変換・重複通知 | 管理経路では整理済み | 元の観測を渡し、操作結果・回復結果・一覧取得失敗の意味の異なる通知を維持 |

要求ID、入力ハッシュ、固定指定版、オンチェーン要求、実行権・世代、Web Locks、CID参照・解除予約、アプリ用DAG-CBOR保持ルート、署名済み取引・ハッシュ・nonce、送信と応答、補償進行、待機照会、互換性用記録はいずれも既存機能から使用され、削除の対象に該当しなかった。

### 今回のコード変更と回帰結果

製品コードの変更なし。既存の `ManagedLifecycle.ts` にF02-07の競合境界試験5件を追加し、既存3試験にFTAの最終状態のassertionを補った。検出・回復・補償の方式を変更する不適合は今回の検証で再現しなかった。

| 試験 | 件数 | 成功 | 失敗 | 判定 |
| --- | ---: | ---: | ---: | --- |
| 第7段階のコードでのHardhat基準試験 | 184 | 184 | 0 | PASS |
| 最終Hardhat回帰（F02-07追加5件を含む） | 189 | 189 | 0 | PASS |
| フロントエンドNode試験 | 8 | 8 | 0 | PASS |
| フロントエンドJest（既存TypeScriptスイート） | 30 | 27 | 0 | PASS（既存設定で3件スキップ） |
| TypeScript型検査 | 1 | 1 | 0 | PASS |
| 管理経路のLint | 1 | 1 | 0 | PASS |
| Vite本番ビルド | 1 | 1 | 0 | PASS |

`contracts` で `./node_modules/.bin/hardhat test` と `./node_modules/.bin/hardhat test --grep 'F02-07 state consistency'` を実行。`frontend` で `node --test test/managed-audit.test.mjs`、`npm test -- --testMatch '**/*.test.ts' --forceExit`、`./node_modules/.bin/tsc -p tsconfig.app.json --noEmit`、管理経路4ファイルの `eslint`、一時出力先を指定した `vite build` を実行した。Jestの既定探索ではNode用試験も読み込まれるため、それぞれのランナーで実行した。初回のJestではNode用ファイルの解決エラー、稼働済みノードを再利用した試行では既存ログが空であることを前提にした試験で失敗が出た。新しいローカルノードにテスト用コントラクトを配置し直した最終実行では表の結果となった。プロジェクト全体のLintには前段階から変更範囲外の29エラー・11警告が残る。

### 検証範囲と実装上の制約

- 外部操作の結果を確定できない場合は、元の要求・取引・ロック・CID解除予約を保持する。後から確定結果と終了の証拠が得られた場合に再評価する。
- 実行記録が失われた場合の回復は、チェーンと残存記録で安全性を確かめられる範囲に限る。Web Locksを利用できない環境では、別の実行環境で未送信を証明できない操作を自動継続できない場合がある。
- 待機要求の元画像が失われた場合は再入力が必要。同一インスタンス内は対象ごとにFIFO、別インスタンス間は共有ロックと再検証で実行権を制御する。
- Unpinはこのアプリケーションの保持指定を解除する処理。IPFSネットワーク全体の物理削除は検証対象外。
- コード確認、単体試験、ローカル統合試験、画面が呼ぶ処理の試験までを実施した。実Besu・実Kuboによる実環境評価は別途行う。

**最終判定**。ローカル検証範囲で第8段階完了、8/8段階完了、16/16機能・124/124条件PASS、FAIL 0・UNVERIFIED 0、整合性条件7/7確認。追加の製品コード修正は不要。
