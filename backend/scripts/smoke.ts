/**
 * Live check, reads only: builds real payment transactions with Jupiter and simulates them on mainnet. Nothing is
 * signed or sent. Simulation needs a payer that holds the input tokens, so pass any funded wallet address:
 *
 *   SMOKE_PAYER=<address> bun run smoke
 *
 * Without SMOKE_PAYER it still builds against Jupiter, and the simulation is expected to fail on funds.
 */
import { generateKeyPairSigner, isAddress, type Address } from "@solana/kit";
import { buildPayment, BuildError, retryable, MAX_TX_BYTES } from "../src/solana/build";
import { jupiterSource } from "../src/solana/jupiter";
import { solanaClient } from "../src/solana/rpc";
import { fromBaseUnits, MIX_TOKENS, WSOL_MINT } from "../src/solana/tokens";
import type { MixLeg } from "../src/profile";

const rpcUrl = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const chain = solanaClient(rpcUrl);
const swaps = jupiterSource(process.env.JUPITER_API_URL ?? "https://lite-api.jup.ag", process.env.JUPITER_API_KEY);
const payerEnv = process.env.SMOKE_PAYER;
if (payerEnv && !isAddress(payerEnv)) throw new Error("SMOKE_PAYER is not an address");
const payer = (payerEnv ?? (await generateKeyPairSigner()).address) as Address;
const recipient = (await generateKeyPairSigner()).address; // a fresh wallet: exercises every token-account creation

const cases: { name: string; inputMint: Address; amount: bigint; legs: MixLeg[] }[] = [
  { name: "0.05 SOL → 50% SOL / 30% USDC / 20% USDT", inputMint: WSOL_MINT, amount: 50_000_000n, legs: [{ token: "SOL", bps: 5000 }, { token: "USDC", bps: 3000 }, { token: "USDT", bps: 2000 }] },
  { name: "5 USDC → 40% SOL / 30% USDC / 30% USDT", inputMint: MIX_TOKENS.USDC.mint, amount: 5_000_000n, legs: [{ token: "SOL", bps: 4000 }, { token: "USDC", bps: 3000 }, { token: "USDT", bps: 3000 }] },
  { name: "5 USDT → 100% SOL (native SOL to the recipient)", inputMint: MIX_TOKENS.USDT.mint, amount: 5_000_000n, legs: [{ token: "SOL", bps: 10_000 }] },
];

let failed = 0;
console.log(`payer ${payerEnv ? "(SMOKE_PAYER)" : "(random, unfunded)"}; recipient fresh; RPC ${new URL(rpcUrl).host}`);
for (const c of cases) {
  try {
    const once = () => buildPayment(chain, swaps, {
      quoteId: crypto.randomUUID().replaceAll("-", ""),
      payer,
      recipient,
      legs: c.legs,
      slippageBps: 50,
      inputMint: c.inputMint,
      amount: c.amount,
      feeBps: 0,
      priorityFeeMax: 2_000_000,
    });
    // the API re-quotes once when a quote goes stale before simulation; do the same here
    const b = await once().catch((e) => (retryable(e) ? once() : Promise.reject(e)));
    const legs = b.legs.map((l) => `${l.token} ${l.kind} min ${fromBaseUnits(l.minOut, MIX_TOKENS[l.token].decimals)}${l.route.length ? ` via ${l.route.join("+")}` : ""}`);
    console.log(`PASS ${c.name}\n     ${b.bytes}/${MAX_TX_BYTES} bytes, ${b.computeUnits} CU, priority ${b.priorityMicroLamports} µL/CU, new accounts ${b.newAccounts}\n     ${legs.join("\n     ")}`);
  } catch (e) {
    const code = e instanceof BuildError ? e.message : String(e);
    const expected = code === "INSUFFICIENT_FUNDS"; // the payer lacks this token: the build itself worked
    if (!expected) failed++;
    console.log(`${expected ? "PASS (built; payer lacks the input token)" : "FAIL"} ${c.name}: ${code}`);
  }
}
process.exit(failed ? 1 : 0);
