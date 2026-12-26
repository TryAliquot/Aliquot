import { ed25519 } from "@noble/curves/ed25519.js";
import { getAddressEncoder, getBase58Encoder, isAddress, type Address } from "@solana/kit";
import { MIX_SYMBOLS, type MixSymbol } from "./solana/tokens";

/**
 * A recipient's profile: their handle and receive-mix, signed by their wallet. The API stores it, but cannot change it:
 * payers' browsers check the signature against the wallet before paying. Keep `profileMessage` byte-identical to
 * src/profile.ts in the web app (a test compares the two).
 */
export type MixLeg = { token: MixSymbol; bps: number };
export type ProfileFields = {
  handle: string;
  wallet: Address;
  legs: MixLeg[];
  slippageBps: number;
  version: number;
  issuedAt: string; // ISO 8601, milliseconds, UTC
};
export type SignedProfile = ProfileFields & { signature: string }; // base58, 64 bytes

export const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
/** Paths the web app serves, and names that could be mistaken for the operator. */
export const RESERVED = new Set([
  "admin", "aliquot", "api", "app", "case-study", "dashboard", "docs", "guide", "health", "help", "pay", "receipt",
  "receipts", "root", "settings", "solana", "support", "system", "trpc", "w", "wallet", "www",
]);

export function handleProblem(h: string): string | null {
  if (!HANDLE.test(h)) return "3 to 32 characters: a-z, 0-9 and inner hyphens";
  if (h.includes("--")) return "no double hyphens";
  if (RESERVED.has(h)) return "reserved";
  return null;
}

export const DEFAULT_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 300;

export function legsProblem(legs: MixLeg[]): string | null {
  if (legs.length < 1 || legs.length > MIX_SYMBOLS.length) return "1 to 3 legs";
  if (new Set(legs.map((l) => l.token)).size !== legs.length) return "each token once";
  if (!legs.every((l) => MIX_SYMBOLS.includes(l.token) && Number.isInteger(l.bps) && l.bps >= 100 && l.bps <= 10_000))
    return "each leg is a mix token with at least 1%";
  if (legs.reduce((s, l) => s + l.bps, 0) !== 10_000) return "legs add up to 100%";
  return null;
}

const pct = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

export function profileMessage(p: ProfileFields): string {
  return [
    "Aliquot receive-mix",
    "",
    `Handle: ${p.handle}`,
    `Wallet: ${p.wallet}`,
    `Mix: ${p.legs.map((l) => `${l.token} ${pct(l.bps)}`).join(", ")}`,
    `Max slippage: ${pct(p.slippageBps)}`,
    `Version: ${p.version}`,
    `Issued at: ${p.issuedAt}`,
    "",
    "Signing saves where and how you get paid. It does not move funds or approve a transaction.",
  ].join("\n");
}

export function verifyProfileSignature(p: SignedProfile): boolean {
  if (!isAddress(p.wallet)) return false;
  let sig: Uint8Array;
  try {
    sig = new Uint8Array(getBase58Encoder().encode(p.signature));
  } catch {
    return false;
  }
  if (sig.length !== 64) return false;
  const pub = new Uint8Array(getAddressEncoder().encode(p.wallet));
  try {
    return ed25519.verify(sig, new TextEncoder().encode(profileMessage(p)), pub);
  } catch {
    return false;
  }
}

/** Every rule a profile must meet before it is stored. Returns an error code, or null. */
export function profileProblem(p: SignedProfile, nowMs: number): "HANDLE_INVALID" | "BAD_INPUT" | "STALE_MESSAGE" | "BAD_SIGNATURE" | null {
  if (handleProblem(p.handle)) return "HANDLE_INVALID";
  if (legsProblem(p.legs)) return "BAD_INPUT";
  if (!Number.isInteger(p.slippageBps) || p.slippageBps < 10 || p.slippageBps > MAX_SLIPPAGE_BPS) return "BAD_INPUT";
  if (!Number.isInteger(p.version) || p.version < 1) return "BAD_INPUT";
  const t = Date.parse(p.issuedAt);
  if (!Number.isFinite(t) || new Date(t).toISOString() !== p.issuedAt) return "BAD_INPUT";
  if (Math.abs(nowMs - t) > 15 * 60_000) return "STALE_MESSAGE";
  if (!verifyProfileSignature(p)) return "BAD_SIGNATURE";
  return null;
}
