import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";

const BNB_CNY_REFERENCE = 3005.88;
const ROUTER_ADDRESS = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
const FACTORY_ADDRESS = "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73";
const WBNB_ADDRESS = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c";
const SLIPPAGE_BPS = 50;
const GAS_RESERVE = ethers.parseEther("0.0005");
const $ = id => document.getElementById(id);

const TOKEN_ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)"
];
const ROUTER_ABI = [
  "function factory() view returns (address)",
  "function WETH() view returns (address)",
  "function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) payable returns (uint256,uint256,uint256)"
];
const FACTORY_ABI = ["function getPair(address,address) view returns (address)"];
const PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
  "function balanceOf(address) view returns (uint256)"
];

let provider, signer, account;

function status(message, kind = "") {
  $("status").textContent = message;
  $("status").dataset.kind = kind;
}
function short(address) { return address.slice(0, 6) + "…" + address.slice(-4); }
function validAddress(value, label) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) throw new Error(label + " 地址无效");
  return ethers.getAddress(value);
}
function setResult(lines, txHash) {
  const root = $("result");
  root.replaceChildren();
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    root.append(p);
  }
  const a = document.createElement("a");
  a.href = "https://bscscan.com/tx/" + txHash;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = "查看加池交易 ↗";
  root.append(a);
  root.hidden = false;
}
async function connect() {
  if (!window.ethereum) throw new Error("请在 OKX Web3 钱包内置浏览器打开此页面");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  $("wallet-status").textContent = "已连接：" + short(account);
  $("connect-button").textContent = "钱包已连接";
  $("create-pool-button").disabled = false;
}
async function ensureBsc() {
  let network = await provider.getNetwork();
  if (network.chainId !== 56n) {
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x38" }] });
    } catch (error) {
      if (error?.code !== 4902) throw error;
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: "0x38",
          chainName: "BNB Smart Chain",
          nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
          rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
          blockExplorerUrls: ["https://bscscan.com"]
        }]
      });
    }
    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
    account = ethers.getAddress(await signer.getAddress());
  }
  network = await provider.getNetwork();
  if (network.chainId !== 56n) throw new Error("请切换到 BNB Smart Chain 主网（Chain ID 56）");
}
async function addLiquidity(event) {
  event.preventDefault();
  $("create-pool-button").disabled = true;
  $("result").hidden = true;
  try {
    if (!signer) await connect();
    await ensureBsc();

    const tokenAddress = validAddress($("token-address").value.trim(), "代币合约");
    const routerAddress = validAddress(ROUTER_ADDRESS, "PancakeSwap Router");
    const factoryAddress = validAddress(FACTORY_ADDRESS, "PancakeSwap Factory");
    const wbnbAddress = validAddress(WBNB_ADDRESS, "WBNB");
    const tokenAmountText = $("token-amount").value.trim();
    const bnbAmountText = $("quote-amount").value.trim();
    if (!/^\d+(\.\d{1,18})?$/.test(tokenAmountText) || Number(tokenAmountText) <= 0) throw new Error("代币数量必须大于 0，最多 18 位小数");
    if (!/^\d+(\.\d{1,18})?$/.test(bnbAmountText) || Number(bnbAmountText) <= 0) throw new Error("BNB 数量必须大于 0，最多 18 位小数");
    const bnbAmount = ethers.parseEther(bnbAmountText);
    if (tokenAddress.toLowerCase() === wbnbAddress.toLowerCase()) throw new Error("代币地址不能填写 WBNB 地址");
    const deadline = Math.floor(Date.now() / 1000) + 10 * 60;

    const [tokenCode, routerCode, factoryCode, wbnbCode] = await Promise.all([
      provider.getCode(tokenAddress), provider.getCode(routerAddress),
      provider.getCode(factoryAddress), provider.getCode(wbnbAddress)
    ]);
    if ([tokenCode, routerCode, factoryCode, wbnbCode].some(code => code === "0x")) {
      throw new Error("代币或 PancakeSwap 主网合约地址没有代码，已停止操作");
    }

    const token = new ethers.Contract(tokenAddress, TOKEN_ABI, signer);
    const router = new ethers.Contract(routerAddress, ROUTER_ABI, signer);
    const factory = new ethers.Contract(factoryAddress, FACTORY_ABI, provider);
    const [name, symbol, decimals, tokenBalance, nativeBalance, routerFactory, routerWbnb, pairAddress] =
      await Promise.all([
        token.name(), token.symbol(), token.decimals(),
        token.balanceOf(account), provider.getBalance(account),
        router.factory(), router.WETH(), factory.getPair(tokenAddress, wbnbAddress)
      ]);
    const tokenDecimals = Number(decimals);
    if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36) {
      throw new Error("代币 decimals 参数异常（支持 0–36），拒绝操作");
    }
    const fraction = tokenAmountText.split(".")[1] || "";
    if (fraction.length > tokenDecimals) throw new Error("代币数量的小数位不能超过该代币精度：" + tokenDecimals);
    const tokenAmount = ethers.parseUnits(tokenAmountText, tokenDecimals);
    if (ethers.getAddress(routerFactory) !== factoryAddress || ethers.getAddress(routerWbnb) !== wbnbAddress) {
      throw new Error("PancakeSwap Router 的 Factory/WBNB 校验失败");
    }
    if (tokenBalance < tokenAmount) {
      throw new Error("当前钱包 " + name + "（" + symbol + "）余额不足：需要 " + tokenAmountText + " " + symbol + "，当前 " + ethers.formatUnits(tokenBalance, tokenDecimals) + " " + symbol + "。请确认输入的代币合约地址及钱包余额。");
    }

    let expectedToken = tokenAmount;
    let expectedBnb = bnbAmount;
    if (pairAddress !== ethers.ZeroAddress) {
      const pair = new ethers.Contract(pairAddress, PAIR_ABI, provider);
      const [reserves, token0, token1] = await Promise.all([pair.getReserves(), pair.token0(), pair.token1()]);
      const a = ethers.getAddress(token0);
      const b = ethers.getAddress(token1);
      if (!([a, b].includes(tokenAddress) && [a, b].includes(wbnbAddress))) {
        throw new Error("现有交易对的资产地址不匹配，拒绝操作");
      }
      const tokenIs0 = a === tokenAddress;
      const reserveToken = tokenIs0 ? reserves[0] : reserves[1];
      const reserveWbnb = tokenIs0 ? reserves[1] : reserves[0];
      if ((reserveToken === 0n) !== (reserveWbnb === 0n)) {
        throw new Error("现有池子储备异常（一侧为零），拒绝操作");
      }
      if (reserveToken > 0n && reserveWbnb > 0n) {
        const bnbOptimal = tokenAmount * reserveWbnb / reserveToken;
        if (bnbOptimal <= bnbAmount) {
          expectedToken = tokenAmount;
          expectedBnb = bnbOptimal;
        } else {
          expectedToken = bnbAmount * reserveToken / reserveWbnb;
          expectedBnb = bnbAmount;
        }
        const tokenDeviation = (tokenAmount - expectedToken) * 10000n / tokenAmount;
        const bnbDeviation = (bnbAmount - expectedBnb) * 10000n / bnbAmount;
        if (tokenDeviation > 100n || bnbDeviation > 100n) {
          throw new Error("已经存在有流动性的代币/WBNB 池，当前池价与本次输入金额的比例偏差超过 1%。为避免按错误价格加池，已停止。");
        }
      }
    }

    const minToken = expectedToken * BigInt(10000 - SLIPPAGE_BPS) / 10000n;
    const minBnb = expectedBnb * BigInt(10000 - SLIPPAGE_BPS) / 10000n;
    const allowance = await token.allowance(account, routerAddress);
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (gasPrice === null) throw new Error("无法读取 BNB 主网 Gas 价格");

    let approvalGas = 0n;
    if (allowance < tokenAmount) {
      approvalGas = await token.approve.estimateGas(routerAddress, tokenAmount);
    }
    const approvalCost = approvalGas * gasPrice;
    if (nativeBalance < bnbAmount + approvalCost * 120n / 100n + GAS_RESERVE) {
      throw new Error(
        "BNB 不足：加池需要 " + bnbAmountText + " BNB，另需授权/交易 Gas。当前余额 " +
        ethers.formatEther(nativeBalance) + " BNB；请先补足后再执行。"
      );
    }

    const poolState = pairAddress === ethers.ZeroAddress ? "尚无交易对，将由 Router 创建" : "检测到交易对，已读取储备并校验价格";
    status("链上预检通过：" + name + "（" + symbol + "）。" + poolState + "。准备授权代币。", "pending");

    if (allowance < tokenAmount) {
      const approveTx = await token.approve(routerAddress, tokenAmount);
      status("请在 OKX 钱包确认代币授权。交易：" + approveTx.hash, "pending");
      const approveReceipt = await approveTx.wait();
      if (!approveReceipt || approveReceipt.status !== 1) throw new Error("代币授权交易失败");
    }

    const addGas = await router.addLiquidityETH.estimateGas(
      tokenAddress, tokenAmount, minToken, minBnb, account, deadline,
      { value: bnbAmount }
    );
    const latestBalance = await provider.getBalance(account);
    const addCost = addGas * gasPrice;
    if (latestBalance < bnbAmount + addCost * 120n / 100n) {
      throw new Error("授权已完成，但剩余 BNB 不足以安全提交加池交易。请勿重复授权；当前授权额度已生效。");
    }

    status("授权完成。即将向 PancakeSwap V2 添加 " + tokenAmountText + " 枚代币 + " + bnbAmountText + " BNB，请在 OKX 确认第二笔交易。", "pending");
    const pairBefore = pairAddress === ethers.ZeroAddress ? null : new ethers.Contract(pairAddress, PAIR_ABI, provider);
    const lpBefore = pairBefore ? await pairBefore.balanceOf(account) : 0n;
    const tx = await router.addLiquidityETH(
      tokenAddress, tokenAmount, minToken, minBnb, account, deadline, { value: bnbAmount }
    );
    status("加池交易已提交：" + tx.hash + "，正在等待链上确认。", "pending");
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("加池交易未成功确认");

    const finalPair = await factory.getPair(tokenAddress, wbnbAddress);
    if (finalPair === ethers.ZeroAddress) throw new Error("交易成功上链，但未能读取 Pair 地址；请先检查交易，不要重复提交");
    const pair = new ethers.Contract(finalPair, PAIR_ABI, provider);
    const [reserves, token0, token1, lpAfter] = await Promise.all([
      pair.getReserves(), pair.token0(), pair.token1(), pair.balanceOf(account)
    ]);
    const a = ethers.getAddress(token0);
    const b = ethers.getAddress(token1);
    const tokenIs0 = a === tokenAddress;
    if (!([a, b].includes(tokenAddress) && [a, b].includes(wbnbAddress))) {
      throw new Error("加池交易已确认，但 Pair 资产核验失败；请勿重试，先核对交易");
    }
    const reserveToken = tokenIs0 ? reserves[0] : reserves[1];
    const reserveWbnb = tokenIs0 ? reserves[1] : reserves[0];
    const lpMinted = lpAfter - lpBefore;
    if (lpMinted <= 0n) throw new Error("交易已确认，但未检测到当前钱包 LP 余额增加；请勿重复提交");
    setResult([
      "流动性添加成功：" + ethers.formatUnits(expectedToken, tokenDecimals) + " " + symbol + " / " + ethers.formatEther(expectedBnb) + " BNB",
      "交易对：" + symbol + " / WBNB",
      "Pair 合约：" + finalPair,
      "当前池储备：" + ethers.formatUnits(reserveToken, tokenDecimals) + " " + symbol + " / " + ethers.formatEther(reserveWbnb) + " WBNB",
      "LP 已发给当前钱包：" + ethers.formatEther(lpMinted)
    ], tx.hash);
    status("成功！PancakeSwap V2 流动性已上链，LP 代币直接归当前 OKX 钱包。", "success");
  } catch (error) {
    status(error?.shortMessage || error?.reason || error?.message || "添加流动性失败", "error");
  } finally {
    $("create-pool-button").disabled = !signer;
  }
}


