import { createPublicClient, erc20Abi, http, type Address, type Hex, type PublicClient } from "viem";
import { elysium } from "./elysium";
import {
  assetAllowlistAbi,
  feeVaultAbi,
  iTagAdapterAbi,
  mixRegistryAbi,
  priceGuardAbi,
  tagBindingAbi,
  tagRouterAbi,
} from "./abi.generated";
import type { Contracts } from "../config";

export type Leg = { asset: Address; bps: number; maxSlippageBps: number; deliverNative: boolean };
export type AssetInfo = {
  status: number; // 0 None, 1 Pending, 2 Active, 3 Removed
  decimals: number;
  maxLegUsdc: bigint;
  defaultMaxSlippageBps: number;
  priceRoute: Hex;
  activeAt: bigint;
};
export type TagState = { owner: Address; expiry: bigint; active: boolean; materialized: boolean; freshness: bigint };
export const GUARD_REASONS = ["Ok", "SourceReverted", "Stale", "VenuesDisagree", "RatioBound", "NoRoute"] as const;
export type GuardResult = { ok: boolean; priceX18: bigint; reason: (typeof GUARD_REASONS)[number] };
export type Destination =
  | { ok: true; destination: Address; owner: Address }
  | { ok: false; error: "UNBOUND" | "INACTIVE" | "OWNER_MISMATCH" | "REGISTRY_DISABLED" | "UNKNOWN" };

/** Every chain read the API and workers make. One implementation reads Elysium; tests use a fake. */
export interface ChainReader {
  readonly contracts: Contracts;
  blockNumber(): Promise<bigint>;
  activeAssets(): Promise<Address[]>;
  assetInfo(asset: Address): Promise<AssetInfo>;
  conversionsOff(): Promise<boolean>;
  guardCheck(asset: Address): Promise<GuardResult>;
  mixOf(wallet: Address): Promise<{ legs: Leg[]; isDefault: boolean }>;
  effectiveMix(wallet: Address): Promise<{ legs: Leg[]; delistedMask: bigint }>;
  mixNonce(wallet: Address): Promise<bigint>;
  bindNonce(owner: Address): Promise<bigint>;
  feeBpsFor(recipient: Address): Promise<number>;
  isRegistryEnabled(registryId: Hex): Promise<boolean>;
  tagState(registryId: Hex, node: Hex): Promise<TagState | null>;
  resolveDestination(registryId: Hex, node: Hex): Promise<Destination>;
  isVenue(target: Address, selector: Hex): Promise<boolean>;
  symbol(asset: Address): Promise<string>;
  /** USDC, WHYPE (allowlist immutables) and the router's per-leg gas budget. Fixed for a deployment. */
  core(): Promise<{ usdc: Address; whype: Address; legGasBudget: number }>;
}

const ERROR_MAP: Record<string, Destination & { ok: false }> = {
  NotBound: { ok: false, error: "UNBOUND" },
  BinderNoLongerOwner: { ok: false, error: "OWNER_MISMATCH" },
  TagNotActive: { ok: false, error: "INACTIVE" },
  TagTooStale: { ok: false, error: "INACTIVE" },
  RegistryIsDisabled: { ok: false, error: "REGISTRY_DISABLED" },
  UnknownRegistry: { ok: false, error: "REGISTRY_DISABLED" },
};

