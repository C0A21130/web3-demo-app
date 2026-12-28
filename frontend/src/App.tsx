import { useState, createContext, Dispatch, SetStateAction } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Wallet, HDNodeWallet } from 'ethers';
import { AppShell, MantineProvider } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import Header from './components/Header';
import Navbar from './components/Navbar';
import Home from './pages/Home';
import Gift from './pages/Gift';
import ManagedNfts from './pages/ManagedNfts';
import NotFound from './pages/NotFound';
import Score from './pages/Score';
import User from './pages/User';
import './index.css';
import '@mantine/core/styles.css';

export const rpcUrlIndexContext = createContext<[number, Dispatch<SetStateAction<number>>]>([0, () => { }]);
export const walletContext = createContext<[Wallet | HDNodeWallet | undefined, Dispatch<SetStateAction<Wallet | HDNodeWallet | undefined>>]>([undefined, () => { }]);
export const rpcUrls = (import.meta.env.VITE_RPC_URLS || "http://localhost:8545")
  .split(",")
  .map((url: string) => url.trim())
  .filter(Boolean);
export const scoringEndpointUrl: string = import.meta.env.VITE_SCORING_ENDPOINT_URL || "";
export const ipfsApiUrl: string = import.meta.env.VITE_IPFS_API_URL || "http://localhost";
export const contractAddress: string = import.meta.env.VITE_NFT_CONTRACT_ADDRESS || "";
export const credentialContractAddress: string = import.meta.env.VITE_CREDENTIAL_CONTRACT_ADDRESS || "";

function App() {
  const [mobileOpened, { toggle: toggleMobile }] = useDisclosure();
  const [desktopOpened, { toggle: toggleDesktop }] = useDisclosure(false);
  const [wallet, setWallet] = useState<Wallet | HDNodeWallet>();

  return (
    <BrowserRouter>
      <MantineProvider>
        <walletContext.Provider value={[wallet, setWallet]}>
          <rpcUrlIndexContext.Provider value={useState(0)}>
            <AppShell
              navbar={{
                width: 200,
                breakpoint: 'sm',
                collapsed: { mobile: !mobileOpened, desktop: !desktopOpened },
              }}
              padding="md"
            >
              <AppShell.Header>
                <Header mobileOpened={mobileOpened} desktopOpened={desktopOpened} toggleMobile={toggleMobile} toggleDesktop={toggleDesktop} />
              </AppShell.Header>
              <AppShell.Navbar className='mt-8'>
                <Navbar toggleMobile={toggleMobile} toggleDesktop={toggleDesktop} />
              </AppShell.Navbar>
              <AppShell.Main>
                <Routes>
                  <Route index path="/" element={<Home />} />
                  <Route path="/gift" element={<Gift />} />
                  <Route path="/managed-nfts" element={<ManagedNfts />} />
                  <Route path="/score" element={<Score />} />
                  <Route path="/user" element={<User />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </AppShell.Main>
            </AppShell>
          </rpcUrlIndexContext.Provider>
        </walletContext.Provider>
      </MantineProvider>
    </BrowserRouter>
  )
}

export default App;
