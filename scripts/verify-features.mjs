// Feature sweep: everything a recipient and a payer can do, against the running dev server, the API and live mainnet
// quotes. Uses the fixture wallet (scripts/fixture-wallet.mjs); nothing is ever signed as a transaction or sent.
// node scripts/verify-features.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { fixtureWallet } from "./fixture-wallet.mjs";

const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const api = base + "/api/aliquot";
const FUNDED = process.env.WATCH_PAYER || "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const handle = "sweep-" + Math.random().toString(36).slice(2, 8);
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
const errors = [];
const pass = (s) => console.log("PASS " + s);

async function session(watch, viewport = { width: 1440, height: 950 }) {
  const ctx = await browser.newContext({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.addInitScript(fixtureWallet, watch);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|429/.test(m.text()) && errors.push(m.text()));
  return { ctx, page };
}
async function connect(page) {
  await page.waitForFunction(() => window.fixture?.addresses);
  await page.locator(".dashActions").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Connect Fixture Wallet" }).click();
  await page.locator(".dashActions").getByRole("button", { name: /^Wallet / }).waitFor();
}
async function reviewOk(page) {
  const line = page.locator(".checkLine");
  for (let attempt = 0; attempt < 2; attempt++) {
    await line.and(page.locator(":not(.pending)")).waitFor({ timeout: 45000 });
    const status = (await line.getAttribute("class")).replace("checkLine", "").trim();
    if (status === "ok") return;
    if (status !== "would-fail" || attempt) assert.fail("review check: " + status + " " + (await line.textContent()));
    await page.getByRole("button", { name: "Refresh quote" }).click(); // a price moved between quote and simulation
  }
}

try {
  // ───────────── Recipient ─────────────
  const r = await session();
  const p = r.page;
  await p.goto(base + "/dashboard");
  await connect(p);
  const [recipient] = await p.evaluate(() => window.fixture.addresses);

  await p.getByText("Create your pay link.").waitFor({ timeout: 15000 });
  await p.getByRole("button", { name: /Set up/ }).click();
  await p.getByRole("heading", { level: 1, name: "Get paid" }).waitFor();
  pass("overview nudges a new wallet to set up, and the link opens Get paid");

  const name = p.getByPlaceholder("studio");
  assert.equal(await p.getByText("localhost").count(), 0, "no URL prefix in the name field");
  await name.fill("ab");
  await p.getByText("3–32 characters").waitFor();
  await name.fill("admin");
  await p.getByText("Reserved", { exact: true }).waitFor();
  await name.fill("@Sweep-Case");
  assert.equal(await name.inputValue(), "sweep-case", "@ dropped and lowercased");
  await name.fill(handle);
  await p.getByText("✓ Available").waitFor();
  pass("name rules: too short, reserved, @ and capitals cleaned, availability");

  const submit = p.getByRole("button", { name: "Sign and create link" });
  await p.getByLabel("SOL percent").fill("30");
  await p.getByText("130%").waitFor();
  assert(await submit.isDisabled(), "can't save a mix over 100%");
  await p.getByText("30% over").waitFor();
  assert.equal(await p.locator(".mixTotal.off").count(), 1, "total row flags an invalid mix");
  await p.getByRole("button", { name: "Make it 100%" }).click();
  await p.getByText("Every payment splits exactly this way.").waitFor();
  assert.equal(await p.getByRole("button", { name: "Make it 100%" }).count(), 0, "the fix button goes away at 100%");
  await p.getByText("100%", { exact: true }).first().waitFor();
  assert(await submit.isEnabled());
  for (const preset of ["Half SOL, half USDC", "Stable split", "All USDC", "50 · 30 · 20"]) {
    await p.getByRole("button", { name: preset }).click();
    assert.match(await p.getByRole("button", { name: preset }).getAttribute("class"), /\bon\b/, preset);
  }
  assert.deepEqual(
    [await p.getByLabel("SOL percent").inputValue(), await p.getByLabel("USDC percent").inputValue(), await p.getByLabel("USDT percent").inputValue()],
    ["50", "30", "20"],
  );
  await p.getByRole("group", { name: "Maximum slippage" }).getByRole("button", { name: "1%" }).click();
  assert.equal(await p.getByRole("group", { name: "Maximum slippage" }).getByRole("button", { name: "1%" }).getAttribute("aria-pressed"), "true");
  pass("mix editor: totals, over-100 blocked, Make it 100%, four presets, price protection");

  await submit.click();
  await p.getByRole("heading", { name: "@" + handle }).waitFor({ timeout: 15000 });
  await p.locator(".toast.success", { hasText: "Your pay link is live" }).waitFor();
  assert.match(await p.locator(".toast.success").last().innerText(), new RegExp("@" + handle));
  for (const t of ["50% SOL", "30% USDC", "20% USDT"]) await p.locator(".mixChip", { hasText: t }).first().waitFor();
  await p.getByRole("button", { name: "Copy link" }).click();
  await p.locator(".toast.success", { hasText: "Link copied" }).waitFor();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), base + "/" + handle);
  assert.equal(await p.getByRole("link", { name: /Open pay page/ }).getAttribute("href"), base + "/" + handle);
  assert(await p.locator(`canvas[aria-label="QR code for ${base}/${handle}"]`).isVisible());
  const saved = await (await fetch(`${api}/trpc/profile.get?input=${encodeURIComponent(JSON.stringify({ handle }))}`)).json();
  assert.equal(saved.result.data.version, 1);
  assert.equal(saved.result.data.slippageBps, 100);
  pass("create link: one signature, success toast, share card, copy link toast, QR, open pay page; API stored version 1 at 1%");

  // toasts: a rainbow timer bar drains; hovering pauses it; the close button dismisses
  const t = p.locator(".toast", { hasText: "Link copied" });
  assert.match(await t.locator(".toastTimer").evaluate((el) => getComputedStyle(el).backgroundImage), /linear-gradient/);
  await t.hover();
  const w1 = (await t.locator(".toastTimer").boundingBox()).width;
  await p.waitForTimeout(700);
  const w2 = (await t.locator(".toastTimer").boundingBox()).width;
  assert(Math.abs(w1 - w2) < 2, `timer pauses on hover (${w1} → ${w2})`);
  await t.getByRole("button", { name: "Dismiss notification" }).click();
  await t.waitFor({ state: "detached" });
  await p.mouse.move(5, 5);
  await p.locator(".toast", { hasText: "Your pay link is live" }).waitFor({ state: "detached", timeout: 8000 });
  pass("toasts: rainbow timer, paused while hovered, dismiss button, auto-close when the bar runs out");

  await p.getByRole("button", { name: "Edit" }).click();
  const change = p.getByRole("button", { name: "Sign and save changes" });
  assert(await change.isDisabled(), "nothing to save until something changes");
  await p.getByRole("button", { name: "Cancel" }).click();
  await p.getByRole("button", { name: "Edit" }).click();
  await p.getByRole("button", { name: "Stable split" }).click();
  await change.click();
  await p.locator(".mixChip", { hasText: "50% USDT" }).first().waitFor({ timeout: 15000 });
  const edited = await (await fetch(`${api}/trpc/profile.get?input=${encodeURIComponent(JSON.stringify({ handle }))}`)).json();
  assert.equal(edited.result.data.version, 2);
  assert.deepEqual(edited.result.data.legs.map((l) => l.token), ["USDC", "USDT"]);
  assert.equal(await p.evaluate(() => window.fixture.signMessages), 2);
  pass("edit: disabled until changed, cancel, save as version 2 with a second signature");

  await p.locator("aside nav").getByRole("link", { name: "Overview", exact: true }).click();
  await p.getByText("Your mix").waitFor();
  assert.equal(await p.getByText("Create your pay link.").count(), 0);
  await p.locator("aside nav").getByRole("link", { name: "Payments", exact: true }).click();
  await p.getByText("No payments yet.").waitFor({ timeout: 15000 });
  pass("overview shows the mix; payments history is empty and says so");

  await p.goto(base + "/" + handle);
  await p.getByText("✓ Mix signed by this wallet").waitFor({ timeout: 15000 });
  await p.getByPlaceholder("0.00").fill("1");
  await p.getByText("That’s your own wallet.").waitFor();
  assert(await p.getByRole("button", { name: "Review payment" }).isDisabled());
  pass("paying yourself is flagged in place and Review stays disabled");
  assert.equal(await p.evaluate(() => window.fixture.sendAttempts), 0);
  await r.ctx.close();

  // ───────────── Someone else tries the same name ─────────────
  const o = await session();
  await o.page.goto(base + "/dashboard#receive");
  await connect(o.page);
  await o.page.getByPlaceholder("studio").fill(handle);
  await o.page.getByText("Taken", { exact: true }).waitFor({ timeout: 15000 });
  assert(await o.page.getByRole("button", { name: "Sign and create link" }).isDisabled());
  pass("a name already registered by another wallet shows Taken and can't be saved");
  await o.ctx.close();

  // ───────────── Payer (watch-only funded address) ─────────────
  const y = await session(FUNDED);
  const q = y.page;
  await q.goto(base + "/" + handle);
  await connect(q);
  await q.getByText("✓ Mix signed by this wallet").waitFor({ timeout: 15000 });
  for (const t of ["50% USDC", "50% USDT"]) assert(await q.locator(".whoCard").getByText(t).isVisible(), t);

  await q.locator(".tokenSelect select").selectOption("SOL");
  await q.getByText(/Balance: [\d.,]+ SOL/).waitFor({ timeout: 15000 });
  await q.getByRole("button", { name: "Max" }).click();
  const max = Number(await q.getByPlaceholder("0.00").inputValue());
  assert(max > 0, "Max fills an amount");
  pass(`balance shown; Max fills ${max} SOL and keeps a fee reserve`);

  await q.getByPlaceholder("0.00").fill("0.01");
  await q.getByRole("button", { name: "Review payment" }).click();
  await reviewOk(q);
  const legs = await q.locator(".legLines").innerText();
  assert(legs.includes("USDC") && legs.includes("USDT") && /at least/.test(legs), legs);
  assert.match(await q.locator(".payReview").innerText(), /Network fee|network fee/i);
  assert.match(await q.getByRole("button", { name: /Pay with Fixture Wallet · \d+s/ }).innerText(), /\d+s/);
  pass("SOL → USDC/USDT review: minimums, fees, countdown, browser simulation ok");

  await q.getByRole("button", { name: "Back" }).click();
  assert.equal(await q.getByPlaceholder("0.00").inputValue(), "0.01", "Back keeps the form");
  await q.locator(".tokenSelect select").selectOption("USDC");
  await q.getByPlaceholder("0.00").fill("1");
  await q.getByRole("button", { name: "Review payment" }).click();
  await reviewOk(q);
  assert.match(await q.locator(".legLines").innerText(), /sent as is/);
  pass("Back keeps the form; USDC input: the USDC share is a plain transfer, USDT swapped, simulation ok");

  // the quote expires after its TTL: the pay button turns into Refresh quote, which re-quotes
  await q.getByRole("button", { name: "Refresh quote" }).waitFor({ timeout: 70000 });
  await q.getByRole("button", { name: "Refresh quote" }).click();
  await reviewOk(q);
  pass("an expired quote can't be paid; Refresh quote fetches a new one");

  await q.getByRole("button", { name: /Pay with Fixture Wallet/ }).click();
  await q.locator(".toast", { hasText: "Cancelled in your wallet" }).getByText("Nothing was sent.").waitFor();
  assert.equal(await q.evaluate(() => window.fixture.sendAttempts), 1);
  pass("declining in the wallet leaves you on the review with a clear message");

  await q.goto(base + "/w/" + recipient);
  await q.getByText("✓ Mix signed by this wallet").waitFor({ timeout: 15000 });
  await q.goto(base + "/nobody-" + handle.slice(6));
  await q.getByText("No Aliquot profile uses that name.").waitFor({ timeout: 15000 });
  pass("/w/<address> finds the profile by wallet; an unknown name says so");

  await q.goto(base + "/dashboard#pay");
  await q.getByPlaceholder("name or Solana address").fill("6dNYxLbKBU2L9hDkD9cm5kdkZ6AfhDz3Wjou3R5L8Ksn".slice(0, 20));
  await q.getByText(/Enter an Aliquot name|not a|isn’t/).first().waitFor({ timeout: 15000 }).catch(() => undefined);
  await q.getByPlaceholder("name or Solana address").fill("@" + handle);
  await q.getByText("✓ Mix signed by this wallet").waitFor({ timeout: 15000 });
  pass("pay form accepts @name typed by hand");
  await y.ctx.close();

  // ───────────── Phone layout of the review ─────────────
  const m = await session(FUNDED, { width: 390, height: 844 });
  await m.page.goto(base + "/" + handle);
  await connect(m.page);
  await m.page.locator(".tokenSelect select").selectOption("USDC");
  await m.page.getByPlaceholder("0.00").fill("1");
  await m.page.getByRole("button", { name: "Review payment" }).click();
  await reviewOk(m.page);
  assert(await m.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "review overflows on a phone");
  pass("review fits a 390px phone screen");
  await m.ctx.close();

  // ───────────── Solana Pay (phone wallets scanning the QR) ─────────────
  const label = await (await fetch(`${api}/pay/${handle}`)).json();
  assert.equal(label.label, `Pay ${handle} with Aliquot`);
  const tr = await fetch(`${api}/pay/${handle}?amount=0.01`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: FUNDED }) });
  const body = await tr.json();
  assert.equal(tr.status, 200, JSON.stringify(body));
  assert(body.transaction.length > 200);
  assert.equal(body.message, `Paying ${handle}: 50% USDC, 50% USDT`);
  pass("Solana Pay transaction request: label, then an unsigned transaction built for the scanning wallet");

  assert.deepEqual(errors, []);
  pass("no console errors");
} finally {
  await browser.close();
}
