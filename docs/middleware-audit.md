# 統合トランザクション管理ミドルウェア 監査記録

## 改修前の記録

- HEAD は `e451b6fbd6329c3c2415696d3831596e4a672b4b`。監査開始時に未コミットの変更と未追跡ファイルがあり、`git status --short` で確認した。
- 変更前の契約テストは `hardhat test mocha test/ManagedMiddleware.ts test/Middleware.ts test/SsdlabToken.ts` で10件成功。
- FRとICの文言は会話で提示された「統合トランザクション管理ミドルウェア 実装仕様書」の§0.5・§0.6を採用する。監査指示書§10は補助資料とする。
- クラス設計の添付を確認した。アーキテクチャ本文v0.2とFTAの11基本イベントの原文は、リポジトリと利用可能な添付ファイルから確認できなかった。バックエンド配置とIPFS三台の前提は監査指示書の記述に基づく。

## 改修前の確認結果

| 優先度 | 判定 | 根拠・実際の挙動 | 修正と試験 |
| --- | --- | --- | --- |
| P0 | 部分適合 | `managedProtocol.ts` の `execute` はアップロードの応答後にcommitする。両データの取得と保持を直前に照合する共通ゲートがない。 | 両CIDを保管ルートとデータ取得の双方から検証する回帰試験を追加する。 |
| P0 | 不適合 | `managedProtocol.ts` の `reconcileOutbox` はローカルに保存した署名済み取引を、署名者・宛先・チェーン・要求段階の検証なしで再送できる。 | 保存記録と取引を照合し、再送前にオンチェーン状態を確認する。改変した記録を拒否する。 |
| P1 | 部分適合 | 同一NFTの順次実行と古い版の拒否はある。Createの受付結果を後続要求へ渡し、先行要求の成功・版に依存させる公開経路はない。 | 既存キューに明示的な依存要求を接続し、保留と競合時の副作用を検証する。 |
| P1 | 部分適合 | IPFSの保存段階が要求全体で一つのフラグになっている。画像とメタデータ別の送信・確定・不明が精密には記録されない。 | CID別の書込前記録を追加し、確定失敗と応答消失を区別する。 |
| P2 | 部分適合 | 画面には成功や保留が表示される。要求単位の段階・観測根拠・回復方針を一貫して取得できない。 | 実行時の観測を構造化し、署名済み生取引がエラー表示に出ないようにする。 |

## 要求別の判定（改修後）

判定の対象は監査指示書で暫定運用を認められた管理NFT構成とする。適合はローカルの実装・試験で対象の挙動を確認したもの。部分適合は保証範囲に制約があるもの。未確認は対象環境で証跡が得られていないもの。

