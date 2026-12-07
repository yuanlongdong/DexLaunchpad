import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "frontend/manage-liquidity.html" : pathname.replace(/^\//, "");
    const file = path.resolve(root, relative);
    if (!file.startsWith(path.resolve(root) + path.sep)) throw new Error("invalid path");
    const body = await readFile(file);
    const ext = path.extname(file);
    res.setHeader("content-type", ext === ".html" ? "text/html" :
      ext === ".css" ? "text/css" :
      ext === ".js" || ext === ".mjs" ? "text/javascript" : "application/octet-stream");
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `
        export const ethers = {
          ZeroAddress: "0x0000000000000000000000000000000000000000",
          isAddress: value => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
          getAddress: value => value,
          BrowserProvider: class {
            constructor() {}
            async getSigner() { return { getAddress: async () => "0xf5490000000000000000000000000000000090dc" }; }
          }
        };
      `
    })
  );
  await page.addInitScript(() => {
    window.ethereum = {
      request: async ({ method }) => {
        if (method === "eth_requestAccounts") return ["0xf5490000000000000000000000000000000090dc"];
        throw new Error("Unexpected RPC method: " + method);
      },
      on: () => {}
    };
  });
  await page.goto(`http://127.0.0.1:${address.port}/frontend/manage-liquidity.html`);
  await page.getByRole("heading", { name: "管理 LP NFT" }).waitFor();
  assert.equal(await page.locator("#load-button").isDisabled(), true);
  assert.equal(await page.locator("#collect-button").isDisabled(), true);
  assert.equal(await page.locator("#withdraw-button").isDisabled(), true);
  await page.getByRole("button", { name: "连接钱包" }).click();
  await page.getByText(/已连接：0xf549/).waitFor();
  assert.equal(await page.locator("#load-button").isDisabled(), true,
    "load must remain disabled while V4 is disabled");
  assert.equal(await page.locator("#collect-button").isDisabled(), true);
  assert.equal(await page.locator("#withdraw-button").isDisabled(), true);
  assert.match(await page.locator("#network-gate").textContent(), /暂未开放/);
  console.log("LP management browser smoke test passed: wallet connection and disabled V4 transaction gate");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
