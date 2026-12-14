import { z } from "zod";
import { getAddress, isAddress, type Address } from "viem";

const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "not an address")
  .transform((v) => getAddress(v));
const optionalAddress = z.preprocess((v) => (v === "" ? undefined : v), address.optional());

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  APP_COMMIT_SHA: z.string().default("unknown"),
  DATABASE_URL: z.string().optional(),
  ELY_RPC_URL: z.string().url().default("https://rpc.elysium.kinetiq.xyz"),
  WEB_ORIGIN: z.string().default("http://127.0.0.1:5173"),
  QUOTE_TTL_SECONDS: z.coerce.number().int().min(5).max(120).default(10),
  QUOTE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(60),
  KYBER_CLIENT_ID: z.string().default("aliquot"),
  WORKERS_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  // Our contracts. Unset until the v1.0 deployment exists: the API then reports `deployed: false`.
  ROUTER_ADDRESS: optionalAddress,
  ALLOWLIST_ADDRESS: optionalAddress,
  MIX_REGISTRY_ADDRESS: optionalAddress,
  PRICE_GUARD_ADDRESS: optionalAddress,
  TAG_BINDING_ADDRESS: optionalAddress,
  FEE_VAULT_ADDRESS: optionalAddress,
  DEPLOY_BLOCK: z.coerce.bigint().default(0n),
});

export type Config = z.infer<typeof schema> & { contracts: Contracts | null };

export type Contracts = {
  router: Address;
  allowlist: Address;
  mixRegistry: Address;
  priceGuard: Address;
  tagBinding: Address;
  feeVault: Address;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.parse(env);
  const c = {
    router: parsed.ROUTER_ADDRESS,
    allowlist: parsed.ALLOWLIST_ADDRESS,
    mixRegistry: parsed.MIX_REGISTRY_ADDRESS,
    priceGuard: parsed.PRICE_GUARD_ADDRESS,
    tagBinding: parsed.TAG_BINDING_ADDRESS,
    feeVault: parsed.FEE_VAULT_ADDRESS,
  };
  const set = Object.values(c).filter(Boolean).length;
  if (set !== 0 && set !== 6) throw new Error("contract addresses: set all six or none");
  return { ...parsed, contracts: set === 6 ? (c as Contracts) : null };
}
