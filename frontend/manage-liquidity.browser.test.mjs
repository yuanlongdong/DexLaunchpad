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
        const owner = "0xf5490000000000000000000000000000000090dc";
        const other = "0x1111111111111111111111111111111111111111";
        const poolManager = "0x2222222222222222222222222222222222222222";
        const token0 = "0x3333333333333333333333333333333333333333";
        const token1 = "0x4444444444444444444444444444444444444444";
        let liquidity = 1000n;
        let modifyCalls = 0;
        const calls = [];
        export const mockState = {
          get liquidity(){return liquidity;},
          set liquidity(value){liquidity = BigInt(value);},
          get modifyCalls(){return modifyCalls;},
          calls
        };
        globalThis.__mockPositionManager = mockState;
        export const ethers = {
          ZeroAddress: "0x0000000000000000000000000000000000000000",
          isAddress: value => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
          getAddress: value => value,
          parseUnits: (value, decimals) => {
            if (!/^\\d+(\\.\\d*)?$/.test(value)) throw new Error("bad decimal");
            const [whole, fraction = ""] = value.split(".");
            if (fraction.length > decimals) throw new Error("too many decimals");
            return BigInt(whole) * (10n ** BigInt(decimals)) +
              BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
          },
          AbiCoder: { defaultAbiCoder: () => ({ encode: (types, values) =>
            JSON.stringify({ types, values }, (_key, value) =>
              typeof value === "bigint" ? value.toString() : value)
          }) },
          BrowserProvider: class {
            constructor() {}
            async getSigner() { return { getAddress: async () => owner }; }
            async getNetwork() {
              return { chainId: new URLSearchParams(location.search).get("scenario") === "wrong-chain" ? 97n : 56n };
            }
            async getCode() { return "0x6001"; }
          },
          Contract: class {
            constructor(address) { this.address = address; }
            async poolManager() { return poolManager; }
            async ownerOf() { return new URLSearchParams(location.search).get("scenario") === "wrong-owner" ? other : owner; }
            async getPositionLiquidity() { return liquidity; }
            async getPoolAndPositionInfo() {
              const lower = BigInt( -120 );
              const upper = 120n;
              const mask = 0xffffffn;
              const info = ((upper & mask) << 32n) | ((lower & mask) << 8n);
              return { poolKey: { currency0: token0, currency1: token1, fee: 3000, hooks: "0x0000000000000000000000000000000000000000" }, info };
            }
            async symbol() { return this.address === token0 ? "AAA" : "BBB"; }
            async decimals() { return this.address === token0 ? 18 : 6; }
            async modifyLiquidities(unlockData) {
              const outer = JSON.parse(unlockData);
              const actions = outer.values[0];
              const params = outer.values[1];
              const decrease = JSON.parse(params[0]);
              const takePair = JSON.parse(params[1]);
              const removed = BigInt(decrease.values[1]);
              modifyCalls++;
              calls.push({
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
            }
          }
        };
      `
    })
  );
  await page.route("**/frontend/config.js", route => route.fulfill({
    status: 200,
    contentType: "text/javascript",
    body: `window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
      chainId: 56, v4: Object.freeze({
        chainId: 56, enabled: true,
        poolManager: "0x2222222222222222222222222222222222222222",
        positionManager: "0x5555555555555555555555555555555555555555"
      })
    });`
  }));
  await page.addInitScript(() => {
    window.ethereum = {
      request: async ({ method }) => {
        if (method === "eth_requestAccounts") return ["0xf5490000000000000000000000000000000090dc"];
        throw new Error("Unexpected RPC method: " + method);
      },
      on: () => {}
    };
    window.confirm = () => true;
  });

  const base = `http://127.0.0.1:${address.port}/frontend/manage-liquidity.html`;
  await page.goto(base);
  await page.getByRole("heading", { name: "管理 LP NFT" }).waitFor();
  await page.getByRole("button", { name: "连接钱包" }).click();
  await page.locator("#token-id").fill("7");
  await page.getByRole("button", { name: "读取 LP NFT" }).click();
  await page.getByText("AAA / BBB").waitFor();
  assert.equal(await page.locator("#collect-button").isDisabled(), false);
  assert.equal(await page.locator("#withdraw-button").isDisabled(), false);

  await page.evaluate(() => { window.__mockPositionManager.liquidity = 900n; });
  await page.getByRole("button", { name: "领取 LP 手续费" }).click();
  await page.getByText(/LP 仓位流动性已变化，请重新读取/).waitFor();
  assert.equal((await page.evaluate(() => window.__mockPositionManager.calls.length)), 0,
    "any liquidity change after the snapshot must block the transaction");
  await page.evaluate(() => { window.__mockPositionManager.liquidity = 1000n; });
  await page.getByRole("button", { name: "读取 LP NFT" }).click();
  await page.getByText(/已读取 LP NFT/).waitFor();

  await page.getByRole("button", { name: "领取 LP 手续费" }).click();
  await page.getByText(/已读取 LP NFT/).waitFor();
  assert.equal(await page.locator("#collect-button").isDisabled(), false);
  assert.match(await page.locator("#position-details").textContent(), /当前流动性：1000/);

  await page.locator("#withdraw-percent").selectOption("50");
  await page.locator("#min-amount0").fill("1.0000000000000000001");
  await page.locator("#min-amount1").fill("2.5");
  await page.getByRole("button", { name: "撤出流动性并收回代币" }).click();
  await page.getByText(/最低收回数量格式无效/).waitFor();
  assert.equal((await page.evaluate(() => window.__mockPositionManager.calls.length)), 1,
    "invalid slippage precision must not submit a transaction");

  await page.locator("#min-amount0").fill("1.25");
  await page.locator("#min-amount1").fill("2.5");
  await page.getByRole("button", { name: "撤出流动性并收回代币" }).click();
  await page.getByText(/已读取 LP NFT/).waitFor();
  assert.match(await page.locator("#position-details").textContent(), /当前流动性：500/);

  await page.locator("#withdraw-percent").selectOption("100");
  await page.getByRole("button", { name: "撤出流动性并收回代币" }).click();
  await page.getByText(/已读取 LP NFT/).waitFor();
  assert.match(await page.locator("#position-details").textContent(), /当前流动性：0/);
  assert.equal(await page.locator("#withdraw-button").isDisabled(), true);
  const mockResult = await page.evaluate(() => ({
    liquidity: window.__mockPositionManager.liquidity.toString(),
    calls: window.__mockPositionManager.calls
  }));
  assert.equal(mockResult.liquidity, "0");
  assert.equal(mockResult.calls.length, 3, "collect, partial withdrawal, and full withdrawal should each submit once");
  assert.deepEqual(mockResult.calls.map(call => call.actions), ["0x0111", "0x0111", "0x0111"]);
  assert.deepEqual(mockResult.calls.map(call => call.liquidityToRemove), ["0", "500", "500"]);
  assert.deepEqual(mockResult.calls.map(call => call.tokenId), ["7", "7", "7"]);
  assert.ok(mockResult.calls.every(call => call.recipient === "0xf5490000000000000000000000000000000090dc"),
    "all proceeds must be sent to the connected NFT owner");
  assert.equal(mockResult.calls[1].amount0Min, "1250000000000000000");
  assert.equal(mockResult.calls[1].amount1Min, "2500000");

  const wrongOwnerPage = await browser.newPage();
  await wrongOwnerPage.addInitScript(() => {
    window.ethereum = {
      request: async ({ method }) => method === "eth_requestAccounts"
        ? ["0xf5490000000000000000000000000000000090dc"] : null,
      on: () => {}
    };
  });
  await wrongOwnerPage.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: `
      export const ethers = {
        ZeroAddress:"0x0000000000000000000000000000000000000000",
        isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v), getAddress:v=>v,
        BrowserProvider:class { async getSigner(){return {getAddress:async()=>"0xf5490000000000000000000000000000000090dc"}}
          async getNetwork(){return {chainId:56n}} async getCode(){return "0x6001"} },
        Contract:class { async poolManager(){return "0x2222222222222222222222222222222222222222"}
          async ownerOf(){return "0x1111111111111111111111111111111111111111"} }
      };
    ` }));
  await wrongOwnerPage.route("**/frontend/config.js", route => route.fulfill({
    status:200, contentType:"text/javascript",
    body:`window.DEX_LAUNCHPAD_CONFIG={chainId:56,v4:{chainId:56,enabled:true,
      poolManager:"0x2222222222222222222222222222222222222222",
      positionManager:"0x5555555555555555555555555555555555555555"}};`
  }));
  await wrongOwnerPage.goto(base + "?scenario=wrong-owner");
  await wrongOwnerPage.getByRole("button", { name: "连接钱包" }).click();
  await wrongOwnerPage.locator("#token-id").fill("7");
  await wrongOwnerPage.getByRole("button", { name: "读取 LP NFT" }).click();
  await wrongOwnerPage.getByText(/不是该 LP NFT 的所有者/).waitFor();
  assert.equal(await wrongOwnerPage.locator("#collect-button").isDisabled(), true);
  assert.equal(await wrongOwnerPage.locator("#withdraw-button").isDisabled(), true);
  await wrongOwnerPage.close();

  const disabledPage = await browser.newPage();
  await disabledPage.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: `
      export const ethers = {
        ZeroAddress:"0x0000000000000000000000000000000000000000",
        isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v), getAddress:v=>v,
        BrowserProvider:class { async getSigner(){return {getAddress:async()=>"0xf5490000000000000000000000000000000090dc"}} }
      };
    ` }));
  await disabledPage.route("**/frontend/config.js", route => route.fulfill({
    status:200, contentType:"text/javascript",
    body:`window.DEX_LAUNCHPAD_CONFIG={chainId:97,v4:{chainId:56,enabled:false}};`
  }));
  await disabledPage.addInitScript(() => {
    window.ethereum = {
      request: async ({ method }) => method === "eth_requestAccounts"
        ? ["0xf5490000000000000000000000000000000090dc"] : null,
      on: () => {}
    };
  });
  await disabledPage.goto(base);
  await disabledPage.getByRole("button", { name: "连接钱包" }).click();
  await disabledPage.getByText(/已连接：0xf549/).waitFor();
  assert.equal(await disabledPage.locator("#load-button").isDisabled(), true);
  assert.equal(await disabledPage.locator("#collect-button").isDisabled(), true);
  assert.equal(await disabledPage.locator("#withdraw-button").isDisabled(), true);
  await disabledPage.close();

  const wrongChainPage = await browser.newPage();
  await wrongChainPage.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: `
      export const ethers = {
        ZeroAddress:"0x0000000000000000000000000000000000000000",
        isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v), getAddress:v=>v,
        BrowserProvider:class {
          async getSigner(){return {getAddress:async()=>"0xf5490000000000000000000000000000000090dc"}}
          async getNetwork(){return {chainId:97n}}
          async getCode(){return "0x6001"}
        },
        Contract:class { async poolManager(){return "0x2222222222222222222222222222222222222222"} }
      };
    ` }));
  await wrongChainPage.route("**/frontend/config.js", route => route.fulfill({
    status:200, contentType:"text/javascript",
    body:`window.DEX_LAUNCHPAD_CONFIG={chainId:56,v4:{chainId:56,enabled:true,
      poolManager:"0x2222222222222222222222222222222222222222",
      positionManager:"0x5555555555555555555555555555555555555555"}};`
  }));
  await wrongChainPage.addInitScript(() => {
    window.ethereum = {
      request: async ({ method }) => method === "eth_requestAccounts"
        ? ["0xf5490000000000000000000000000000000090dc"] : null,
      on: () => {}
    };
  });
  await wrongChainPage.goto(base + "?scenario=wrong-chain");
  await wrongChainPage.getByRole("button", { name: "连接钱包" }).click();
  await wrongChainPage.locator("#token-id").fill("7");
  await wrongChainPage.getByRole("button", { name: "读取 LP NFT" }).click();
  await wrongChainPage.getByText(/请切换到 BNB Smart Chain 主网/).waitFor();
  assert.equal(await wrongChainPage.locator("#collect-button").isDisabled(), true);
  assert.equal(await wrongChainPage.locator("#withdraw-button").isDisabled(), true);
  await wrongChainPage.close();

  const eventPage = await browser.newPage();
  await eventPage.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: `
      export const ethers = {
        ZeroAddress:"0x0000000000000000000000000000000000000000",
        isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v),
        getAddress:v=>v,
        BrowserProvider:class {
          async getSigner(){return {getAddress:async()=>"0xf5490000000000000000000000000000000090dc"}}
        }
      };
    ` }));
  await eventPage.route("**/frontend/config.js", route => route.fulfill({
    status:200, contentType:"text/javascript",
    body:`window.DEX_LAUNCHPAD_CONFIG={chainId:56,v4:{chainId:56,enabled:true,
      poolManager:"0x2222222222222222222222222222222222222222",
      positionManager:"0x5555555555555555555555555555555555555555"}};`
  }));
  await eventPage.addInitScript(() => {
    const count = Number(sessionStorage.getItem("__lp_reload_count") || "0") + 1;
    sessionStorage.setItem("__lp_reload_count", String(count));
    const listeners = {};
    window.ethereum = {
      request: async ({method}) => method === "eth_requestAccounts"
        ? ["0xf5490000000000000000000000000000000090dc"] : null,
      on: (event, callback) => {
        (listeners[event] ||= []).push(callback);
      },
      emit: (event, value) => {
        for (const callback of listeners[event] || []) callback(value);
      }
    };
  });
  await eventPage.goto(base);
  await eventPage.getByRole("button", { name: "连接钱包" }).click();
  await eventPage.getByText(/已连接：0xf549/).waitFor();
  assert.equal(await eventPage.evaluate(() => sessionStorage.getItem("__lp_reload_count")), "1");
  await eventPage.evaluate(() => window.ethereum.emit("accountsChanged", [
    "0x1111111111111111111111111111111111111111"
  ]));
  await eventPage.waitForFunction(() => sessionStorage.getItem("__lp_reload_count") === "2");
  await eventPage.evaluate(() => window.ethereum.emit("chainChanged", "0x61"));
  await eventPage.waitForFunction(() => sessionStorage.getItem("__lp_reload_count") === "3");
  await eventPage.close();

  console.log("LP management browser tests passed: wallet connect, NFT read, fee collection, stale-liquidity rejection, slippage validation, 50%/100% withdrawal, owner rejection, wrong-chain rejection, disabled-network gate, account-change reload, and chain-change reload");
  await wrongOwnerPage.close();
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
