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
const testWallet = "0xf5490000000000000000000000000000000090dc";
const tokenAddress = "0x1111111111111111111111111111111111111111";
const routerAddress = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
const factoryAddress = "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73";
const wbnbAddress = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c";
const pairAddress = "0x9999999999999999999999999999999999999999";

function mockEthers() {
  return `
    const state={added:false,chainId:56n};
    const token="${tokenAddress}",router="${routerAddress}",factory="${factoryAddress}",wbnb="${wbnbAddress}",pair="${pairAddress}";
    const zero="0x0000000000000000000000000000000000000000";
    const amount=100000n*10n**18n;
    const bnb=3327000000000000n;
    export const ethers={
      ZeroAddress:zero,
      isAddress:v=>typeof v==="string" && /^0x[0-9a-fA-F]{40}$/.test(v),
      getAddress:v=>v,
      parseUnits:(v,d)=>{const [a,b=""]=String(v).split(".");return BigInt(a)*10n**BigInt(d)+BigInt((b+"0".repeat(d)).slice(0,d)||"0");},
      parseEther:v=>BigInt(Math.floor(Number(v)*1e9))*1000000000n,
      formatEther:v=>(Number(v)/1e18).toString(),
      formatUnits:(v,d)=>(Number(v)/10**d).toString(),
      BrowserProvider:class{
        async getSigner(){return {getAddress:async()=>window.__wallet};}
        async getNetwork(){return {chainId:state.chainId};}
        async getCode(){return "0x6001";}
        async getBalance(){return 1000000000000000000n;}
        async getFeeData(){return {gasPrice:1000000000n,maxFeePerGas:null};}
      },
      JsonRpcProvider:class{async getCode(){return "0x6001";}},
      Contract:class{
        constructor(address){this.address=address.toLowerCase();
          if(this.address===token.toLowerCase()){
            this.name=async()=>"Sample Asset";this.symbol=async()=>"SAMP";this.decimals=async()=>18n;
            this.totalSupply=async()=>5000000n*10n**18n;this.balanceOf=async()=>window.__tokenBalance ?? amount;
            this.allowance=async()=>amount;
          } else if(this.address===router.toLowerCase()){
            this.factory=async()=>factory;this.WETH=async()=>wbnb;
            const add=async()=>{state.added=true;return {hash:"0x"+"ab".repeat(32),wait:async()=>({status:1})};};
            add.estimateGas=async()=>300000n;this.addLiquidityETH=add;
          } else if(this.address===factory.toLowerCase()){
            this.getPair=async()=>state.added?pair:zero;
          } else if(this.address===pair.toLowerCase()){
            this.token0=async()=>token;this.token1=async()=>wbnb;
            this.getReserves=async()=>[amount,bnb,0];
            this.balanceOf=async()=>state.added?123456n:0n;
          }
        }
      }
    };
  `;
}
async function configure(page, wallet=testWallet) {
  await page.route("https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm", route =>
    route.fulfill({status:200,contentType:"text/javascript",body:mockEthers()}));
  await page.addInitScript((wallet) => {
    window.__wallet=wallet;
    window.ethereum={
      request:async({method})=>method==="eth_requestAccounts"?[wallet]:null,
      on:()=>{}
    };
  },wallet);
}
const base="http://127.0.0.1:"+address.port+"/frontend/create-liquidity.html";
try {
  const success=await browser.newPage();
  await configure(success,testWallet);
  await success.goto(base);
  await success.locator("#token-address").fill(tokenAddress);
  await success.locator("#token-address").blur();
  await success.waitForFunction(()=>document.querySelector("#token-metadata")?.textContent.includes("SAMP"));
  assert.equal(await success.locator("#token-display-name").textContent(),"Sample Asset");
  await success.locator("#token-amount").fill("100000");
  await success.locator("#quote-amount").fill("0.003327");
  await success.getByRole("button",{name:"连接 OKX 钱包"}).click();
  assert.equal(await success.locator("#create-pool-button").isDisabled(),false);
  await success.locator("#create-pool-button").click();
  await success.waitForFunction(()=>document.querySelector("#status")?.dataset.kind==="success");
  assert.match(await success.locator("#status").textContent(),/流动性已上链/);
  assert.match(await success.locator("#result").textContent(),/SAMP \/ WBNB/);
  assert.match(await success.locator("#result a").getAttribute("href"),/bscscan.com\/tx/);
  assert.equal(await success.locator("#token-amount").inputValue(),"100000");
  assert.equal(await success.locator("#quote-amount").inputValue(),"0.003327");
  await success.close();

  const insufficient=await browser.newPage();
  await configure(insufficient,testWallet);
  await insufficient.addInitScript(()=>{window.__tokenBalance=0n;});
  await insufficient.goto(base);
  await insufficient.locator("#token-address").fill(tokenAddress);
  await insufficient.locator("#token-address").blur();
  await insufficient.locator("#token-amount").fill("100000");
  await insufficient.locator("#quote-amount").fill("0.003327");
  await insufficient.getByRole("button",{name:"连接 OKX 钱包"}).click();
  await insufficient.locator("#create-pool-button").click();
  await insufficient.waitForFunction(()=>document.querySelector("#status")?.dataset.kind==="error");
  assert.match(await insufficient.locator("#status").textContent(),/SAMP/);
  assert.match(await insufficient.locator("#status").textContent(),/当前 0 SAMP/);
  await insufficient.close();
  console.log("PancakeSwap V2 liquidity browser tests passed: generic token metadata, arbitrary wallet, dynamic insufficient-balance message, pair verification, LP balance verification, and transaction link.");
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
