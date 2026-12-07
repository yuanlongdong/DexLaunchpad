import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "frontend/create-liquidity.html" : pathname.replace(/^\//, "");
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
const browser = await chromium.launch({headless:true});
const account = "0xf5490000000000000000000000000000000090dc";
const poolManager = "0x2222222222222222222222222222222222222222";
const positionManager = "0x5555555555555555555555555555555555555555";
const stateView = "0x6666666666666666666666666666666666666666";
const permit2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const hookValid = "0x7777777777777777777777777777777777770044";

function mockEthers(scenario) {
  return `
    const account = "${account}";
    const pm = "${positionManager}";
    const manager = "${poolManager}";
    const hookAddress = "${hookValid}";
    export const ethers = {
      ZeroAddress:"0x0000000000000000000000000000000000000000",
      MaxUint256:(1n<<256n)-1n,
      isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v),
      getAddress:v=>v,
      parseUnits:(v,d)=>BigInt(v.split(".")[0])*(10n**BigInt(d)),
      AbiCoder:{defaultAbiCoder:()=>({encode:()=> "0x1234"})},
      keccak256:()=> "0x" + "88".repeat(32),
      BrowserProvider:class {
        async getSigner(){return {getAddress:async()=>account};}
        async getNetwork(){return {chainId:${scenario === "wrong-chain" ? "97n" : "56n"}};}
        async getCode(address){return ${scenario === "missing-hook-code" ? "true" : "false"} && address.toLowerCase()===hookAddress.toLowerCase()?"0x":"0x6001";}
      },
      Contract:class {
        constructor(address){this.address=address;}
        async poolManager(){
          if(${scenario === "pm-binding-mismatch" ? "true" : "false"} && this.address.toLowerCase()===pm.toLowerCase())
            return "0x9999999999999999999999999999999999999999";
          if(${scenario === "hook-binding-mismatch" ? "true" : "false"} && this.address.toLowerCase()===hookAddress.toLowerCase())
            return "0x9999999999999999999999999999999999999999";
          return manager;
        }
      },
      Interface:class {}
    };
  `;
}
async function configure(page, scenario, enabled=true, hook=hookValid) {
  await page.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({status:200,contentType:"text/javascript",body:mockEthers(scenario)}));
  await page.route("**/frontend/config.js", route => route.fulfill({
    status:200,contentType:"text/javascript",
    body:`window.DEX_LAUNCHPAD_CONFIG={chainId:56,chainName:"BSC Mainnet",explorerUrl:"https://bscscan.com",
      v4:{chainId:56,enabled:${enabled},poolManager:"${poolManager}",positionManager:"${positionManager}",
      stateView:"${stateView}",permit2:"${permit2}",hookAddress:"${hook}"}};`
  }));
  await page.addInitScript((walletAccount) => {
    window.ethereum={
      request:async({method})=>method==="eth_requestAccounts"?[walletAccount]:null,
      on:()=>{}
    };
  },account);
}
const base = `http://127.0.0.1:${address.port}/frontend/create-liquidity.html`;
try {
  const disabled=await browser.newPage();
  await configure(disabled,"ok",false,"");
  await disabled.goto(base);
  await disabled.getByRole("button",{name:"连接钱包"}).click();
  assert.equal(await disabled.locator("#create-pool-button").isDisabled(),true,
    "V4 disabled config must keep pool creation unavailable");
  await disabled.close();

  for (const scenario of ["wrong-chain","invalid-hook-flags","missing-hook-code","pm-binding-mismatch","hook-binding-mismatch"]) {
    const page=await browser.newPage();
    const hook=scenario==="invalid-hook-flags"
      ?"0x7777777777777777777777777777777777770045":hookValid;
    await configure(page,scenario,true,hook);
    await page.goto(base);
    await page.getByRole("button",{name:"连接钱包"}).click();
    assert.equal(await page.locator("#create-pool-button").isDisabled(),false);
    await page.locator("#token-address").fill("0x3333333333333333333333333333333333333333");
    await page.locator("#quote-address").fill("0x4444444444444444444444444444444444444444");
    await page.locator("#token-amount").fill("100");
    await page.locator("#quote-amount").fill("10");
    await page.locator("#initial-price").fill("0.1");
    await page.locator("#create-pool-button").click();
    const expected={
      "wrong-chain":/必须连接 BNB Smart Chain 主网/,
      "invalid-hook-flags":/Hook 地址权限位不匹配/,
      "missing-hook-code":/Hook 地址没有合约代码/,
      "pm-binding-mismatch":/PositionManager 绑定的 PoolManager 与配置不一致/,
      "hook-binding-mismatch":/Hook 绑定的 PoolManager 与配置不一致/
    }[scenario];
    const status = page.locator("#status");
    await status.waitFor({state:"visible"});
    await page.waitForFunction(() => document.querySelector("#status")?.dataset.kind === "error");
    assert.match(await status.textContent(), expected, `${scenario} should be rejected with the expected safety message`);
    await page.close();
  }
  console.log("Create-liquidity browser safety tests passed: disabled gate, wrong chain, invalid hook flags, missing hook bytecode, and PositionManager/Hook PoolManager binding mismatches");
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
