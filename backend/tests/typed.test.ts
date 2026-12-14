import { expect, test } from "bun:test";
import { hashTypedData, type Hex } from "viem";
import { bindTypedData, setMixTypedData } from "../src/chain/typed";

/**
 * Cross-language vectors. contracts/test/unit/TypedVectors.t.sol deploys MixRegistry and TagBinding at the same
 * addresses on chain 99901 and asserts the contracts produce these exact digests, so the backend's typed data and
 * the contracts' EIP-712 hashing cannot silently diverge.
 */
export const REG = "0x00000000000000000000000000000000000a11c0" as const;
export const BIND = "0x00000000000000000000000000000000000b1d00" as const;
const wallet = "0x1111111111111111111111111111111111111111" as const;
const legs = [
  { asset: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", bps: 6000, maxSlippageBps: 0, deliverNative: false },
  { asset: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81", bps: 4000, maxSlippageBps: 75, deliverNative: true },
] as const;
const ELY: Hex = "0xf905cbafd94f877cfc6bd4f474aaaac024ad2446c37f633fe57f1c2bcd7fa5d7";
const NODE = `0x${"ab".repeat(32)}` as Hex;

export const SET_MIX_DIGEST = "0x93d1b7dc9edbbe65bdb54e56fbfdb660f43910bed209c4635a1cccc7efb36a7d";
export const BIND_DIGEST = "0xb9cf92b4eb08b777b1d659fa26e037059e874f8aee641b97b3e1ea06e5b0669a";

test("SetMix typed data matches the contract vector", () => {
  expect(hashTypedData(setMixTypedData(REG, wallet, [...legs], 0n, 1_800_000_000n))).toBe(SET_MIX_DIGEST);
});

test("Bind typed data matches the contract vector", () => {
  expect(hashTypedData(bindTypedData(BIND, ELY, NODE, wallet, 0n, 1_800_000_000n))).toBe(BIND_DIGEST);
});

import { paramsHash } from "../src/chain/typed";
import type { PayParams } from "../src/quote/plan";

export const VECTOR_PARAMS: PayParams = {
  registryId: ELY,
  node: NODE,
  expectedDestination: wallet,
  expectedSplitsHash: `0x${"00".repeat(32)}`,
  linkId: `0x${"00".repeat(32)}`,
  tokenIn: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
  amountIn: 40n * 10n ** 18n,
  normalize: { target: "0x0000000000000000000000000000000000000000", data: "0x", assetOut: "0x0000000000000000000000000000000000000000", amountIn: 0n, minOut: 0n, gasBudget: 0 },
  steps: [
    { target: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", data: "0xe21fd0e9deadbeef", assetOut: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", amountIn: 19_900_000_000_000_000_000n, minOut: 1_300_000_000n, gasBudget: 900_000 },
  ],
  fallbackSteps: [],
  memoHash: `0x${"cd".repeat(32)}`,
  deadline: 1_800_000_000,
};

export const PARAMS_HASH = "0xd13e2f53db7e49da50f37252a700696e6aadcaf0dcab66be79a53c403b7c039c";

test("PayParams hash matches the router's keccak256(abi.encode(p))", () => {
  expect(paramsHash(VECTOR_PARAMS)).toBe(PARAMS_HASH);
});
