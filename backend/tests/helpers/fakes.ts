import { ed25519 } from "@noble/curves/ed25519.js";
import {
  address,
  getAddressDecoder,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
  type Blockhash,
} from "@solana/kit";
import { profileMessage, type ProfileFields, type SignedProfile } from "../../src/profile";
import type { JupQuote, JupSwap, QuoteRequest, SwapRequest, SwapSource } from "../../src/solana/jupiter";
import type { ChainClient, ParsedTx, SigInfo, SimResult } from "../../src/solana/rpc";
import { MIX_TOKENS, TOKEN_PROGRAM, WSOL_MINT } from "../../src/solana/tokens";

export const JUP_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
export const LUT = address("Hn7HSdkSqAHjVWFatVp2VvBu2nHbJvDuYm11GUcs7n4X");

/** A wallet with a real ed25519 key, so profile signatures verify. */
export function testWallet(seed: number) {
  const secret = new Uint8Array(32).fill(seed);
  const pub = ed25519.getPublicKey(secret);
  const wallet = getAddressDecoder().decode(pub) as Address;
  const sign = (msg: string) => getBase58Decoder().decode(ed25519.sign(new TextEncoder().encode(msg), secret));
  const profile = (f: Omit<ProfileFields, "wallet">): SignedProfile => {
    const fields = { ...f, wallet };
    return { ...fields, signature: sign(profileMessage(fields)) };
  };
  return { wallet, sign, profile };
}

/** Deterministic distinct addresses for pool accounts. */
export function fakeAddress(n: number): Address {
  const b = new Uint8Array(32);
  b[0] = 7;
  b[1] = n & 0xff;
  b[2] = (n >> 8) & 0xff;
  return getAddressDecoder().decode(b) as Address;
}

/** Prices for the fake router: SOL $150, stablecoins $1. Output = input value at those prices, 0.3% worse. */
const USD: Record<string, number> = { [WSOL_MINT]: 150, [MIX_TOKENS.USDC.mint]: 1, [MIX_TOKENS.USDT.mint]: 1 };
const DEC: Record<string, number> = { [WSOL_MINT]: 9, [MIX_TOKENS.USDC.mint]: 6, [MIX_TOKENS.USDT.mint]: 6 };

export class FakeSwaps implements SwapSource {
  noRouteTo = new Set<string>();
  /** Pool accounts per swap = min(maxAccounts, this). Large values force the builder to retry with smaller budgets. */
  poolAccounts = 8;
  useLut = true;
  quotes: QuoteRequest[] = [];
  swaps: SwapRequest[] = [];
  down = false;

  async quote(r: QuoteRequest): Promise<JupQuote | null> {
    if (this.down) throw new Error("jupiter down");
    this.quotes.push(r);
    if (this.noRouteTo.has(r.outputMint)) return null;
    const usd = (Number(r.amount) / 10 ** (DEC[r.inputMint] ?? 6)) * (USD[r.inputMint] ?? 1);
    const out = BigInt(Math.floor((usd / USD[r.outputMint]!) * 10 ** DEC[r.outputMint]! * 0.997));
    const min = (out * BigInt(10_000 - r.slippageBps)) / 10_000n;
    return {
      inputMint: r.inputMint,
      outputMint: r.outputMint,
      inAmount: r.amount.toString(),
      outAmount: out.toString(),
      otherAmountThreshold: min.toString(),
      slippageBps: r.slippageBps,
      priceImpactPct: "0.001",
      routePlan: [{ swapInfo: { label: "FakeAMM" } }],
      maxAccounts: r.maxAccounts,
    };
  }

  async swap(r: SwapRequest): Promise<JupSwap> {
    this.swaps.push(r);
    const n = Math.min(Number(r.quote.maxAccounts), this.poolAccounts);
    const base = this.swaps.length * 100;
    const pools = Array.from({ length: n }, (_, i) => ({ pubkey: fakeAddress(base + i), isSigner: false, isWritable: i % 2 === 0 }));
    const dest = r.destinationTokenAccount ?? r.nativeDestinationAccount!;
    return {
      setupInstructions: [],
      swapInstruction: {
        programId: JUP_PROGRAM,
        accounts: [{ pubkey: r.user, isSigner: true, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, ...pools],
        data: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).toString("base64"),
      },
      cleanupInstruction: null,
      otherInstructions: [],
      addressLookupTableAddresses: this.useLut ? [LUT] : [],
      addressesByLookupTableAddress: this.useLut ? { [LUT]: pools.map((p) => p.pubkey) } : null,
    };
  }

