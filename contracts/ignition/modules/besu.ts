import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("BesuModule", (m) => {
  const agentAddress = m.getAccount(0);
  const ssdlabToken = m.contract("SsdlabToken", [agentAddress]);
  const credential = m.contract("MemberSbtDemo", ["DemoSBT", "DSBT", true, agentAddress]);
  return { ssdlabToken, credential };
});
