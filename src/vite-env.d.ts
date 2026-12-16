/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TRPC_URL?: string;
  /** WalletConnect Cloud project id. Optional: without it only browser wallets are offered. */
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
