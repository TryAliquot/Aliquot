import { isAddress, type Address } from "@solana/kit";
import type { Config } from "./config";
import type { Db } from "./db";
import { DEFAULT_SLIPPAGE_BPS, type SignedProfile } from "./profile";
import * as repo from "./repo";
import { buildPayment, BuildError, retryable, type BuiltPayment } from "./solana/build";
import type { SwapSource } from "./solana/jupiter";
import type { ChainClient } from "./solana/rpc";
import { WSOL_MINT } from "./solana/tokens";
import { verifyPayment } from "./solana/verify";

export type PayDeps = { cfg: Config; db: Db; chain: ChainClient; swaps: SwapSource; now: () => number };

export class PayError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export type Recipient = { wallet: Address; handle: string | null; profile: SignedProfile | null };

/** Default for a wallet with no profile: everything as USDC. */
export const DEFAULT_LEGS = [{ token: "USDC" as const, bps: 10_000 }];

export async function resolveRecipient(db: Db, to: string): Promise<Recipient> {
  const t = to.trim();
  if (isAddress(t)) {
    const profile = await repo.profileByWallet(db, t);
    return { wallet: t, handle: profile?.handle ?? null, profile };
  }
  const handle = t.toLowerCase().replace(/^@/, "");
  const profile = await repo.profileByHandle(db, handle);
  if (!profile) throw new PayError("HANDLE_NOT_FOUND");
  return { wallet: profile.wallet, handle, profile };
}

export type QuoteResult = BuiltPayment & {
  quoteId: string;
  expiresAt: number;
  recipient: Recipient;
  inputMint: Address;
  amountIn: bigint;
  valueUsdMicro: bigint | null;
};

export async function createQuote(d: PayDeps, input: { to: string; payer: Address; inputMint: Address; amount: bigint }): Promise<QuoteResult> {
  const recipient = await resolveRecipient(d.db, input.to);
  if (recipient.wallet === input.payer) throw new PayError("SELF_PAYMENT");
  const legs = recipient.profile?.legs ?? DEFAULT_LEGS;
  const quoteId = crypto.randomUUID().replaceAll("-", "");
  const build = () =>
    buildPayment(d.chain, d.swaps, {
      quoteId,
      payer: input.payer,
      recipient: recipient.wallet,
      legs,
      slippageBps: recipient.profile?.slippageBps ?? DEFAULT_SLIPPAGE_BPS,
      inputMint: input.inputMint,
      amount: input.amount,
      feeBps: d.cfg.FEE_BPS,
      feeWallet: d.cfg.FEE_WALLET,
      priorityFeeMax: d.cfg.PRIORITY_FEE_MAX,
    });
  let built: BuiltPayment;
  try {
    // a quote can go stale, or a venue can fail, between Jupiter and the simulation: one fresh attempt first
    built = await build().catch((e) => (retryable(e) ? build() : Promise.reject(e)));
  } catch (e) {
    if (e instanceof BuildError) throw new PayError(e.code);
    throw e;
  }
  const price = await d.swaps.usdPrice(input.inputMint);
  const decimals = input.inputMint === WSOL_MINT ? 9 : (await d.chain.mintInfo(input.inputMint))?.decimals ?? 0;
  const valueUsdMicro = price === null ? null : BigInt(Math.round((Number(input.amount) / 10 ** decimals) * price * 1e6));
  const expiresAt = d.now() + d.cfg.QUOTE_TTL_SECONDS;
  await repo.saveQuote(d.db, {
    id: quoteId,
    handle: recipient.handle,
    recipient: recipient.wallet,
    payer: input.payer,
    inputMint: input.inputMint,
    amountIn: input.amount,
    fee: built.fee,
    legs: built.legs,
    valueUsdMicro,
    expiresAt,
  });
  return { ...built, quoteId, expiresAt, recipient, inputMint: input.inputMint, amountIn: input.amount, valueUsdMicro };
}

/**
 * Records a payment from its signature, after checking the confirmed transaction on-chain. Returns null while the
 * transaction is not visible yet (the caller retries).
 */
export async function confirmPayment(d: PayDeps, quoteId: string, signature: string): Promise<repo.ReceiptView | null> {
  const quote = await repo.getQuote(d.db, quoteId);
  if (!quote) throw new PayError("QUOTE_NOT_FOUND");
  const existing = await repo.receiptByQuote(d.db, quoteId);
  if (existing) {
    if (existing.signature !== signature) throw new PayError("TX_MISMATCH");
    return existing;
  }
  const tx = await d.chain.transaction(signature);
  if (!tx) return null;
  const v = verifyPayment(tx, quote.id, quote.payer, quote.recipient, quote.legs);
  if (!v.ok) throw new PayError(v.reason === "FAILED_ON_CHAIN" ? "TX_FAILED" : "TX_MISMATCH");
  await repo.saveReceipt(d.db, quote, { signature, legs: v.legs, verified: v.verified, slot: v.slot, blockTime: v.blockTime });
  return repo.receiptBySignature(d.db, signature);
}
