import { ed25519 } from "@noble/curves/ed25519.js";
import { getAddressEncoder, getBase58Encoder, isAddress, type Address } from "@solana/kit";

/**
 * Keep byte-identical to backend/src/profile.ts (backend/tests/profile.test.ts compares them). The payer's browser
 * rebuilds this message and checks the recipient's signature, so the API cannot quietly change where money goes.
 */
export type MixSymbol = "SOL" | "USDC" | "USDT";
export type MixLeg = { token: MixSymbol; bps: number };
export type ProfileFields = {
  handle: string;
  wallet: string;
  legs: MixLeg[];
  slippageBps: number;
  version: number;
  issuedAt: string;
};
export type SignedProfile = ProfileFields & { signature: string };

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

export function verifyProfile(p: SignedProfile): boolean {
  if (!isAddress(p.wallet)) return false;
  try {
    const sig = new Uint8Array(getBase58Encoder().encode(p.signature));
    if (sig.length !== 64) return false;
    const pub = new Uint8Array(getAddressEncoder().encode(p.wallet as Address));
    return ed25519.verify(sig, new TextEncoder().encode(profileMessage(p)), pub);
  } catch {
    return false;
  }
}
