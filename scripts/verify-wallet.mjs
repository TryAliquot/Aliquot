// Browser check of the Solana wallet flows against a Wallet Standard fixture wallet with throwaway ed25519 keys
// (WebCrypto, generated in the page). It signs profile messages for real, so the API verifies them, and it refuses to
// send any transaction: the run fails if the app ever asks it to. Needs the dev server and the API:
//   (cd backend && PORT=3011 DATABASE_URL=pglite:./.data/dev bun src/index.ts) &
//   ALIQUOT_API_URL=http://localhost:3011 bun run dev &
//   node scripts/verify-wallet.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";
import { fixtureWallet } from "./fixture-wallet.mjs";

const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
const handle = "fixture-" + Math.random().toString(36).slice(2, 8);

const errors = [];
const watch = (page) => {
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|429/.test(m.text()) && errors.push(m.text()));
};
const pass = (s) => console.log("PASS " + s);

try {
  // 1. Desktop, no wallet: install links
  {
    const page = await browser.newPage();
    watch(page);
    await page.goto(base + "/dashboard");
    await page.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("dialog").getByText("No Solana wallet found").waitFor();
    assert.ok(await page.getByRole("link", { name: /Get Phantom/ }).isVisible());
    await page.keyboard.press("Escape");
    await page.close();
    pass("no wallet on desktop: install links");
  }

  // 2. Phone browser, no wallet: one-tap deep links that open this page inside the wallet app
  {
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    watch(page);
    await page.goto(base + "/studio");
    await page.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).click();
    const link = page.getByRole("link", { name: /Open in Phantom/ });
    await link.waitFor();
    const href = await link.getAttribute("href");
    assert.ok(href.startsWith("https://phantom.app/ul/browse/" + encodeURIComponent(base + "/studio")), href);
    await ctx.close();
    pass("no wallet on a phone: open-in-wallet deep links");
  }

  const ctx = await browser.newContext();
  await ctx.addInitScript(fixtureWallet);
  const page = await ctx.newPage();
  watch(page);
  await page.goto(base + "/dashboard#receive");
  const header = page.locator(".dashActions");

  // 3. Rejected connection: a calm message, then a retry that works
  await page.waitForFunction(() => window.fixture?.addresses);
  await page.evaluate(() => (window.fixture.rejectNext = true));
  await header.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Connect Fixture Wallet" }).click();
  await page.getByText("Request cancelled in your wallet").waitFor();
  await page.getByRole("button", { name: "Connect Fixture Wallet" }).click();
  const [recipient, payer] = await page.evaluate(() => window.fixture.addresses);
  await header.getByRole("button", { name: `Wallet ${recipient}` }).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  pass("reject, then connect: picker closes and the header shows the wallet");

  // 4. Get paid: claim a handle, pick a mix, sign (a real ed25519 signature the API verifies)
  await page.getByPlaceholder("studio").fill(handle);
  await page.getByText("✓ Available").waitFor();
  await page.getByRole("button", { name: "50 · 30 · 20" }).click();
  await page.getByRole("button", { name: "Sign and create link" }).click();
  await page.getByRole("heading", { name: "@" + handle }).waitFor({ timeout: 15000 });
  await header.getByText("@" + handle).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.signMessages), 1);
  pass("profile signed and saved; share card and @handle shown");

  // 5. Reload: reconnects silently to the last wallet, no prompt
  await page.reload();
  await header.getByText("@" + handle).waitFor({ timeout: 15000 });
  assert.equal(await page.getByRole("dialog").count(), 0);
  pass("silent reconnect after reload");

  // 6. The wallet switches account on its side: the app follows
  await page.evaluate(() => window.fixture.switchAccount());
  await header.getByRole("button", { name: `Wallet ${payer}` }).waitFor();
  pass("account switch followed");

  // 7. Pay page: the signed mix is verified in the browser; an empty wallet can't overpay
  await page.goto(base + "/" + handle);
  await page.locator(".dashActions").getByRole("button", { name: `Wallet ${payer}` }).waitFor({ timeout: 15000 });
  await page.getByText("✓ Mix signed by this wallet").waitFor({ timeout: 15000 });
  for (const t of ["50% SOL", "30% USDC", "20% USDT"]) assert.ok(await page.locator(".whoCard").getByText(t).isVisible(), t);
  await page.locator(".tokenSelect select").selectOption("SOL");
  await page.getByPlaceholder("0.00").fill("0.01");
  await page.getByText(/Balance: 0 SOL/).waitFor({ timeout: 15000 });
  await page.getByText("more than your balance").waitFor();
  assert.ok(await page.getByRole("button", { name: "Review payment" }).isDisabled());
  pass("pay page: signature verified, mix shown, balance guard");

  // 8. Disconnect from the menu; stays disconnected across a reload
  await page.locator(".dashActions").getByRole("button", { name: `Wallet ${payer}` }).click();
  await page.getByRole("menuitem", { name: "Disconnect" }).click();
  await page.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).waitFor();
  await page.reload();
  await page.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).waitFor();
  pass("disconnect sticks");

  assert.equal(await page.evaluate(() => window.fixture.sendAttempts), 0, "the app must never ask to send here");
  await ctx.close();

  // 9. Review against live mainnet: a real Jupiter quote for a funded address, checked by simulation in the browser.
  // The wallet is watch-only and declines the approval, so nothing can be signed or sent.
  const watchCtx = await browser.newContext();
  await watchCtx.addInitScript(fixtureWallet, process.env.WATCH_PAYER || "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
  const pay = await watchCtx.newPage();
  watch(pay);
  await pay.goto(base + "/" + handle);
  await pay.waitForFunction(() => window.fixture?.addresses);
  await pay.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).click();
  await pay.getByRole("button", { name: "Connect Fixture Wallet" }).click();
  await pay.locator(".tokenSelect select").selectOption("SOL");
  await pay.getByPlaceholder("0.00").fill("0.01");
  await pay.getByRole("button", { name: "Review payment" }).click();
  const line = pay.locator(".checkLine");
  await line.and(pay.locator(":not(.pending)")).waitFor({ timeout: 45000 });
  const status = (await line.getAttribute("class")).replace("checkLine", "").trim();
  if (status === "would-fail") {
    console.log("NOTE review reached, but the simulation predicted a revert (price move); refreshing once");
    await pay.getByRole("button", { name: "Refresh quote" }).click();
    await pay.locator(".checkLine.ok").waitFor({ timeout: 45000 });
  } else assert.equal(status, "ok", await line.textContent());
  for (const t of ["SOL", "USDC", "USDT"]) assert.ok((await pay.locator(".legLines").textContent()).includes(t), t);
  pass("review: live quote, all three shares, browser simulation says every share arrives");

  await pay.getByRole("button", { name: /Pay with Fixture Wallet/ }).click();
  await pay.locator(".toast", { hasText: "Cancelled in your wallet" }).getByText("Nothing was sent.").waitFor();
  assert.equal(await pay.evaluate(() => window.fixture.sendAttempts), 1);
  pass("declining in the wallet: clear message, back to review, nothing sent");
  await watchCtx.close();

  assert.deepEqual(errors, []);
  pass("no console errors");
} finally {
  await browser.close();
}