| ID | 判定 | 根拠と確認結果 |
| --- | --- | --- |
| FR-01 | 適合 | [管理操作入口](../frontend/src/components/token/managedNfts.ts#L395)から要求IDを渡し、作成・更新・削除を共通プロトコルで管理する。CRUD競合試験。 |
| FR-02 | 適合 | [チェーン上の要求](../contracts/contracts/managedMiddleware.sol#L66)と[段階別のIPFS記録](../frontend/src/components/token/managedProtocol.ts#L352)を照合する。pin応答消失試験。 |
| FR-03 | 適合 | [実行入口](../frontend/src/components/token/managedNfts.ts#L274)で入力と操作対象を検証し、[確定時](../contracts/contracts/managedMiddleware.sol#L104)にも所有者・版・削除状態を検証する。競合・所有権移転試験。 |
| FR-04 | 適合 | [要求キュー](../middleware/requestQueue.ts#L7)の同一実行インスタンス内の排他と、チェーン上の競合検出。独立実行を含むCRUD競合試験。 |
| FR-05 | 適合 | [待機記録](../middleware/pendingRequests.ts#L23)と要求キュー。同一インスタンスの受付順と異なるキューキーの進行を試験。 |
| FR-06 | 適合 | [依存要求の照合](../frontend/src/components/token/managedProtocol.ts#L195)と実行時の状態再検証。先行操作が変更した版と不正な後続要求を競合試験で確認。 |
| FR-07 | 適合 | [CIDの保持・取得ゲート](../frontend/src/components/token/managedEvidence.ts#L6)を通過して作成を確定する。取得不能時に発行なし、確定済み発行の起動時重複なし。 |
| FR-08 | 適合 | Createと同じIPFSゲートを利用し、[commit](../contracts/contracts/managedMiddleware.sol#L104)で版と参照を更新する。更新競合と履歴保護試験。 |
| FR-09 | 適合 | [補償処理](../frontend/src/components/token/managedProtocol.ts#L282)は削除確定後、予約を得てアプリのルートだけを解除する。削除競合・予約段階・Unpin応答消失を試験。 |
| FR-10 | 適合 | [確定後確認](../frontend/src/components/token/managedProtocol.ts#L415)と[解除段階](../contracts/contracts/managedMiddleware.sol#L174)を分離する。レシート確定後・Unpin確定前の再起動試験。 |
| FR-11 | 部分適合 | [観測と診断記録](../frontend/src/components/token/managedProtocol.ts#L551)で取引・IPFSの応答を記録。想定障害を注入した。全RPC・イベントに個別の分類があることは未確認。 |
| FR-12 | 適合 | [CID別の進行記録](../frontend/src/components/token/managedProtocol.ts#L352)と要求状態で、先行処理と補償の段階を識別する。画像成功・メタデータ拒否試験。 |
| FR-13 | 部分適合 | [一時障害の再試行](../frontend/src/components/token/retryTemporary.ts)と[結果別の再開](../frontend/src/components/token/managedProtocol.ts#L135)。分類された一時障害に限る。通信断の実環境評価は未確認。 |
| FR-14 | 適合 | [補償処理](../frontend/src/components/token/managedProtocol.ts#L282)が確定失敗をCID単位で処理する。画像成功・メタデータ拒否からの補償試験。 |
| FR-15 | 適合 | [確定後照合](../frontend/src/components/token/managedProtocol.ts#L415)と[予約終了](../contracts/contracts/managedMiddleware.sol#L174)でBesuとKuboを確認する。取得不能・補償・予約復旧試験。 |
| FR-16 | 適合 | [取引記録](../frontend/src/components/token/managedProtocol.ts#L117)と[待機記録](../middleware/pendingRequests.ts#L23)、チェーン上の要求を利用する。同一タブの保存・読戻しを模擬した試験。 |
| FR-17 | 部分適合 | [起動時照合](../frontend/src/components/token/managedProtocol.ts#L309)で準備・確定済み状態を復元する。ローカル記録消失時、チェーン未登録の活動は復元できない。 |
| FR-18 | 適合 | [要求IDの重複防止](../contracts/contracts/managedMiddleware.sol#L66)と取引ハッシュによる照合。重複要求・確定済みmint・改変された署名記録を試験。 |
| FR-19 | 部分適合 | [再送前照合](../frontend/src/components/token/managedProtocol.ts#L135)で署名者・宛先・チェーン・nonce・段階を確認。未保存画像は再選択が必要。実機ウォレットでの署名済み取引再送は未確認。 |
| FR-20 | 適合 | [起動時照合](../frontend/src/components/token/managedProtocol.ts#L309)と[CID別の記録](../frontend/src/components/token/managedProtocol.ts#L352)。pin・Unpin応答消失時に保留を維持する試験。 |
| IC-01 | 部分適合 | [保持と取得の検証](../frontend/src/components/token/managedEvidence.ts#L6)の範囲で成立。監査対象外のRPC利用者による後からの変更、長期保持、三台構成は未検証。 |
| IC-02 | 部分適合 | [補償](../frontend/src/components/token/managedProtocol.ts#L282)で確定失敗の不要なルートを解除する。元要求の終了が不明な場合は保留する。 |
| IC-03 | 適合 | [commit](../contracts/contracts/managedMiddleware.sol#L104)で期待版を検証し、URIと版を更新。並行更新と履歴試験。 |
| IC-04 | 適合 | [prepare・commit](../contracts/contracts/managedMiddleware.sol#L66)で削除済みIDの再登録と更新を拒否する。削除を含む競合試験。 |
| IC-05 | 適合 | [インスタンス内のキュー](../middleware/requestQueue.ts#L7)と[commit時検証](../contracts/contracts/managedMiddleware.sol#L104)で意図しない遷移を防ぐ。同一・独立実行の各9通りの競合を確認。 |
| IC-06 | 適合 | [アプリ固有のルート](../frontend/src/components/token/applicationPins.ts)と[CID予約](../contracts/contracts/managedMiddleware.sol#L219)。管理対象の現在・履歴・処理中参照を保護する試験。 |
| IC-07 | 適合 | [元取引との照合](../frontend/src/components/token/managedProtocol.ts#L135)と結果不明の保留。改変された記録、確定済みmint、未確認Unpinの重複処理防止を試験。 |

## 改修理由と状態遷移

- IPFSゲートを作成・更新・再開に共通化した。画像とメタデータ両方のアプリ用再帰pinとデータ取得を確認し、片方のみ成功した場合のBC確定を防ぐ。
- 画像とメタデータ別に送信前・応答後を記録する。Unpinについても未送信予約の確認と送信済みの確認をコントラクトで分離し、古い観測で予約が解放される競合を防ぐ。
- 署名記録とチェーンを照合し、確実に再送できる場合だけ手動操作で同一取引を送る。ログから署名済み取引を除く。
- 既存のDApps内キューに依存要求を接続する。別インスタンスの最終状態はコントラクトが検証する。実行記録のキーは通常のタブで分離し、同じタブの再読み込みでは保持する。

```mermaid
flowchart LR
  UI[管理NFT画面] --> Q[受付・対象別キュー]
  Q --> V[所有者・版・削除状態の再検証]
  V --> P[Besuへの要求・CID登録]
  P --> W[画像とメタデータの保存・アプリ用pin]
  W --> E[両CIDのpin・取得確認]
  P -->|削除| C[Besu commit]
  E --> C
  C --> F[レシート・事後整合性確認]
  F --> D[完了]
  W -->|確定失敗| R[中止・CID予約]
  F -->|削除の解除対象| R
  R --> U[アプリ用ルートのUnpinと確認]
  U --> D
  W -->|送信結果不明| H[保留]
  C -->|結果不明| H
  U -->|結果不明| H
  H --> S[起動・再開時の照合]
  S --> F
  S --> R
  S --> H
```

設計クラスと実装モジュールの対応は[実装仕様書 §1.1](./middleware-implementation-spec.md#11-原設計の役割との対応)を参照する。FTAの基本イベント別の対応付けは原文確認後に実施する。

## 残るリスクと判断事項

| 対象 | 現状 |
| --- | --- |
| 当初のバックエンド配置・IPFS三台 | 今回の指示書に従いブラウザ内の実行と共用Kuboを継続。移行と実環境の構成変更は別判断。 |
| 本番コントラクト更新 | 書き込みに改訂2のコントラクトを要求する。今回のコードを既存アドレスに反映する操作は未実施。 |
| ローカル記録 | 通常の同一タブの再読み込みを対象にした。タブ複製によるセッション識別子の継承、ストレージ消去、旧形式の記録移行は未確認。 |
| 信頼境界 | IPFS観測・Unpinは実行側からRPCを呼ぶ。コントラクト単体で外部のKubo応答の真偽や、外部クライアントが行う保持変更まで拘束することはできない。 |
| 異常終了・分散評価 | ローカルチェーン、模擬Kubo、実行記録を残しての起動で試験した。ブラウザプロセス強制終了、複数の実端末、実ネットワーク分断、三台の保持検証は未確認。 |

### クラスと実装モジュール

```mermaid
flowchart TB
  UI["ManagedNfts.tsx · 操作画面"] --> M["managedNfts.ts · TransactionManager / OperationController"]
  M --> Q["requestQueue.ts / pendingRequests.ts · ConcurrencyController / LockManager / RequestQueue"]
  M --> P["managedProtocol.ts · OperationHandler / StateValidator / RecoveryController / FailSafeController"]
  P --> E["managedEvidence.ts / retryTemporary.ts · 結果照合・再試行"]
  P --> J["localStorage · ExecutionState / TransactionContext"]
  P --> B["ManagedMiddleware · NFTState / StateManager"]
  P --> A["applicationPins.ts · IPFSAdapter"]
  A --> K["共用Kubo RPC"]
```

### 変更ファイル

| ファイル | 理由 |
| --- | --- |
| [managedMiddleware.sol](../contracts/contracts/managedMiddleware.sol)、[ManagedMiddleware.json](../frontend/abi/ManagedMiddleware.json) | 未送信と送信済みの解除確定、中止可否、プロトコル改訂を区別し、競合する状態遷移を阻止する。 |
| [managedProtocol.ts](../frontend/src/components/token/managedProtocol.ts)、[managedEvidence.ts](../frontend/src/components/token/managedEvidence.ts)、[recoveryState.ts](../middleware/recoveryState.ts) | CID単位の記録、保持と読取りの確定判定、署名済み取引の照合、補償とエラー記録を共通化する。 |
| [managedNfts.ts](../frontend/src/components/token/managedNfts.ts)、[pendingRequests.ts](../middleware/pendingRequests.ts)、[ManagedNfts.tsx](../frontend/src/pages/ManagedNfts.tsx) | 待機後の依存確認、実行識別、回復結果とエラーを既存管理画面へ接続する。 |
| [ManagedLifecycle.ts](../contracts/test/ManagedLifecycle.ts)、[ManagedMiddleware.ts](../contracts/test/ManagedMiddleware.ts)、[managed-audit.test.mjs](../frontend/test/managed-audit.test.mjs) | 競合・権限・部分失敗・回復の回帰試験を追加する。 |

## 試験結果

| 実行場所 | コマンド | 結果 |
| --- | --- | --- |
| `contracts` | `./node_modules/.bin/hardhat test mocha test/ManagedLifecycle.ts test/ManagedMiddleware.ts test/Middleware.ts test/SsdlabToken.ts` | 40件成功。改修前の選定回帰10件に対し、管理ライフサイクル・競合とコントラクトの境界検証を追加。 |
| `frontend` | `node --test test/managed-audit.test.mjs` | 5件成功。両CIDの証拠、応答不明、キュー、実行識別子、ログの秘匿を確認。 |
| `frontend` | `./node_modules/.bin/tsc --project tsconfig.app.json --noEmit` | 成功。 |
| `frontend` | `./node_modules/.bin/eslint src/components/token/managedProtocol.ts src/components/token/managedEvidence.ts src/components/token/managedNfts.ts src/pages/ManagedNfts.tsx` | 対象4ファイルで成功。 |
| `frontend` | `./node_modules/.bin/vite build` | 成功。 |

競合試験は同一IDを固定し、先行処理を最初のトランザクション準備で止めてから後続を投入した。両要求の成功・失敗、待機通知、追加IPFSデータ書込の件数、トランザクション進行、最終版・所有者・削除状態・URIの形式、回復対象の解消を確認した。全競合ケースでの正確なBC送信件数、URIの完全一致、CID参照数・保持ルート・予約の個別計測は未完了。共有CIDと予約は別のテストで検証した。

障害試験では、保持済みのデータ取得不能、pin・Unpinの成功後の応答消失、画像成功・メタデータ拒否、異なる宛先の署名記録、prepareとcommitの確定後およびUnpin予約後の起動を検証した。障害全ケースと全停止点、実ブラウザ画面の操作、実機の強制終了とネットワーク分断は未実施。改訂2での実Besu・Kubo検証には改訂2の配備が必要なため、今回の試験結果には含めていない。

### 評価範囲の判断

- バックエンドや三台構成の評価を追加すると、実行主体・障害範囲・保持条件が変わる。今回の試験は暫定構成の結果として扱う。
- 実行インスタンス間の排他まで求める場合は、確定前の処理の直列化と回復手順を定義する必要がある。暫定運用では確定時に競合を拒否する。
- 版変更は明示された依存を照合する範囲で扱う。削除済みNFTの履歴保持期間、長期保留を解消する条件、離脱した利用者の要求の扱いは設計判断として残る。
- 外部からの直接呼出を保証対象に拡張する場合は、Kuboの認可とIPFS観測の信頼主体の定義が必要になる。
