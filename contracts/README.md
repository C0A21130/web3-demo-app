# contract

スマートコントラクトは `contracts/`ディレクトリの直下の `contracts/contracts` に配置する。
本アプリケーションは大まかに3つのスマートコントラクトから構成されている。

- [SsdlabToken.sol](./contracts/SsdlabToken.sol) は `ERC721` を継承したNFTである詳細は[token.md](/docs/token.md)を参照
- SBT(SoulBound Token)を用いた会員証([MemberSbtDemo.sol](./contracts/sbt/MemberSbtDemo.sol))に関しては[SBT.md](/docs/SBT.md) の仕様書を参照
- 信用スコア([Scoring.sol](./contracts/scoring/Scoring.sol))を活用したアクセス制御に関しては[score.md](/docs/scoring.md)の仕様書を参照

## セットアップ

使用する主なバージョンは以下のとおりである。

- Node.js：`24.13.0`（[.nvmrc](../.nvmrc)）
- Hardhat：`3.1.7`、Hardhat Ignition：`3.0.7`、ethers.js：`6.16.0`（[package-lock.json](./package-lock.json)）
- Solidity：`0.8.28`、EVMターゲット：`paris`（[hardhat.config.ts](./hardhat.config.ts)）

### Besu プライベートネットワークへの接続

`hardhat.config.ts` の `besu` は `BESU_RPC_URL` で指定したノードに接続する。
Besu のチェーン ID は `2018`（`0x7e2`）を指定する。
Hardhat は接続先のチェーン ID と設定が一致することを検証する。
フロントエンドは RPC からチェーン ID を自動取得するため、固定値の変更は不要。
`docs/blockchain/` の genesis・起動手順は Quorum 用（`1337`）であり、Besu には使用しない。
コンパイル対象は `paris` に固定し、Shanghai 未対応ノードで使用できない
`PUSH0` 命令（`Invalid opcode: 0x5f`）の生成を避ける。

```bash
cd contracts
npm ci
export BESU_RPC_URL=http://besu.example.invalid:8545

# デプロイ用アカウントの秘密鍵を入力する（0x付き。画面・履歴に残さない）
read -rsp 'Besu private key: ' BESU_PRIVATE_KEY; echo
export BESU_PRIVATE_KEY

npx hardhat ignition deploy ignition/modules/besu.ts --network besu
unset BESU_PRIVATE_KEY
```

`besu.ts` はデプロイするアカウントを両コントラクトの管理者に設定する。
デプロイ用アカウントには、ノードのガス設定に応じた残高と、
アカウント許可リストが有効な場合は送信権限が必要となる。
`BESU_RPC_URL` は実際のRPC URLに置き換える。環境変数の代わりに
`contracts/.env.local` に `BESU_RPC_URL` と `BESU_PRIVATE_KEY` を設定できる。
同じ項目を両方に設定した場合は、シェルの環境変数が優先される。

例) `contracts/.env.local`

```dotenv
BESU_RPC_URL=http://besu.example.invalid:8545
BESU_PRIVATE_KEY=
```

`BESU_PRIVATE_KEY` にはデプロイ用アカウントの秘密鍵を `0x` 付きで設定する。
同じシェルで続けてデプロイする場合は、各コマンドの実行時点で環境変数または `.env.local` に設定されていることを確認する。

接続確認は、ノードに到達できる環境から以下を実行する。
`.env.local` を使っている場合は `curl` のURLに同ファイルの `BESU_RPC_URL` を指定する。

```bash
curl -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
  "$BESU_RPC_URL"
```

