/**
 * M0.1a: the brief's day-1 verification rows that can be checked by reading the chain. Read-only: eth_call,
 * eth_getCode, eth_getBalance and block reads only. Never signs or sends anything.
 *
 *   bun src/verify/run.ts [--out ../docs/verification/elysium-YYYY-MM-DD.json]
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { createPublicClient, getAddress, http, parseAbi, type Address, type PublicClient } from "viem";
import { elysium, KNOWN } from "../chain/elysium";

type Status = "confirmed" | "failed" | "error";
type Row = { row: string; claim: string; status: Status; observed: Record<string, unknown> };

const POOLS: Record<string, Address> = {
  AERO_USDC_WHYPE: "0x97796D80b6A1db78632f7451196b04f307329EB6",
  RAMSES_USDC_WHYPE: "0xD329b88BA62483918c3F6c9421178345cF9EEBc2",
  AERO_KHYPE_WHYPE: "0x180Aa783D1cFFc984CECb27B710686146A8905Db",
  AERO_KNTQ_WHYPE: "0x5ecB73050f35D8bD67231512C3bef91ad0b3dcc7",
  RAMSES_KNTQ_WHYPE: "0xde07161F99A7C01C56F602e73F31918cbDAc9BbC",
};
const HEVM_USDC: Address = "0xb88339CB7199b77E23DB6E890353E22632Ba630f";
const HEVM_KHYPE: Address = "0xfD739d4e423301CE9385c1fb8850539D657C296D";
const HEVM_KNTQ: Address = "0x000000000000780555bD0BCA3791f89f9542c2d6";

const abi = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function l1Address() view returns (address)",
  "function calculateL2TokenAddress(address) view returns (address)",
  "function getMinimumGasPrice() view returns (uint256)",
  "function arbOSVersion() view returns (uint256)",
  "function observe(uint32[]) view returns (int56[], uint160[])",
  "function liquidity() view returns (uint128)",
]);

export async function runVerification(rpcUrl: string): Promise<{ meta: Record<string, unknown>; rows: Row[] }> {
  const client = createPublicClient({ chain: elysium, transport: http(rpcUrl, { retryCount: 2 }) }) as PublicClient;
  const block = await client.getBlock({ blockTag: "latest" });
  const at = { blockNumber: block.number! };
  const call = <T>(address: Address, functionName: string, args: unknown[] = []) =>
    client.readContract({ address, abi, functionName: functionName as never, args: args as never, ...at }) as Promise<T>;
  const rows: Row[] = [];
  const check = async (row: string, claim: string, fn: () => Promise<[boolean, Record<string, unknown>]>) => {
    try {
      const [ok, observed] = await fn();
      rows.push({ row, claim, status: ok ? "confirmed" : "failed", observed });
    } catch (e) {
      rows.push({ row, claim, status: "error", observed: { error: e instanceof Error ? e.message.split("\n")[0] : String(e) } });
    }
  };

  await check("1", "Chain id is 99901 and the gas floor is 0.5 gwei", async () => {
    const id = await client.getChainId();
    const floor = await call<bigint>("0x000000000000000000000000000000000000006C", "getMinimumGasPrice");
    const arbos = await call<bigint>("0x0000000000000000000000000000000000000064", "arbOSVersion");
    return [id === 99_901 && floor === 500_000_000n, { chainId: id, minGasPriceWei: floor.toString(), arbOSVersion: arbos.toString() }];
  });

  await check("R1", "Both public tag registries have code", async () => {
    const codes = await Promise.all([KNOWN.ELY_NAMES, KNOWN.HL_SHADOW].map((a) => client.getCode({ address: a, ...at })));
    const sizes = codes.map((c) => (c ? (c.length - 2) / 2 : 0));
    return [sizes.every((s) => s > 0), { elyNamesBytes: sizes[0], hlShadowBytes: sizes[1] }];
  });

  await check("2", "USDC has 6 decimals and maps to HyperEVM USDC", async () => {
    const [dec, sym, l1, supply] = await Promise.all([
      call<number>(KNOWN.USDC, "decimals"),
      call<string>(KNOWN.USDC, "symbol"),
      call<Address>(KNOWN.USDC, "l1Address"),
      call<bigint>(KNOWN.USDC, "totalSupply"),
    ]);
    return [dec === 6 && sym === "USDC" && getAddress(l1) === HEVM_USDC, { decimals: dec, symbol: sym, l1Address: l1, totalSupply: supply.toString() }];
  });

  await check("5", "WHYPE supply equals its HYPE balance", async () => {
    const [supply, bal] = await Promise.all([call<bigint>(KNOWN.WHYPE, "totalSupply"), client.getBalance({ address: KNOWN.WHYPE, ...at })]);
    return [supply === bal, { totalSupply: supply.toString(), balance: bal.toString() }];
  });

  await check("6", "kHYPE is the canonical gateway token for HyperEVM kHYPE", async () => {
    const [mapped, l1] = await Promise.all([
      call<Address>(KNOWN.GATEWAY_ROUTER, "calculateL2TokenAddress", [HEVM_KHYPE]),
      call<Address>(KNOWN.KHYPE, "l1Address"),
    ]);
    return [getAddress(mapped) === KNOWN.KHYPE && getAddress(l1) === HEVM_KHYPE, { gatewayMapsTo: mapped, l1Address: l1 }];
  });

  await check("29", "KNTQ (Elysium half) is the gateway token for the HyperEVM address", async () => {
    const mapped = await call<Address>(KNOWN.GATEWAY_ROUTER, "calculateL2TokenAddress", [HEVM_KNTQ]);
    return [getAddress(mapped) === KNOWN.KNTQ, { gatewayMapsTo: mapped, note: "the HyperEVM half is unverified here" }];
  });

  await check("25", "The look-alike Wrapped HYPE has no l1Address (not a gateway token)", async () => {
    try {
      const l1 = await call<Address>(KNOWN.LOOKALIKE_WHYPE, "l1Address");
      return [false, { l1Address: l1 }];
    } catch {
      return [true, { l1Address: "reverts" }];
    }
  });

  await check("13", "Every guard pool serves a 120 s observe() and has liquidity", async () => {
    const out: Record<string, unknown> = {};
    let ok = true;
    for (const [name, pool] of Object.entries(POOLS)) {
      try {
        const [ticks] = await call<[bigint[], bigint[]]>(pool, "observe", [[120, 0]]);
        const liq = await call<bigint>(pool, "liquidity");
        const meanTick = (BigInt(ticks[1]!) - BigInt(ticks[0]!)) / 120n;
        out[name] = { meanTick: meanTick.toString(), liquidity: liq.toString() };
        if (liq === 0n) ok = false;
      } catch (e) {
        ok = false;
        out[name] = { error: e instanceof Error ? e.message.split("\n")[0] : String(e) };
      }
    }
    return [ok, out];
  });

  await check("infra", "Permit2, StateView, Universal Router and the Kyber router have code", async () => {
    const targets = {
      PERMIT2: KNOWN.PERMIT2,
      V4_STATE_VIEW: "0x27eD73aE0652fdCf71d6793412A7525f32bE9dfE" as Address,
      UNIVERSAL_ROUTER: "0x1B341FDD55d56F8E08409A2C25DDFad93Eb03C1a" as Address,
      KYBER_ROUTER: KNOWN.KYBER_ROUTER,
    };
    const out: Record<string, number> = {};
    for (const [k, a] of Object.entries(targets)) {
      const code = await client.getCode({ address: a, ...at });
      out[k] = code ? (code.length - 2) / 2 : 0;
    }
    return [Object.values(out).every((n) => n > 0), out];
  });

  return {
    meta: {
      chainId: elysium.id,
      blockNumber: block.number!.toString(),
      blockTimestamp: Number(block.timestamp),
      blockTimeUtc: new Date(Number(block.timestamp) * 1000).toISOString(),
      rpc: new URL(rpcUrl).host, // host only: provider URLs can carry keys
      method: "read-only eth_call / eth_getCode / eth_getBalance at one pinned block",
    },
    rows,
  };
}

if (import.meta.main) {
  const rpc = process.env.ELY_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
  const outIdx = process.argv.indexOf("--out");
  const result = await runVerification(rpc);
  const json = JSON.stringify(result, null, 2);
  if (outIdx > 0 && process.argv[outIdx + 1]) writeFileSync(process.argv[outIdx + 1]!, `${json}\n`);
  console.log(json);
  const bad = result.rows.filter((r) => r.status !== "confirmed");
  process.exit(bad.length ? 1 : 0);
}
