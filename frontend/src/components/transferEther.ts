import { ethers, Wallet, HDNodeWallet, JsonRpcProvider, parseEther } from 'ethers';

/**
 * FaucetまたはローカルのHardhatノードからEtherを送金する関数
 * @param toWallet 送金先のウォレット
 */
const transferEther = async (toWallet: Wallet | HDNodeWallet, endpointURL: string, rpcUrl: string): Promise<boolean> => {
  // 送金先アドレスの検証
  if (!ethers.isAddress(toWallet.address)) {
    console.error('Invalid recipient address:', toWallet.address);
    return false;
  }

  if (endpointURL) {
    try {
      const response = await fetch(`${endpointURL}/faucet?address=${toWallet.address}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        }
      });
      if (!response.ok) {
        console.error('Faucet request failed with status:', response.status);
        return false;
      }
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  const provider = toWallet.provider;
  const host = new URL(rpcUrl).hostname;
  if (!(provider instanceof JsonRpcProvider) || !['localhost', '127.0.0.1', '[::1]'].includes(host)) {
    return false;
  }

  try {
    const { chainId } = await provider.getNetwork();
    const value = parseEther('0.1');
    const balance = await provider.getBalance(toWallet.address);
    if (chainId !== 31337n || balance + value > parseEther('0.2')) {
      return false;
    }

    const sender = await provider.getSigner(0);
    const transaction = await sender.sendTransaction({ to: toWallet.address, value });
    await transaction.wait();
    return true;
  } catch (error) {
    console.error('Error sending transaction:', error);
    return false;
  }
}
export default transferEther;

