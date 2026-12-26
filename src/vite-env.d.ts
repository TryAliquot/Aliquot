/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Aliquot API base (no trailing slash, no /trpc). Defaults to /api/aliquot, which the dev server proxies. */
  readonly VITE_API_URL?: string;
  /** Solana RPC the browser uses for balances and its own pre-sign simulation. Defaults to the public mainnet RPC. */
  readonly VITE_SOLANA_RPC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
