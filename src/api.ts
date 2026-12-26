import { API_URL } from "./solana";
import type { MixLeg, SignedProfile } from "./profile";

/** tRPC over plain fetch: queries are GET with ?input=, mutations POST the input as JSON. */
export class ApiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function call<T>(path: string, input: unknown, mutation: boolean): Promise<T> {
  const url = `${API_URL}/trpc/${path}` + (mutation ? "" : `?input=${encodeURIComponent(JSON.stringify(input ?? null))}`);
  let res: Response;
  try {
    res = await fetch(url, {
      method: mutation ? "POST" : "GET",
      headers: mutation ? { "content-type": "application/json" } : undefined,
      body: mutation ? JSON.stringify(input) : undefined,
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("OFFLINE");
  }
  const body = (await res.json().catch(() => null)) as { result?: { data: T }; error?: { message?: string } } | null;
  if (body?.result) return body.result.data;
  throw new ApiError(body?.error?.message ?? `HTTP_${res.status}`);
}

export type Profile = SignedProfile & { message: string };
export type QuoteLeg = {
  token: MixLeg["token"];
  mint: string;
  bps: number;
  kind: "transfer" | "swap";
  amountIn: string;
  expectedOut: string;
  minOut: string;
  route: string[];
  priceImpactPct: number;
};
export type Quote = {
  quoteId: string;
  transaction: string; // base64 unsigned wire transaction
  expiresAt: number;
  lastValidBlockHeight: string;
  recipient: { wallet: string; handle: string | null };
  inputMint: string;
  amountIn: string;
  fee: string;
  valueUsd: string | null;
  legs: QuoteLeg[];
  networkFeeLamports: string;
  newAccounts: number;
  rentLamports: string;
  bytes: number;
};
export type Receipt = {
  signature: string;
  quoteId: string;
  payer: string;
  recipient: string;
  handle: string | null;
  inputMint: string;
  amountIn: string;
  fee: string;
  valueUsdMicro: string | null;
  legs: { token: MixLeg["token"]; minOut: string; delivered: string }[];
  verified: boolean;
  slot: number;
  blockTime: number;
  finalized: boolean;
};
export type RecipientInfo = { wallet: string; handle: string | null; profile: Profile | null; legs: MixLeg[]; isDefault: boolean };

export const api = {
  profileByWallet: (wallet: string) => call<Profile | null>("profile.get", { wallet }, false),
  profileByHandle: (handle: string) => call<Profile | null>("profile.get", { handle }, false),
  available: (handle: string, wallet?: string) => call<{ available: boolean; reason: string | null }>("profile.available", { handle, wallet }, false),
  draft: (input: { handle: string; wallet: string; legs: MixLeg[]; slippageBps: number }) =>
    call<{ fields: Omit<SignedProfile, "signature">; message: string }>("profile.draft", input, true),
  save: (p: SignedProfile) => call<Profile>("profile.save", p, true),
  recipient: (to: string) => call<RecipientInfo>("recipient", { to }, false),
  quote: (input: { to: string; payer: string; inputMint: string; amount: string }) => call<Quote>("quote", input, true),
  confirm: (quoteId: string, signature: string) =>
    call<{ status: "pending" | "confirmed"; receipt: Receipt | null }>("confirm", { quoteId, signature }, true),
  history: (wallet: string, role: "any" | "payer" | "recipient" = "any", cursor?: string) =>
    call<{ items: Receipt[]; nextCursor: string | null }>("receipts.history", { wallet, role, cursor, limit: 50 }, false),
  receipt: (signature: string) => call<Receipt | null>("receipts.bySignature", { signature }, false),
};

/** Words for every API code a person can hit. */
export function explain(code: string): string {
  const m: Record<string, string> = {
    OFFLINE: "Can’t reach Aliquot. Check your connection and retry.",
    HANDLE_NOT_FOUND: "No Aliquot profile uses that name.",
    HANDLE_TAKEN: "That name is taken. Try another.",
    HANDLE_INVALID: "Use 3–32 characters: a–z, 0–9 and hyphens.",
    BAD_SIGNATURE: "The signature didn’t match this wallet. Try again.",
    STALE_MESSAGE: "That request expired. Save again.",
    STALE_VERSION: "Your profile changed in another tab. Reload and save again.",
    SELF_PAYMENT: "That’s your own wallet. Pick someone else to pay.",
    ASSET_NOT_SUPPORTED: "This token can’t be used.",
    AMOUNT_TOO_SMALL: "That amount is too small to split.",
    NO_ROUTE: "No swap route right now. Try a different token or amount.",
    TX_TOO_LARGE: "This payment is too complex for one transaction. Try a simpler mix or token.",
    INSUFFICIENT_FUNDS: "Not enough balance for this amount plus the network fee.",
    PRICE_MOVED: "The price moved. Get a fresh quote.",
    SIMULATION_FAILED: "This payment wouldn’t go through right now. Try again.",
    QUOTE_NOT_FOUND: "This quote is gone. Get a fresh one.",
    TX_FAILED: "The transaction failed on-chain. Nothing was delivered; only the network fee was spent.",
    TX_MISMATCH: "That transaction doesn’t match this payment.",
    RATE_LIMITED: "Too many tries. Wait a minute.",
    NO_DATABASE: "Aliquot’s server isn’t ready. Try again soon.",
    UPSTREAM_UNAVAILABLE: "A service Aliquot relies on is busy. Try again.",
    BAD_INPUT: "Something in the form isn’t right.",
  };
  return m[code] ?? "Something went wrong. Try again.";
}
