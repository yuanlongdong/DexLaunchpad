import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";

const $ = (id) => document.getElementById(id);
const SOURCE_COMMIT = "fb378b364eee5c7fafa45992a96d8351b7d93ceb";
const OZ_TAG = "v5.2.0";
const NETWORKS = {
  97: { name: "BNB Smart Chain Testnet", rpc: "https://bsc-testnet-dataseed.bnbchain.org", explorer: "https://testnet.bscscan.com", hex: "0x61" },
  56: { name: "BNB Smart Chain", rpc: "https://bsc-dataseed.bnbchain.org", explorer: "https://bscscan.com", hex: "0x38" }
};
let provider;
let signer;
let account = "";
let switchingNetwork = false;

function status(message, kind = "") {
  $("deploy-status").textContent = message;
  $("deploy-status").dataset.kind = kind;
}
function networkConfig() { return NETWORKS[Number($("deploy-network").value)]; }
function shortAddress(value) { return value ? value.slice(0, 6) + "..." + value.slice(-4) : ""; }

async function connectWallet() {
  if (!window.ethereum?.request) {
    throw new Error("未检测到 MetaMask 或兼容钱包。请在钱包内置浏览器中打开本页面。");
  }
  // Read the wallet's currently authorized account directly. Do not depend on
  // another ES module having copied provider/signer objects onto window.
  const accounts = await window.ethereum.request({ method: "eth_accounts" });
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error("部署区尚未获得钱包授权。请先在上方连接钱包，然后此处会自动同步。");
  }
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner(accounts[0]);
  account = ethers.getAddress(await signer.getAddress());
  $("deploy-wallet-status").textContent = shortAddress(account);
  $("deploy-owner").value ||= account;
  $("deploy-treasury").value ||= account;
  $("deploy-button").disabled = false;
  status("已自动识别上方已授权的钱包。请核对 Owner、Treasury 和网络后部署。", "success");
  return account;
}
async function syncSharedWallet() {
  try { await connectWallet(); }
  catch (error) {
    $("deploy-wallet-status").textContent = "尚未连接";
    $("deploy-button").disabled = true;
    status(error.message, "error");
  }
}
window.DEX_LAUNCHPAD_SYNC_WALLET = syncSharedWallet;
window.addEventListener("dex-wallet-connected", syncSharedWallet);
window.addEventListener("DOMContentLoaded", syncSharedWallet);
window.addEventListener("pageshow", syncSharedWallet);
if (window.ethereum?.on) {
  window.ethereum.on("connect", syncSharedWallet);
  window.ethereum.on("accountsChanged", syncSharedWallet);
}
window.addEventListener("error", event => {
  if (event.filename?.includes("deploy-factory")) {
    status("部署模块运行异常：" + (event.message || "未知脚本错误"), "error");
  }
});
window.addEventListener("unhandledrejection", event => {
  status("部署模块初始化异常：" + (event.reason?.message || String(event.reason)), "error");
});
// Run immediately as well as on lifecycle events; eth_accounts is non-interactive.
void syncSharedWallet();

async function switchNetwork() {
  const net = networkConfig();
  const current = await window.ethereum.request({ method: "eth_chainId" });
  if (current.toLowerCase() !== net.hex) {
    switchingNetwork = true;
    try {
      try {
        await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: net.hex }] });
      } catch (error) {
        if (error.code !== 4902) throw error;
        await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{
          chainId: net.hex,
          chainName: net.name,
          nativeCurrency: { name: Number($("deploy-network").value) === 97 ? "Testnet BNB" : "BNB", symbol: Number($("deploy-network").value) === 97 ? "tBNB" : "BNB", decimals: 18 },
          rpcUrls: [net.rpc],
          blockExplorerUrls: [net.explorer]
        }] });
      }
    } finally {
      switchingNetwork = false;
    }
  }
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
}

