import type { Address, Hex } from "viem";
import type { AssetInfo, ChainReader, Destination, GuardResult, Leg, TagState } from "../../src/chain/reader";
import type { Contracts } from "../../src/config";
import { KNOWN } from "../../src/chain/elysium";
import { tagHashOf } from "../../src/tags";
import type { Route, RouteSource } from "../../src/quote/plan";

export const USDC = KNOWN.USDC;
export const WHYPE = KNOWN.WHYPE;
export const KNTQ = KNOWN.KNTQ;
export const ALICE: Address = "0x00000000000000000000000000000000000a11ce";
export const PAYER: Address = "0x00000000000000000000000000000000000fa7e0";
export const CONTRACTS: Contracts = {
  router: "0x1000000000000000000000000000000000000001",
  allowlist: "0x1000000000000000000000000000000000000002",
  mixRegistry: "0x1000000000000000000000000000000000000003",
  priceGuard: "0x1000000000000000000000000000000000000004",
  tagBinding: "0x1000000000000000000000000000000000000005",
  feeVault: "0x1000000000000000000000000000000000000006",
};

const info = (decimals: number, cap: bigint, slip: number): AssetInfo => ({
  status: 2,
  decimals,
  maxLegUsdc: cap,
  defaultMaxSlippageBps: slip,
  priceRoute: `0x${"00".repeat(32)}`,
  activeAt: 0n,
});

/** Same prices as the Foundry fixture: HYPE $25, KNTQ $0.50. */
export class FakeChain implements ChainReader {
  contracts = CONTRACTS;
  head = 1_000n;
  off = false;
  fee = 0;
  infos: Record<string, AssetInfo> = {
    [USDC.toLowerCase()]: info(6, 2n ** 128n - 1n, 0),
    [WHYPE.toLowerCase()]: info(18, 10_000_000_000n, 50),
    [KNTQ.toLowerCase()]: info(18, 2_500_000_000n, 150),
  };
  guards: Record<string, GuardResult> = {
    [USDC.toLowerCase()]: { ok: true, priceX18: 10n ** 18n, reason: "Ok" },
    [WHYPE.toLowerCase()]: { ok: true, priceX18: 25n * 10n ** 18n, reason: "Ok" },
    [KNTQ.toLowerCase()]: { ok: true, priceX18: 5n * 10n ** 17n, reason: "Ok" },
  };
  mixes = new Map<string, Leg[]>();
  delisted = new Set<string>();
  tags = new Map<string, { state: TagState; dest: Destination }>();
  enabled = true;
  calls: string[] = [];

  async blockNumber() {
    return this.head;
  }
  async activeAssets() {
    return [USDC, WHYPE, KNTQ].filter((a) => this.infos[a.toLowerCase()]!.status === 2) as Address[];
  }
  async assetInfo(a: Address) {
    return this.infos[a.toLowerCase()] ?? { ...info(18, 0n, 0), status: 0 };
  }
  async conversionsOff() {
    return this.off;
  }
  async guardCheck(a: Address) {
    return this.guards[a.toLowerCase()] ?? { ok: false, priceX18: 0n, reason: "NoRoute" as const };
  }
  async mixOf(w: Address) {
    const legs = this.mixes.get(w.toLowerCase());
    return legs ? { legs, isDefault: false } : { legs: [{ asset: USDC, bps: 10_000, maxSlippageBps: 0, deliverNative: false }], isDefault: true };
  }
  async effectiveMix(w: Address) {
    const { legs } = await this.mixOf(w);
    let mask = 0n;
    const out = legs.map((l, k) => {
      if (this.delisted.has(l.asset.toLowerCase())) {
        mask |= 1n << BigInt(k);
        return { ...l, asset: USDC as Address };
      }
      const slip = l.maxSlippageBps || this.infos[l.asset.toLowerCase()]!.defaultMaxSlippageBps;
      return { ...l, maxSlippageBps: slip };
    });
    return { legs: out, delistedMask: mask };
  }
  async mixNonce() {
    return 7n;
  }
  async bindNonce() {
    return 2n;
  }
  async feeBpsFor() {
    return this.fee;
  }
  async isRegistryEnabled() {
    return this.enabled;
  }
  async tagState(registryId: Hex, node: Hex) {
    return this.tags.get(tagHashOf(registryId, node))?.state ?? null;
  }
  async resolveDestination(registryId: Hex, node: Hex): Promise<Destination> {
    this.calls.push("resolveDestination");
    return this.tags.get(tagHashOf(registryId, node))?.dest ?? { ok: false, error: "INACTIVE" };
  }
  async isVenue() {
    return true;
  }
  async symbol(a: Address) {
    return a === USDC ? "USDC" : a === WHYPE ? "WHYPE" : "KNTQ";
  }
  async core() {
    return { usdc: USDC as Address, whype: WHYPE as Address, legGasBudget: 1_500_000 };
  }
}

/** Pays exactly the reference value (like the Foundry MockVenue's fair rates). */
export class FairSource implements RouteSource {
  calls: { tokenIn: Address; tokenOut: Address; amountIn: bigint }[] = [];
  declined = new Set<string>();
  constructor(private chain: FakeChain) {}
  async route(tokenIn: Address, tokenOut: Address, amountIn: bigint): Promise<Route | null> {
    this.calls.push({ tokenIn, tokenOut, amountIn });
    if (this.declined.has(tokenOut.toLowerCase())) return null;
    const tin = tokenIn.toLowerCase() === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" ? WHYPE : tokenIn;
    const pi = this.chain.guards[tin.toLowerCase()]?.priceX18 ?? 10n ** 18n;
    const po = this.chain.guards[tokenOut.toLowerCase()]!.priceX18;
    const di = BigInt(this.chain.infos[tin.toLowerCase()]?.decimals ?? 18);
    const dout = BigInt(this.chain.infos[tokenOut.toLowerCase()]!.decimals);
    const out = (amountIn * pi * 10n ** dout) / (po * 10n ** di);
    return { source: "kyberswap", target: KNOWN.KYBER_ROUTER, data: "0xe21fd0e9", amountOut: out, gas: 400_000 };
  }
}
