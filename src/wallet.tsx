import type { ReactNode } from "react";
import { Wallet } from "lucide-react";
import {
  ConnectButton,
  type DisclaimerComponent,
  RainbowKitProvider,
  getDefaultConfig,
  lightTheme,
} from "@rainbow-me/rainbowkit";
import "@rainbow-me/rainbowkit/styles.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { defineChain } from "viem";

/** Elysium, Kinetiq's chain for Hyperliquid. Same values as backend/src/chain/elysium.ts. */
export const elysium = defineChain({
  id: 99_901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: {
    default: {
      name: "Elysium explorer",
      url: "https://elysium.kinetiq.xyz/explorer",
    },
  },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID?.trim();

// With a WalletConnect project id: RainbowKit's default wallet list, including mobile wallets by QR code.
// Without one: browser wallets only. wagmi still discovers every installed wallet through EIP-6963.
export const wagmiConfig = projectId
  ? getDefaultConfig({
      appName: "Aliquot",
      projectId,
      chains: [elysium],
      transports: { [elysium.id]: http() },
    })
  : createConfig({
      chains: [elysium],
      connectors: [injected()],
      transports: { [elysium.id]: http() },
    });

const queryClient = new QueryClient();

const theme = lightTheme({
  accentColor: "#14110f",
  accentColorForeground: "#fafafa",
  borderRadius: "small",
  fontStack: "system",
});

// Shown in the connect modal: the workspace is an example and connecting moves nothing.
const Disclaimer: DisclaimerComponent = ({ Text }) => (
  <Text>
    Aliquot is pre-launch and not deployed. Balances, payments and receipts in
    this workspace are the studio example. Connecting does not request a
    signature or a transaction.
  </Text>
);

export function WalletProviders({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={theme}
          initialChain={elysium}
          appInfo={{ appName: "Aliquot", disclaimer: Disclaimer }}
        >
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

/** Header button. Opens RainbowKit's connect, network or account modal depending on state. */
export function WalletConnect() {
  return (
    <ConnectButton.Custom>
      {({
        account,
        chain,
        mounted,
        authenticationStatus,
        openAccountModal,
        openChainModal,
        openConnectModal,
        connectModalOpen,
      }) => {
        const ready = mounted && authenticationStatus !== "loading";
        const connected = ready && account && chain;
        const wrongNetwork = connected && chain.unsupported;
        return (
          <button
            className="connectWallet"
            onClick={
              !connected
                ? openConnectModal
                : wrongNetwork
                  ? openChainModal
                  : openAccountModal
            }
            disabled={!ready || connectModalOpen}
            aria-hidden={!ready}
            aria-label={
              connected && !wrongNetwork
                ? "Wallet details for " + account.address
                : undefined
            }
          >
            <Wallet size={15} />
            {!connected
              ? "Connect wallet"
              : wrongNetwork
                ? "Switch to Elysium"
                : account.displayName}
            {connected && !wrongNetwork && <i aria-label="Elysium" />}
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}
