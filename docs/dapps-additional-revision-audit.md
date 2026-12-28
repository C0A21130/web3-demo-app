# DApps統合トランザクション管理ミドルウェア 追加修正の事前監査

対象は管理NFT経路。DAppsのHEADは `e451b6f`（既存の未コミット変更を含む作業ツリー）、参照したCaliperは `4ccef9a`。原設計のクラス設計資料、[既存監査](./middleware-audit.md)、[Caliper比較](./dapps-caliper-alignment-audit.md)、現行コードを照合した。

追加仕様書 `docs/dapps_additional_revision_spec.md` と、指定された旧仕様書のファイル名は、DApps・Caliperの作業ツリー、添付資料、DAppsの参照可能なGit履歴から確認できなかった。以下は依頼本文に列挙された項目の事前判定。追加仕様書の項目番号・受入条件は本文確認後に照合する。修正後コードと追加試験は未着手。

| 要求 | 原設計・参照実装と現状 | 事前判定と残存課題 |
| --- | --- | --- |
| Besu上のNFT単位の共有実行権 | [prepare](../contracts/contracts/managedMiddleware.sol#L66) は同一NFTの複数要求を許容し、[commit](../contracts/contracts/managedMiddleware.sol#L104) で所有者と版の競合を扱う。CID解除予約はCID単位。 | 不適合。外部処理前のNFT単位の共有実行権は未実装。取得・保持・引継ぎ・解放の要件を確認する必要がある。 |
| Caliperとの整合 | Caliperの `token-context.js` 300行の状態判定と561行のFIFO取出しに対し、[受付判定](../frontend/src/components/token/managedNfts.ts#L80) と対象別キューを持つ。期待現行版の厳密照合と結果不明時の保留は既存仕様。 | 部分適合。ローカルのCRUD競合を回帰試験済み。共有実行権に関わる追加条件は未確認。 |
| フェンシング | [`_owned`](../contracts/contracts/managedMiddleware.sol#L214) が要求主体と段階を検証。版検証と要求IDによる拒否はある。 | 不適合。共有実行権の世代番号と外部副作用に対する失効判定は未実装。チェーン上で世代を拒否できても、送信済みのKubo操作は取り消せない。 |
| 異常終了後の探索 | [起動時回復](../frontend/src/components/token/managedProtocol.ts#L313) はローカル要求IDと、接続ウォレットを指定した [getActiveRequests](../contracts/contracts/managedMiddleware.sol#L62) を利用。 | 部分適合。対象NFTの共有実行権や別主体の要求を起点にした探索・引継ぎは未実装。 |
| 結果不明の補償・再開 | [取引の照合](../frontend/src/components/token/managedProtocol.ts#L135) と[解除制御](../frontend/src/components/token/managedProtocol.ts#L228) が既存。応答を失ったUnpinは予約を維持する。 | 部分適合。安全な保留は実装済み。遅延したIPFS操作の終了を証明できない場合は予約を解除できない。 |
| 永続化失敗時の外部操作 | [send](../frontend/src/components/token/managedProtocol.ts#L94) は取引送信前、[upload](../frontend/src/components/token/managedProtocol.ts#L356) と解除処理は主要な外部操作前に記録する。 | 部分適合。全経路での永続化失敗の注入試験と、確定後の不足pin修復に用いる記録の確認が必要。 |
| 権限・遷移・整合性 | 要求主体・段階・版・CID予約の既存試験がある。 | 部分適合。共有実行権を導入した状態での権限・世代・遅延操作の試験は未実施。 |
| 責務分離 | [実装仕様書 §1.1](./middleware-implementation-spec.md#11-原設計の役割との対応) に役割の対応を記載。 | 部分適合。共有実行権・回復の責務境界は追加仕様書で確認する。 |
| FTAとの対応 | 既存の障害注入試験あり。 | 未確認。FTA基本事象の原文が確認できず、事象単位の対応表は未作成。 |
| IPFS複数ノード | [接続先確認](../frontend/src/components/token/managedProtocol.ts#L82) は登録した単一KuboのPeer IDを照合する。 | 不適合。複数ノードの保持成立条件、ノード別の補償と部分障害からの復旧条件は未確認。 |

## 変更前の基準試験

- `contracts` で `./node_modules/.bin/hardhat test mocha test/ManagedLifecycle.ts test/ManagedMiddleware.ts test/Middleware.ts test/SsdlabToken.ts` を実行し、43件成功。
- `frontend` で `node --test test/managed-audit.test.mjs` を実行し、5件成功。

実環境への再デプロイ、移行、ロック解放は未実施。

## 添付仕様書受領後の追加修正

依頼に添付された「統合トランザクション管理ミドルウェア 修正仕様書」§6〜18を R01〜R10 の根拠とする。以下は改訂3のコードと試験の判定。事前監査欄は改訂2のまま保存した。

| 要求 | 原設計と修正前 | 修正後・実装箇所 | 試験結果 | 適合判定・残存課題 |
| --- | --- | --- | --- | --- |
| R01 共有排他 | 単一制御主体を想定。旧 `prepare` は同じNFTへの複数要求を許可。 | [prepare](../contracts/contracts/managedMiddleware.sol#L70) がNFTごとの要求IDと世代を原子的に登録。[_finish](../contracts/contracts/managedMiddleware.sol#L258) で事後照合・補償の完了に合わせて解放。既知の別実行権は[受付](../frontend/src/components/token/managedNfts.ts#L80)で拒否。 | 同一NFTの競合拒否、書込みゼロ、別NFTでの同時準備、照合完了までの保持を確認。 | 適合（模擬環境）。実ブラウザ間は未検証。 |
| R02 複合操作 | CaliperはNFT単位に受付、FIFO、再検証を行う。旧DAppsでは明示した先行IDが版依存の条件。 | [accept](../frontend/src/components/token/managedNfts.ts#L457) は実行中・確定状態・共有実行権を参照。通常の削除では、同じ実行主体の処理中の更新と表示版が一致するとき依存IDを内部で設定。版指定APIと更新は厳密版を維持。 | 同一・独立実行各9組、依存削除の成功・送信前失敗・pin結果不明を確認。 | 部分適合。通常UIで作成中のIDに更新・削除を入力する経路は未実装。別ブラウザ間にFIFOなし。 |
| R03 フェンシング | 版と要求IDによる競合拒否。実行権の世代なし。 | [_owned](../contracts/contracts/managedMiddleware.sol#L234) は現在の有効要求ID、要求に記録された世代、主体、段階を照合。[verifyExecution](../frontend/src/components/token/managedProtocol.ts#L214) がKubo書込み前に確認。 | 世代が進んだ後の旧要求のcommit・abort・解除確認を拒否。 | 部分適合。同じ要求の回復主体への世代引継ぎなし。送信済みKubo RPCの取消しを保証できないため期限で移譲しない。 |
| R04 フェールセーフ | 起動時の同一ウォレットの有効要求と現スコープの送信記録のみ。 | [checkOtherOutboxes](../frontend/src/components/token/managedProtocol.ts#L56) が別実行スコープの同じウォレットの署名済み取引を探索し、未確定なら新規送信を保留。[起動照合](../frontend/src/components/token/managedProtocol.ts#L331) と[送信前記録](../frontend/src/components/token/managedProtocol.ts#L111)を維持。 | 新規スコープから別スコープの未確定取引を検出、保存失敗時の送信ゼロ、準備・確定・解除予約後の再起動を確認。 | 部分適合。旧ジャーナル・解除・補償記録の全探索、タブ複製、回復主体間の完全な排他は未実装または未検証。 |
| R05 回復 | HTTPステータスでpin拒否と分類し自動補償していた。確定後のpin修復に専用の送信記録なし。 | [upload](../frontend/src/components/token/managedProtocol.ts#L375) と[cleanup](../frontend/src/components/token/managedProtocol.ts#L259) はエラーだけで外部操作の未実行を確定しない。[verifyCommitted](../frontend/src/components/token/managedProtocol.ts#L428) はデータ取得を確認し、修復開始をBesuとローカルに記録。確認応答前は実行権を解放しない。 | HTTP 400・pin応答消失・Unpin応答消失で保留、確定状態の再発行防止、補償可能な起動ケースを確認。 | 部分適合。クラッシュで修復の確認が失われた場合の再開証明、要求単位の全ログ履歴は未対応。 |
| R06 FTA | 11基本イベントを照合する要求。 | 障害注入の実施内容は[既存監査](./middleware-audit.md#試験結果)と本追記に記録。 | 原資料を確認できず、イベント別の再評価なし。 | 未検証。FTA原資料が必要。 |
| R07 責務分離 | クラス設計の責務に対応する関数を使う。 | キュー・待機永続化・IPFS保持ルートは既存の独立モジュール。共有実行権はSolidity、実行確認・回復は管理プロトコル、画面は操作の入口。 | 既存の管理版と直接版の回帰成功。 | 部分適合。管理プロトコル内のアダプタ・補償・回復の独立分離は未対応。 |
| R08 複数ノード | 原設計は独立IPFS三台、現行は単一Peer ID照合。 | 単一Kubo、DAG-CBORと参照保護を維持。 | 模擬Kuboの回帰成功。 | 未対応。決定的なノード集合スコープ、全台の取得確認、ノード別副作用の永続化と補償が必要。 |
| R09 コントラクト | 要求主体・段階、CID予約、期待版を検証。 | [_owned](../contracts/contracts/managedMiddleware.sol#L234) に実行権と世代照合。直接操作版は変更なし。Transferは許可し、所有者が変わった旧要求のcommitを拒否。 | 旧世代、第三者、所有権移転、管理経路の迂回とCID予約の回帰成功。 | 部分適合。同一鍵を使用する別ブラウザの識別およびKubo観測の正しさはオンチェーンのみで強制できない。 |
| R10 受入試験 | 全停止点・実環境・FTAを含む。 | 模擬Kubo、ローカルチェーンのライフサイクル・権限・障害試験を更新。 | 46件と単体5件成功。型チェック、対象Lint、ビルド成功。 | 部分適合。実環境、多ノード、全停止点、実ブラウザ終了・複製、評価指標の集計は未実施。 |

### FR・IC・ACの対応

原設計のFR-01〜20とIC-01〜07の項目別記録は[従来監査](./middleware-audit.md#要求別の判定改修後)を参照。添付仕様書FR01〜25に対する今回の確認結果を以下に記す。

| ID | 実装・受入条件の確認結果 |
| --- | --- |
| FR01 | 要求IDで識別し、同一IDでの再登録を拒否する。入力全体の明示的ハッシュは未実装。 |
| FR02 | NFT状態・要求段階・ブラウザ実行記録を照合。世代と確定後修復状態を追加。 |
| FR03 | 所有者・版・削除・実行権で書込み前に判定。競合試験済み。 |
| FR04 | ローカルFIFOの排他と共有実行権。競合試験済み。 |
| FR05 | 待機要求をブラウザに記録。同一実行の競合試験済み。 |
| FR06 | 先行結果と期待版を再検証。依存削除3分岐を試験。 |
| FR07 | 両CIDの保持と取得確認後にCreate。模擬環境で試験済み。 |
| FR08 | 保持・取得と期待版を照合し版を1増やす。模擬環境で試験済み。 |
| FR09 | burn後にアプリ用保持ルートの解除可否を確認。解除保留を試験。 |
| FR10 | [list](../frontend/src/components/token/managedNfts.ts#L294) がBesuとゲートウェイを利用。改訂3の実画面は未検証。 |
| FR11 | 要求の段階・CID・取引ハッシュの記録。ノード別の継続的履歴は未対応。 |
| FR12 | 確定・保留を区別。HTTPステータス単独でのpin結果確定を廃止。 |
| FR13 | 照会等の有限再試行と署名済み取引の照合を維持。 |
| FR14 | 終了確認と参照検証後に補償。部分保存・応答不明は保留を含む。 |
| FR15 | 版・CID・保持・読取り、解除後のCIDとpinを照合。 |
| FR16 | 取引・主要なIPFS操作の前に記録。確定後のpin修復に記録を追加。 |
| FR17 | 同一ウォレットのチェーン要求と別実行記録の送信箱を探索。全記録の探索・引継ぎは未対応。 |
| FR18 | 要求ID・期間内の実行権・段階で重複を拒否。遅延要求試験済み。 |
| FR19 | 確認可能な段階で再開。送信結果を証明できない場合は保留。 |
| FR20 | 結果不明時のCID予約とNFT実行権保持。模擬Kuboで試験済み。 |
| FR21 | NFT単位の共有実行権を追加。同一NFTと別NFTを分けて試験。 |
| FR22 | 要求に固定された単調増加の世代を検証。同一要求の実行主体交代は未対応。 |
| FR23 | 単一Kubo。複数ノード未対応。 |
| FR24 | 共有実行権による異なる要求の競合拒否。複数主体が同一要求を回復するための排他は未完。 |
| FR25 | 署名済み取引の保存失敗で送信ゼロを試験。他の停止点での全記録失敗は未検証。 |

添付§4の条件1〜10に対応する検証は、順に FR07/08/23、FR09/14、FR14、FR08、FR03/09、FR04/21、FR22、FR18、FR20、FR14/20。添付の受入条件は上のR01〜R10表の試験結果と残存課題を参照。全件合格の判定は行っていない。

### コマンドと変更範囲

- `contracts` で `./node_modules/.bin/hardhat compile`、`./node_modules/.bin/hardhat test mocha test/ManagedLifecycle.ts test/ManagedMiddleware.ts test/Middleware.ts test/SsdlabToken.ts`。修正後46件成功。
- `frontend` で `node --test test/managed-audit.test.mjs`（5件）、`./node_modules/.bin/tsc -p tsconfig.app.json --noEmit`、`./node_modules/.bin/eslint src/components/token/managedNfts.ts src/components/token/managedProtocol.ts`、`./node_modules/.bin/vite build` が成功。
- 変更は管理版Solidity、生成ABI、管理NFTの受付・プロトコル、ライフサイクル・コントラクト試験と文書。Caliper、直接版コントラクト、配備設定、外部サービスは変更していない。

## 改訂4の追加実装（2026-12-03）

複数IPFSノードは依頼で評価対象外とされた。以下は前回の未対応・部分適合に対する再判定。

| 項目 | 変更・根拠 | 検証と残存課題 |
| --- | --- | --- |
| R02・FR05/06 | [受付](../frontend/src/components/token/managedNfts.ts#L465)で作成中のNFTへの依存を付ける。管理画面から作成後の更新・削除を指定できる。 | 通常の削除入口を使った待機と、既存の作成→更新・削除の回帰に成功。実画面は未検証。 |
| FR10 | [一覧取得](../frontend/src/components/token/managedNfts.ts#L298)で取得不能フラグを返し、管理画面が告知する。 | ゲートウェイ失敗時に確定済みID・版が残ることを試験。 |
| R03/R04・FR22/24 | [管理コントラクト](../contracts/contracts/managedMiddleware.sol)の保存・解除・修復開始の取引に固有の試行IDを含め、同じ署名取引の成功を別の試行の権限として利用できないようにした。修復確認も同じ試行IDに限定。復旧側は以前の開始取引を観測しただけではIPFS書込みを発行しない。 | 古い修復試行の確認を拒否。Kuboに送信済みの操作を取り消せず、応答記録もない場合の回復主体移譲と強制解放は未対応。別ブラウザを使った実機試験は未実施。 |
| R04/R05・FR17/19/20 | [記録の探索](../middleware/managedJournal.ts)を追加し、同一ウォレットの過去スコープの待機・補償・解除・修復記録を参照する。応答確認が残るUnpinや修復は再送せず、Besuの残りの確認を安全に進める。 | 別の実行スコープから確認を完了し、同じUnpin・修復が再発行されないことを試験。旧スコープにある未送信の待機要求を横取りして実行する機能は未対応。 |
| FR01/11・R05/R07 | [要求入力の検証](../frontend/src/components/token/managedNfts.ts#L337)で、操作・対象・入力・画像データをハッシュ化して受付と実行で照合する。[ジャーナル](../middleware/managedJournal.ts)に履歴と探索の責務を分離した。 | 確定ハッシュと保存段階の要求別履歴を試験。入力ハッシュはブラウザの受付記録に保存する。全障害の観測項目や外部アダプタの完全分離までは未対応。 |
| R06/R10 | 既存回帰に追加試験を含めて実行。 | FTAの原資料は未確認。実Besu・実Kubo、実画面・強制終了、全停止点での永続化失敗の評価は未実施。 |

試験コマンドは改訂3と同じ。変更対象のLintに `src/pages/ManagedNfts.tsx` を追加。改訂4の配備および移行は未実施。

改訂4の最終結果はローカル回帰50件、単体5件成功。型チェック、変更対象のLint、本番ビルドは成功。
