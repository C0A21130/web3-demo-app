import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("DatabaseTransactionModule", (m) => {
  const name = m.getParameter("name", "Database NFT");
  const symbol = m.getParameter("symbol", "DNFT");
  const databaseTransaction = m.contract("DatabaseTransaction", [name, symbol]);
  return { databaseTransaction };
});
