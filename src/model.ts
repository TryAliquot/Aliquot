/**
 * Illustrative arithmetic for the marketing pages only (the $1,000 example invoice). The app itself reads live
 * quotes and receipts from the API: nothing here is a payment.
 */
export const tokens = ["SOL", "USDC", "USDT"] as const;
export type Token = (typeof tokens)[number];
export type Leg = { asset: Token; bps: number };
export type Outcome = "As requested" | "Reverted";
export type Delivery = { requested: Token; cents: number; outcome: Outcome };

export const baseMix: Leg[] = [
  { asset: "SOL", bps: 5000 },
  { asset: "USDC", bps: 3000 },
  { asset: "USDT", bps: 2000 },
];

export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(cents / 100);

/** Floors each share; the last leg takes the remainder. All legs settle, or (atomically) none do. */
export function distribute(cents: number, mix: Leg[], scenario: Outcome = "As requested"): Delivery[] {
  let left = cents;
  return mix.map((leg, i) => {
    const share = i === mix.length - 1 ? left : Math.floor((cents * leg.bps) / 10000);
    left -= share;
    return { requested: leg.asset, cents: scenario === "Reverted" ? 0 : share, outcome: scenario };
  });
}
