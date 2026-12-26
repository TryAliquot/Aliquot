// Marketing pages and layout: anchors, use cases, roadmap, FAQ, guide, case study, mobile nav, and no horizontal
// overflow at five widths on every route. Run with the dev server up: node scripts/verify.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome", headless: true });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.url().startsWith(base) && !r.url().includes("/api/") && r.status() >= 400) errors.push(r.status() + " " + r.url());
  });

  await page.goto(base);
  await page.getByRole("heading", { level: 1 }).waitFor();
  assert.match(await page.locator("h1").innerText(), /Get paid/);
  const links = await page.locator("a[href]").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href")));
  for (const link of new Set(links.filter((h) => h?.startsWith("#") || h?.startsWith("/#")))) {
    const id = link.split("#")[1];
    assert((await page.locator('[id="' + id + '"]').count()) > 0, "Missing anchor " + id);
  }
  const body = await page.locator("body").innerText();
  for (const gone of ["Elysium", "HYPE", ".ely", "TagRouter", "PriceGuard"]) assert(!body.includes(gone), "stale copy: " + gone);
  for (const t of ["SOL", "USDC", "USDT", "Solana"]) assert(body.includes(t), "missing " + t);

  await page.getByRole("button", { name: "Use cases", exact: true }).click();
  await page.getByRole("link", { name: "Team payouts", exact: true }).click();
  await page.getByRole("heading", { name: "Let each member set their own mix." }).waitFor();
  await page.getByRole("button", { name: /phase 04/i }).click();
  await page.getByText(/route depth and reliability/).waitFor();
  await page.getByText("Does Aliquot run a smart contract?", { exact: true }).click();
  assert(await page.getByText(/Aliquot deploys no program/).first().isVisible());

  for (const [route, heading] of [
    ["/guide", "How Aliquot settles a payment."],
    ["/case-study", "A $1,000 invoice, three ways to receive it."],
  ]) {
    await page.goto(base + route);
    await page.getByRole("heading", { name: heading }).waitFor();
    const text = await page.locator("main").innerText();
    for (const gone of ["Elysium", "HYPE", "simulator", "fallback"]) assert(!text.includes(gone), `stale copy on ${route}: ${gone}`);
    const anchors = await page.locator("aside a").evaluateAll((n) => n.map((a) => a.getAttribute("href").slice(1)));
    for (const id of anchors) assert((await page.locator('[id="' + id + '"]').count()) > 0, `${route} missing #${id}`);
  }
  await page.goto(base + "/guide");
  await page.locator("article").getByRole("link", { name: "Create your pay link" }).click();
  await page.waitForURL(/\/dashboard#receive$/);
  await page.getByRole("heading", { name: "Get paid", level: 1 }).waitFor();

  // roadmap: tabs by click and keyboard, deep link, filter, card jumps to its phase
  await page.goto(base + "/roadmap");
  await page.getByRole("tab", { name: /Settle a receive-mix/ }).waitFor();
  assert.equal(await page.getByRole("tab", { selected: true }).getAttribute("id"), "tab-01", "opens on the phase being built");
  await page.getByRole("tab", { name: /Prove the transaction/ }).click();
  await page.getByRole("tabpanel").getByText("5 of 5 done").waitFor();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getByRole("tab", { selected: true }).getAttribute("id"), "tab-02");
  assert(page.url().endsWith("#phase-02"));
  await page.getByRole("button", { name: /^Shipped \d+/ }).click();
  const shipped = await page.locator(".roadCard").count();
  assert(shipped > 0 && (await page.locator(".roadCard:not(.done)").count()) === 0, "shipped filter shows only shipped");
  await page.getByRole("button", { name: /^Still to do/ }).click();
  await page.locator(".roadCard", { hasText: "Invoice links" }).click();
  assert.equal(await page.getByRole("tab", { selected: true }).getAttribute("id"), "tab-02");
  await page.goto(base + "/roadmap#phase-04");
  assert.equal(await page.getByRole("tab", { selected: true }).getAttribute("id"), "tab-04", "deep link selects the phase");

  // whitepaper: the calculator follows the backend's rounding; the sample message is the one wallets sign
  await page.goto(base + "/whitepaper");
  await page.getByRole("heading", { name: /without a program/ }).waitFor();
  const calc = page.locator(".wpCalcTable");
  assert.match(await calc.innerText(), /3400001/);
  await page.getByLabel("Amount").fill("100");
  await page.getByRole("button", { name: "50 bps" }).click();
  assert.match(await calc.locator("tr.muted").innerText(), /500000/);
  assert.match(await calc.locator(".sumRow").innerText(), /100000000/);
  assert.match(await page.locator(".wpCode pre").innerText(), /^Aliquot receive-mix\n\nHandle: studio/);
  await page.getByRole("link", { name: "7. Receipts" }).click();
  await page.waitForFunction(() => document.querySelector('aside a[aria-current="location"]')?.textContent === "7. Receipts");
  const wpText = await page.locator("main").innerText();
  for (const gone of ["Elysium", "HYPE", "Pre-launch", "independently audited"]) assert(!wpText.includes(gone), "stale copy on whitepaper: " + gone);

  for (const width of [1440, 810, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    for (const route of ["/", "/case-study", "/guide", "/dashboard", "/dashboard#receive", "/dashboard#pay", "/dashboard#receipts", "/dashboard#network", "/studio", "/roadmap", "/whitepaper"]) {
      await page.goto(base + route);
      await page.locator("h1").waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "overflow " + route + " " + width);
    }
  }

  await page.goto(base);
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.getByRole("link", { name: "Case study", exact: true }).first().click();
  await page.getByRole("heading", { name: "A $1,000 invoice, three ways to receive it." }).waitFor();

  assert.deepEqual(errors, []);
  console.log("Passed anchors, Solana copy, use cases, roadmap section and page, whitepaper, FAQ, guide, case study, mobile nav and five viewport widths.");
} finally {
  await browser.close();
}
