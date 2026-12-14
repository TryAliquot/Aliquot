import { getAddress, isHex, type Address, type Hex } from "viem";
import { z } from "zod";
import { KNOWN, NATIVE } from "../chain/elysium";
import type { Route, RouteSource } from "./plan";

const BASE = "https://aggregator-api.kyberswap.com/elysium/api/v1";

const routesResponse = z.object({
  data: z.object({ routeSummary: z.record(z.string(), z.unknown()), routerAddress: z.string() }).nullable().optional(),
});
const buildResponse = z.object({
  data: z.object({ data: z.string(), routerAddress: z.string(), amountOut: z.string(), gas: z.string() }),
});

export type KyberOptions = {
  clientId: string;
  router: Address; // our TagRouter: sender and recipient of every route
  isVenue: (target: Address, selector: Hex) => Promise<boolean>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * KyberSwap MetaAggregationRouterV2 routes. Defences against a wrong or compromised API response:
 * the target must be the pinned Kyber router, its selector must be on the on-chain venue allowlist, and the
 * calldata must send the output to TagRouter (the API is told sender = recipient = router; the router then measures
 * its own balance delta, so a route paying anyone else simply fails minOut and safe-settles).
 */
export function kyberSource(opts: KyberOptions): RouteSource {
  const f = opts.fetchImpl ?? fetch;
  const timeout = opts.timeoutMs ?? 4_000;
  const headers = { "x-client-id": opts.clientId, "content-type": "application/json" };

  return {
    async route(tokenIn, tokenOut, amountIn): Promise<Route | null> {
      if (amountIn === 0n) return null;
      const qs = new URLSearchParams({ tokenIn: tokenIn === NATIVE ? NATIVE : tokenIn, tokenOut, amountIn: amountIn.toString() });
      const r1 = await f(`${BASE}/routes?${qs}`, { headers, signal: AbortSignal.timeout(timeout) });
      if (!r1.ok) return null;
      const routes = routesResponse.safeParse(await r1.json());
      if (!routes.success || !routes.data.data) return null;

      const r2 = await f(`${BASE}/route/build`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(timeout),
        body: JSON.stringify({
          routeSummary: routes.data.data.routeSummary,
          sender: opts.router,
          recipient: opts.router,
          slippageTolerance: 0, // minOut is set by the planner from the recipient's slippage, not by the API
          deadline: Math.floor(Date.now() / 1000) + 120,
        }),
      });
      if (!r2.ok) return null;
      const built = buildResponse.safeParse(await r2.json());
      if (!built.success) return null;
      const { data, routerAddress, amountOut, gas } = built.data.data;
      if (!isHex(data) || data.length < 10) return null;
      const target = getAddress(routerAddress);
      if (target !== getAddress(KNOWN.KYBER_ROUTER)) return null;
      const selector = data.slice(0, 10) as Hex;
      if (!(await opts.isVenue(target, selector))) return null;
      return { source: "kyberswap", target, data, amountOut: BigInt(amountOut), gas: Number(gas) };
    },
  };
}
