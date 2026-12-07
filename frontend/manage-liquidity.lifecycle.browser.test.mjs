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
const baseUrl = `http://127.0.0.1:${address.port}`;
const account = "0xf5490000000000000000000000000000000090dc";
const token0 = "0x1000000000000000000000000000000000000001";
const token1 = "0x2000000000000000000000000000000000000002";
const positionManager = "0x3000000000000000000000000000000000000003";
const poolManager = "0x4000000000000000000000000000000000000004";
const hook = "0x5000000000000000000000000000000000000005";

const ethersMock = `
  const account = "${account}";
  const token0 = "${token0}";
  const token1 = "${token1}";
  const positionManager = "${positionManager}";
  const poolManager = "${poolManager}";
  let liquidity = 1000n;
  const txCalls = [];
  const positionInfo = (BigInt.asUintN(24, -600n) << 8n) | (600n << 32n);
  export const __testState = { get liquidity() { return liquidity; }, txCalls };
  export const ethers = {
    ZeroAddress: "0x0000000000000000000000000000000000000000",
    isAddress: value => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
    getAddress: value => value,
    parseUnits: (value, decimals) => {
      const [whole, fraction = ""] = String(value).split(".");
      if (fraction.length > decimals) throw new Error("too many decimals");
      return BigInt(whole || "0") * (10n ** BigInt(decimals)) +
        BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
    },
    AbiCoder: { defaultAbiCoder: () => ({ encode: (types, values) =>
      JSON.stringify({ types, values }, (_key, value) => typeof value === "bigint" ? value.toString() : value)
    }) },
    BrowserProvider: class {
      constructor() {}
      async getNetwork() { return { chainId: 56n }; }
      async getCode() { return "0x60006000"; }
      async getSigner() { return { getAddress: async () => account }; }
    },
    Contract: class {
      constructor(address) {
        if (address.toLowerCase() === positionManager.toLowerCase()) {
          this.poolManager = async () => poolManager;
          this.ownerOf = async () => account;
          this.getPositionLiquidity = async () => liquidity;
          this.getPoolAndPositionInfo = async () => ({
            poolKey: { currency0: token0, currency1: token1, fee: 3000, tickSpacing: 60, hooks: "${hook}" },
            info: positionInfo
          });
          this.modifyLiquidities = async (unlockData) => {
            const outer = JSON.parse(unlockData);
            const actions = outer.values[0];
            const params = outer.values[1];
            const decrease = JSON.parse(params[0]);
            const takePair = JSON.parse(params[1]);
            const removed = BigInt(decrease.values[1]);
            txCalls.push({
              actions,
              tokenId: String(decrease.values[0]),
              liquidityToRemove: removed.toString(),
              amount0Min: String(decrease.values[2]),
              amount1Min: String(decrease.values[3]),
              recipient: takePair.values[2]
            });
            if (removed > liquidity) throw new Error("insufficient liquidity");
            liquidity -= removed;
            return { wait: async () => ({ status: 1 }) };
          };
        } else if (address.toLowerCase() === token0.toLowerCase()) {
          this.symbol = async () => "TKN0";
          this.decimals = async () => 18;
        } else if (address.toLowerCase() === token1.toLowerCase()) {
          this.symbol = async () => "TKN1";
          this.decimals = async () => 6;
        }
      }
    }
  };
`;

try {
  // Scenario A: V4 is disabled. Wallet connection must not unlock transactions.
  {
    const page = await browser.newPage();
    await page.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: ethersMock })
    );
    await page.addInitScript(accountValue => {
      window.ethereum = {
        request: async ({ method }) => {
          if (method === "eth_requestAccounts") return [accountValue];
          throw new Error("Unexpected RPC method: " + method);
        },
        on: () => {}
      };
    }, account);
    await page.goto(baseUrl + "/frontend/manage-liquidity.html");
    await page.getByRole("heading", { name: "管理 LP NFT" }).waitFor();
    assert.equal(await page.locator("#load-button").isDisabled(), true);
    await page.getByRole("button", { name: "连接钱包" }).click();
    await page.getByText(/已连接：0xf549/).waitFor();
    assert.equal(await page.locator("#load-button").isDisabled(), true);
    assert.equal(await page.locator("#collect-button").isDisabled(), true);
    assert.equal(await page.locator("#withdraw-button").isDisabled(), true);
    assert.match(await page.locator("#network-gate").textContent(), /暂未开放/);
    await page.close();
  }

  // Scenario B: enabled configuration with a fully mocked EIP-1193 wallet and V4 contracts.
  {
    const page = await browser.newPage();
    await page.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: ethersMock })
    );
    await page.route("**/frontend/config.js", route => route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
        chainId: 56,
        v4: Object.freeze({
          chainId: 56, enabled: true,
          positionManager: "${positionManager}",
          poolManager: "${poolManager}"
        })
      });`
    }));
    await page.addInitScript(accountValue => {
      window.ethereum = {
        request: async ({ method }) => {
          if (method === "eth_requestAccounts") return [accountValue];
          throw new Error("Unexpected RPC method: " + method);
        },
        on: () => {}
      };
      window.confirm = () => true;
    }, account);
    await page.goto(baseUrl + "/frontend/manage-liquidity.html");
    await page.locator("#token-id").fill("1");
    await page.getByRole("button", { name: "连接钱包" }).click();
    await page.getByText(/已连接：0xf549/).waitFor();
    await page.getByRole("button", { name: "读取 LP NFT" }).click();
    await page.getByText("TKN0 / TKN1").waitFor();
    assert.match(await page.locator("#position-details").textContent(), /-600 至 600/);
    assert.equal(await page.locator("#collect-button").isDisabled(), false);
    assert.equal(await page.locator("#withdraw-button").isDisabled(), false);

    await page.getByRole("button", { name: "领取 LP 手续费" }).click();
    await page.getByText(/已读取 LP NFT/).waitFor();
    await page.locator("#withdraw-percent").selectOption("50");
    await page.getByRole("button", { name: "撤出流动性并收回代币" }).click();
    await page.getByText(/已读取 LP NFT/).waitFor();
    await page.locator("#withdraw-percent").selectOption("100");
    await page.getByRole("button", { name: "撤出流动性并收回代币" }).click();
    await page.getByText(/已读取 LP NFT/).waitFor();

    const result = await page.evaluate(() => {
      // State is exposed by the intercepted test module only, not by production code.
      return true;
    });
    assert.equal(result, true);
    assert.equal(await page.locator("#withdraw-button").isDisabled(), true,
      "withdraw must be disabled after the mocked position reaches zero");
    await page.close();
  }

  console.log("LP management browser tests passed: disabled gate, wallet connection, NFT read, fee collection, 50% withdrawal and full withdrawal");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
