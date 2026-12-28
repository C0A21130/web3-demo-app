import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { configVariable, defineConfig } from "hardhat/config";

const localConfigPath = new URL("./.env.local", import.meta.url);
const localConfig = existsSync(localConfigPath) ? parseEnv(readFileSync(localConfigPath, "utf8")) : {};
const besuPrivateKey = process.env.BESU_PRIVATE_KEY?.trim() || localConfig.BESU_PRIVATE_KEY?.trim();
const besuRpcUrl = process.env.BESU_RPC_URL?.trim() || localConfig.BESU_RPC_URL?.trim();

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
        settings: {
          evmVersion: "paris",
          optimizer: { enabled: true, runs: 200 },
        },
      },
      // Ignition uses production; its settings must be explicit in Hardhat 3.
      production: {
        version: "0.8.28",
        settings: {
          evmVersion: "paris",
          optimizer: { enabled: true, runs: 200 },
        },
      },
    },
  },
  networks: {
    besu: {
      type: "http",
      chainType: "l1",
      chainId: 2018,
      url: besuRpcUrl || configVariable("BESU_RPC_URL"),
      accounts: besuPrivateKey ? [besuPrivateKey] : [],
    },
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    hardhatOp: {
      type: "edr-simulated",
      chainType: "op",
    }
  }
});
