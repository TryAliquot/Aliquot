import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getBase64Encoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Base64EncodedWireTransaction,
  type Instruction,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction, getSetComputeUnitPriceInstruction } from "@solana-program/compute-budget";
import { getAddMemoInstruction, LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from "@solana-program/memo";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import type { MixLeg } from "../profile";
import type { ChainClient } from "./rpc";
import type { JupInstruction, JupQuote, SwapSource } from "./jupiter";
import { MIX_TOKENS, TOKEN_PROGRAM, WSOL_MINT, type MixSymbol } from "./tokens";

export const MAX_TX_BYTES = 1232;
export const MAX_COMPUTE_UNITS = 1_400_000;
export const MIN_PRIORITY_FEE = 100_000; // micro-lamports per CU: enough to land in normal conditions
export const BASE_FEE_LAMPORTS = 5_000n; // one signature
export const ATA_RENT_LAMPORTS = 2_039_280n;
/** Swap route size budgets, tightest last. A smaller budget means simpler routes and a smaller transaction. */
const ACCOUNT_BUDGETS = [48, 32, 24, 16, 12];

export type PlanInput = {
  quoteId: string;
  payer: Address;
  recipient: Address;
  legs: MixLeg[];
  slippageBps: number;
  inputMint: Address;
  amount: bigint; // base units of the input token
  feeBps: number;
  feeWallet?: Address;
  priorityFeeMax: number;
};

export type PlannedLeg = {
  token: MixSymbol;
  mint: Address;
  bps: number;
  amountIn: bigint;
  expectedOut: bigint;
  minOut: bigint; // the swap program reverts the whole transaction below this
  kind: "transfer" | "swap";
  route: string[];
  priceImpactPct: number;
};

export type BuiltPayment = {
  transaction: Base64EncodedWireTransaction;
  lastValidBlockHeight: bigint;
  legs: PlannedLeg[];
  fee: bigint;
  computeUnits: number;
  priorityMicroLamports: number;
  networkFeeLamports: bigint; // base fee plus priority fee
  newAccounts: number; // recipient or fee token accounts the payer funds
  rentLamports: bigint;
  bytes: number;
};

export class BuildError extends Error {
  constructor(
    readonly code: "NO_ROUTE" | "TX_TOO_LARGE" | "INSUFFICIENT_FUNDS" | "PRICE_MOVED" | "SIMULATION_FAILED" | "AMOUNT_TOO_SMALL" | "ASSET_NOT_SUPPORTED",
    message?: string,
  ) {
    super(message ?? code);
  }
}

/** Splits the amount after the fee by basis points. Floors each leg; the last leg takes the rounding remainder. */
export function splitAmount(amount: bigint, legs: MixLeg[], feeBps: number): { fee: bigint; shares: bigint[] } {
  const fee = (amount * BigInt(feeBps)) / 10_000n;
  const net = amount - fee;
  let left = net;
  const shares = legs.map((l, i) => {
    const s = i === legs.length - 1 ? left : (net * BigInt(l.bps)) / 10_000n;
    left -= s;
    return s;
  });
  return { fee, shares };
}

const b64 = getBase64Encoder();
export function fromJupiter(ix: JupInstruction): Instruction {
  return {
    programAddress: address(ix.programId),
    accounts: ix.accounts.map((a) => ({
      address: address(a.pubkey),
      role: a.isSigner
        ? a.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER
        : a.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
    })),
    data: new Uint8Array(b64.encode(ix.data)),
  };
}

export const memoFor = (quoteId: string) => `aliquot:${quoteId}`;
/** SPL Memo v2: the memo program RPC nodes index (getSignaturesForAddress `memo`, jsonParsed `spl-memo`). */
export const MEMO_PROGRAM = LEGACY_MEMO_PROGRAM_ADDRESS_V3;
const memoInstruction = (quoteId: string) => getAddMemoInstruction({ memo: memoFor(quoteId) }, { programAddress: MEMO_PROGRAM });

type Leg = { plan: PlannedLeg; ixs: Instruction[]; luts: string[]; lutMap: Record<string, string[]> };

/**
 * Builds the unsigned payment transaction. No program of ours: the System, Token, Associated Token, Memo and
 * Compute Budget programs plus Jupiter's swap program. Atomic: if any leg delivers less than its minimum, every
 * leg reverts and the payer keeps their funds.
 */
export async function buildPayment(chain: ChainClient, swaps: SwapSource, p: PlanInput): Promise<BuiltPayment> {
  if (p.payer === p.recipient) throw new BuildError("SIMULATION_FAILED", "payer and recipient are the same wallet");
  const solIn = p.inputMint === WSOL_MINT;
  const mint = solIn ? { decimals: 9, program: TOKEN_PROGRAM } : await chain.mintInfo(p.inputMint);
  if (!mint) throw new BuildError("ASSET_NOT_SUPPORTED");
  const payerSigner = createNoopSigner(p.payer);
  const { fee, shares } = splitAmount(p.amount, p.legs, p.feeBps);
  if (shares.some((s) => s <= 0n)) throw new BuildError("AMOUNT_TOO_SMALL");

  const ata = async (owner: Address, m: Address, program: Address = TOKEN_PROGRAM) =>
    (await findAssociatedTokenPda({ owner, mint: m, tokenProgram: program }))[0];
  const createAta = (owner: Address, ataAddr: Address, m: Address, program: Address = TOKEN_PROGRAM) =>
    getCreateAssociatedTokenIdempotentInstruction({ payer: payerSigner, ata: ataAddr, owner, mint: m, tokenProgram: program });
  const payerInputAta = solIn ? null : await ata(p.payer, p.inputMint, mint.program);

  // token accounts the payer may have to create (and fund) for others
  const created: Address[] = [];

  const feeIxs: Instruction[] = [];
  if (fee > 0n && p.feeWallet) {
    if (solIn) feeIxs.push(getTransferSolInstruction({ source: payerSigner, destination: p.feeWallet, amount: fee }));
    else {
      const dest = await ata(p.feeWallet, p.inputMint, mint.program);
      created.push(dest);
      feeIxs.push(
        createAta(p.feeWallet, dest, p.inputMint, mint.program),
        getTransferCheckedInstruction(
          { source: payerInputAta!, mint: p.inputMint, destination: dest, authority: payerSigner, amount: fee, decimals: mint.decimals },
          { programAddress: mint.program },
        ),
      );
    }
  }

  const swapCount = p.legs.filter((l) => MIX_TOKENS[l.token].mint !== p.inputMint).length;
  let tier = swapCount <= 1 ? 0 : swapCount === 2 ? 1 : 2;

  for (; tier < ACCOUNT_BUDGETS.length; tier++) {
    // every leg is quoted at the same moment: the less time between quote and send, the fewer stale quotes
    const buildLeg = async (l: MixLeg, i: number): Promise<Leg> => {
      const t = MIX_TOKENS[l.token];
      const share = shares[i]!;
      const base: Omit<PlannedLeg, "expectedOut" | "minOut" | "kind" | "route" | "priceImpactPct"> = { token: l.token, mint: t.mint, bps: l.bps, amountIn: share };
      if (t.mint === p.inputMint) {
        // same token in and out: a plain transfer, nothing to swap
        if (t.native) {
          return { plan: { ...base, expectedOut: share, minOut: share, kind: "transfer", route: [], priceImpactPct: 0 }, ixs: [getTransferSolInstruction({ source: payerSigner, destination: p.recipient, amount: share })], luts: [], lutMap: {} };
        }
        const dest = await ata(p.recipient, t.mint);
        created.push(dest);
        return {
          plan: { ...base, expectedOut: share, minOut: share, kind: "transfer", route: [], priceImpactPct: 0 },
          ixs: [
            createAta(p.recipient, dest, t.mint),
            getTransferCheckedInstruction({ source: payerInputAta!, mint: t.mint, destination: dest, authority: payerSigner, amount: share, decimals: t.decimals }),
          ],
          luts: [],
          lutMap: {},
        };
      }
      const quote: JupQuote | null = await swaps.quote({ inputMint: p.inputMint, outputMint: t.mint, amount: share, slippageBps: p.slippageBps, maxAccounts: ACCOUNT_BUDGETS[tier]! });
      if (!quote) throw new BuildError("NO_ROUTE", `no route to ${l.token}`);
      const ixs: Instruction[] = [];
      let swap;
      if (t.native) {
        swap = await swaps.swap({ quote, user: p.payer, nativeDestinationAccount: p.recipient, wrapAndUnwrapSol: true });
      } else {
        const dest = await ata(p.recipient, t.mint);
        created.push(dest);
        ixs.push(createAta(p.recipient, dest, t.mint));
        swap = await swaps.swap({ quote, user: p.payer, destinationTokenAccount: dest, wrapAndUnwrapSol: !solIn });
      }
      ixs.push(...swap.setupInstructions.map(fromJupiter), fromJupiter(swap.swapInstruction));
      if (swap.cleanupInstruction) ixs.push(fromJupiter(swap.cleanupInstruction));
      ixs.push(...swap.otherInstructions.map(fromJupiter));
      return {
        plan: {
          ...base,
          expectedOut: BigInt(quote.outAmount),
          minOut: BigInt(quote.otherAmountThreshold),
          kind: "swap",
          route: quote.routePlan.map((r) => r.swapInfo.label ?? "").filter(Boolean),
          priceImpactPct: Number(quote.priceImpactPct) || 0,
        },
        ixs,
        luts: swap.addressLookupTableAddresses,
        lutMap: swap.addressesByLookupTableAddress ?? {},
      };
    };
    const [legs, { blockhash, lastValidBlockHeight }] = await Promise.all([Promise.all(p.legs.map(buildLeg)), chain.latestBlockhash()]);

    const lutAddrs = [...new Set(legs.flatMap((l) => l.luts))] as Address[];
    const known = Object.assign({}, ...legs.map((l) => l.lutMap)) as Record<string, string[]>;
    const missing = lutAddrs.filter((a) => !known[a]);
    const luts = { ...known, ...(await chain.lookupTables(missing)) } as Record<Address, Address[]>;
    // SOL in: wrap once for every swap leg and unwrap once at the end. Letting each Jupiter leg wrap and close the
    // payer's wrapped-SOL account breaks the second leg, whose setup assumes the account still exists.
    const swapIn = legs.filter((l) => l.plan.kind === "swap").reduce((s, l) => s + l.plan.amountIn, 0n);
    const wrap: Instruction[] = [];
    const unwrap: Instruction[] = [];
    if (solIn && swapIn > 0n) {
      const wsol = await ata(p.payer, WSOL_MINT);
      wrap.push(
        createAta(p.payer, wsol, WSOL_MINT),
        getTransferSolInstruction({ source: payerSigner, destination: wsol, amount: swapIn }),
        getSyncNativeInstruction({ account: wsol }),
      );
      unwrap.push(getCloseAccountInstruction({ account: wsol, destination: p.payer, owner: payerSigner }));
    }
    const body = [...feeIxs, ...wrap, ...legs.flatMap((l) => l.ixs), ...unwrap, memoInstruction(p.quoteId)];

    const compile = (units: number, price: number) => {
      const msg = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayer(p.payer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight }, m),
        (m) => appendTransactionMessageInstructions([getSetComputeUnitLimitInstruction({ units }), getSetComputeUnitPriceInstruction({ microLamports: price }), ...body], m),
      );
      try {
        const wire = getBase64EncodedWireTransaction(compileTransaction(compressTransactionMessageUsingAddressLookupTables(msg as never, luts) as never));
        return { wire, bytes: Buffer.from(wire, "base64").length };
      } catch {
        return { wire: "" as Base64EncodedWireTransaction, bytes: Infinity }; // over the account limit: as good as too large
      }
    };

    // the compute unit price instruction has a fixed size, so the price does not change the size
    const draft = compile(MAX_COMPUTE_UNITS, 1);
    if (draft.bytes > MAX_TX_BYTES) {
      if (swapCount === 0) throw new BuildError("TX_TOO_LARGE");
      continue; // simpler routes
    }

    const sim = await chain.simulate(draft.wire);
    if (sim.err) throw simError(sim.err, sim.logs);
    const units = Math.min(MAX_COMPUTE_UNITS, Math.ceil((sim.unitsConsumed ?? MAX_COMPUTE_UNITS) * 1.2) + 10_000);

    const writable = [...new Set(body.flatMap((ix) => (ix.accounts ?? []).filter((a) => a.role === AccountRole.WRITABLE).map((a) => a.address)))];
    const recent = await chain.priorityFee(writable).catch(() => 0);
    const price = Math.min(p.priorityFeeMax, Math.max(MIN_PRIORITY_FEE, recent));
    const final = compile(units, price);

    const uniqueCreated = [...new Set(created)];
    const exists = await chain.exists(uniqueCreated);
    const newAccounts = exists.filter((e) => !e).length;
    return {
      transaction: final.wire,
      lastValidBlockHeight,
      legs: legs.map((l) => l.plan),
      fee,
      computeUnits: units,
      priorityMicroLamports: price,
      networkFeeLamports: BASE_FEE_LAMPORTS + (BigInt(units) * BigInt(price) + 999_999n) / 1_000_000n,
      newAccounts,
      rentLamports: BigInt(newAccounts) * ATA_RENT_LAMPORTS,
      bytes: final.bytes,
    };
  }
  throw new BuildError("TX_TOO_LARGE");
}

/** Worth one fresh quote: the price moved, or a swap venue failed (a new quote often routes elsewhere). */
export const retryable = (e: unknown) =>
  e instanceof BuildError && (e.code === "PRICE_MOVED" || (e.code === "SIMULATION_FAILED" && e.message.includes("JUP6")));

/** Turns a failed simulation into something a payer can act on. Jupiter: 0x1771 slippage, 0x1788 insufficient funds. */
export function simError(err: unknown, logs: string[]): BuildError {
  const text = `${JSON.stringify(err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n${logs.join("\n")}`.toLowerCase();
  if (text.includes("insufficient lamports") || text.includes("insufficient funds") || text.includes("insufficientfundsforfee") || text.includes("invalidaccountforfee") || text.includes("accountnotfound") || text.includes("0x1788"))
    return new BuildError("INSUFFICIENT_FUNDS");
  if (text.includes("slippage") || text.includes("0x1771")) return new BuildError("PRICE_MOVED");
  const failed = logs.filter((l) => l.includes("failed")).pop() ?? "";
  return new BuildError("SIMULATION_FAILED", `SIMULATION_FAILED ${JSON.stringify(err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))} ${failed}`.trim());
}
