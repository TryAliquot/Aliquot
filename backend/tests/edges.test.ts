import { describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";
import { kyberSource } from "../src/quote/kyber";
import { KNOWN } from "../src/chain/elysium";
import { loadConfig } from "../src/config";
import { createApp } from "../src/http/app";
import { rateLimiter } from "../src/http/rateLimit";
import { parseTag, REGISTRY_ELY, REGISTRY_HL } from "../src/tags";
import { CONTRACTS, FakeChain, USDC, WHYPE } from "./helpers/fakeChain";

const ROUTER = CONTRACTS.router;

function kyberFetch(build: Record<string, unknown>, opts: { routesOk?: boolean } = {}) {
  const seen: { url: string; body?: unknown }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes("/routes?")) {
      return new Response(JSON.stringify({ data: opts.routesOk === false ? null : { routeSummary: { x: 1 }, routerAddress: KNOWN.KYBER_ROUTER } }));
    }
    return new Response(JSON.stringify({ data: build }));
  }) as unknown as typeof fetch;
  return { f, seen };
}

describe("kyber source", () => {
  const good = { data: "0xe21fd0e9aabbccdd", routerAddress: KNOWN.KYBER_ROUTER, amountOut: "123", gas: "300000" };

  test("asks for routes paid to the router and returns an allowlisted route", async () => {
    const { f, seen } = kyberFetch(good);
    const src = kyberSource({ clientId: "aliquot", router: ROUTER, isVenue: async () => true, fetchImpl: f });
    const r = await src.route(USDC, WHYPE, 1_000_000n);
    expect(r).toEqual({ source: "kyberswap", target: KNOWN.KYBER_ROUTER, data: good.data as Hex, amountOut: 123n, gas: 300_000 });
    expect(seen[1]!.body).toMatchObject({ sender: ROUTER, recipient: ROUTER, slippageTolerance: 0 });
  });

  test("refuses a route to any other contract, an unallowlisted selector, or malformed data", async () => {
    const other = "0x000000000000000000000000000000000000dEaD" as Address;
    const cases: [Record<string, unknown>, boolean][] = [
      [{ ...good, routerAddress: other }, true],
      [good, false],
      [{ ...good, data: "0x12" }, true],
      [{ ...good, data: "not-hex" }, true],
      [{ ...good, amountOut: undefined }, true],
    ];
    for (const [build, venueOk] of cases) {
      const { f } = kyberFetch(build);
      const src = kyberSource({ clientId: "aliquot", router: ROUTER, isVenue: async () => venueOk, fetchImpl: f });
      expect(await src.route(USDC, WHYPE, 1n)).toBeNull();
    }
  });

  test("no route, an HTTP error or a zero amount returns null", async () => {
    const { f } = kyberFetch(good, { routesOk: false });
    expect(await kyberSource({ clientId: "a", router: ROUTER, isVenue: async () => true, fetchImpl: f }).route(USDC, WHYPE, 1n)).toBeNull();
    const err = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await kyberSource({ clientId: "a", router: ROUTER, isVenue: async () => true, fetchImpl: err }).route(USDC, WHYPE, 1n)).toBeNull();
    expect(await kyberSource({ clientId: "a", router: ROUTER, isVenue: async () => true, fetchImpl: err }).route(USDC, WHYPE, 0n)).toBeNull();
  });
});

describe("tags", () => {
  test(".ely nodes are keccak256(label); .hl nodes are ERC-137 namehashes", () => {
    const e = parseTag("bona.ely");
    expect(e.registryId).toBe(REGISTRY_ELY);
    expect(e.registryId).toBe("0xf905cbafd94f877cfc6bd4f474aaaac024ad2446c37f633fe57f1c2bcd7fa5d7");
    expect(parseTag("alice.hl").registryId).toBe(REGISTRY_HL);
    expect(REGISTRY_HL).toBe("0xd5441e5b966dbc889981f4ec0d081b380ea808b02cec2a8335f8de980fc2d6b2");
    expect(parseTag("  Bona.ELY ").tag).toBe("bona.ely");
  });
});

