import type { MixSymbol } from "./profile";

export const CHAIN = "solana:mainnet" as const;

/** The Aliquot API: the dev server proxies /api/aliquot to the local backend. */
export const API_URL = (import.meta.env.VITE_API_URL?.trim() || "/api/aliquot").replace(/\/$/, "");
/** Browser reads go through the API relay by default: public RPCs refuse browser origins, and provider keys stay server-side. */
export const RPC_URL = import.meta.env.VITE_SOLANA_RPC_URL?.trim() || `${API_URL}/rpc`;

export const WSOL = "So11111111111111111111111111111111111111112";
export const TOKENS: Record<MixSymbol, { symbol: MixSymbol; mint: string; decimals: number; name: string }> = {
  SOL: { symbol: "SOL", mint: WSOL, decimals: 9, name: "Solana · arrives as native SOL" },
  USDC: { symbol: "USDC", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, name: "USD Coin" },
  USDT: { symbol: "USDT", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6, name: "Tether USD" },
};
export const SYMBOLS = Object.keys(TOKENS) as MixSymbol[];
export const symbolOf = (mint: string): MixSymbol | null => SYMBOLS.find((s) => TOKENS[s].mint === mint) ?? null;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isSolAddress = (s: string) => BASE58.test(s);
export const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
export const isHandle = (s: string) => HANDLE.test(s) && !s.includes("--");
export const short = (s: string) => (s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s);

export function toBaseUnits(ui: string, decimals: number): bigint | null {
  const v = ui.trim();
  if (!/^\d{0,20}(\.\d*)?$/.test(v) || v === "" || v === ".") return null;
  const [whole = "0", frac = ""] = v.split(".");
  if (frac.length > decimals) return null;
  const n = BigInt((whole || "0") + frac.padEnd(decimals, "0"));
  return n > 0n ? n : null;
}

export function fromBaseUnits(v: bigint | string, decimals: number, maxFrac = decimals): string {
  const n = typeof v === "string" ? BigInt(v) : v;
  const s = n.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals, s.length - decimals + maxFrac).replace(/0+$/, "");
  return `${Number(whole).toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

export const usd = (micro: string | null | undefined) =>
  micro == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(micro) / 1e6);

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}`;
export const solscanAccount = (a: string) => `https://solscan.io/account/${a}`;

/** Pay link for a handle or wallet: opens the pay screen. */
export const payLink = (to: string) => `${location.origin}/${isSolAddress(to) ? `w/${to}` : to}`;

/**
 * Solana Pay transaction request: any Solana Pay wallet can scan it and pay without visiting the site. The backend
 * must be reachable over HTTPS from the phone for this to work.
 */
export function solanaPayUrl(to: string, mint: string, amount: string): string | null {
  const api = API_URL.startsWith("http") ? API_URL : null;
  if (!api || !api.startsWith("https://")) return null;
  const link = `${api}/pay/${encodeURIComponent(to)}?mint=${mint}&amount=${encodeURIComponent(amount)}`;
  return `solana:${encodeURIComponent(link)}`;
}

export const isMobile = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent);

/** Wallets that can open this page in their in-app browser on a phone, where they connect automatically. */
export const MOBILE_WALLETS = [
  { name: "Phantom", open: (url: string) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(location.origin)}` },
  { name: "Solflare", open: (url: string) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(location.origin)}` },
  { name: "Backpack", open: (url: string) => `https://backpack.app/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(location.origin)}` },
];
export const INSTALL_WALLETS = [
  { name: "Phantom", url: "https://phantom.com/download" },
  { name: "Solflare", url: "https://solflare.com/download" },
  { name: "Backpack", url: "https://backpack.app/downloads" },
];