  async usdPrice(mint: Address) {
    return USD[mint] ?? null;
  }
}

export class FakeChain implements ChainClient {
  simErr: unknown = null;
  simLogs: string[] = [];
  units = 180_000;
  fee = 250_000;
  existing = new Set<string>();
  txs = new Map<string, ParsedTx>();
  sigs = new Map<string, SigInfo[]>();
  finalizedSigs = new Set<string>();
  simulated: string[] = [];
  mints: Record<string, { decimals: number; program: Address }> = {
    [MIX_TOKENS.USDC.mint]: { decimals: 6, program: TOKEN_PROGRAM },
    [MIX_TOKENS.USDT.mint]: { decimals: 6, program: TOKEN_PROGRAM },
  };

  async slot() {
    return 300_000_000;
  }
  async latestBlockhash() {
    return { blockhash: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" as Blockhash, lastValidBlockHeight: 280_000_150n };
  }
  async mintInfo(mint: Address) {
    return this.mints[mint] ?? null;
  }
  async exists(addresses: Address[]) {
    return addresses.map((a) => this.existing.has(a));
  }
  async lookupTables(addresses: Address[]) {
    if (addresses.length) throw new Error("the fake swap always includes its table's addresses");
    return {};
  }
  async simulate(tx: string): Promise<SimResult> {
    this.simulated.push(tx);
    return { err: this.simErr, unitsConsumed: this.units, logs: this.simLogs };
  }
  async priorityFee() {
    return this.fee;
  }
  async transaction(sig: string) {
    return this.txs.get(sig) ?? null;
  }
  async signaturesFor(addr: Address) {
    return this.sigs.get(addr) ?? [];
  }
  async finalized(sigs: string[]) {
    return sigs.map((s) => this.finalizedSigs.has(s));
  }
}

/** Decodes a base64 wire transaction into program ids and the accounts each instruction touches. */
export function decodeTx(b64: string) {
  const bytes = new Uint8Array(getBase64Encoder().encode(b64));
  const tx = getTransactionDecoder().decode(bytes);
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as unknown as {
    staticAccounts: Address[];
    instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[];
    addressTableLookups?: { lookupTableAddress: Address; writableIndexes: number[]; readonlyIndexes: number[] }[];
    header: { numSignerAccounts: number };
  };
  const lookups = msg.addressTableLookups ?? [];
  const programs: string[] = msg.instructions.map((ix) => msg.staticAccounts[ix.programAddressIndex]!);
  return { bytes: bytes.length, feePayer: msg.staticAccounts[0]!, signers: msg.header.numSignerAccounts, staticAccounts: msg.staticAccounts as string[], programs, instructions: msg.instructions, lookups };
}

/** A confirmed jsonParsed transaction that paid `recipient` the given deltas. */
export function parsedTx(o: {
  payer: string;
  recipient: string;
  memo: string;
  solDelta?: bigint;
  tokens?: { mint: string; pre: bigint; post: bigint }[];
  err?: unknown;
  slot?: number;
}): ParsedTx {
  const keys = [
    { pubkey: o.payer, signer: true, writable: true },
    { pubkey: o.recipient, signer: false, writable: true },
  ];
  const tb = (which: "pre" | "post") =>
    (o.tokens ?? []).map((t, i) => ({ accountIndex: 2 + i, mint: t.mint, owner: o.recipient, uiTokenAmount: { amount: String(t[which]) } }));
  return {
    slot: o.slot ?? 300_000_001,
    blockTime: 1_765_000_010,
    meta: {
      err: o.err ?? null,
      preBalances: [5_000_000_000, 1_000_000_000],
      postBalances: [4_000_000_000, 1_000_000_000 + Number(o.solDelta ?? 0n)],
      preTokenBalances: tb("pre"),
      postTokenBalances: tb("post"),
    },
    transaction: {
      signatures: ["x"],
      message: { accountKeys: keys, instructions: [{ programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", program: "spl-memo", parsed: o.memo }] },
    },
  };
}
