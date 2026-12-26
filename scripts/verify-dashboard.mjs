// The dashboard without a wallet, against the real API: navigation (desktop and the mobile menu, with focus
// returned), connect prompts on every wallet view, recipient lookup on the pay form, and the Network page reading
// live health. Needs the dev server and the API (see verify-wallet.mjs). node scripts/verify-dashboard.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const go = async (name) => {
      if (width < 810) await button("Open workspace menu").click();
      await page.locator("aside nav").getByRole("link", { name, exact: true }).click();
      await page.getByRole("heading", { level: 1, name }).waitFor();
    };

    await page.goto(base + "/dashboard");
    await page.getByRole("heading", { level: 1, name: "Overview" }).waitFor();
    if (width < 810) {
      await button("Open workspace menu").click();
      await page.keyboard.press("Escape");
      assert(await button("Open workspace menu").evaluate((el) => el === document.activeElement), "focus returns to the menu button");
    }

    // every wallet-dependent view offers one obvious connect button rather than an empty page
    await go("Get paid");
    await button("Connect wallet to start").waitFor();
    await go("Payments");
    await page.locator("section").getByRole("button", { name: "Connect wallet" }).waitFor();

    // the pay form works before connecting: lookups for names and plain addresses
    await go("Pay");
    const to = page.getByPlaceholder("name or Solana address");
    await to.fill("nobody-here-" + width);
    await page.getByText("No Aliquot profile uses that name.").waitFor({ timeout: 15000 });
    await to.fill("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    await page.getByText("No Aliquot profile: arrives as USDC").waitFor({ timeout: 15000 });
    await page.getByText("100% USDC").waitFor();

    // network: live API health, the browser's own RPC slot (through the relay), and no deployed program
    await go("Network");
    await page.getByText(/OK · v0\.2\.0/).waitFor({ timeout: 15000 });
    await page.getByText("Programs deployed by Aliquot").waitFor();
    await page.waitForFunction(() => /\d+ \/ \d+/.test(document.body.innerText), null, { timeout: 15000 });

    // a pay link opens straight onto the pay form with the name filled in
    await page.goto(base + "/w/9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    await page.getByText("No Aliquot profile: arrives as USDC").waitFor({ timeout: 15000 });

    assert.deepEqual(errors, []);
    console.log(`PASS dashboard at ${width}px: navigation, connect prompts, lookups, network health, pay links`);
    await context.close();
  }
} finally {
  await browser.close();
}
