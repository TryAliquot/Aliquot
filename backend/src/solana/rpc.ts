import {
  createSolanaRpc,
  fetchAddressesForLookupTables,
  signature as toSignature,
  type Address,
  type Base64EncodedWireTransaction,
  type Blockhash,
} from "@solana/kit";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./tokens";

/** The subset of a jsonParsed confirmed transaction the verifier reads. */
export type ParsedTx = {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances: TokenBalance[];
    postTokenBalances: TokenBalance[];
  } | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: { pubkey: string; signer: boolean; writable: boolean }[];
      instructions: { programId: string; parsed?: unknown; program?: string }[];
    };
  };
};
export type TokenBalance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };
export type SimResult = { err: unknown; unitsConsumed: number | null; logs: string[] };
export type SigInfo = { signature: string; memo: string | null; err: unknown; slot: number };

/** Every chain read the API makes. Solana JSON-RPC in production; a fake in tests. All reads, never a send. */
export interface ChainClient {
  slot(): Promise<number>;
  latestBlockhash(): Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  mintInfo(mint: Address): Promise<{ decimals: number; program: Address } | null>;
  exists(addresses: Address[]): Promise<boolean[]>;
  lookupTables(addresses: Address[]): Promise<Record<string, Address[]>>;
  simulate(tx: Base64EncodedWireTransaction): Promise<SimResult>;
  priorityFee(writable: Address[]): Promise<number>; // micro-lamports per compute unit, 75th percentile of recent fees
  transaction(sig: string): Promise<ParsedTx | null>;
  signaturesFor(addr: Address, limit: number): Promise<SigInfo[]>;
  finalized(sigs: string[]): Promise<boolean[]>;
}

export function solanaClient(url: string): ChainClient {
  const rpc = createSolanaRpc(url);
  return {
    async slot() {
      return Number(await rpc.getSlot({ commitment: "confirmed" }).send());
    },
    async latestBlockhash() {
      return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    },
    async mintInfo(mint) {
      const { value } = await rpc.getAccountInfo(mint, { encoding: "base64", commitment: "confirmed" }).send();
      if (!value) return null;
      if (value.owner !== TOKEN_PROGRAM && value.owner !== TOKEN_2022_PROGRAM) return null;
      const data = Buffer.from(value.data[0], "base64");
      if (data.length < 82) return null;
      return { decimals: data[44]!, program: value.owner };
    },
    async exists(addresses) {
      if (addresses.length === 0) return [];
      const { value } = await rpc.getMultipleAccounts(addresses, { encoding: "base64", commitment: "confirmed" }).send();
      return value.map((a) => a !== null);
    },
    async lookupTables(addresses) {
      if (addresses.length === 0) return {};
      return (await fetchAddressesForLookupTables(addresses, rpc, { commitment: "confirmed" })) as Record<string, Address[]>;
    },
    async simulate(tx) {
      const { value } = await rpc
        .simulateTransaction(tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" })
        .send();
      return { err: value.err, unitsConsumed: value.unitsConsumed == null ? null : Number(value.unitsConsumed), logs: [...(value.logs ?? [])] };
    },
    async priorityFee(writable) {
      const fees = await rpc.getRecentPrioritizationFees(writable.slice(0, 128)).send();
      const nonzero = fees.map((f) => Number(f.prioritizationFee)).filter((f) => f > 0).sort((a, b) => a - b);
      if (nonzero.length === 0) return 0;
      return nonzero[Math.floor(nonzero.length * 0.75)] ?? nonzero[nonzero.length - 1]!;
    },
    async transaction(sig) {
      const tx = await rpc
        .getTransaction(toSignature(sig), { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" })
        .send();
      return tx ? (JSON.parse(JSON.stringify(tx, (_k, v) => (typeof v === "bigint" ? Number(v) : v))) as ParsedTx) : null;
    },
    async signaturesFor(addr, limit) {
      const out = await rpc.getSignaturesForAddress(addr, { limit, commitment: "confirmed" }).send();
      return out.map((s) => ({ signature: s.signature, memo: s.memo ?? null, err: s.err, slot: Number(s.slot) }));
    },
    async finalized(sigs) {
      if (sigs.length === 0) return [];
      const { value } = await rpc.getSignatureStatuses(sigs.map(toSignature)).send();
      return value.map((s) => s?.confirmationStatus === "finalized");
    },
  };
}
