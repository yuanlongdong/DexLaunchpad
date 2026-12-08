import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";

const MAINNET = {
  chainId: 56,
  chainHex: "0x38",
  name: "BNB Smart Chain",
  rpc: "https://bsc-dataseed.bnbchain.org",
  explorer: "https://bscscan.com"
};
const EXPECTED_OWNER = "0x464f877774dcf08ae03bab059979519fc77d5491";
const DEFAULT_TREASURY = "0x5f225752674dc8e90460e36a2bfdb3a8c69ea563";
let provider, signer, account;
let walletProvider;
function getWalletProvider() {
  const candidate = window.okxwallet || window.ethereum;
  if (!candidate?.request) throw new Error("未检测到 OKX 钱包。请从 OKX App 的 Web3 钱包进入 DApp 浏览器后重试。");
  return candidate;
}

const $ = id => document.getElementById(id);
function status(message, kind = "") {
  $("deploy-status").textContent = message;
  $("deploy-status").dataset.kind = kind;
}
function shortAddress(value) { return value.slice(0, 6) + "…" + value.slice(-4); }
function validAddress(value, label) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) throw new Error(label + " 地址无效");
  return ethers.getAddress(value);
}
async function ensureMainnet() {
  let chain = await walletProvider.request({ method: "eth_chainId" });
  if (chain.toLowerCase() !== MAINNET.chainHex) {
    try {
      await walletProvider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: MAINNET.chainHex }]
      });
    } catch (error) {
      if (error.code !== 4902) throw error;
      await walletProvider.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: MAINNET.chainHex,
          chainName: MAINNET.name,
          nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
          rpcUrls: [MAINNET.rpc],
          blockExplorerUrls: [MAINNET.explorer]
        }]
      });
    }
  }
  chain = await walletProvider.request({ method: "eth_chainId" });
  if (chain.toLowerCase() !== MAINNET.chainHex) throw new Error("请切换到 BNB Smart Chain 主网（Chain ID 56）");
}
async function connectWallet() {
  walletProvider = getWalletProvider();
  const accounts = await walletProvider.request({ method: "eth_requestAccounts" });
  if (!accounts?.length) throw new Error("钱包未授权账户");
  await ensureMainnet();
  provider = new ethers.BrowserProvider(walletProvider);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  $("wallet-status").textContent = "已连接：" + shortAddress(account);
  if (!$("deploy-owner").value.trim()) $("deploy-owner").value = EXPECTED_OWNER;
  $("deploy-button").disabled = false;
  $("deploy-button").textContent = "在 BSC 主网部署 V2 工厂";
  const balance = await provider.getBalance(account);
  $("wallet-balance").textContent = ethers.formatEther(balance) + " BNB";
  if (account.toLowerCase() !== EXPECTED_OWNER.toLowerCase()) {
    status("钱包已连接，但当前账户不是已确认的 Owner/部署地址。请切换到 " + EXPECTED_OWNER + "。", "error");
    $("deploy-button").disabled = true;
    return;
  }
  status("已连接 BSC 主网管理钱包。部署交易将由 OKX 钱包签名。", "success");
}
async function deployFactory() {
  $("deploy-button").disabled = true;
  $("deploy-result").hidden = true;
  try {
    if (!signer) await connectWallet();
    await ensureMainnet();
    const network = await provider.getNetwork();
    if (network.chainId !== 56n) throw new Error("安全检查失败：当前不是 BSC 主网");
    const owner = validAddress($("deploy-owner").value.trim(), "Owner");
    const treasury = validAddress($("deploy-treasury").value.trim(), "Treasury");
    if (owner.toLowerCase() === treasury.toLowerCase()) throw new Error("Owner 和 Treasury 必须是不同地址");
    if (account.toLowerCase() !== owner.toLowerCase()) {
      throw new Error("当前签名钱包必须与 Owner/部署地址一致：" + owner);
    }
    const feeText = $("deploy-fee").value.trim();
    if (!/^(?:0|[0-9]+)(?:\.[0-9]{1,18})?$/.test(feeText)) throw new Error("创建服务费格式不正确");
    const fee = ethers.parseEther(feeText);
    if (fee > ethers.parseEther("1")) throw new Error("创建服务费不能超过 1 BNB");

    const artifactResponse = await fetch("./TokenFactory.json?v=mainnet-v2-2", { cache: "no-store" });
    if (!artifactResponse.ok) throw new Error("TokenFactory 编译产物尚未发布，请等待 GitHub Pages 构建完成后刷新");
    const artifact = await artifactResponse.json();
    const bytecode = artifact.bytecode?.object;
    if (!Array.isArray(artifact.abi) || typeof bytecode !== "string" || !bytecode || bytecode === "0x") {
      throw new Error("TokenFactory V2 编译产物缺少 ABI 或字节码");
    }
    const factoryCode = bytecode.startsWith("0x") ? bytecode : "0x" + bytecode;
    const factory = new ethers.ContractFactory(artifact.abi, factoryCode, signer);
    const deployRequest = await factory.getDeployTransaction(owner, treasury, fee);
    const estimatedGas = await provider.estimateGas({ ...deployRequest, from: account });
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (!gasPrice) throw new Error("无法读取当前 BSC Gas 价格");
    const gasLimit = estimatedGas * 120n / 100n;
    const estimatedCost = gasLimit * gasPrice;
    const balance = await provider.getBalance(account);
    if (balance < estimatedCost) {
      throw new Error("BNB 余额不足：预计至少需要 " + ethers.formatEther(estimatedCost) +
        " BNB 支付部署 Gas，当前余额 " + ethers.formatEther(balance) + " BNB");
    }
    $("gas-estimate").textContent = "预计 Gas：" + estimatedGas.toString() +
      " · 预估费用（含 20% 缓冲）：" + ethers.formatEther(estimatedCost) + " BNB";
    status("编译产物、网络、Owner、Treasury 和余额检查通过。请在 OKX App 中确认主网部署交易。", "pending");

    const deployed = await factory.deploy(owner, treasury, fee, { gasLimit });
    const tx = deployed.deploymentTransaction();
    if (!tx?.hash) throw new Error("钱包未返回部署交易哈希");
    status("部署交易已提交：" + tx.hash + "。正在等待链上确认…", "pending");
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("部署交易未成功确认");
    await deployed.waitForDeployment();
    const address = ethers.getAddress(await deployed.getAddress());
    const live = new ethers.Contract(address, [
      "function owner() view returns(address)",
      "function FACTORY_VERSION() view returns(uint256)",
      "function creationFee() view returns(uint256)",
      "function treasury() view returns(address)"
    ], provider);
    const [liveOwner, version, liveFee, liveTreasury, code] = await Promise.all([
      live.owner(), live.FACTORY_VERSION(), live.creationFee(), live.treasury(), provider.getCode(address)
    ]);
    if (code === "0x" ||
        liveOwner.toLowerCase() !== owner.toLowerCase() ||
        liveTreasury.toLowerCase() !== treasury.toLowerCase() ||
        liveFee !== fee || version !== 2n) {
      throw new Error("部署交易成功，但链上 Owner/Treasury/费用/版本核验不匹配。请勿继续发币。");
    }
    localStorage.setItem("DEX_LAUNCHPAD_MAINNET_CONFIG", JSON.stringify({
      chainId: 56,
      chainName: MAINNET.name,
      rpcUrl: MAINNET.rpc,
      explorerUrl: MAINNET.explorer,
      factoryAddress: address
    }));
    const config = `window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: 56,
  chainName: "BNB Smart Chain",
  rpcUrl: "${MAINNET.rpc}",
  explorerUrl: "${MAINNET.explorer}",
  factoryAddress: "${address}"
});`;
    const result = $("deploy-result");
    result.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "TokenFactory V2 主网部署并核验成功";
    const info = document.createElement("p");
    info.textContent = "Factory 合约地址：" + address;
    const txLine = document.createElement("p");
    txLine.textContent = "部署交易：" + tx.hash;
    const verify = document.createElement("p");
    verify.textContent = "BSC Chain ID 56 · Owner " + liveOwner +
      " · Treasury " + liveTreasury + " · 创建服务费 " + ethers.formatEther(liveFee) + " BNB · V2";
    const addressLink = document.createElement("a");
    addressLink.href = MAINNET.explorer + "/address/" + address;
    addressLink.target = "_blank";
    addressLink.rel = "noopener noreferrer";
    addressLink.textContent = "在 BscScan 查看 Factory";
    const txLink = document.createElement("a");
    txLink.href = MAINNET.explorer + "/tx/" + tx.hash;
    txLink.target = "_blank";
    txLink.rel = "noopener noreferrer";
    txLink.textContent = "查看部署交易";
    const pre = document.createElement("pre");
    pre.textContent = config;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "secondary";
    copy.textContent = "复制主网配置";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(config);
      copy.textContent = "已复制";
    });
    result.append(heading, info, txLine, verify, addressLink, document.createTextNode(" · "), txLink, pre, copy);
    const continueLink = document.createElement("a");
    continueLink.href = "./create-token.html";
    continueLink.className = "primary";
    continueLink.textContent = "继续创建母狗代币";
    continueLink.style.display = "inline-block";
    continueLink.style.marginTop = "14px";
    result.append(continueLink);
    result.hidden = false;
    status("Factory 已部署并通过链上核验。下一步将 Factory 地址写入官网配置，再创建代币。", "success");
  } catch (error) {
    status(error?.shortMessage || error?.message || "部署失败", "error");
  } finally {
    $("deploy-button").disabled = !signer || account?.toLowerCase() !== EXPECTED_OWNER.toLowerCase();
  }
}
$("connect-button").addEventListener("click", async () => {
  try { await connectWallet(); }
  catch (error) { status(error?.shortMessage || error?.message || "连接钱包失败", "error"); }
});
$("deploy-button").addEventListener("click", deployFactory);
try {
  walletProvider = getWalletProvider();
  walletProvider.on?.("accountsChanged", () => window.location.reload());
  walletProvider.on?.("chainChanged", () => window.location.reload());
} catch { /* Wallet may be injected after the DApp page initializes. */ }
$("deploy-owner").value = EXPECTED_OWNER;
$("deploy-treasury").value = DEFAULT_TREASURY;
