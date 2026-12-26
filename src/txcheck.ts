import { getAddressEncoder, getProgramDerivedAddress, type Address } from "@solana/kit";
import type { Quote, RecipientInfo } from "./api";
import { verifyProfile } from "./profile";
import { RPC_URL, TOKENS } from "./solana";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address;
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address;

export async function ataOf(owner: string, mint: string): Promise<string> {
  const enc = getAddressEncoder();
  const [pda] = await getProgramDerivedAddress({
    programAddress: ATA_PROGRAM,
    seeds: [enc.encode(owner as Address), enc.encode(TOKEN_PROGRAM), enc.encode(mint as Address)],
  });
  return pda;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error || body.result === undefined) throw new Error(body.error?.message ?? "rpc");
  return body.result;
}

type Acct = { lamports: number; data: [string, string] } | null;
const tokenAmount = (a: Acct): bigint => {
  if (!a) return 0n;
  const b = Uint8Array.from(atob(a.data[0]), (c) => c.charCodeAt(0));
  if (b.length < 72) return 0n;
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[64 + i]!);
  return v;
};

export type Check =
  | { status: "ok" } // simulated: every leg reaches the signed recipient
  | { status: "mismatch"; reason: string } // block: something doesn't match what the recipient signed
  | { status: "would-fail" } // the transaction fails in simulation right now
  | { status: "unchecked" }; // the browser could not reach an RPC node: the wallet's own preview still applies

/**
 * Independent of Aliquot's API: (1) the recipient's mix is signed by the recipient's wallet, (2) the quote pays that
 * wallet that mix, and (3) simulating the unsigned transaction raises that wallet's balances by each leg's minimum.
 */
export async function checkQuote(quote: Quote, who: RecipientInfo): Promise<Check> {
  if (who.profile) {
    if (!verifyProfile(who.profile)) return { status: "mismatch", reason: "The recipient’s signature on their receive-mix doesn’t verify." };
    if (who.profile.wallet !== quote.recipient.wallet) return { status: "mismatch", reason: "The quote pays a different wallet than the recipient signed." };
    const signed = who.profile.legs.map((l) => `${l.token}:${l.bps}`).join(",");
    const quoted = quote.legs.map((l) => `${l.token}:${l.bps}`).join(",");
    if (signed !== quoted) return { status: "mismatch", reason: "The quote’s split differs from the recipient’s signed mix." };
  } else if (who.wallet !== quote.recipient.wallet) {
    return { status: "mismatch", reason: "The quote pays a different wallet than requested." };
  }

  const recipient = quote.recipient.wallet;
  const watch = await Promise.all(quote.legs.map((l) => (TOKENS[l.token].mint === TOKENS.SOL.mint ? recipient : ataOf(recipient, TOKENS[l.token].mint))));
  try {
    const pre = await rpc<{ value: Acct[] }>("getMultipleAccounts", [watch, { encoding: "base64", commitment: "confirmed" }]);
    const sim = await rpc<{ value: { err: unknown; accounts: Acct[] | null } }>("simulateTransaction", [
      quote.transaction,
      { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: watch } },
    ]);
    if (sim.value.err) return { status: "would-fail" };
    const post = sim.value.accounts ?? [];
    for (const [i, l] of quote.legs.entries()) {
      const native = TOKENS[l.token].mint === TOKENS.SOL.mint;
      const before = native ? BigInt(pre.value[i]?.lamports ?? 0) : tokenAmount(pre.value[i] ?? null);
      const after = native ? BigInt(post[i]?.lamports ?? 0) : tokenAmount(post[i] ?? null);
      if (after - before < BigInt(l.minOut)) return { status: "mismatch", reason: `The ${l.token} share wouldn’t reach the recipient in full.` };
    }
    return { status: "ok" };
  } catch {
    return { status: "unchecked" };
  }
}
