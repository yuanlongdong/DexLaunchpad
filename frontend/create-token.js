import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";

const config = window.DEX_LAUNCHPAD_CONFIG || {};
document.querySelector(".network").textContent = config.chainName || (Number(config.chainId) === 97 ? "BSC Testnet" : "BNB Smart Chain");
const FACTORY_ABI = [
  "function creationFee() view returns (uint256)",
  "function FACTORY_VERSION() view returns (uint256)",
  "function createToken(string name_,string symbol_,uint256 wholeTokenSupply_,uint8 decimals_,uint256 maxFee) payable returns (address)",
  "event TokenCreated(address indexed token,address indexed creator,string name,string symbol,uint256 wholeTokenSupply,uint8 decimals)"
];
const UINT256_MAX = (1n << 256n) - 1n;
const EXPECTED_CREATOR = "0x464f877774dcf08ae03bab059979519fc77d5491";
const BSC_MAINNET_CHAIN_ID = 56;
const BSC_MAINNET_CHAIN_HEX = "0x38";
const BSC_MAINNET_RPC_URL = "https://bsc-dataseed.bnbchain.org";
const $ = (id) => document.getElementById(id);
let provider;
let signer;
let factory;
let account = "";
let walletProvider;
function getWalletProvider() {
  const candidate = window.okxwallet || window.ethereum;
  if (!candidate?.request) throw new Error("未检测到 OKX 钱包。请从 OKX App 的 Web3 钱包进入 DApp 浏览器后重试。");
  return candidate;
}

function status(message, kind = "") {
  const node = $("status");
  node.textContent = message;
  node.dataset.kind = kind;
}
function shortAddress(address) {
  return address ? address.slice(0, 6) + "..." + address.slice(-4) : "";
}
function addLink(parent, label, url) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  parent.append(link);
}
function validFactoryConfig() {
  return Number(config.chainId) === 56 && ethers.isAddress(config.factoryAddress || "") &&
    config.factoryAddress !== ethers.ZeroAddress;
}

async function readCanonicalBnbBalance(address) {
  // Read native BNB independently of the injected OKX RPC. This avoids a stale or
  // misconfigured wallet RPC reporting zero while the BSC mainnet account is funded.
  const rpc = new ethers.JsonRpcProvider(BSC_MAINNET_RPC_URL);
  const network = await rpc.getNetwork();
  if (network.chainId !== BigInt(BSC_MAINNET_CHAIN_ID)) throw new Error("余额核验 RPC 不是 BNB Smart Chain 主网（Chain ID 56）");
  return await rpc.getBalance(address);
}
async function ensureBsc() {
  const current = await walletProvider.request({ method: "eth_chainId" });
  if (String(current).toLowerCase() !== BSC_MAINNET_CHAIN_HEX) {
    try {
      await walletProvider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BSC_MAINNET_CHAIN_HEX }] });
    } catch (error) {
      if (error.code !== 4902) throw error;
      await walletProvider.request({ method: "wallet_addEthereumChain", params: [{
        chainId: BSC_MAINNET_CHAIN_HEX,
        chainName: "BNB Smart Chain Mainnet",
        nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
        rpcUrls: [BSC_MAINNET_RPC_URL],
        blockExplorerUrls: ["https://bscscan.com"]
      }] });
    }
  }
  const confirmed = await walletProvider.request({ method: "eth_chainId" });
  if (String(confirmed).toLowerCase() !== BSC_MAINNET_CHAIN_HEX) {
    throw new Error("当前钱包不是 BNB Smart Chain 主网（Chain ID 56），已阻止发币");
  }
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(BSC_MAINNET_CHAIN_ID)) {
    throw new Error("钱包 Provider 网络与主网不一致，已阻止发币");
  }
}

