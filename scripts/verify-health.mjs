import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const port = 5194;
const child = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "--port", String(port)],
  {
    env: { ...process.env, VITE_TRPC_URL: "/fixture/trpc" },
    windowsHide: true,
    stdio: "ignore",
  },
);
let browser;
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await wait(100);
    try {
      up = (await fetch("http://127.0.0.1:" + port)).ok;
    } catch {}
  }
  assert(up);
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage();
  let status = 503,
    body = {};
  await p.route("**/fixture/trpc/health", (route) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    }),
  );
  await p.goto("http://127.0.0.1:" + port + "/dashboard#network");
  await p.getByText(/returned HTTP 503/).waitFor();
  status = 200;
  body = { result: { data: { bad: true } } };
  await p.getByRole("button", { name: "Refresh health" }).click();
  await p.getByText(/does not match the health schema/).waitFor();
  body = {
    result: {
      data: {
        conversionsOff: true,
        bridgeHealthOk: false,
        assets: [],
        indexerBlock: "12345",
        headBlock: "12346",
      },
    },
  };
  await p.getByRole("button", { name: "Refresh health" }).click();
  await p.getByText("Requires attention", { exact: true }).waitFor();
  await p.getByText("12345 / 12346", { exact: true }).waitFor();
  console.log(
    "Health adapter fixture checks passed: unavailable, invalid envelope, then valid telemetry.",
  );
} finally {
  await browser?.close();
  child.kill();
}
