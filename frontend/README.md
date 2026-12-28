# Frontend 

フロントエンドではスマートコントラクトのにおけるスマートコントラクトの呼び出しやユーザーインターフェースを提供する

**ディレクトリ構成**

```bash
frontend
├── README.md                    # フロントエンド全体の説明書
├── abi                          # スマートコントラクトのABIファイルを配置
│   ├── MemberSbtDemo.json       # SBTのABIファイル
│   └── SsdlabToken.json         # NFTのABIファイル
├── dist                         # ビルド後に生成される静的ファイル
├── eslint.config.js             # ESLintの設定ファイル
├── index.html                   # アプリケーションのエントリHTML
├── jest.config.js               # Jestの設定
├── package-lock.json
├── package.json
├── public
├── src                          # アプリケーション本体のソースコード
│   ├── App.css                  # ルートコンポーネント用のスタイル
│   ├── App.tsx                  # ルートReactコンポーネント
│   ├── assets                   # 画像などの静的アセット
│   ├── components               # 再利用可能なコンポーネント群
│   │   ├── credential           # SBTのコンポーネント
│   │   ├── scoring              # 信用スコア用コンポーネント
│   │   ├── token                # NFT用コンポーネント
│   │   ├── getWallet.ts         # ウォレット取得・初期化用
│   │   ├── Header.tsx           # 画面上部のヘッダーコンポーネント
│   │   ├── Navbar.tsx           # 画面上部のナビゲーションバー
│   │   └── transfer.ts          # ETH/NFT送金処理ラッパー
│   ├── index.css                # 全体スタイル（グローバルCSS）
│   ├── main.tsx                 # Reactアプリのエントリポイント
│   ├── pages                    # 画面単位のページコンポーネント
│   └── vite-env.d.ts            # 共通の型定義
├── test                         # フロントエンドのテストコード
│   ├── credential.test.ts       # SBT関連のテスト
│   ├── ipfs.test.ts             # IPFS連携とNFTミントのテスト
│   ├── localStorage.ts          # ローカルストレージ用ユーティリティ／テスト補助
│   ├── scoring.test.ts          # 信用スコア機能のテスト
│   ├── token.test.ts            # NFTトークン機能のテスト
│   ├── transferEther.test.ts    # ETH送金機能のテスト
│   └── wallet.test.ts           # ウォレット関連機能のテスト
├── tsconfig.app.json            # アプリ用TypeScript設定
├── tsconfig.json                # 共通のTypeScript設定
├── tsconfig.node.json           # Node環境向けTypeScript設定
├── tsconfig.tsbuildinfo         # TypeScriptビルドキャッシュ
└── vite.config.mts              # Viteのビルド設定
```

## ユーザーインターフェース

- ホーム([Home.tsx](/frontend/src/pages/Home.tsx))：
    ホーム画面では、発行されたNFT(Non-Fungible Token)一覧を確認することができる。
    発行されたNFTのトークン名やオーナー、感謝を受け取ったユーザーの確認が可能である。
    ![Home UI](/docs/images/home.png)

2. ギフト([Gift.tsx](/frontend/src/pages/Gift.tsx))：
    プレゼント画面では、NFTを利用した感謝の送信を行う。
    トークン名と送信先のアドレス(もしくはユーザー名)を指定して送信する。
    まずトークンを発行し、発行されたトークンを転送することで感謝の送信を行う。
    ![Present UI](/docs/images/present.png)

3. ユーザー([User.tsx](/frontend/src/pages/User.tsx))：
    ユーザー画面では、ウォレットの作成やETHの受け取りや会員証の発行をする。
    ![User UI](/docs/images/user.png)

