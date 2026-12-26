import type { Address } from "@solana/kit";

/** Jupiter's JSON instruction shape. */
export type JupInstruction = {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
};
export type JupQuote = {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string; // the minimum output the swap program enforces
  slippageBps: number;
  priceImpactPct: string;
  routePlan: { swapInfo: { label?: string } }[];
  [k: string]: unknown;
};
export type JupSwap = {
  setupInstructions: JupInstruction[];
  swapInstruction: JupInstruction;
  cleanupInstruction: JupInstruction | null;
  otherInstructions: JupInstruction[];
  addressLookupTableAddresses: string[];
  addressesByLookupTableAddress?: Record<string, string[]> | null;
};

export type QuoteRequest = { inputMint: Address; outputMint: Address; amount: bigint; slippageBps: number; maxAccounts: number };
export type SwapRequest = {
  quote: JupQuote;
  user: Address;
  /** Exactly one of these: the recipient's token account, or the recipient wallet for native SOL. */
  destinationTokenAccount?: Address;
  nativeDestinationAccount?: Address;
  /** false when the caller wraps SOL itself (SOL input with several swap legs share one wrapped account). */
  wrapAndUnwrapSol: boolean;
};

/** Where swap legs come from. Jupiter over HTTP in production; a fake in tests. */
export interface SwapSource {
  quote(r: QuoteRequest): Promise<JupQuote | null>; // null: no route
  swap(r: SwapRequest): Promise<JupSwap>;
  usdPrice(mint: Address): Promise<number | null>;
}

export class UpstreamError extends Error {}

export function jupiterSource(baseUrl: string, apiKey?: string, fetchImpl: typeof fetch = fetch): SwapSource {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetchImpl(`${baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(8_000) });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: res.ok, status: res.status, body };
  };
  return {
    async quote(r) {
      const q = new URLSearchParams({
        inputMint: r.inputMint,
        outputMint: r.outputMint,
        amount: r.amount.toString(),
        slippageBps: String(r.slippageBps),
        maxAccounts: String(r.maxAccounts),
        swapMode: "ExactIn",
        instructionVersion: "V2", // V2 instructions can deliver to another wallet's account
      });
      const { ok, status, body } = await call(`/swap/v1/quote?${q}`);
      if (ok && body && typeof body.outAmount === "string") return body as unknown as JupQuote;
      const code = String(body?.errorCode ?? "");
      if (status === 400 || code.includes("ROUTE") || code.includes("NO_ROUTES")) return null;
      throw new UpstreamError(`jupiter quote ${status} ${code}`);
    },
    async swap(r) {
      const { ok, status, body } = await call("/swap/v1/swap-instructions", {
        method: "POST",
        body: JSON.stringify({
          quoteResponse: r.quote,
          userPublicKey: r.user,
          wrapAndUnwrapSol: r.wrapAndUnwrapSol,
          dynamicComputeUnitLimit: false, // the API simulates the whole transaction and sets one limit
          ...(r.destinationTokenAccount ? { destinationTokenAccount: r.destinationTokenAccount } : {}),
          ...(r.nativeDestinationAccount ? { nativeDestinationAccount: r.nativeDestinationAccount } : {}),
        }),
      });
      if (!ok || !body || !body.swapInstruction) throw new UpstreamError(`jupiter swap ${status} ${String(body?.errorCode ?? "")}`);
      return body as unknown as JupSwap;
    },
    async usdPrice(mint) {
      try {
        const { ok, body } = await call(`/price/v3?ids=${mint}`);
        const p = (body?.[mint] as { usdPrice?: number } | undefined)?.usdPrice;
        return ok && typeof p === "number" && Number.isFinite(p) ? p : null;
      } catch {
        return null; // the USD value is informational
      }
    },
  };
}
