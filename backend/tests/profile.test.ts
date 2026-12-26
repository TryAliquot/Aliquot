import { describe, expect, test } from "bun:test";
import { handleProblem, legsProblem, profileMessage, profileProblem, verifyProfileSignature } from "../src/profile";
import { testWallet } from "./helpers/fakes";

const alice = testWallet(11);
const NOW = Date.parse("2026-12-26T10:00:00.000Z");
const base = {
  handle: "studio",
  legs: [{ token: "USDC" as const, bps: 5000 }, { token: "SOL" as const, bps: 3000 }, { token: "USDT" as const, bps: 2000 }],
  slippageBps: 50,
  version: 1,
  issuedAt: "2026-12-26T10:00:00.000Z",
};

describe("profile message", () => {
  test("pinned text: what the wallet shows the recipient", () => {
    expect(profileMessage({ ...base, wallet: alice.wallet })).toBe(
      [
        "Aliquot receive-mix",
        "",
        "Handle: studio",
        `Wallet: ${alice.wallet}`,
        "Mix: USDC 50%, SOL 30%, USDT 20%",
        "Max slippage: 0.5%",
        "Version: 1",
        "Issued at: 2026-12-26T10:00:00.000Z",
        "",
        "Signing saves where and how you get paid. It does not move funds or approve a transaction.",
      ].join("\n"),
    );
  });

  test("odd percentages keep their precision", () => {
    const m = profileMessage({ ...base, wallet: alice.wallet, legs: [{ token: "SOL", bps: 3333 }, { token: "USDC", bps: 6667 }], slippageBps: 125 });
    expect(m).toContain("Mix: SOL 33.33%, USDC 66.67%");
    expect(m).toContain("Max slippage: 1.25%");
  });

  test("the web app builds the same bytes (payers verify in the browser)", async () => {
    const web = await import("../../src/profile");
    for (const legs of [base.legs, [{ token: "SOL" as const, bps: 10_000 }], [{ token: "USDT" as const, bps: 3333 }, { token: "USDC" as const, bps: 6667 }]]) {
      const f = { ...base, legs, wallet: alice.wallet };
      expect(web.profileMessage(f)).toBe(profileMessage(f));
    }
  });
});

describe("signatures", () => {
  test("a wallet's signature verifies; any change to the message breaks it", () => {
    const p = alice.profile(base);
    expect(verifyProfileSignature(p)).toBe(true);
    expect(verifyProfileSignature({ ...p, legs: [{ token: "USDC", bps: 10_000 }] })).toBe(false);
    expect(verifyProfileSignature({ ...p, handle: "studi0" })).toBe(false);
    expect(verifyProfileSignature({ ...p, wallet: testWallet(12).wallet })).toBe(false); // the API cannot redirect it
    expect(verifyProfileSignature({ ...p, signature: "1111" })).toBe(false);
    expect(verifyProfileSignature({ ...p, signature: "not base58 0OIl" })).toBe(false);
  });

  test("profileProblem: the full rule set", () => {
    const ok = alice.profile(base);
    expect(profileProblem(ok, NOW)).toBeNull();
    expect(profileProblem(ok, NOW + 16 * 60_000)).toBe("STALE_MESSAGE");
    expect(profileProblem(alice.profile({ ...base, handle: "Bad Name" }), NOW)).toBe("HANDLE_INVALID");
    expect(profileProblem(alice.profile({ ...base, legs: [{ token: "USDC", bps: 9000 }] }), NOW)).toBe("BAD_INPUT");
    expect(profileProblem(alice.profile({ ...base, slippageBps: 301 }), NOW)).toBe("BAD_INPUT");
    expect(profileProblem(alice.profile({ ...base, issuedAt: "2026-12-26T10:00:00Z" }), NOW)).toBe("BAD_INPUT"); // not canonical ISO
    expect(profileProblem({ ...ok, signature: testWallet(12).profile(base).signature }, NOW)).toBe("BAD_SIGNATURE");
  });
});

describe("handles and legs", () => {
  test.each([
    ["ab", false], ["abc", true], ["studio-7", true], ["-abc", false], ["abc-", false], ["a--b", false], ["ABC", false],
    ["dashboard", false], ["pay", false], ["x".repeat(32), true], ["x".repeat(33), false], ["stüdio", false], ["a.b", false],
  ])("%s → %p", (h, ok) => {
    expect(handleProblem(h) === null).toBe(ok);
  });

  test("legs: 1–3 distinct mix tokens, each ≥1%, summing to 100%", () => {
    expect(legsProblem([{ token: "SOL", bps: 10_000 }])).toBeNull();
    expect(legsProblem([])).not.toBeNull();
    expect(legsProblem([{ token: "SOL", bps: 5000 }, { token: "SOL", bps: 5000 }])).not.toBeNull();
    expect(legsProblem([{ token: "SOL", bps: 9_950 }, { token: "USDC", bps: 50 }])).not.toBeNull();
    expect(legsProblem([{ token: "BONK" as never, bps: 10_000 }])).not.toBeNull();
  });
});