export function errorName(e: unknown): string | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 6 && cur; i++) {
    const data = (cur as { data?: { errorName?: string } }).data;
    if (data?.errorName) return data.errorName;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

export function viemReader(rpcUrl: string, contracts: Contracts, opts: { timeoutMs?: number } = {}): ChainReader {
  const client = createPublicClient({
    chain: elysium,
    transport: http(rpcUrl, { retryCount: 2, timeout: opts.timeoutMs ?? 10_000 }),
  }) as PublicClient;
  const c = contracts;
  let cachedCore: Promise<{ usdc: Address; whype: Address; legGasBudget: number }> | undefined;
  const read = <T>(args: Parameters<PublicClient["readContract"]>[0]) => client.readContract(args) as Promise<T>;

  return {
    contracts,
    blockNumber: () => client.getBlockNumber(),
    activeAssets: () => read<Address[]>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "activeAssets" }),
    async assetInfo(asset) {
      const r = await read<AssetInfo>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "info", args: [asset] });
      return { ...r, status: Number(r.status), decimals: Number(r.decimals), defaultMaxSlippageBps: Number(r.defaultMaxSlippageBps) };
    },
    conversionsOff: () => read<boolean>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "conversionsOff" }),
    async guardCheck(asset) {
      const [ok, priceX18, reason] = await read<[boolean, bigint, number]>({
        address: c.priceGuard,
        abi: priceGuardAbi,
        functionName: "check",
        args: [asset],
      });
      return { ok, priceX18, reason: GUARD_REASONS[reason] ?? "SourceReverted" };
    },
    async mixOf(wallet) {
      const [legs, isDefault] = await read<[Leg[], boolean]>({ address: c.mixRegistry, abi: mixRegistryAbi, functionName: "mixOf", args: [wallet] });
      return { legs: legs.map(normLeg), isDefault };
    },
    async effectiveMix(wallet) {
      const [legs, delistedMask] = await read<[Leg[], bigint]>({
        address: c.mixRegistry,
        abi: mixRegistryAbi,
        functionName: "effectiveMix",
        args: [wallet],
      });
      return { legs: legs.map(normLeg), delistedMask };
    },
    mixNonce: (wallet) => read<bigint>({ address: c.mixRegistry, abi: mixRegistryAbi, functionName: "nonces", args: [wallet] }),
    bindNonce: (owner) => read<bigint>({ address: c.tagBinding, abi: tagBindingAbi, functionName: "nonces", args: [owner] }),
    async feeBpsFor(recipient) {
      return Number(await read<number>({ address: c.feeVault, abi: feeVaultAbi, functionName: "feeBpsFor", args: [recipient] }));
    },
    isRegistryEnabled: (id) => read<boolean>({ address: c.tagBinding, abi: tagBindingAbi, functionName: "isEnabled", args: [id] }),
    async tagState(registryId, node) {
      const adapter = await read<Address>({ address: c.tagBinding, abi: tagBindingAbi, functionName: "adapterOf", args: [registryId] });
      if (/^0x0{40}$/i.test(adapter)) return null;
      return read<TagState>({ address: adapter, abi: iTagAdapterAbi, functionName: "resolve", args: [node] });
    },
    async resolveDestination(registryId, node) {
      try {
        const [destination, owner] = await read<[Address, Address]>({
          address: c.tagBinding,
          abi: tagBindingAbi,
          functionName: "resolveDestination",
          args: [registryId, node],
        });
        return { ok: true, destination, owner };
      } catch (e) {
        const name = errorName(e);
        if (name && ERROR_MAP[name]) return ERROR_MAP[name];
        throw e; // an RPC failure, not a tag state: surfaces as UPSTREAM_UNAVAILABLE
      }
    },
    async core() {
      cachedCore ??= Promise.all([
        read<Address>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "USDC" }),
        read<Address>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "WHYPE" }),
        read<number>({ address: c.router, abi: tagRouterAbi, functionName: "LEG_GAS_BUDGET" }),
      ]).then(([usdc, whype, g]) => ({ usdc, whype, legGasBudget: Number(g) }));
      cachedCore.catch(() => (cachedCore = undefined));
      return cachedCore;
    },
    async symbol(asset) {
      try {
        return await read<string>({ address: asset, abi: erc20Abi, functionName: "symbol" });
      } catch {
        return "UNKNOWN";
      }
    },
    isVenue: (target, selector) =>
      read<boolean>({ address: c.allowlist, abi: assetAllowlistAbi, functionName: "isVenue", args: [target, selector] }),
  };
}

function normLeg(l: Leg): Leg {
  return { asset: l.asset, bps: Number(l.bps), maxSlippageBps: Number(l.maxSlippageBps), deliverNative: l.deliverNative };
}
