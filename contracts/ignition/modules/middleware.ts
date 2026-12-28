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
  const ipfsScope = m.getParameter("ipfsScope");
  const managedMiddleware = m.contract("ManagedMiddleware", [name, symbol, ipfsScope]);
  return { managedMiddleware };
});

export default buildModule("MiddlewaresModule", (m) => {
  const { middleware } = m.useModule(middlewareModule);
  const { managedMiddleware } = m.useModule(managedMiddlewareModule);
  return { middleware, managedMiddleware };
});