async function connectWallet() {
  walletProvider = getWalletProvider();
  await walletProvider.request({ method: "eth_requestAccounts" });
  const initialChain = await walletProvider.request({ method: "eth_chainId" });
  if (String(initialChain).toLowerCase() !== BSC_MAINNET_CHAIN_HEX) throw new Error("当前钱包不是 BSC 主网（Chain ID " + parseInt(initialChain, 16) + "），已阻止发币");
  provider = new ethers.BrowserProvider(walletProvider);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  if (account.toLowerCase() !== EXPECTED_CREATOR.toLowerCase()) {
    factory = undefined;
    $("create-button").disabled = true;
    status("当前连接地址 " + account + " 不是已确认的 Owner/收币地址 " + EXPECTED_CREATOR + "。请在 OKX 切换到正确钱包，避免代币铸造到错误地址。", "error");
    return;
  }
  await ensureBsc();
  window.DEX_LAUNCHPAD_WALLET = { provider, signer, account };
  window.dispatchEvent(new CustomEvent("dex-wallet-connected", { detail: { account } }));
  window.DEX_LAUNCHPAD_SYNC_WALLET?.();
  $("wallet-status").textContent = "已连接：" + shortAddress(account);
  $("connect-button").textContent = "钱包已连接";

  if (!validFactoryConfig()) {
    factory = undefined;
    $("create-button").disabled = true;
    $("create-button").textContent = "等待配置 TokenFactory";
    status("TokenFactory 地址尚未配置，请检查官网网络配置。", "error");
    return;
  }
  const code = await provider.getCode(config.factoryAddress);
  if (!code || code === "0x") {
    factory = undefined;
    $("create-button").disabled = true;
    $("create-button").textContent = "工厂合约未找到";
    throw new Error("当前网络上该工厂地址没有合约代码。请核对网络和 Factory Address。");
  }
  factory = new ethers.Contract(config.factoryAddress, FACTORY_ABI, signer);
  let version;
  try { version = await factory.FACTORY_VERSION(); }
  catch { version = 0n; }
  if (version !== 2n) {
    factory = undefined;
    $("create-button").disabled = true;
    $("create-button").textContent = "需要升级工厂合约";
    throw new Error("当前 TokenFactory 是旧版本，不支持 maxFee 安全保护。请先部署 V2 工厂并更新 frontend/config.js，暂不可发币。");
  }
  const fee = await factory.creationFee();
  $("creation-fee").textContent = ethers.formatEther(fee) + " BNB";
  $("create-button").disabled = false;
  $("create-button").textContent = "创建代币";
  status(`工厂验证成功，已连接 ${config.chainName || (Number(config.chainId) === 97 ? "BSC 测试网" : "BSC 主网")}。可以创建代币。`, "success");
}
function validateForm() {
  const name = $("token-name").value.trim();
  const symbol = $("token-symbol").value.trim();
  const supplyText = $("token-supply").value.trim();
  const decimals = Number($("token-decimals").value);
  if (!name || name.length > 64) throw new Error("代币名称长度必须为 1–64 个字符");
  if (!symbol || symbol.length > 16) throw new Error("代币符号长度必须为 1–16 个字符");
  if (!/^[1-9][0-9]*$/.test(supplyText)) throw new Error("发行总量必须是大于 0 的整数");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error("小数位数必须在 0–18 之间");
  const supply = BigInt(supplyText);
  const scaledSupply = supply * (10n ** BigInt(decimals));
  if (scaledSupply > UINT256_MAX) throw new Error("发行总量乘以小数位数后超过 uint256 上限");
  return { name, symbol, supply, decimals };
}
async function createToken(event) {
  event.preventDefault();
  $("create-button").disabled = true;
  $("result").hidden = true;
  try {
    if (!signer) await connectWallet();
    if (!validFactoryConfig() || !factory) throw new Error("钱包已连接，但 TokenFactory 尚未配置。请先部署工厂并填写 frontend/config.js。");
    await ensureBsc();
    const values = validateForm();

    // Read fee immediately before creating the transaction. Passing it as maxFee
    // makes an intervening owner fee increase revert before any token is deployed.
    const maxFee = await factory.creationFee();
    const network = await provider.getNetwork();
    if (network.chainId !== BigInt(BSC_MAINNET_CHAIN_ID)) throw new Error("钱包网络已变化，请重新连接后重试");

    const txRequest = await factory.createToken.populateTransaction(
      values.name, values.symbol, values.supply, values.decimals, maxFee, { value: maxFee }
    );
    const estimatedGas = await provider.estimateGas({ ...txRequest, from: account });
    const gasLimit = estimatedGas * 120n / 100n;
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (gasPrice == null) throw new Error("无法读取当前网络 Gas 价格，请稍后重试");
    const estimatedGasCost = gasLimit * gasPrice;
    const [walletRpcBalance, balance] = await Promise.all([
      provider.getBalance(account),
      readCanonicalBnbBalance(account)
    ]);
    $("wallet-status").textContent = "已连接：" + shortAddress(account) + " · BSC 主网余额 " + ethers.formatEther(balance) + " BNB";
    if (walletRpcBalance !== balance) {
      status("检测到 OKX 钱包 RPC 与 BSC 主网独立 RPC 的余额读数不一致；费用按 BSC 主网独立 RPC 核验值计算。", "pending");
    }
    const requiredBalance = maxFee + estimatedGasCost;
    if (balance < requiredBalance) {
      throw new Error(
        `BNB 余额不足：需要约 ${ethers.formatEther(requiredBalance)} BNB（服务费 + 预估 Gas），当前 ${ethers.formatEther(balance)} BNB`
      );
    }

    status("预估费用已通过，请在 OKX App 中确认创建交易。若服务费在签名前上涨，合约会拒绝超出上限的交易。", "pending");
    const tx = await signer.sendTransaction({ ...txRequest, gasLimit });
    status("交易已提交，正在等待 BNB Chain 确认…", "pending");
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("交易未成功，请在区块浏览器检查交易回执");

    const iface = new ethers.Interface(FACTORY_ABI);
    let created;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== config.factoryAddress.toLowerCase()) continue;
      try {
        const parsed = iface.parseLog(log);
        if (parsed?.name === "TokenCreated") { created = parsed.args; break; }
      } catch { /* Ignore logs emitted by other contracts. */ }
    }
    if (!created) throw new Error("交易已确认，但未找到 TokenCreated 事件，请通过交易回执核对");
    const tokenAddress = ethers.getAddress(created.token);
    const result = $("result");
    result.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "代币创建成功";
    const address = document.createElement("p");
    address.textContent = "合约地址：" + tokenAddress;
    const txLine = document.createElement("p");
    txLine.textContent = "交易哈希：" + tx.hash;
    result.append(heading, address, txLine);
    addLink(result, "查看代币合约 ↗", (config.explorerUrl || "https://bscscan.com") + "/address/" + tokenAddress);
    result.append(document.createTextNode(" · "));
    addLink(result, "查看创建交易 ↗", (config.explorerUrl || "https://bscscan.com") + "/tx/" + tx.hash);
    result.hidden = false;
    status("创建成功！代币总量已一次性铸造给当前钱包。", "success");
  } catch (error) {
    status(error?.shortMessage || error?.message || "创建失败", "error");
  } finally {
    $("create-button").disabled = !(signer && factory);
  }
}

$("connect-button").addEventListener("click", async () => {
  try { await connectWallet(); }
  catch (error) { status(error?.shortMessage || error?.message || "钱包连接失败", "error"); }
});
$("create-form").addEventListener("submit", createToken);
try {
  walletProvider = getWalletProvider();
  walletProvider.on?.("accountsChanged", () => window.location.reload());
  walletProvider.on?.("chainChanged", () => window.location.reload());
} catch { /* Wallet may be injected after the DApp page initializes. */ }
if (!validFactoryConfig()) {
  $("create-button").disabled = true;
  $("create-button").textContent = "等待配置 TokenFactory";
  status("尚未配置 TokenFactory。请先通过 Foundry CLI 部署工厂并填写 frontend/config.js。", "error");
}