let metadataRequestId = 0;
async function loadTokenMetadata() {
  const requestId = ++metadataRequestId;
  const input = $("token-address").value.trim();
  const info = $("token-metadata");
  const title = $("token-display-name");
  if (!input) {
    info.textContent = "输入代币合约地址后，将自动读取代币名称、符号和精度。";
    title.textContent = "添加代币";
    return;
  }
  if (!ethers.isAddress(input) || input === ethers.ZeroAddress) {
    info.textContent = "请输入有效的 BSC 代币合约地址。";
    title.textContent = "添加代币";
    return;
  }
  info.textContent = "正在读取链上代币信息…";
  try {
    const readProvider = provider || new ethers.JsonRpcProvider("https://bsc-dataseed.bnbchain.org");
    const code = await readProvider.getCode(input);
    if (code === "0x") throw new Error("该地址不是有效的合约地址");
    const readToken = new ethers.Contract(input, [
      "function name() view returns (string)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)"
    ], readProvider);
    const [name, symbol, decimals] = await Promise.all([
      readToken.name(), readToken.symbol(), readToken.decimals()
    ]);
    if (requestId !== metadataRequestId) return;
    const label = name + "（" + symbol + "）";
    title.textContent = name;
    info.textContent = "已识别：" + label + " · 精度 " + decimals + " 位";
  } catch (error) {
    if (requestId !== metadataRequestId) return;
    title.textContent = "添加代币";
    info.textContent = "读取代币信息失败：" + (error?.shortMessage || error?.reason || error?.message || "请检查地址和网络");
  }
}
$("token-address").addEventListener("change", loadTokenMetadata);
$("token-address").addEventListener("blur", loadTokenMetadata);

$("quote-address").value = WBNB_ADDRESS;
$("initial-price").readOnly = true;
function updateInitialPrice() {
  const token = Number($("token-amount").value);
  const bnb = Number($("quote-amount").value);
  $("initial-price").value = token > 0 && bnb > 0 ? (bnb / token).toPrecision(8) : "";
}
$("token-amount").addEventListener("input", updateInitialPrice);
$("quote-amount").addEventListener("input", updateInitialPrice);
updateInitialPrice();
$("connect-button").addEventListener("click", async () => {
  try { await connect(); status("钱包连接成功，准备检查链上余额。", "success"); }
  catch (error) { status(error?.message || "钱包连接失败", "error"); }
});
$("liquidity-form").addEventListener("submit", addLiquidity);
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", () => window.location.reload());
  window.ethereum.on?.("chainChanged", () => window.location.reload());
}
const networkGate = $("network-gate");
if (networkGate) networkGate.textContent = "BNB Smart Chain 主网 · PancakeSwap V2 · BNB 参考价格约 ¥" + BNB_CNY_REFERENCE + "。实际金额以提交时市场价格为准。";
$("create-pool-button").textContent = "连接钱包后自动加池";