describe("config", () => {
  test("contract addresses are all or nothing", () => {
    expect(loadConfig({}).contracts).toBeNull();
    expect(() => loadConfig({ ROUTER_ADDRESS: ROUTER })).toThrow("set all six or none");
    const all = loadConfig({
      ROUTER_ADDRESS: CONTRACTS.router,
      ALLOWLIST_ADDRESS: CONTRACTS.allowlist,
      MIX_REGISTRY_ADDRESS: CONTRACTS.mixRegistry,
      PRICE_GUARD_ADDRESS: CONTRACTS.priceGuard,
      TAG_BINDING_ADDRESS: CONTRACTS.tagBinding,
      FEE_VAULT_ADDRESS: CONTRACTS.feeVault,
    });
    expect(all.contracts?.router).toBe(ROUTER);
  });

  test("bad values are rejected at startup", () => {
    expect(() => loadConfig({ PORT: "0" })).toThrow();
    expect(() => loadConfig({ ROUTER_ADDRESS: "0x123" })).toThrow();
    expect(() => loadConfig({ QUOTE_TTL_SECONDS: "1" })).toThrow();
  });
});

describe("rate limiter", () => {
  test("fixed window per key", () => {
    let t = 0;
    const l = rateLimiter(2, () => t);
    expect([l.take("a"), l.take("a"), l.take("a"), l.take("b")]).toEqual([true, true, false, true]);
    t = 60_000;
    expect(l.take("a")).toBe(true);
  });
});

describe("http app", () => {
  const app = createApp({
    cfg: loadConfig({ APP_COMMIT_SHA: "deadbee", WEB_ORIGIN: "https://app.example" }),
    chain: new FakeChain(),
    db: null,
    source: null,
    limiter: rateLimiter(60),
    now: () => 1_765_000_000,
  });

  async function withServer(fn: (base: string) => Promise<void>) {
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as { port: number }).port;
    try {
      await fn(`http://127.0.0.1:${port}`);
    } finally {
      server.close();
    }
  }

  test("/health reports the build commit; headers are hardened", () =>
    withServer(async (base) => {
      const res = await fetch(`${base}/health`);
      expect(await res.json()).toMatchObject({ status: "ok", commit: "deadbee", deployed: true });
      expect(res.headers.get("x-powered-by")).toBeNull();
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-request-id")).toBeTruthy();
    }));

  test("tRPC over HTTP: queries work and errors carry the brief's code, not internals", () =>
    withServer(async (base) => {
      const ok = await fetch(`${base}/trpc/health`);
      expect(((await ok.json()) as { result: { data: { deployed: boolean } } }).result.data.deployed).toBe(true);
      const input = encodeURIComponent(JSON.stringify({ tag: "nope" }));
      const bad = await fetch(`${base}/trpc/tag.resolve?input=${input}`);
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { error: { message: string } }).error.message).toBe("BAD_INPUT");
      const nodb = await fetch(`${base}/trpc/stats.summary`);
      expect(((await nodb.json()) as { error: { message: string; data: Record<string, unknown> } }).error).toMatchObject({
        message: "NO_DATABASE",
      });
    }));

  test("CORS only for the configured origin; unknown routes 404", () =>
    withServer(async (base) => {
      const good = await fetch(`${base}/health`, { headers: { origin: "https://app.example" } });
      expect(good.headers.get("access-control-allow-origin")).toBe("https://app.example");
      const evil = await fetch(`${base}/health`, { headers: { origin: "https://evil.example" } });
      expect(evil.headers.get("access-control-allow-origin")).toBeNull();
      expect((await fetch(`${base}/v1/anything`)).status).toBe(404);
    }));

  test("oversized request bodies are refused", () =>
    withServer(async (base) => {
      const res = await fetch(`${base}/trpc/health`, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(40_000) });
      expect(res.status).toBeGreaterThanOrEqual(400);
    }));
});