接続できない場合は RPC のポート、ネットワーク/VPN、Besu の HTTP RPC 公開設定を確認する。
フロントエンドのRPC URLとデプロイ済みアドレスは [セットアップ](../README.md#セットアップ) に従って設定する。

### テストの実行

[Hardhat Test](https://hardhat.org/tutorial/testing-contracts) を活用することでスマートコントラクトの動作検証が可能である。
必ず作成したスマートコントラクトはテストで動作確認してから、フロントエンドと連携することを推奨する。

ディレクトリを変更する
```bash
cd contracts
```

全てのテストを実行する
```bash
npx hardhat test
```

個別にテストを実行する
```bash
npx hardhat test test/<対象ファイル>.ts
```

オプションでガス代を表示する場合は `--gas-stats` を利用する

```bash
npx hardhat test --gas-stats
```

#### テストコードの作成

テストコードは `contracts/test` にTypeScriptのファイルとして作成する。
MochaとChaiを活用してテストコードを作成する。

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
- to.equal：値の等価判定をする
    ```ts
    expect("ABC").to.equal("ABC")
    expect(1 + 1).to.equal(2)
    ```
- connect：ウォレット(Wallet)やプロバイダー(Provider)、署名者(Signer)をネットワークに接続するためのメソッド。コントラクトを実行するユーザーを変更することができる。
    ```ts
    contract.connect(<Wallet | Provider | Signer>).method();
    ```
    例)
    ```ts
    contract.connect(account1).safeMint(account1.address);
    ```

参考のURL
- [TypeScriptを使用してMochaとChaiでテストを書き、nycを用いてカバレッジを取得してみた](https://dev.classmethod.jp/articles/mocha_chai_nyc_with_ts/#toc-1)
- [hardhat-ethers](https://hardhat.org/docs/plugins/hardhat-ethers)

- SsdlabToken.ts: NFTのミントと正常に発行できているかを確認する
- TransferEther.ts: トークンを特定のアドレスに送金するテストコードである
- TransferNFT.ts: NFTが正常に交換できているかを確認するテストコードである

### ブロックチェーンの起動

[Hardhat Node](https://hardhat.org/hardhat-network/docs/overview)では、仮想のブロックチェーン環境を構築することが可能である。
Hardhatでは仮想ブロックチェーン環境と20のアカウントが作成される。
以下に仮想ブロックチェーン環境の起動方法を説明する。

ディレクトリを変更する
```bash
cd contracts
```

ブロックチェーンを起動する
```bash
npx hardhat node
```

### スマートコントラクトのデプロイ

コントラクトをブロックチェーンにデプロイするには、[Hardhat Ignition](https://hardhat.org/ignition/docs/getting-started#overview)を使用する。


1. ディレクトリを移動する
    ```bash
    cd contracts
    ```

2. スマートコントラクトをコンパイルする。
    ```bash
    npx hardhat compile
    ```

3. `ignition/modules/`ディレクトリ内にスマートコントラクトデプロイ用のignitionファイルを作成する。
    例)
    ```ts
    // This setup uses Hardhat Ignition to manage smart contract deployments.
    // Learn more about it at https://hardhat.org/ignition

    import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

    const <IGNITION MODULE NAME> = buildModule("<IGNITION MODULE NAME>", (m) => {

        const <CONTRACT NAME> = m.contract("<CONTRACT NAME>", []);

        return { <CONTRACT NAME> };
    });

    export default <IGNITION MODULE NAME>;
    ```

4. 別のターミナルを開いて、スマートコントラクトをデプロイする
    ```bash
    npx hardhat ignition deploy ignition/modules/<CONTRACT_NAME>.ts --network <NETWORK_NAME>
    ```
    例) 
    ```bash
    npx hardhat ignition deploy ignition/modules/localhost.ts --network localhost
    ```

    デプロイに成功すると下記のようなログが出力されるため、コントラクトアドレスをメモする。
    ```
    Hardhat Ignition
    Deploying [ <IGNITION MODULE NAME> ]
    Batch #1
    Executed <IGNITION MODULE NAME>#<CONTRACT NAME>
    [ <IGNITION MODULE NAME> ] successfully deployed
    Deployed Addresses
    <IGNITION MODULE NAME>#<CONTRACT NAME> - <CONTRACT ADDRESS>
    ```

    `localhostModule#SsdlabToken` と `localhostModule#MemberSbtDemo` のアドレスを、それぞれフロントエンドの `VITE_NFT_CONTRACT_ADDRESS` と `VITE_CREDENTIAL_CONTRACT_ADDRESS` に設定する。

## 練習問題

### スマートコントラクトの開発とデプロイ

OpenZeppelinの[Contract Wizard](https://wizard.openzeppelin.com/)を基にスマートコントラクトを開発する。
Contract WizardではERC20、ERC721、ERC1155などのスマートコントラクトの機能をUI上で組み合わせて実装することが可能である。

![Contract Wizard](../docs/images/wizard.png)

- 課題1: Contract Wizardを利用してERC721のソースコードを作成する。
  - 問題1: Contract WizardのUIを操作してERC721のソースコードを作成する。
  必ずNFTの発行(Mint)の関数が存在するようにする。

- 課題2: 作成したERC721をコンパイルする
  - 問題1: Contract Wizardを利用して作成したソースコードを `cotracts/contracts` ディレクトリにコピーし、Hardhatを利用してコンパイルする。
  - 問題2: コンパイルすると `contracts/artifacts` 内にバイナリファイルやABIファイルが作成される。
  コンパイルが成功したことを確認する。

### テストの実行

- 課題1: NFTの発行
自身で作成したスマートコントラクトを使用して、以下の条件を満たすテストコードを作成する。
テストコードは `contracts/test`にTypeScriptのファイルで新規作成する。
作成するファイル名はスマートコントラクトと同名であることを推奨する。
  - 問題1: NFT1の発行
  オーナー（owner）がNFTを発行する。
  - 問題 2: NFTの送信
  オーナーが発行したNFTを Aさん に送信する。
  Aさん が受け取ったNFTの所有者であることを確認する。
  - 問題 3: NFTの再送信
  Aさん が受け取ったNFTを Bさん に送信する。
  Bさん が受け取ったNFTの所有者であることを確認する。

- 課題2: Aさんが発行したNFTをBさんに送信する。
  - 問題1: NFTの発行
  オーナー（owner）がAさんのアドレスにNFTを発行する。
  - 問題 2: NFTの送信
  AさんのNFTを Bさん に送信する。
  Bさん が受け取ったNFTの所有者であることを確認する。

テストコードの書き方の例)
```ts
import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

// スマートコントラクトのデプロイ
async function deployFixture() {
  const [owner, account1, account2] = await ethers.getSigners();
  const contract = await ethers.deployContract("<自身で作成したコントラクト名>", ["<引数>"]);
  return { contract, owner, account1, account2 };
}

describe("課題1", function () {
  it("問題1", function () {
    // オーナー（owner）がNFTを発行するテスト
  })

  it("問題2", function () {
    // オーナーが発行したNFTを Aさん に送信するテスト
  })
})

describe("課題2", function () {
  it("問題1", function () {
    // オーナー（owner）がAさんのアドレスにNFTを発行するテスト
  })
})
```

## Reference
- ethres, [https://docs.ethers.org/v6/](https://docs.ethers.org/v6/)
- hardhat, [https://hardhat.org/](https://hardhat.org/)
- Hardhat - Gas statistics for your test runs、[https://hardhat.org/docs/guides/testing/gas-statistics](https://hardhat.org/docs/guides/testing/gas-statistics)

### DatabaseTransaction / Middleware の移植

`../web3-demo-app/contracts/contracts/databaseTransaction.sol.bak` を
`contracts/databaseTransaction.sol` としてコピーし、`middleware.sol` もコピーした。
Solidity の処理と ABI はコピー元を維持し、既存の Besu 用 `paris` 設定でコンパイルする。
コピー元の Hardhat 2 テストは、このプロジェクトの Hardhat 3 接続 API に変更した。

上記の Besu 接続用環境変数を設定して、必要なコントラクトを個別にデプロイする。

```bash
npx hardhat ignition deploy ignition/modules/databaseTransaction.ts --network besu
```

### Middleware と ManagedMiddleware のデプロイ

`contracts` ディレクトリからIgnitionを実行する。直接操作版の
`Middleware` は削除確定後にUnpin要求イベントを発行する。
補償とUnpinの照合を行う `ManagedMiddleware` には、接続するKuboの
ピアIDを `ethers.id(ID)` でハッシュした `ipfsScope` を使う。
`KUBO_RPC_URL` を使用するKuboのRPC URLに設定し、Ignition用のパラメータを作成する。

```bash
KUBO_RPC_URL=http://localhost:5001
curl --fail --silent --show-error -X POST "${KUBO_RPC_URL}/api/v0/id" |
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { id } from "ethers";
    const { ID } = JSON.parse(readFileSync(0, "utf8"));
    console.log(JSON.stringify({ ManagedMiddlewareModule: { ipfsScope: id(ID) } }, null, 2));
  ' > ignition/parameters.local.json
```

```bash
# 両方をまとめてデプロイ
npx hardhat ignition deploy ignition/modules/middleware.ts --network besu --parameters ignition/parameters.local.json

# 管理版だけをデプロイ
npx hardhat ignition deploy ignition/modules/managedMiddleware.ts --network besu --parameters ignition/parameters.local.json
```

Ignitionの出力で、直接操作版は `MiddlewareModule#Middleware`、
補償付きの管理版は `ManagedMiddlewareModule#ManagedMiddleware` と表示される。
補償を使うフロントエンドには後者のアドレスを設定する。

```bash
npx hardhat test test/DatabaseTransaction.ts test/databaseTransaction.test.ts
```
