import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const middlewareModule = buildModule("MiddlewareModule", (m) => {
  const name = m.getParameter("name", "Database NFT");
  const symbol = m.getParameter("symbol", "DNFT");
  const middleware = m.contract("Middleware", [name, symbol]);
  return { middleware };
});

export const managedMiddlewareModule = buildModule("ManagedMiddlewareModule", (m) => {
  const name = m.getParameter("name", "Database NFT");
  const symbol = m.getParameter("symbol", "DNFT");
  // Peer ID hash for the configured Kubo RPC at 10.203.92.63:5001.
  const ipfsScope = m.getParameter(
    "ipfsScope",
    "0x5144f898af5494d7736ff1574f7f76a9f6aaf0d6f422107c1ffa0e083c01dfe6",
  );
  const managedMiddleware = m.contract("ManagedMiddleware", [name, symbol, ipfsScope]);
  return { managedMiddleware };
});

export default buildModule("MiddlewaresModule", (m) => {
  const { middleware } = m.useModule(middlewareModule);
  const { managedMiddleware } = m.useModule(managedMiddlewareModule);
  return { middleware, managedMiddleware };
});
