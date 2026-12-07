import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";

const $ = id => document.getElementById(id);
const TESTNET = {
  chainId: 97,
  chainHex: "0x61",
  name: "BNB Smart Chain Testnet",
  rpc: "https://bsc-testnet-dataseed.bnbchain.org",
  explorer: "https://testnet.bscscan.com"
};
const LEGACY_ABI = [
  "function treasury() view returns(address)",
  "function creationFee() view returns(uint256)"
];
let provider, signer, account;

function status(message, kind = "") {
  $("deploy-status").textContent = message;
  $("deploy-status").dataset.kind = kind;
}
function shortAddress(value) { return value.slice(0, 6) + "…" + value.slice(-4); }
function validAddress(value, label) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) throw new Error(label + " 地址无效");
  return ethers.getAddress(value);
}
async function ensureTestnet() {
  let chain = await window.ethereum.request({method:"eth_chainId"});
  if (chain.toLowerCase() !== TESTNET.chainHex) {
    try {
      await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:TESTNET.chainHex}]});
    } catch (error) {
      if (error.code !== 4902) throw error;
      await window.ethereum.request({method:"wallet_addEthereumChain",params:[{
        chainId:TESTNET.chainHex,
        chainName:TESTNET.name,
        nativeCurrency:{name:"Testnet BNB",symbol:"tBNB",decimals:18},
        rpcUrls:[TESTNET.rpc],
        blockExplorerUrls:[TESTNET.explorer]
      }]});
    }
  }
  chain = await window.ethereum.request({method:"eth_chainId"});
  if (chain.toLowerCase() !== TESTNET.chainHex) throw new Error("请切换到 BSC 测试网（Chain ID 97）");
}
async function connectWallet() {
  if (!window.ethereum?.request) throw new Error("请在 MetaMask 或兼容钱包内置浏览器中打开官网");
  const accounts = await window.ethereum.request({method:"eth_requestAccounts"});
  if (!accounts?.length) throw new Error("钱包未授权账户");
  await ensureTestnet();
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  $("wallet-status").textContent = "已连接：" + shortAddress(account);
  // 仅在 Owner 为空时使用当前钱包作为默认值，绝不覆盖用户手动输入。
  if (!$("deploy-owner").value.trim()) $("deploy-owner").value = account;
  $("deploy-button").disabled = false;
  $("deploy-button").textContent = "部署 BSC 测试网 V2 工厂";
  await loadLegacyDefaults();
}
async function loadLegacyDefaults() {
  const oldAddress = window.DEX_LAUNCHPAD_CONFIG?.factoryAddress;
  if (!ethers.isAddress(oldAddress || "")) {
    status("已连接钱包。请手动填写 Treasury 地址和创建服务费。", "pending");
    return;
  }
  try {
    const code = await provider.getCode(oldAddress);
    if (code === "0x") throw new Error("旧工厂地址在当前测试网没有代码");
    const oldFactory = new ethers.Contract(oldAddress, LEGACY_ABI, provider);
    const [treasury, fee] = await Promise.all([oldFactory.treasury(), oldFactory.creationFee()]);
    $("deploy-treasury").value = ethers.getAddress(treasury);
    $("deploy-fee").value = ethers.formatEther(fee);
    status("已读取旧工厂的 Treasury 和创建费用。核对两个地址不同后即可部署 V2。", "success");
  } catch (error) {
    status("钱包已连接，但无法读取旧工厂参数：" + (error.shortMessage || error.message) + "。请手动填写 Treasury 和费用。", "pending");
  }
}
async function deployFactory() {
  $("deploy-button").disabled = true;
  $("deploy-result").hidden = true;
  try {
    if (!signer) await connectWallet();
    await ensureTestnet();
    const network = await provider.getNetwork();
    if (network.chainId !== 97n) throw new Error("安全检查失败：当前不是 BSC 测试网");
    const owner = validAddress($("deploy-owner").value.trim(), "Owner");
    const treasury = validAddress($("deploy-treasury").value.trim(), "Treasury");
    if (owner.toLowerCase() === treasury.toLowerCase()) throw new Error("Owner 和 Treasury 必须是不同地址");
    // Owner 可以是另一个由用户控制的地址；部署钱包只负责支付 Gas 和签名。
    const feeText = $("deploy-fee").value.trim();
    if (!/^(?:0|[0-9]+)(?:\.[0-9]{1,18})?$/.test(feeText)) throw new Error("创建服务费格式不正确");
    const fee = ethers.parseEther(feeText);
    if (fee > ethers.parseEther("1")) throw new Error("创建服务费不能超过 1 BNB");
    const artifactResponse = await fetch("./TokenFactory.json?v=2", {cache:"no-store"});
    if (!artifactResponse.ok) throw new Error("V2 工厂编译产物尚未发布，请等待 Pages 构建完成后刷新");
    const artifact = await artifactResponse.json();
    const bytecode = artifact.bytecode?.object;
    if (!Array.isArray(artifact.abi) || typeof bytecode !== "string" || !bytecode || bytecode === "0x") {
      throw new Error("TokenFactory V2 编译产物缺少 ABI 或字节码");
    }
    const balance = await provider.getBalance(account);
    if (balance === 0n) throw new Error("部署钱包没有 tBNB，无法支付 Gas");
    status("V2 编译产物已验证。请在 MetaMask 中核对并确认部署交易。", "pending");
    const factory = new ethers.ContractFactory(artifact.abi, bytecode.startsWith("0x") ? bytecode : "0x" + bytecode, signer);
    const deployed = await factory.deploy(owner, treasury, fee);
    const tx = deployed.deploymentTransaction();
    status("部署交易已发送：" + tx.hash + "。正在等待确认…", "pending");
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("部署交易未成功确认");
    await deployed.waitForDeployment();
    const address = await deployed.getAddress();
    const live = new ethers.Contract(address, [
      "function FACTORY_VERSION() view returns(uint256)",
      "function creationFee() view returns(uint256)",
      "function treasury() view returns(address)"
    ], provider);
    const [version, liveFee, liveTreasury, code] = await Promise.all([
      live.FACTORY_VERSION(), live.creationFee(), live.treasury(), provider.getCode(address)
    ]);
    if (version !== 2n || liveFee !== fee || liveTreasury.toLowerCase() !== treasury.toLowerCase() || code === "0x") {
      throw new Error("部署后链上核验不匹配，请不要更新官网配置");
    }
    const config = `window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "${TESTNET.rpc}",
  explorerUrl: "${TESTNET.explorer}",
  factoryAddress: "${address}"
});`;
    const result = $("deploy-result");
    result.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "TokenFactory V2 部署并核验成功";
    const info = document.createElement("p");
    info.textContent = "合约地址：" + address;
    const txLine = document.createElement("p");
    txLine.textContent = "部署交易：" + tx.hash;
    const verify = document.createElement("p");
    verify.textContent = "Chain ID 97 · FACTORY_VERSION 2 · 创建费用 " + ethers.formatEther(liveFee) + " BNB · Treasury " + liveTreasury;
    const link = document.createElement("a");
    link.href = TESTNET.explorer + "/address/" + address;
    link.target = "_blank"; link.rel = "noopener noreferrer";
    link.textContent = "在 BscScan 查看新工厂";
    const txLink = document.createElement("a");
    txLink.href = TESTNET.explorer + "/tx/" + tx.hash;
    txLink.target = "_blank"; txLink.rel = "noopener noreferrer";
    txLink.textContent = "查看部署交易";
    const pre = document.createElement("pre"); pre.textContent = config;
    const copy = document.createElement("button");
    copy.type = "button"; copy.className = "secondary"; copy.textContent = "复制新配置";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(config);
      copy.textContent = "已复制";
    });
    result.append(heading, info, txLine, verify, link, document.createTextNode(" · "), txLink, pre, copy);
    result.hidden = false;
    status("部署成功，且已在链上核验 V2 版本。把新工厂地址发给我，我会更新官网配置。", "success");
  } catch (error) {
    status(error?.shortMessage || error?.message || "部署失败", "error");
  } finally {
    $("deploy-button").disabled = !signer;
  }
}
$("connect-button").addEventListener("click", async () => {
  try { await connectWallet(); }
  catch (error) { status(error?.shortMessage || error?.message || "连接钱包失败", "error"); }
});
$("deploy-button").addEventListener("click", deployFactory);
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", () => window.location.reload());
  window.ethereum.on?.("chainChanged", () => window.location.reload());
}
