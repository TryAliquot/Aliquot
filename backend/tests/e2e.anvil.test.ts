/**
 * End to end on a local anvil fork of Elysium at the pinned block: deploy the real contracts with the shipping
 * deploy path, then drive the real backend (viem reader, tRPC procedures, indexer) against them.
 * Opt-in: ANVIL_E2E=1 bun test tests/e2e.anvil.test.ts   (needs anvil and forge on PATH; reads the public RPC only)
 * Keys below are anvil's published test keys; nothing is sent to the real chain.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  keccak256,
  parseEther,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysium, KNOWN, NATIVE } from "../src/chain/elysium";
import { mixRegistryAbi, tagRouterAbi } from "../src/chain/abi.generated";
import { viemReader } from "../src/chain/reader";
import { loadConfig, type Contracts } from "../src/config";
import { rateLimiter } from "../src/http/rateLimit";
import { appRouter } from "../src/trpc/router";
import { indexOnce, viemLogSource } from "../src/workers/indexer";
import type { Db } from "../src/db";
import { testDb } from "./helpers/pglite";

const ENABLED = process.env.ANVIL_E2E === "1";
const PORT = 8_546;
const RPC = `http://127.0.0.1:${PORT}`;
const FORK_BLOCK = 13_389_453n;
const KEYS = ["0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"] as const;
// Deployer: anvil account #0 (DeployLocal requires it). Everyone else uses fresh keys derived here: anvil's other
// published accounts are EIP-7702-delegated on Elysium (sweepers), which forward any native HYPE they receive.
const relayer = privateKeyToAccount(KEYS[0]);
const recipient = privateKeyToAccount(keccak256(toHex("aliquot-e2e-recipient")));
const payer = privateKeyToAccount(keccak256(toHex("aliquot-e2e-payer")));

let anvil: ReturnType<typeof Bun.spawn> | undefined;
let contracts: Contracts;
let db: Db;
let client: PublicClient;

async function waitForRpc() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
      if (r.ok) return;
    } catch {}
    await Bun.sleep(500);
  }
  throw new Error("anvil did not start");
}

function caller(now: number) {
  const chain = viemReader(RPC, contracts, { timeoutMs: 120_000 }); // a cold fork fetches state on first read
  return appRouter.createCaller({
    cfg: loadConfig({ NODE_ENV: "test", QUOTE_TTL_SECONDS: "60" }),
    chain,
    db,
    source: { route: async () => null }, // no aggregator on a fork: conversions are declined and safe-settle
    limiter: rateLimiter(1_000),
    ip: "127.0.0.1",
    now: () => now,
  });
}

describe.skipIf(!ENABLED)("end to end on an anvil fork", () => {
  beforeAll(async () => {
    anvil = Bun.spawn(
      ["anvil", "--fork-url", "https://rpc.elysium.kinetiq.xyz", "--fork-block-number", FORK_BLOCK.toString(), "--chain-id", "99901", "--port", String(PORT), "--silent"],
      { stdout: Bun.file(process.env.ANVIL_LOG ?? "/dev/null"), stderr: Bun.file(process.env.ANVIL_LOG ?? "/dev/null") },
    );
    await waitForRpc();
    const out = Bun.spawnSync(
      ["forge", "script", "script/Deploy.s.sol:DeployLocal", "--sig", "runLocal()", "--rpc-url", RPC, "--broadcast", "--private-key", KEYS[0]],
      { cwd: join(import.meta.dir, "..", "..", "contracts"), env: { ...process.env, FOUNDRY_PROFILE: "default" } },
    );
    const text = out.stdout.toString();
    const pick = (k: string) => text.match(new RegExp(`${k} (0x[0-9a-fA-F]{40})`))?.[1] as Address;
    contracts = {
      router: pick("ROUTER_ADDRESS"),
      allowlist: pick("ALLOWLIST_ADDRESS"),
      mixRegistry: pick("MIX_REGISTRY_ADDRESS"),
      priceGuard: pick("PRICE_GUARD_ADDRESS"),
      tagBinding: pick("TAG_BINDING_ADDRESS"),
      feeVault: pick("FEE_VAULT_ADDRESS"),
    };
    if (!contracts.router) throw new Error(`deploy failed:\n${text}\n${out.stderr.toString()}`);
    client = createPublicClient({ chain: elysium, transport: http(RPC) }) as PublicClient;
    await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [payer.address, "0x56BC75E2D63100000"] }),
    });
    for (const a of [payer.address, recipient.address]) {
      if (await client.getCode({ address: a })) throw new Error(`${a} has code on the fork; pick another e2e key`);
    }
    db = await testDb();
  }, 180_000);

  afterAll(() => {
    anvil?.kill();
  });

  test("health reads the deployed contracts and the real price guard", async () => {
    const now = Number((await client.getBlock()).timestamp);
    const h = await caller(now).health();
    expect(h.deployed).toBe(true);
    expect(h.conversionsOff).toBe(false);
    expect(h.assets.map((a) => a.address)).toEqual([KNOWN.USDC, KNOWN.WHYPE]);
    expect(h.assets.find((a) => a.address === KNOWN.WHYPE)?.guardOk).toBe(true);
  }, 120_000);

  test("a wallet sets its mix by signature; a third party relays it", async () => {
    const now = Number((await client.getBlock()).timestamp);
    const legs = [
      { asset: KNOWN.USDC, bps: 5_000, maxSlippageBps: 0, deliverNative: false },
      { asset: KNOWN.WHYPE, bps: 5_000, maxSlippageBps: 0, deliverNative: true },
    ];
    const prep = await caller(now).mix.prepareSet({ wallet: recipient.address, legs });
    const signature = await recipient.signTypedData({
      ...prep.typedData,
      message: { ...prep.typedData.message, nonce: BigInt(prep.nonce), deadline: BigInt(prep.typedData.message.deadline) },
    } as never);
    const wallet = createWalletClient({ account: relayer, chain: elysium, transport: http(RPC) });
    const hash = await wallet.writeContract({
      address: contracts.mixRegistry,
      abi: mixRegistryAbi,
      functionName: "setMixBySig",
      args: [recipient.address, legs, BigInt(prep.nonce), BigInt(prep.typedData.message.deadline), signature],
    });
    await client.waitForTransactionReceipt({ hash });
    const mix = await caller(now).mix.get({ wallet: recipient.address });
    expect(mix.isDefault).toBe(false);
    expect(mix.legs[1]).toMatchObject({ asset: KNOWN.WHYPE, deliverNative: true });
  }, 120_000);

  test("quote, build, pay in native HYPE, then index the receipt", async () => {
    const now = Number((await client.getBlock()).timestamp);
    const q = await caller(now).pay.quote({ to: { wallet: recipient.address }, tokenIn: NATIVE, amountIn: parseEther("2").toString() });
    // USDC leg: no aggregator on the fork, so the planner declines it and plans pass-through (rung 3)
    expect(q.preview[0]!.legs.map((l) => l.expectedRung)).toEqual([3, 0]);
    const tx = await caller(now).pay.buildTx({ quoteId: q.quoteId, payer: payer.address, mode: "direct" });
    if (tx.mode !== "direct") throw new Error("mode");

    const before = await client.getBalance({ address: recipient.address });
    const wallet = createWalletClient({ account: payer, chain: elysium, transport: http(RPC) });
    // The plan's gas limit, as a wallet must send it. eth_estimateGas lands on 390,628 here and the payment then
    // reverts at that limit: legs run behind try/catch and gasleft() checks, so the estimate is not monotonic.
    const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data as Hex, value: BigInt(tx.value), gas: BigInt(tx.gas) });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe("success");
    expect((await client.getBalance({ address: recipient.address })) - before).toBe(parseEther("1"));

    const rid = receipt.logs
      .map((l) => {
        try {
          return decodeEventLog({ abi: tagRouterAbi, data: l.data, topics: l.topics });
        } catch {
          return null;
        }
      })
      .find((e) => e?.eventName === "Receipt")!.args as { receiptId: Hex };

    const src = viemLogSource(RPC);
    for (let i = 0; i < 10; i++) {
      const at = await indexOnce(db, src, contracts, FORK_BLOCK);
      if (at !== null && at >= receipt.blockNumber) break;
    }
    const indexed = await caller(now).receipt.byId({ receiptId: rid.receiptId });
    // The fast-path leg settles (and emits) first; the declined USDC leg passes through as WHYPE with a Notice.
    expect(indexed.legs.map((l) => [l.asset.toLowerCase(), l.rung])).toEqual([
      [NATIVE.toLowerCase(), 0],
      [KNOWN.WHYPE.toLowerCase(), 3],
    ]);
    expect(indexed.legs[0]!.noticeReason).toBeNull();
    expect(indexed.legs[1]!.noticeReason).not.toBeNull();
    expect(indexed.legs[1]!.intendedAsset?.toLowerCase()).toBe(KNOWN.USDC.toLowerCase());
    expect(indexed.payer).toBe(payer.address.toLowerCase() as Hex);
  }, 240_000);
});
