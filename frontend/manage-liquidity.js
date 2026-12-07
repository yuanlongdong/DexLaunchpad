import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
import { decodePositionTicks, liquidityForPercent, assertUint128 } from "./manage-liquidity-utils.mjs";

const cfg = window.DEX_LAUNCHPAD_CONFIG || {};
const v4 = cfg.v4 || {};
const $ = id => document.getElementById(id);
const POSM_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function poolManager() view returns (address)",
  "function getPositionLiquidity(uint256 tokenId) view returns (uint128)",
  "function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,uint256 info)",
  "function modifyLiquidities(bytes unlockData,uint256 deadline) payable"
];
const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)"
];
const ACTION_DECREASE = "0x01";
const ACTION_TAKE_PAIR = "0x11";
let provider, signer, account, currentPosition;

function status(message, kind = "") {
  $("status").textContent = message;
  $("status").dataset.kind = kind;
}
function validAddress(value, label) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) throw new Error(label + " 地址无效");
  return ethers.getAddress(value);
}
function gate() {
  const ready = Number(cfg.chainId) === 56 && Number(v4.chainId) === 56 &&
    v4.enabled === true && ethers.isAddress(v4.positionManager || "") &&
    v4.positionManager !== ethers.ZeroAddress;
  $("network-gate").textContent = ready
    ? "已配置 BSC 主网 V4。连接钱包后可读取和管理该钱包拥有的 LP NFT。"
    : "LP 管理交易暂未开放：正式 Hook 尚未部署/启用，当前配置不会调用主网合约。";
  $("load-button").disabled = !ready || !signer;
  $("collect-button").disabled = true;
  $("withdraw-button").disabled = true;
  return ready;
}
async function connect() {
  if (!window.ethereum) throw new Error("未检测到 MetaMask 或兼容钱包");
  await window.ethereum.request({method:"eth_requestAccounts"});
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  $("wallet-status").textContent = "已连接：" + account.slice(0,6) + "…" + account.slice(-4);
  gate();
}
async function loadPosition() {
  currentPosition = null;
  $("position-details").hidden = true;
  $("collect-button").disabled = true;
  $("withdraw-button").disabled = true;
  if (!signer) await connect();
  if (!gate()) throw new Error("V4 尚未启用，不能读取生产 LP 管理数据");
  const network = await provider.getNetwork();
  if (network.chainId !== 56n) throw new Error("请切换到 BNB Smart Chain 主网（Chain ID 56）");
  const pmAddress = validAddress(v4.positionManager, "PositionManager");
  const poolManagerAddress = validAddress(v4.poolManager, "PoolManager");
  const [pmCode, poolManagerCode] = await Promise.all([
    provider.getCode(pmAddress), provider.getCode(poolManagerAddress)
  ]);
  if (!pmCode || pmCode === "0x") throw new Error("PositionManager 地址没有合约代码");
  if (!poolManagerCode || poolManagerCode === "0x") throw new Error("PoolManager 地址没有合约代码");
  const pm = new ethers.Contract(pmAddress, POSM_ABI, signer);
  const boundPoolManager = await pm.poolManager();
  if (boundPoolManager.toLowerCase() !== poolManagerAddress.toLowerCase()) {
    throw new Error("PositionManager 绑定的 PoolManager 与配置不一致，拒绝操作");
  }
  const tokenId = BigInt($("token-id").value.trim());
  if (tokenId <= 0n) throw new Error("LP NFT 编号必须大于 0");
  const owner = await pm.ownerOf(tokenId);
  if (owner.toLowerCase() !== account.toLowerCase()) {
    throw new Error("当前钱包不是该 LP NFT 的所有者；本页面不代替其他钱包管理资产");
  }
  const [liquidity, position] = await Promise.all([
    pm.getPositionLiquidity(tokenId),
    pm.getPoolAndPositionInfo(tokenId)
  ]);
  const key = position.poolKey;
  const {tickLower, tickUpper} = decodePositionTicks(position.info);
  const [token0, token1] = await Promise.all([
    new ethers.Contract(key.currency0, ERC20_ABI, provider),
    new ethers.Contract(key.currency1, ERC20_ABI, provider)
  ]);
  const [symbol0, symbol1, decimals0, decimals1] = await Promise.all([
    token0.symbol(), token1.symbol(), token0.decimals(), token1.decimals()
  ]);
  if (decimals0 > 36 || decimals1 > 36) throw new Error("暂不支持超过 36 位小数的代币");
  currentPosition = {tokenId, key, liquidity:BigInt(liquidity), tickLower, tickUpper,
    symbol0, symbol1, decimals0:Number(decimals0), decimals1:Number(decimals1)};
  $("position-details").replaceChildren();
  const lines = [
    ["NFT 所有者", owner],
    ["交易对", symbol0 + " / " + symbol1],
    ["LP 手续费", (Number(key.fee) / 10000).toFixed(2) + "%"],
    ["Hook", key.hooks],
    ["价格区间 Tick", tickLower + " 至 " + tickUpper],
    ["当前流动性", currentPosition.liquidity.toString()],
    ["Token0", key.currency0],
    ["Token1", key.currency1]
  ];
  for (const [label, value] of lines) {
    const p = document.createElement("p");
    const strong = document.createElement("strong");
    strong.textContent = label + "：";
    p.append(strong, document.createTextNode(value));
    $("position-details").append(p);
  }
  $("position-details").hidden = false;
  $("collect-button").disabled = false;
  $("withdraw-button").disabled = currentPosition.liquidity === 0n;
  status("已读取 LP NFT。确认交易前请核对 NFT 编号和接收钱包。", "success");
}
async function executeLiquidityChange(liquidityToRemove, label) {
  if (!currentPosition) throw new Error("请先读取 LP NFT");
  if (!signer || !provider || !account) throw new Error("钱包连接已失效，请重新连接");
  const network = await provider.getNetwork();
  if (network.chainId !== 56n) throw new Error("网络已变化，请切换回 BNB Smart Chain 主网");
  const activeAccount = ethers.getAddress(await signer.getAddress());
  if (activeAccount.toLowerCase() !== account.toLowerCase()) {
    throw new Error("当前钱包账户已变化，请重新读取 LP NFT");
  }
  const pmAddress = validAddress(v4.positionManager, "PositionManager");
  const poolManagerAddress = validAddress(v4.poolManager, "PoolManager");
  const [pmCode, poolManagerCode] = await Promise.all([
    provider.getCode(pmAddress), provider.getCode(poolManagerAddress)
  ]);
  if (!pmCode || pmCode === "0x") throw new Error("PositionManager 合约代码不可用");
  if (!poolManagerCode || poolManagerCode === "0x") throw new Error("PoolManager 合约代码不可用");
  const pm = new ethers.Contract(pmAddress, POSM_ABI, signer);
  const [owner, boundPoolManager, freshLiquidity] = await Promise.all([
    pm.ownerOf(currentPosition.tokenId),
    pm.poolManager(),
    pm.getPositionLiquidity(currentPosition.tokenId)
  ]);
  if (owner.toLowerCase() !== activeAccount.toLowerCase()) {
    currentPosition = null;
    throw new Error("当前钱包已不是该 LP NFT 的所有者，已取消操作");
  }
  if (boundPoolManager.toLowerCase() !== poolManagerAddress.toLowerCase()) {
    throw new Error("PositionManager 绑定的 PoolManager 与配置不一致，已取消操作");
  }
  if (BigInt(freshLiquidity) !== currentPosition.liquidity) {
    throw new Error("LP 仓位流动性已变化，请重新读取后再操作");
  }
  if (liquidityToRemove > BigInt(freshLiquidity)) {
    throw new Error("计划撤出的流动性超过当前仓位，请重新读取后再操作");
  }
  const coder = ethers.AbiCoder.defaultAbiCoder();
  let amount0Min = 0n;
  let amount1Min = 0n;
  if (liquidityToRemove > 0n) {
    try {
      amount0Min = assertUint128(
        ethers.parseUnits($("min-amount0").value.trim() || "0", currentPosition.decimals0),
        "Token0 最低收回数量"
      );
      amount1Min = assertUint128(
        ethers.parseUnits($("min-amount1").value.trim() || "0", currentPosition.decimals1),
        "Token1 最低收回数量"
      );
    } catch {
      throw new Error("最低收回数量格式无效，请检查小数位数");
    }
  }
  const actions = ACTION_DECREASE + ACTION_TAKE_PAIR.slice(2);
  const params = [
    coder.encode(
      ["uint256","uint256","uint128","uint128","bytes"],
      [currentPosition.tokenId, liquidityToRemove, amount0Min, amount1Min, "0x"]
    ),
    coder.encode(
      ["address","address","address"],
      [currentPosition.key.currency0, currentPosition.key.currency1, account]
    )
  ];
  const unlockData = coder.encode(["bytes","bytes[]"], [actions, params]);
  status("请在钱包中确认" + label + "交易。", "pending");
  const tx = await pm.modifyLiquidities(unlockData, Math.floor(Date.now()/1000) + 600);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error(label + "交易未成功确认");
  status(label + "成功，正在重新读取 LP NFT 状态…", "success");
  await loadPosition();
}
async function collectFees() {
  try {
    if (!currentPosition) await loadPosition();
    await executeLiquidityChange(0n, "领取 LP 手续费");
  } catch (e) { status(e?.shortMessage || e?.message || "领取手续费失败", "error"); }
}
async function withdrawLiquidity() {
  try {
    if (!currentPosition) await loadPosition();
    const percent = Number($("withdraw-percent").value);
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error("撤出比例必须在 1% 到 100% 之间");
    const remove = liquidityForPercent(currentPosition.liquidity, percent);
    if (!window.confirm("确定从 LP NFT #" + currentPosition.tokenId + " 撤出 " + percent + "% 流动性？代币将直接返回当前钱包。")) return;
    await executeLiquidityChange(remove, "撤出流动性");
  } catch (e) { status(e?.shortMessage || e?.message || "撤出流动性失败", "error"); }
}
$("connect-button").addEventListener("click", async () => {
  try { await connect(); status("钱包连接成功。", "success"); }
  catch (e) { status(e?.message || "连接钱包失败", "error"); }
});
$("load-button").addEventListener("click", async () => {
  try { $("load-button").disabled = true; await loadPosition(); }
  catch (e) { status(e?.shortMessage || e?.message || "读取 LP NFT 失败", "error"); }
  finally { gate(); if (currentPosition) { $("collect-button").disabled = false; $("withdraw-button").disabled = currentPosition.liquidity === 0n; } }
});
$("collect-button").addEventListener("click", collectFees);
$("withdraw-button").addEventListener("click", withdrawLiquidity);
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", () => window.location.reload());
  window.ethereum.on?.("chainChanged", () => window.location.reload());
}
gate();
