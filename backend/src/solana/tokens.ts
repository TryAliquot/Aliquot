import { address, type Address } from "@solana/kit";

export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM = address("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const WSOL_MINT = address("So11111111111111111111111111111111111111112");

/** The tokens a recipient can ask for. SOL is delivered as native SOL, never as wrapped SOL. */
export const MIX_TOKENS = {
  SOL: { symbol: "SOL", mint: WSOL_MINT, decimals: 9, native: true },
  USDC: { symbol: "USDC", mint: address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), decimals: 6, native: false },
  USDT: { symbol: "USDT", mint: address("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"), decimals: 6, native: false },
} as const;

export type MixSymbol = keyof typeof MIX_TOKENS;
export const MIX_SYMBOLS = Object.keys(MIX_TOKENS) as MixSymbol[];
export type MixToken = (typeof MIX_TOKENS)[MixSymbol];

export const tokenByMint = (mint: string): MixToken | undefined =>
  Object.values(MIX_TOKENS).find((t) => t.mint === mint);

/** Parses a decimal UI amount ("1.5") into base units, refusing more precision than the token has. */
export function toBaseUnits(ui: string, decimals: number): bigint {
  if (!/^\d{1,20}(\.\d{1,18})?$/.test(ui)) throw new RangeError("amount: a positive decimal number");
  const [whole, frac = ""] = ui.split(".");
  if (frac.length > decimals) throw new RangeError(`amount: at most ${decimals} decimals`);
  return BigInt(whole! + frac.padEnd(decimals, "0"));
}

export function fromBaseUnits(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export type { Address };
