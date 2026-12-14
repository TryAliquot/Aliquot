import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.ALIQUOT_TEST_URL || "http://127.0.0.1:5188";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const link = (name) => page.getByRole("link", { name, exact: true });
    const route = async (name) => {
      if (width < 810) await button("Open workspace menu").click();
      await page
        .locator("aside nav")
        .getByRole("link", { name, exact: true })
        .click();
    };
    await page.goto(base + "/dashboard");
    if (width < 810) {
      assert.equal(await link("Tag binding").count(), 0);
      await button("Open workspace menu").click();
      await page.keyboard.press("Escape");
      assert(
        await button("Open workspace menu").evaluate(
          (el) => el === document.activeElement,
        ),
      );
    }
    await link("Edit receive-mix").click();
    await page.getByLabel("HYPE slippage", { exact: true }).fill("5");
    assert(await button("Save example mix").isDisabled());
    await page.getByLabel("HYPE slippage", { exact: true }).fill("0");
    await page.getByLabel("Deliver HYPE as native HYPE").uncheck();
    await button("Save example mix").click();
    await link("New payment").click();
    await button("Preview quote").click();
    await page.getByText("Wrapped HYPE", { exact: true }).waitFor();
    await button("Edit payment").click();
    await page.getByLabel("Example value (USD)").fill("123.45");
    await button("Preview quote").click();
    await link("New payment").click();
    assert.equal(
      await page.getByLabel("Example value (USD)").inputValue(),
      "250.00",
    );
    await button("Preview quote").click();
    await button("Simulate payment").click();
    await page
      .getByRole("dialog", { name: "Receipt details" })
      .getByText("Wrapped HYPE")
      .waitFor();
    await link("View receipt history").click();
    await button("Fallbacks").click();
    await page.getByLabel("Search receipts").fill("no-match");
    await button("Clear filters").click();
    assert.equal(await page.getByLabel("Search receipts").inputValue(), "");
    await button("Columns").click();
    await page.keyboard.press("Escape");
    assert.equal(
      await button("Columns").getAttribute("aria-expanded"),
      "false",
    );
    await route("Receive-mix");
    await button("Use default mix").click();
    await button("Save example mix").click();
    await page.reload();
    assert.equal(await page.getByLabel("USDC share").inputValue(), "100");
    assert(
      await page.getByLabel("kHYPE slippage", { exact: true }).isDisabled(),
    );
    await route("Tag binding");
    await button("Remove binding").click();
    await button("Cancel").click();
    await link("Preview payment to studio.ely").click();
    await button("Preview quote").click();
    const settings = await context.newPage();
    await settings.goto(base + "/dashboard#binding");
    await settings
      .getByRole("button", { name: "Remove binding", exact: true })
      .click();
    await settings
      .getByRole("button", { name: "Confirm removal", exact: true })
      .click();
    await page.getByText(/Quote expired or binding changed/).waitFor();
    await button("Edit payment").click();
    await button("Preview quote").click();
    await button("Enter wallet address").click();
    assert(
      await page
        .getByLabel("Recipient tag or wallet")
        .evaluate((el) => el === document.activeElement && !el.value),
    );
    await settings.close();
    await route("Tag binding");
    await link("Preview payment to the studio wallet").click();
    await page.getByLabel("Settlement scenario").selectOption("USDC fallback");
    assert(await button("Preview quote").isDisabled());
    await page.getByLabel("Settlement scenario").selectOption("As requested");
    await button("Preview quote").click();
    assert.equal(
      await page.getByText("Same-asset transfer", { exact: true }).count(),
      1,
    );
    await route("Tag binding");
    await page.getByLabel("Example tag").fill("again.hl");
    await button("Save example binding").click();
    await link("Preview payment to again.hl").click();
    assert.equal(
      await page.getByLabel("Recipient tag or wallet").inputValue(),
      "again.hl",
    );
    await route("Network health");
    await link("View integration notes").click();
    await page.locator("#integration").waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(
    "Desktop and mobile dashboard flows passed, including repeat payment, default mix, wrapped HYPE, unbind/rebind, stale quote, receipt actions and keyboard menu.",
  );
} finally {
  await browser.close();
}
