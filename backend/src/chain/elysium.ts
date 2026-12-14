import { defineChain, type Address } from "viem";

/** Elysium, Kinetiq's Arbitrum Orbit chain for Hyperliquid. Values verified over RPC (brief row 1). */
export const elysium = defineChain({
  id: 99_901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium explorer", url: "https://elysium.kinetiq.xyz" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

/** Mirrors contracts/script/Config.sol. VERIFIED rows only. */
export const KNOWN = {
  USDC: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65",
  WHYPE: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
  KHYPE: "0x248888D396A546A69A188f3Deb476964e581E9d0",
  KNTQ: "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0",
  LOOKALIKE_WHYPE: "0x0269031ace34a7821e9D9980d087c35cE7c19EEF",
  PERMIT2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  ELY_NAMES: "0x41C58f003f898c30Af24be6A2EF74aB975637e3C",
  HL_SHADOW: "0xAEb09D740Ea452E6476E073c250a51E3A90dC238",
  KYBER_ROUTER: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5",
  GATEWAY_ROUTER: "0x61EbbC3A29f1970aF2Ce862bA9c5364832E14d17",
} as const satisfies Record<string, Address>;

export const NATIVE: Address = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const ZERO32 = `0x${"0".repeat(64)}` as const;

/** Plain-language disclosures shown at mix setup (brief §2.1). Facts, not promises. */
export const DISCLOSURES: Record<string, string> = {
  [KNOWN.USDC.toLowerCase()]:
    "Bridged USDC: a claim on USDC held by the canonical gateway on HyperEVM, two hops from its issuer.",
  [KNOWN.WHYPE.toLowerCase()]: "Wrapped HYPE (Arbitrum aeWETH). Can be delivered as native HYPE.",
  [KNOWN.KHYPE.toLowerCase()]:
    "Kinetiq staked HYPE. Thin liquidity on Elysium; held inside a price-ratio bound to HYPE.",
  [KNOWN.KNTQ.toLowerCase()]: "Kinetiq governance token. Volatile; each payment's KNTQ leg is capped in USDC.",
};
