import type { ChainReader } from "../chain/reader";
import type { Db } from "../db";
import { insertGuardSample } from "../repo";
import { log } from "../http/log";

/** Every 30 s: PriceGuard.check for each active asset, stored for the health page and the kill metrics. */
export async function sampleGuardsOnce(db: Db, chain: ChainReader): Promise<number> {
  const assets = await chain.activeAssets();
  for (const a of assets) {
    const g = await chain.guardCheck(a);
    await insertGuardSample(db, a, g.ok, g.reason, g.priceX18);
    if (!g.ok) log("guard_not_ok", { asset: a, reason: g.reason });
  }
  return assets.length;
}

export function startGuardSampler(db: Db, chain: ChainReader, everyMs = 30_000): () => void {
  const timer = setInterval(() => {
    sampleGuardsOnce(db, chain).catch((e) => log("guard_sampler_error", { message: e instanceof Error ? e.message : String(e) }));
  }, everyMs);
  return () => clearInterval(timer);
}
