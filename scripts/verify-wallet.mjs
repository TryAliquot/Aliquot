// Browser check of the RainbowKit wallet flow against an isolated EIP-6963 provider fixture. No real wallet,
// key or transaction is involved. Run with the dev server up: node scripts/verify-wallet.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
const icon =
  "data:image/svg+xml;base64," +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>').toString("base64");
const page = await browser.newPage();
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
try {

  // No wallet installed: the RainbowKit modal still opens.
  await page.goto(base + "/dashboard");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");

  await page.addInitScript((icon) => {
    const listeners = new Map(),
      a = "0x" + "12".repeat(20);
    let chain = "0x1",
      accounts = [],
      added = false;
    window.calls = [];
    // Wallets reject with Error instances carrying an EIP-1193 code.
    const rpcError = (code, message) => Object.assign(new Error(message), { code });
    window.reject = true;
    window.change = (key, val) => {
      if (key === "chainChanged") chain = val;
      if (key === "accountsChanged") accounts = val;
      for (const fn of listeners.get(key) || []) fn(val);
    };
    const provider = {
      on(k, fn) {
        if (!listeners.has(k)) listeners.set(k, new Set());
        listeners.get(k).add(fn);
      },
      removeListener(k, fn) {
        listeners.get(k)?.delete(fn);
      },
      async request({ method, params }) {
        window.calls.push(method);
        if (method === "eth_accounts") return accounts;
        if (method === "eth_chainId") return chain;
        if (method === "eth_requestAccounts") {
          if (window.reject) throw rpcError(4001, "User rejected the request.");
          accounts = [a];
          window.change("accountsChanged", accounts);
          return accounts;
        }
        if (method === "wallet_switchEthereumChain") {
          if (!added) throw rpcError(4902, "Unrecognized chain ID.");
          window.change("chainChanged", params[0].chainId);
          return null;
        }
        if (method === "wallet_addEthereumChain") {
          const c = params[0];
          if (c.chainId !== "0x1863d" || c.rpcUrls[0] !== "https://rpc.elysium.kinetiq.xyz")
            throw Error("incorrect chain");
          added = true;
          window.change("chainChanged", c.chainId); // like MetaMask: adding also switches
          return null;
        }
        if (method === "wallet_requestPermissions") {
          // The approval prompt: a real wallet rejects here when the user declines (after a moment, not instantly).
          if (window.reject) {
            await new Promise((r) => setTimeout(r, 300));
            throw rpcError(4001, "User rejected the request.");
          }
          return [{ parentCapability: "eth_accounts" }];
        }
        if (method === "wallet_revokePermissions") {
          accounts = [];
          return null;
        }
        if (method === "wallet_getCapabilities") throw rpcError(4200, "Unsupported method.");
        throw Error("Unexpected method " + method);
      },
    };
    const announce = () =>
      window.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: Object.freeze({
            info: { uuid: "6b1a7b2e-0000-4000-8000-000000000001", name: "Fixture Wallet", icon, rdns: "test.fixture" },
            provider,
          }),
        }),
      );
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  }, icon);
  await page.reload();

  // Rejected approval leaves the user disconnected; choosing the wallet again retries.
  await page.getByRole("button", { name: "Connect wallet" }).click();
  const fixture = page.getByRole("button", { name: /Fixture Wallet/ });
  await fixture.click();
  const retry = page.getByRole("button", { name: /retry/i });
  await retry.waitFor();
  await page.evaluate(() => (window.reject = false));
  await retry.click();

  // Connecting adds Elysium to the wallet and switches to it (initialChain), so the user lands on Elysium.
  const details = page.getByRole("button", { name: "Wallet details for 0x" + "12".repeat(20), exact: true });
  await details.waitFor();

  // Account modal, then an account change from the wallet.
  await details.click();
  await page.getByRole("button", { name: "Disconnect" }).waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.change("accountsChanged", ["0x" + "ab".repeat(20)]));
  // The label carries the checksummed address, so compare case-insensitively.
  const changed = page.getByRole("button", { name: new RegExp("^Wallet details for 0x" + "ab".repeat(20) + "$", "i") });
  await changed.waitFor();

  // The wallet moves to another chain: the button asks to switch back, and the network modal does it.
  await page.evaluate(() => window.change("chainChanged", "0x1"));
  const switchBtn = page.getByRole("button", { name: "Switch to Elysium" });
  await switchBtn.click();
  await page.getByRole("dialog").getByRole("button", { name: /Elysium/ }).click();
  await changed.waitFor();

  // Disconnect from the account modal.
  await changed.click();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("button", { name: "Connect wallet" }).waitFor();

  const calls = new Set(await page.evaluate(() => window.calls));
  for (const m of ["wallet_requestPermissions", "eth_requestAccounts", "eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain"])
    assert.ok(calls.has(m), "expected " + m);
  for (const m of calls)
    assert.ok(!/^(eth_send|eth_sign|personal_sign)/.test(m), "the wallet flow must never ask to sign or send: " + m);
  console.log(
    "RainbowKit: no-wallet modal, EIP-6963 discovery, rejected approval and retry, Elysium add/switch, account modal, account and chain change, and disconnect passed with an isolated provider fixture. No signing or sending was requested.",
  );
} catch (e) {
  // Show what the page offered instead, so a changed RainbowKit flow is quick to diagnose.
  const shown = await page
    .locator('[role="dialog"]')
    .allInnerTexts()
    .catch(() => []);
  console.error("Dialog text at failure:", JSON.stringify(shown));
  console.error("Page errors:", JSON.stringify(consoleErrors.slice(-5)));
  console.error("Provider calls:", JSON.stringify(await page.evaluate(() => window.calls).catch(() => null)));
  if (process.env.WALLET_SCREENSHOT) await page.screenshot({ path: process.env.WALLET_SCREENSHOT });
  throw e;
} finally {
  await browser.close();
}
