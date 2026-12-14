import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const page = await browser.newPage();
  await page.goto(base + "/dashboard");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("link", { name: "Get MetaMask" }).waitFor();
  await page.addInitScript(() => {
    const listeners = new Map(),
      a = "0x" + "12".repeat(20);
    let chain = "0x1",
      accounts = [],
      added = false;
    window.calls = [];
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
          if (window.reject) throw { code: 4001 };
          accounts = [a];
          window.change("accountsChanged", accounts);
          return accounts;
        }
        if (method === "wallet_switchEthereumChain") {
          if (!added) throw { code: 4902 };
          chain = params[0].chainId;
          window.change("chainChanged", chain);
          return null;
        }
        if (method === "wallet_addEthereumChain") {
          if (params[0].chainId !== "0x1863d") throw Error("incorrect chain");
          added = true;
          return null;
        }
        throw Error("Unexpected method " + method);
      },
    };
    window.addEventListener("eip6963:requestProvider", () =>
      window.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: "io.metamask" }, provider },
        }),
      ),
    );
  });
  await page.reload();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: /declined/ })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window.reject = false));
  await page.getByRole("button", { name: "Connect wallet" }).click();
  const details = page.getByRole("button", { name: /Wallet details for/ });
  await details.click();
  await page.getByText("Elysium · Chain 99901").waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.change("chainChanged", "0x1"));
  await page.getByRole("button", { name: "Switch to Elysium" }).click();
  await details.waitFor();
  await page.evaluate(() =>
    window.change("accountsChanged", ["0x" + "ab".repeat(20)]),
  );
  await page.getByRole("button", { name: "Wallet details for 0x" + "ab".repeat(20), exact: true }).waitFor();
  await page.evaluate(() => window.change("disconnect", {}));
  await page.getByRole("button", { name: "Connect wallet" }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => [...new Set(window.calls)].sort()),
    [
      "eth_accounts",
      "eth_chainId",
      "eth_requestAccounts",
      "wallet_addEthereumChain",
      "wallet_switchEthereumChain",
    ],
  );
  console.log(
    "Wallet discovery, missing extension, rejected approval, Elysium add/switch, account change and disconnect passed with an isolated provider fixture.",
  );
} finally {
  await browser.close();
}