function normalizePath(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
function resolveImport(from, imported) {
  return imported.startsWith(".")
    ? normalizePath(from.slice(0, from.lastIndexOf("/") + 1) + imported)
    : imported;
}
async function fetchSource(path) {
  const url = path.startsWith("@openzeppelin/contracts/")
    ? `https://raw.githubusercontent.com/OpenZeppelin/openzeppelin-contracts/${OZ_TAG}/contracts/${path.slice("@openzeppelin/contracts/".length)}`
    : `https://raw.githubusercontent.com/yuanlongdong/DexLaunchpad/${SOURCE_COMMIT}/${path}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`获取 Solidity 源码失败：${path}（HTTP ${response.status}）`);
  return response.text();
}
async function collectSources() {
  const sources = {};
  const pending = ["src/factory/TokenFactory.sol"];
  while (pending.length) {
    const path = pending.pop();
    if (sources[path]) continue;
    const content = await fetchSource(path);
    sources[path] = { content };
    const imports = [...content.matchAll(/\bimport\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["'];/g)];
    for (const match of imports) {
      const dependency = resolveImport(path, match[1]);
      if (!sources[dependency] && !pending.includes(dependency)) pending.push(dependency);
    }
  }
  return sources;
}
async function compileFactory() {
  status("正在获取固定版本的 Solidity 源码…", "pending");
  const sources = await collectSources();
  status(`已获取 ${Object.keys(sources).length} 个 Solidity 源文件，正在启动后台编译线程…`, "pending");
  const input = {
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } }
    }
  };
  return await new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./deploy-compiler-worker.js?v=f23fb265", import.meta.url), { type: "module" });
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      callback(value);
    };
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === "status") {
        status(message.message, "pending");
      } else if (message.type === "success") {
        finish(resolve, message.artifact);
      } else if (message.type === "error") {
        finish(reject, new Error(message.error || "后台编译失败"));
      }
    };
    worker.onerror = (event) => {
      finish(reject, new Error("Solidity 后台编译线程启动失败：" + (event.message || "未知 Worker 错误")));
    };
    worker.onmessageerror = () => {
      finish(reject, new Error("无法读取后台编译线程的返回结果"));
    };
    worker.postMessage(input);
  });
}

async function deployFactory() {
  $("deploy-button").disabled = true;
  $("deploy-result").hidden = true;
  try {
    if (!window.ethereum) throw new Error("请先安装 MetaMask");
    if (!signer) await connectWallet();
    if (Number($("deploy-network").value) === 56 && !window.confirm("你选择的是 BSC 主网。部署会消耗真实 BNB，且部署后无法撤销。确认继续吗？")) {
      throw new Error("已取消主网部署");
    }
    const owner = ethers.getAddress($("deploy-owner").value.trim());
    const treasury = ethers.getAddress($("deploy-treasury").value.trim());
    if (owner === ethers.ZeroAddress || treasury === ethers.ZeroAddress) throw new Error("Owner 和 Treasury 不能是零地址");
    const feeText = $("deploy-fee").value.trim();
    if (!/^(?:0|[0-9]+)(?:\.[0-9]{1,18})?$/.test(feeText)) throw new Error("服务费格式不正确，最多支持 18 位小数");
    const fee = ethers.parseEther(feeText);
    if (fee > ethers.parseEther("1")) throw new Error("创建服务费不能超过 1 BNB");
    await switchNetwork();
    const net = networkConfig();
    const balance = await provider.getBalance(account);
    if (balance === 0n) throw new Error("部署钱包没有 BNB，无法支付 Gas");
    status("正在编译 TokenFactory，请稍候…", "pending");
    const artifact = await compileFactory();
    status("编译成功。请在钱包中确认部署交易…", "pending");
    const factory = new ethers.ContractFactory(artifact.abi, "0x" + artifact.evm.bytecode.object, signer);
    const deployed = await factory.deploy(owner, treasury, fee);
    status("部署交易已发送，正在等待区块确认…", "pending");
    await deployed.waitForDeployment();
    const address = await deployed.getAddress();
    const txHash = deployed.deploymentTransaction().hash;
    const configSnippet = `window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: ${Number($("deploy-network").value)},
  chainName: "${net.name}",
  rpcUrl: "${net.rpc}",
  explorerUrl: "${net.explorer}",
  factoryAddress: "${address}"
});`;
    const result = $("deploy-result");
    result.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "TokenFactory 部署成功";
    const addressLine = document.createElement("p");
    addressLine.textContent = "工厂地址：" + address;
    const txLine = document.createElement("p");
    txLine.textContent = "部署交易：" + txHash;
    const config = document.createElement("pre");
    config.textContent = configSnippet;
    const copy = document.createElement("button");
    copy.className = "secondary";
    copy.type = "button";
    copy.textContent = "复制前端配置";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(configSnippet);
      copy.textContent = "已复制";
    });
    const addressLink = document.createElement("a");
    addressLink.href = net.explorer + "/address/" + address;
    addressLink.target = "_blank";
    addressLink.rel = "noopener noreferrer";
    addressLink.textContent = "在区块浏览器查看工厂 ↗";
    const txLink = document.createElement("a");
    txLink.href = net.explorer + "/tx/" + txHash;
    txLink.target = "_blank";
    txLink.rel = "noopener noreferrer";
    txLink.textContent = "查看部署交易 ↗";
    result.append(heading, addressLine, txLine, addressLink, document.createTextNode(" · "), txLink, config, copy);
    result.hidden = false;
    status("部署成功！请保存工厂地址，并复制配置到 frontend/config.js。", "success");
  } catch (error) {
    status(error?.shortMessage || error?.message || "部署失败", "error");
  } finally {
    $("deploy-button").disabled = !signer;
  }
}

$("deploy-button").addEventListener("click", deployFactory);
$("deploy-network").addEventListener("change", () => {
  status("网络已更改。点击部署时钱包会请求切换到所选网络。");
});
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", () => window.location.reload());
  window.ethereum.on?.("chainChanged", () => {
    if (!switchingNetwork) window.location.reload();
  });
}