4. Score([Score.tsx](/frontend/src/pages/Score.tsx)) :
    信用スコア算出のためにMetamaskのウォレットに接続し、NFTのTransfer logを取得する。
    取得後のログを[Trust Scoring System](https://github.com/C0A21130/trust-score/)に送信しグラフデータベースに取引ネットワークとして構造化し記録する。

## 利用方法

使用する主なバージョンは以下のとおりである。

- Node.js：`24.13.0`（[.nvmrc](../.nvmrc)）
- React：`19.2.4`、Vite：`7.3.1`、TypeScript：`5.9.3`
- ethers.js：`6.16.0`、kubo-rpc-client：`6.1.0`、Jest：`30.2.0`

npmの依存関係は [package-lock.json](./package-lock.json) に記録している。

### フロントエンドサーバの起動方法

新しいターミナルを開き、開発用のフロントエンドサーバーを起動する。
コードが変更される度に変更が反映される。
起動前に [セットアップ](../README.md#セットアップ) に従い、`frontend/.env.local` に接続先とコントラクトアドレスを設定する。

```bash
cd frontend
npm ci
npm run dev
```

`frontend/.env.local` を変更した場合は開発用サーバーを再起動する。
ウォレット画面の「ETHを受け取る」は、ローカルのHardhatではノードの開発用アカウントを使用する。
`VITE_SCORING_ENDPOINT_URL` を設定した場合は、指定したサービスのFaucetを使用する。

### テスト作成・実行

テストコードは `frontend/test` 内に `.test.ts`の拡張子で作成する。
Jestを活用してテストコードを作成する。

書き方
- it：一つのテストを記述する
    ```ts
    it("テスト名", function() {
      // テストを記述
    })
    ```
- describe：テストを複数記述する
    ```ts
    describe("テスト名", function() {
      it("テスト1", function() {
        // テストを記述
      })

      it("テスト2", function() {
        // テストを記述
      })
    })
    ```
- toBe：オブジェクトの等価判定をする
    ```ts
    expect("ABC").toBe("ABC") // True
    expect("ABC").toBe("ABD") // False
    expect(1+1).toBe(2) // True
    ```

作成したテストコードは以下のコマンドで実行する。

```bash
npm run test
```

ファイル名を指定することで、実行するテストコードを指定することも可能である。

```bash
npm run test -- test/<ファイル名>.test.ts
```

### ビルドと本番環境へのデプロイ

開発が全て完了し、作成したコードを一つのコードにしたい場合は利用する。

```bash
cd frontend
npm run build
```

HTML・CSS・JSファイルが一つにまとめられて `frontend/dist/index.html` に出力される。
`VITE_` で始まる設定はビルド時に出力へ含まれる。接続先やコントラクトアドレスを変更した場合は再ビルドする。
秘密鍵やAPIキーなどの認証情報は `VITE_` の設定に含めない。
出力されたファイルを確認するには以下のコマンドを実行する。

```bash
npm run preview
```

またアプリのデプロイにはIPFSを活用する。
ビルド後の `index.html` ファイルを[ipfs-webui](https://github.com/ipfs/ipfs-webui)やコマンドを利用してアップロードしCIDを取得する。
Webブラウザを用いて[http://<IPFS_HOSTNAME>:8080/ipfs/<CID>](http://<IPFS_HOSTNAME>:8080/ipfs/<CID>)にアクセスする。
IPFS_HOSTNAMEとCIDは自身の環境に合わせて変更する

## 練習問題

以下の練習問題は[スマートコントラクトの連続問題](/contracts/README.md#練習問題)を解き、理解していることが前提である。

### スマートコントラクトのデプロイ

- 課題1: スマートコントラクトのデプロイ
    - 問題1: スマートコントラクトをデプロイするためのTypeScriptのソースコードを `contracts/ignition/modules/` 内に作成する。
    作成するコードは `contracts/ignition/modules/SsdlabToken.ts` のソースコードを参考にする。
    - 問題2: Hardhat Nodeによる仮想ブロックチェーンにスマートコントラクトをデプロイする。
    `contracts` ディレクトリ内READMEの[スマートコントラクトのデプロイ](../contracts/README.md#スマートコントラクトのデプロイ)を参考にする。
- 課題2: スマートコントラクトをコントラクトアドレスから呼び出す
    - 問題1: スマートコントラクトをコントラクトアドレスを用いてNFTを発行するTypeScriptのコードを `frontend/src/components` に作成する。
    作成する関数は、トークンの所有者(とトークンID)を引数とし、NFT発行のスマートコントラクトを呼び出す。
    作成したNFT発行のコードは `frontedn/test` 内にテストコードを作成して呼び出せることを確認する。
    - 問題2: スマートコントラクトをコントラクトアドレスを用いてNFTのオーナーアドレスを取得するTypeScriptのコードを `frontend/src/components` に作成する。
    作成する関数は、トークンIDを引数とし、オーナーアドレスを返り値とする。
    作成したコードは問題1と同様にテストを実施すること。

ヒント
- スマートコントラクトを呼び出す際にはethers.jsの[Contract](https://docs.ethers.org/v6/api/contract/)を利用する。
    ```ts
    const contract = new ethers.Contract(contractAddress, abi, signer);
    ```
    - contractAddress：呼び出すスマートコントラクトを指定するためのアドレス
    - abi：Solidityのスマートコントラクトをクライアントから呼び出すための情報
    - signer：コントラクトを実行するためのアカウント
- ABIとはSolidityのスマートコントラクトをクライアントから呼び出すための情報である。
    スマートコントラクトをコンパイルした際に、関数の引数や返り値が定義されたJSON形式のファイルが出力される。
    `contracts/artifacts/contracts`に出力されたJSONファイルを`frontend/abi`ディレクトリにコピーし、TypeScriptでインポートして利用する。
    ```ts
    import <ABI FILE> from "./../../abi/<ABI FILE>.json";
    const abi = <ABI FILE>.abi;
    ```
- コントラクトを実行するアカウント(Signer)は[Hardhat Node](https://hardhat.org/hardhat-network/docs/overview)を起動した際に出力をされるログを参照する。
    RPC_URLやPRIVATE_KEYを自身の環境に合わせて適時書き換える。
    ```ts
    const provider = new JsonRpcProvider("<RPC_URL>"); // ブロックチェーンとの通信のためクラス
    const signer = new Wallet("<PRIVATE_KEY>", provider); // トランザクションの署名のためのクラス
    ```
- 作成したスマートコントラクトを呼び出すコードのテストコードの作成・確認は[Run Tests](#run-tests)を参考にする。
- ブロックチェーンに書き込みを伴うスマートコントラクトを呼び出す際には、マイニングの待機処理を入れることを推奨する。
    ```ts
    const tx = await contract.call(); // 書き込みを伴うスマートコントラクトを呼び出す
    await tx.await(); // マイニングが終了しブロックが確定するまで待機する
    ```

### フロントエンド

- 課題1: タブを追加してNFT管理画面(UI)を作成する
    - 問題1: `frontend/src/components/Navbar.tsx`の`menuItems`を編集してNFTの管理画面へ移行するための画面をメニューに追加する。
        加えて'frontend/src/App.tsx'のルーティング(Routes)設定を編集する。
        ```ts
        const menuItems = [
            { icon: <IconHome size={16} />, label: 'Home', url: "/" },
            { icon: <IconGift size={16} />, label: 'Present', url: "/present" },
            { icon: <IconUser size={16} />, label: 'User', url: "/user" },
        ];
        ```
    - 問題2: `frontend/src/pages/`にTSXファイルを新規作成し、NFTの管理画面を作成する。
        作成するNFT管理画面には、必ずNFTの発行画面とNFTの表示画面を作成する。
        この時点では、実際にスマートコントラクトを呼び出す必要はない。
        発行画面の例)
        ```tsx
        const [tokenId, setTokenId] = useState(0); // ReactのuseStateを活用する
        const [owner, setOwner] = useState("0x0"); // ReactのuseStateを活用する

        return(
            <div>
                <Group> // 発行
                    <Text size="lg" className="mt-3">発行画面</Text>
                    <TextInput label="トークン名" value={tokenName} />
                    <Button variant="filled" color="blue"></Button>
                </Group>
                <Group> // NFTの表示
                    <Text size="lg" className="mt-3">トークン一覧</Text>
                    <Card>
                        <Text size="lg" className="mt-3">トークンID{tokenId}</Text>
                        <Text size="sm">トークンのオーナー{owner}</Text>
                    </Card>
                </Group>
            </div>
        ) 
        ```
- 課題2: NFT管理画面からNFTの発行とNFTの一覧確認する
    - 問題1: NFT管理画面からNFT発行をする。
    [Example Smart Contract](#smart-contract)課題2で作成したNFT発行の関数をインポートし、ボタンを押した際に呼び出すことでNFTの発行を実行する。
    ヒント)
    ```tsx
    const handle = async () => {
        const id = 2;
        setToken(id); // 発行するNFTのToken IDを更新する
        const tx = await mint(id); // インポートしたNFT発行関数を呼び出す
    }

    // 中略

    <Button variant="filled" color="blue" onClick={() => handle()}></Button>
    ```
    - 問題2: NFT管理画面からNFTの情報(オーナーのアドレス)を取得する。
    問題1と同様に、[Example Smart Contract](#smart-contract)課題2で作成したオーナーアドレスの取得をする関数をインポートし、実行する。
    本来であれば過去のNFT一覧全てを取得する必要があるが、本課題では自身が発行したNFTの情報のみを表示が出来れば可とする。
    ヒント)
    ```tsx
    const handle = async () => {
        // 略
        const tmp = await fetch(id) // インポートしたNFT発行関数を呼び出す
        setOwner(tmp); // オーナーの情報を更新する
    }
    ```

## 関連サイト

- vite, https://ja.vite.dev/
- Hardhat, https://hardhat.org/
    - [Hardhat getting-started with hardhat ignition](https://hardhat.org/ignition/docs/getting-started)
- ethers, https://docs.ethers.org/v6/
    - [ethers.js Getting Started](https://docs.ethers.org/v6/getting-started/)
- react, https://ja.react.dev/
- mantine ui, https://ui.mantine.dev/

### 管理NFT

`/managed-nfts` を利用するには、ウォレットの接続先と同じネットワークに
`contracts/ignition/modules/middleware.ts` を使って [Middleware をデプロイ](../contracts/README.md#middleware-と-managedmiddleware-のデプロイ)し、
`frontend/.env.local` に発行されたアドレスを設定します。

```dotenv
VITE_MIDDLEWARE_ADDRESS=
VITE_MANAGED_IPFS_RPC_URL=http://localhost:5001
VITE_MANAGED_IPFS_GATEWAY=http://localhost:8080
```

ブラウザからKubo RPCとゲートウェイへアクセスできる環境で、フロントエンドを
HTTPSまたはlocalhostで開いてください。送信記録は同じブラウザのローカルストレージに
保存されます。削除後に表示されるUnpin保留のCIDは、共有参照の確認後に解除します。

CID参照管理を使うには、新しいABIに対応したMiddlewareをデプロイします。
更新・削除はNFTのバージョンをチェーン上で再検証します。Unpin保留欄には、
このコントラクトに登録されたメタデータ・画像CIDの現在参照数と履歴参照数が表示されます。
更新前のバージョンは保持対象として数えます。参照数がゼロでもUnpinは自動実行しません。

### Besuで予約する管理NFT

DApps内での待機・排他と、Besuに記録した状態を使う補償を検証する場合は
`contracts/ignition/modules/managedMiddleware.ts` で `ManagedMiddleware` をデプロイします。
`ManagedMiddlewareModule.ipfsScope` は、使用するKuboの `/api/v0/id` が返す `ID` を文字列として
`ethers.id(ID)` でハッシュした値です。[デプロイ手順](../contracts/README.md#middleware-と-managedmiddleware-のデプロイ)に従い、接続先のKuboから `ignition/parameters.local.json` を作成します。

```bash
npx hardhat ignition deploy ignition/modules/managedMiddleware.ts --network besu --parameters ignition/parameters.local.json
```

フロントエンドの `VITE_MIDDLEWARE_ADDRESS`、`VITE_MANAGED_IPFS_RPC_URL`、
`VITE_MANAGED_IPFS_GATEWAY` を設定します。アドレスにはデプロイ結果の `ManagedMiddlewareModule#ManagedMiddleware`、
RPC URLには `ipfsScope` の作成に使ったKuboの接続先を指定します。共用Kuboでも利用できます。
管理版は画像やメタデータのCIDを直接pinせず、このDApps専用のDAGルートを再帰pinします。
自動補償で解除するのはこのルートのみです。既存の直接pinや別コントラクト用のルートは保持します。
`VITE_MANAGED_IPFS_EXCLUSIVE` の設定は不要です。監視用データベースや共有ワーカーは使いません。
従来の `Middleware` アドレスは保留方式で使えます。

Kuboの解除応答が失われた場合は、古い解除要求がまだ実行中の可能性があるため、同じCIDの
再登録を止めたまま画面に表示します。ブラウザの実行記録を失ってもBesu上の有効な要求を
同じウォレットから参照できます。未保存の画像ファイル本体や、Kubo操作の応答を失った事実を
チェーンだけから完全に復元することはできないため、確認できない操作は保留します。
