import assert from "node:assert/strict";
import { chromium } from "playwright-core";
const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.url().startsWith(base) && r.status() >= 400)
      errors.push(r.status() + " " + r.url());
  });
  await page.goto(base);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const links = await page
    .locator("a[href]")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href")));
  for (const link of new Set(
    links.filter((h) => h?.startsWith("#") || h?.startsWith("/#")),
  )) {
    const id = link.split("#")[1];
    assert(
      (await page.locator('[id="' + id + '"]').count()) > 0,
      "Missing anchor " + id,
    );
  }
  await page.getByRole("button", { name: "Use cases", exact: true }).click();
  await page.getByRole("link", { name: "Team payouts", exact: true }).click();
  await page
    .getByRole("heading", { name: "Let each member set their own mix." })
    .waitFor();
  await page.getByRole("button", { name: /phase 04/i }).click();
  await page.getByText(/underlying interfaces and liquidity/).waitFor();
  await page.getByText("Can I use real funds here?", { exact: true }).click();
  assert(await page.getByText(/Mix edits, bindings, quotes/).isVisible());
  await page.goto(base + "/dashboard#mix");
  await page.getByLabel("USDC share").fill("55");
  assert(
    await page.getByRole("button", { name: "Save example mix" }).isDisabled(),
  );
  await page.getByLabel("HYPE share", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Save example mix" }).click();
  await page.reload();
  assert.equal(await page.getByLabel("USDC share").inputValue(), "55");
  await page.getByLabel("USDC share").fill("50");
  await page.getByLabel("HYPE share", { exact: true }).fill("30");
  await page.getByRole("button", { name: "Save example mix" }).click();
  await page.goto(base + "/dashboard#binding");
  await page.getByLabel("Example tag").fill("invalid");
  await page.getByRole("button", { name: "Save example binding" }).click();
  await page.getByText(/Enter a valid .ely/).waitFor();
  await page.getByLabel("Example tag").fill("atelier.ely");
  await page.getByRole("button", { name: "Save example binding" }).click();
  await page.goto(base + "/studio.ely");
  await page.getByRole("button", { name: "Preview quote" }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "No example binding" })
    .waitFor();
  await page.goto(base + "/case-study");
  await page
    .getByRole("link", { name: "Run the example in the simulator" })
    .click();
  assert.equal(
    await page.getByLabel("Example value (USD)").inputValue(),
    "1000.00",
  );
  await page.getByRole("button", { name: "Preview quote" }).click();
  await page.getByText("Pinned destination", { exact: true }).waitFor();
  await page.clock.install();
  await page.clock.fastForward(11000);
  await page.getByRole("button", { name: "Refresh quote" }).click();
  await page
    .getByRole("button", { name: "Simulate payment", exact: true })
    .click();
  const modal = page.getByRole("dialog");
  await modal.waitFor();
  assert.match(await modal.innerText(), /Arrived as USDC/);
  assert.match(await modal.innerText(), /\$200.00/);
  const id = await modal.locator("dd").first().innerText();
  await page.keyboard.press("Escape");
  await page.goto(base + "/dashboard#receipts");
  await page.getByLabel("Search receipts").fill(id);
  await page.getByRole("button", { name: id, exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByLabel("Search receipts").fill("no-such-receipt");
  assert(await page.getByText(/No matching receipts/).isVisible());
  await page.getByLabel("Search receipts").fill("");
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("button", { name: "Columns", exact: true }).click();
  await page.getByLabel("Input asset", { exact: true }).uncheck();
  assert.equal(
    await page
      .getByRole("columnheader", { name: "Input", exact: true })
      .count(),
    0,
  );
  for (const scenario of ["As requested", "Input passed through", "Reverted"]) {
    await page.goto(base + "/atelier.ely");
    await page.getByLabel("Settlement scenario").selectOption(scenario);
    await page.getByRole("button", { name: "Preview quote" }).click();
    await page
      .getByRole("button", { name: "Simulate payment", exact: true })
      .click();
    assert.match(
      await page.getByRole("dialog").innerText(),
      new RegExp(scenario),
    );
    await page.keyboard.press("Escape");
  }
  await page.goto(base + "/dashboard");
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  assert.equal(
    await page.getByRole("slider").getAttribute("aria-valuemax"),
    "7",
  );
  for (const width of [1440, 810, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    for (const route of [
      "/",
      "/case-study",
      "/guide",
      "/dashboard",
      "/dashboard#receipts",
      "/dashboard#pay",
      "/dashboard#mix",
      "/dashboard#binding",
      "/dashboard#network",
    ]) {
      await page.goto(base + route);
      await page.locator("h1").waitFor();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        "overflow " + route + " " + width,
      );
    }
  }
  await page.goto(base);
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page
    .getByRole("link", { name: "Case study", exact: true })
    .first()
    .click();
  await page
    .getByRole("heading", {
      name: "A $1,000 invoice, three ways to receive it.",
    })
    .waitFor();
  await page.goto(base + "/dashboard");
  await page.getByRole("button", { name: "Open workspace menu" }).click();
  await page.getByRole("link", { name: "Receive-mix", exact: true }).click();
  await page.getByLabel("USDC share").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Passed navigation, case study, roadmap, FAQ, mix validation and persistence, binding, quote expiry, four outcomes, receipt filters and five viewport widths.",
  );
} finally {
  await browser.close();
}
