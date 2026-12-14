import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { elysium } from "./elysium";
import type { Leg } from "./reader";
import type { PayParams, SwapStep } from "../quote/plan";

/** EIP-712 types exactly as the contracts hash them (MixRegistry.SETMIX_TYPEHASH, TagBinding.BIND_TYPEHASH). */
export const SET_MIX_TYPES = {
  SetMix: [
    { name: "wallet", type: "address" },
    { name: "legs", type: "Leg[]" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  Leg: [
    { name: "asset", type: "address" },
    { name: "bps", type: "uint16" },
    { name: "maxSlippageBps", type: "uint16" },
    { name: "deliverNative", type: "bool" },
  ],
} as const;

export const BIND_TYPES = {
  Bind: [
    { name: "registryId", type: "bytes32" },
    { name: "node", type: "bytes32" },
    { name: "destination", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** Permit2 SignatureTransfer with the router's PayWitness (TagRouter.PAY_WITNESS_TYPE_STRING). */
export const PERMIT2_WITNESS_TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "PayWitness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  PayWitness: [{ name: "paramsHash", type: "bytes32" }],
} as const;

export const domainFor = (name: string, verifyingContract: Address) =>
  ({ name, version: "1", chainId: elysium.id, verifyingContract }) as const;

export const setMixTypedData = (registry: Address, wallet: Address, legs: Leg[], nonce: bigint, deadline: bigint) => ({
  domain: domainFor("Aliquot MixRegistry", registry),
  types: SET_MIX_TYPES,
  primaryType: "SetMix" as const,
  message: { wallet, legs, nonce, deadline },
});

export const bindTypedData = (
  binding: Address,
  registryId: Hex,
  node: Hex,
  destination: Address,
  nonce: bigint,
  deadline: bigint,
) => ({
  domain: domainFor("Aliquot TagBinding", binding),
  types: BIND_TYPES,
  primaryType: "Bind" as const,
  message: { registryId, node, destination, nonce, deadline },
});

const STEP = {
  type: "tuple",
  components: [
    { name: "target", type: "address" },
    { name: "data", type: "bytes" },
    { name: "assetOut", type: "address" },
    { name: "amountIn", type: "uint256" },
    { name: "minOut", type: "uint256" },
    { name: "gasBudget", type: "uint32" },
  ],
} as const;

export const PAY_PARAMS_ABI = {
  type: "tuple",
  components: [
    { name: "registryId", type: "bytes32" },
    { name: "node", type: "bytes32" },
    { name: "expectedDestination", type: "address" },
    { name: "expectedSplitsHash", type: "bytes32" },
    { name: "linkId", type: "bytes32" },
    { name: "tokenIn", type: "address" },
    { name: "amountIn", type: "uint256" },
    { name: "normalize", ...STEP },
    { name: "steps", ...STEP, type: "tuple[]" },
    { name: "fallbackSteps", ...STEP, type: "tuple[]" },
    { name: "memoHash", type: "bytes32" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

/** keccak256(abi.encode(PayParams)): the router's Permit2 witness input and the quote's stable id. */
export function paramsHash(p: PayParams): Hex {
  return keccak256(encodeAbiParameters([PAY_PARAMS_ABI], [toAbi(p)]));
}

export function toAbi(p: PayParams) {
  const step = (s: SwapStep) => ({ ...s });
  return {
    ...p,
    normalize: step(p.normalize),
    steps: p.steps.map(step),
    fallbackSteps: p.fallbackSteps.map(step),
    deadline: BigInt(p.deadline),
  };
}
