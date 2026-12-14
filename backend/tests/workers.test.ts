import { expect, test } from "bun:test";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { sampleGuardsOnce } from "../src/workers/guardSampler";
import { errorName, viemReader } from "../src/chain/reader";
import { testDb } from "./helpers/pglite";
import { CONTRACTS, FakeChain, KNTQ } from "./helpers/fakeChain";

test("guard sampler stores one row per active asset, including failures", async () => {
  const db = await testDb();
  const chain = new FakeChain();
  chain.guards[KNTQ.toLowerCase()] = { ok: false, priceX18: 0n, reason: "VenuesDisagree" };
  expect(await sampleGuardsOnce(db, chain)).toBe(3);
  const rows = await db.query<{ asset: string; ok: boolean; reason: string }>("SELECT asset, ok, reason FROM guard_samples ORDER BY asset");
  expect(rows.rows).toHaveLength(3);
  expect(rows.rows.find((r) => r.asset === KNTQ.toLowerCase())).toMatchObject({ ok: false, reason: "VenuesDisagree" });
});

test("errorName finds a decoded custom error through viem's cause chain", () => {
  const inner = Object.assign(new BaseError("revert"), { data: { errorName: "NotBound" } });
  const outer = new BaseError("call failed", { cause: inner });
  expect(errorName(outer)).toBe("NotBound");
  expect(errorName(new Error("network"))).toBeUndefined();
  void ContractFunctionRevertedError;
});

test("viemReader exposes the configured contracts and never reads at construction", () => {
  const r = viemReader("http://127.0.0.1:9", CONTRACTS);
  expect(r.contracts).toEqual(CONTRACTS);
});
