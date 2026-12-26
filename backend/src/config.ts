import { z } from "zod";
import { isAddress, type Address } from "@solana/kit";

const optionalWallet = z.preprocess(
  (v) => (v === "" ? undefined : v),
  z
    .string()
    .refine((v) => isAddress(v), "not a Solana address")
    .transform((v) => v as Address)
    .optional(),
);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  APP_COMMIT_SHA: z.string().default("unknown"),
  DATABASE_URL: z.string().optional(),
  SOLANA_RPC_URL: z.string().url().default("https://api.mainnet-beta.solana.com"),
  SOLANA_CLUSTER: z.enum(["mainnet-beta", "devnet"]).default("mainnet-beta"),
  JUPITER_API_URL: z.string().url().default("https://lite-api.jup.ag"),
  JUPITER_API_KEY: z.string().optional(),
  /** Public URL of this API. Used in Solana Pay links. */
  PUBLIC_API_URL: z.string().url().default("http://127.0.0.1:3001"),
  WEB_ORIGIN: z.string().default("http://127.0.0.1:5173"),
  QUOTE_TTL_SECONDS: z.coerce.number().int().min(10).max(90).default(45),
  QUOTE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(30),
  /** Protocol fee on the payment amount, taken in the input token. 0 (the default) means no fee instruction at all. */
  FEE_BPS: z.coerce.number().int().min(0).max(100).default(0),
  FEE_WALLET: optionalWallet,
  /** Ceiling for the priority fee the API adds, in micro-lamports per compute unit. */
  PRIORITY_FEE_MAX: z.coerce.number().int().min(0).max(50_000_000).default(2_000_000),
  WORKERS_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const cfg = schema.parse(env);
  if (cfg.FEE_BPS > 0 && !cfg.FEE_WALLET) throw new Error("FEE_BPS is set: FEE_WALLET is required");
  return cfg;
}
