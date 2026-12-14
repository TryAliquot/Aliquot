export const tokens = ["USDC", "HYPE", "kHYPE"] as const;
export type Token = (typeof tokens)[number];
export type Leg = {
  asset: Token;
  bps: number;
  maxSlippageBps: number;
  deliverNative: boolean;
};
export type Outcome =
  | "As requested"
  | "USDC fallback"
  | "Input passed through"
  | "Reverted";
export const outcomes: Outcome[] = [
  "As requested",
  "USDC fallback",
  "Input passed through",
  "Reverted",
];
export type Delivery = {
  requested: Token;
  delivered: Token;
  nativeHype?: boolean;
  cents: number;
  outcome: Outcome;
};
export type Receipt = {
  id: string;
  date: number;
  tag: string;
  destination: string;
  cents: number;
  token: Token;
  outcome: Outcome;
  legs: Delivery[];
};
export type Workspace = {
  version: 1;
  bindingActive?: boolean;
  mix: Leg[];
  tag: string;
  destination: string;
  receipts: Receipt[];
};
export const wallet = "0x00000000000000000000000000000000000a11ce";
export const baseMix: Leg[] = tokens.map((asset, i) => ({
  asset,
  bps: [5000, 3000, 2000][i],
  maxSlippageBps: 50,
  deliverNative: asset === "HYPE",
}));
export const defaultMix: Leg[] = [
  { asset: "USDC", bps: 10000, maxSlippageBps: 50, deliverNative: false },
];
export const storeKey = "aliquot.studio.v1";
export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cents / 100);
export const short = (s: string) => s.slice(0, 7) + "…" + s.slice(-5);
export const dateLabel = (n: number) =>
  new Date(n).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const isAddress = (s: string) =>
  /^0x[0-9a-fA-F]{40}$/.test(s) && !/^0x0{40}$/.test(s);
export const isTag = (s: string) =>
  /^[a-z0-9][a-z0-9-]{0,31}\.(ely|hl)$/.test(s);
export function validMix(legs: Leg[]) {
  return (
    legs.length > 0 &&
    legs.length <= 8 &&
    new Set(legs.map((l) => l.asset)).size === legs.length &&
    legs.every(
      (l) =>
        tokens.includes(l.asset) &&
        Number.isInteger(l.bps) &&
        l.bps > 0 &&
        Number.isInteger(l.maxSlippageBps) &&
        (l.maxSlippageBps === 0 ||
          (l.maxSlippageBps >= 10 && l.maxSlippageBps <= 300)),
    ) &&
    legs.reduce((n, l) => n + l.bps, 0) === 10000
  );
}
export function distribute(
  cents: number,
  mix: Leg[],
  input: Token,
  scenario: Outcome,
  affectedAsset?: Token,
): Delivery[] {
  let left = cents,
    affected = false;
  return mix.map((leg, i) => {
    const share =
      i === mix.length - 1 ? left : Math.floor((cents * leg.bps) / 10000);
    left -= share;
    let outcome: Outcome = "As requested";
    if (scenario === "Reverted") outcome = "Reverted";
    else if (
      !affected &&
      leg.asset !== input &&
      (!affectedAsset || leg.asset === affectedAsset)
    ) {
      outcome = scenario;
      affected = true;
    }
    return {
      requested: leg.asset,
      delivered:
        outcome === "USDC fallback"
          ? "USDC"
          : outcome === "Input passed through"
            ? input
            : leg.asset,
      ...(leg.asset === "HYPE" && outcome === "As requested"
        ? { nativeHype: leg.deliverNative }
        : {}),
      cents: outcome === "Reverted" ? 0 : share,
      outcome,
    };
  });
}
function seed(): Workspace {
  const base = new Date();
  base.setHours(10, 0, 0, 0);
  base.setDate(base.getDate() - 1);
  const receipts = Array.from({ length: 90 }, (_, i) => {
    const token = tokens[i % 3],
      cents =
        12800 +
        ((i * 739 + Math.round(6381 * Math.abs(Math.sin(i * 1.8)))) % 22000);
    const outcome: Outcome = i % 9 === 3 ? "USDC fallback" : "As requested";
    return {
      id: "AQ-" + String(6814 - i),
      date: +base - i * 86400000,
      tag: "studio.ely",
      destination: wallet,
      cents,
      token,
      outcome,
      legs: distribute(cents, baseMix, token, outcome),
    };
  });
  return {
    version: 1,
    mix: baseMix,
    tag: "studio.ely",
    destination: wallet,
    receipts,
  };
}
export function loadWorkspace(): Workspace {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey) || "null");
    if (
      saved?.version === 1 &&
      validMix(saved.mix) &&
      isTag(saved.tag) &&
      isAddress(saved.destination) &&
      Array.isArray(saved.receipts) &&
      saved.receipts.every(
        (r: Receipt) =>
          typeof r.id === "string" &&
          typeof r.tag === "string" &&
          isAddress(r.destination) &&
          Number.isFinite(r.date) &&
          Number.isSafeInteger(r.cents) &&
          tokens.includes(r.token) &&
          outcomes.includes(r.outcome) &&
          Array.isArray(r.legs) &&
          r.legs.every(
            (leg) =>
              leg &&
              tokens.includes(leg.requested) &&
              tokens.includes(leg.delivered) &&
              Number.isSafeInteger(leg.cents) &&
              outcomes.includes(leg.outcome),
          ),
      )
    )
      return saved;
  } catch {
    /* Private browsing or stale data starts a fresh example workspace. */
  }
  return seed();
}
export function resolveTarget(to: string, state: Workspace) {
  if (state.bindingActive !== false && to.toLowerCase() === state.tag)
    return {
      destination: state.destination,
      mix: state.destination.toLowerCase() === wallet ? state.mix : defaultMix,
    };
  if (isAddress(to))
    return {
      destination: to,
      mix: to.toLowerCase() === wallet ? state.mix : defaultMix,
    };
  return null;
}
