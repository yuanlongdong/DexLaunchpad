import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
import { Q96, sqrtRatioAtTick, fullRangeTicks, liquidityForAmounts, sqrtPriceX96FromRatio, parseDecimalUnits } from "./v4-math.mjs";

const cfg = window.DEX_LAUNCHPAD_CONFIG || {};
const v4 = cfg.v4 || {};
const $ = id => document.getElementById(id);
const ERC20_ABI = [
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)"
];
const PERMIT2_ABI = [
  "function approve(address token,address spender,uint160 amount,uint48 expiration) external",
  "function allowance(address user,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)"
];
const POSM_ABI = [
  "function initializePool((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,uint160 sqrtPriceX96) returns (int24)",
  "function modifyLiquidities(bytes unlockData,uint256 deadline) payable",
  "function nextTokenId() view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function poolManager() view returns (address)"
];
const STATE_VIEW_ABI = ["function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)"];
const ACTION_MINT_POSITION = "0x02";
const ACTION_SETTLE_PAIR = "0x0d";
const Q192 = Q96 * Q96;
const MAX_UINT128 = (1n << 128n) - 1n;
let provider, signer, account;

function setStatus(message, kind = "") {
  $("status").textContent = message;
  $("status").dataset.kind = kind;
}
function shortAddress(a) { return a.slice(0, 6) + "…" + a.slice(-4); }
function ensureAddress(value, label) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) throw new Error(label + " 地址无效");
  return ethers.getAddress(value);
}
function feeSpacing(fee) {
  return ({100:1, 500:10, 3000:60, 10000:200})[Number(fee)];
}
function poolKey(token, quote, fee, hook) {
  const tokenFirst = BigInt(token) < BigInt(quote);
  return {
    currency0: tokenFirst ? token : quote,
    currency1: tokenFirst ? quote : token,
    fee: Number(fee),
    tickSpacing: feeSpacing(fee),
    hooks: hook
  };
}
function poolIdOf(key) {
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = coder.encode(
    ["tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)"],
    [key]
  );
  return ethers.keccak256(encoded);
}
function integerSqrtPrice(tokenAmountPrice, tokenDecimals, quoteDecimals, tokenIsCurrency0) {
  const price = parseDecimalUnits(tokenAmountPrice, 18);
  if (price === 0n) throw new Error("初始价格必须大于 0");
  let numerator = price * (10n ** BigInt(quoteDecimals));
  let denominator = (10n ** 18n) * (10n ** BigInt(tokenDecimals));
  if (!tokenIsCurrency0) [numerator, denominator] = [denominator, numerator];
  return sqrtPriceX96FromRatio(numerator, denominator);
}
async function connect() {
  if (!window.ethereum) throw new Error("未检测到 MetaMask 或兼容钱包");
  await window.ethereum.request({method:"eth_requestAccounts"});
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = ethers.getAddress(await signer.getAddress());
  if (account.toLowerCase() !== EXPECTED_WALLET.toLowerCase()) throw new Error("当前钱包不是母狗币部署钱包，请在 OKX 切换到 " + EXPECTED_WALLET);
  $("wallet-status").textContent = "已连接：" + shortAddress(account);
  $("connect-button").textContent = "钱包已连接";
  updateGate();
}
function updateGate() {
  const ready = Number(cfg.chainId) === 56 && Number(v4.chainId) === 56 &&
    v4.enabled === true && ethers.isAddress(v4.poolManager || "") &&
    ethers.isAddress(v4.positionManager || "") && ethers.isAddress(v4.stateView || "") &&
    ethers.isAddress(v4.permit2 || "") && ethers.isAddress(v4.hookAddress || "") &&
    v4.hookAddress !== ethers.ZeroAddress;
  const note = ready
    ? "检测到 BSC 主网 V4 配置。连接钱包后可继续。"
    : "当前配置为 " + (cfg.chainName || "未配置网络") + "。BSC 测试网没有本项目已验证的 V4 部署；正式 Hook 尚未部署/启用，因此创建交易保持禁用。不会把主网合约地址用于测试网。";
  $("network-gate").textContent = note;
  $("create-pool-button").disabled = !ready || !signer;
  $("create-pool-button").textContent = ready ? "创建流动性池并铸造 LP NFT" : "V4 尚未启用";
}
async function approveToken(token, tokenAddress, amount) {
  const permit2Address = ensureAddress(v4.permit2, "Permit2");
  const pmAddress = ensureAddress(v4.positionManager, "PositionManager");
  const tokenAllowance = await token.allowance(account, permit2Address);
  if (tokenAllowance < amount) {
    setStatus("请在钱包中确认 ERC-20 → Permit2 授权。", "pending");
    const tx = await token.approve(permit2Address, ethers.MaxUint256);
    await tx.wait();
  }
  const permit2 = new ethers.Contract(permit2Address, PERMIT2_ABI, signer);
  const current = await permit2.allowance(account, tokenAddress, pmAddress);
  const max160 = (1n << 160n) - 1n;
  const expiration = BigInt(Math.floor(Date.now()/1000) + 365*24*60*60);
  if (BigInt(current.amount) < amount || BigInt(current.expiration) < expiration) {
    setStatus("请在钱包中确认 Permit2 → PositionManager 授权。", "pending");
    const tx = await permit2.approve(tokenAddress, pmAddress, amount > max160 ? max160 : amount, expiration);
    await tx.wait();
  }
}
async function createLiquidity(event) {
  event.preventDefault();
  $("create-pool-button").disabled = true;
  $("result").hidden = true;
  try {
    if (!signer) await connect();
    updateGate();
    if ($("create-pool-button").disabled) throw new Error("V4 未启用：当前网络或 Hook 配置不满足安全检查");
    const network = await provider.getNetwork();
    if (network.chainId !== 56n) throw new Error("钱包必须连接 BNB Smart Chain 主网（Chain ID 56）");
    const hookAddress = ensureAddress(v4.hookAddress, "Hook");
    if ((BigInt(hookAddress) & 0x3fffn) !== 0x44n) throw new Error("Hook 地址权限位不匹配，拒绝创建池");
    const poolManagerAddress = ensureAddress(v4.poolManager, "PoolManager");
    const positionManagerAddress = ensureAddress(v4.positionManager, "PositionManager");
    const stateViewAddress = ensureAddress(v4.stateView, "StateView");
    const permit2Address = ensureAddress(v4.permit2, "Permit2");
    for (const [label, address] of [
      ["PoolManager",poolManagerAddress],
      ["PositionManager",positionManagerAddress],
      ["StateView",stateViewAddress],
      ["Permit2",permit2Address],
      ["Hook",hookAddress]
    ]) {
      const code = await provider.getCode(address);
      if (!code || code === "0x") throw new Error(label + " 地址没有合约代码，请检查网络配置");
    }
    const pmRead = new ethers.Contract(positionManagerAddress, POSM_ABI, provider);
    const hook = new ethers.Contract(hookAddress, ["function poolManager() view returns(address)"], provider);
    const [boundPoolManager, hookPoolManager] = await Promise.all([
      pmRead.poolManager(),
      hook.poolManager()
    ]);
    if (boundPoolManager.toLowerCase() !== poolManagerAddress.toLowerCase()) {
      throw new Error("PositionManager 绑定的 PoolManager 与配置不一致");
    }
    if (hookPoolManager.toLowerCase() !== poolManagerAddress.toLowerCase()) {
      throw new Error("Hook 绑定的 PoolManager 与配置不一致");
    }
    const tokenAddress = ensureAddress($("token-address").value.trim(), "代币");
    const quoteAddress = ensureAddress($("quote-address").value.trim(), "报价代币");
    if (tokenAddress.toLowerCase() === quoteAddress.toLowerCase()) throw new Error("交易对不能使用同一个代币");
    const fee = Number($("lp-fee").value);
    const spacing = feeSpacing(fee);
    const key = poolKey(tokenAddress, quoteAddress, fee, ensureAddress(v4.hookAddress, "Hook"));
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, signer);
    const quote = new ethers.Contract(quoteAddress, ERC20_ABI, signer);
    const [td, qd, ts, qs] = await Promise.all([token.decimals(), quote.decimals(), token.symbol(), quote.symbol()]);
    if (td > 36 || qd > 36) throw new Error("暂不支持超过 36 位小数的代币");
    const tokenAmount = parseDecimalUnits($("token-amount").value, Number(td));
    const quoteAmount = parseDecimalUnits($("quote-amount").value, Number(qd));
    if (tokenAmount <= 0n || quoteAmount <= 0n) throw new Error("两种代币投入数量必须大于 0");
    const tokenIs0 = key.currency0.toLowerCase() === tokenAddress.toLowerCase();
    const amount0Max = tokenIs0 ? tokenAmount : quoteAmount;
    const amount1Max = tokenIs0 ? quoteAmount : tokenAmount;
    const [balToken, balQuote] = await Promise.all([token.balanceOf(account), quote.balanceOf(account)]);
    if (balToken < tokenAmount || balQuote < quoteAmount) throw new Error("钱包代币余额不足");
    const pm = new ethers.Contract(v4.positionManager, POSM_ABI, signer);
    const stateView = new ethers.Contract(v4.stateView, STATE_VIEW_ABI, provider);
    const poolId = poolIdOf(key);
    // StateView errors are RPC/contract failures, not proof that the pool is uninitialized.
    // An uninitialized pool returns a zero sqrtPriceX96; do not mask read failures as initialization.
    let slot = await stateView.getSlot0(poolId);
    let sqrtP = BigInt(slot.sqrtPriceX96);
    if (sqrtP === 0n) {
      sqrtP = integerSqrtPrice($("initial-price").value, Number(td), Number(qd), tokenIs0);
      setStatus("正在初始化 V4 池，请在钱包中确认第一笔交易。", "pending");
      const initTx = await pm.initializePool(key, sqrtP);
      const initReceipt = await initTx.wait();
      if (!initReceipt || initReceipt.status !== 1) throw new Error("池初始化交易失败");
      slot = await stateView.getSlot0(poolId);
      sqrtP = BigInt(slot.sqrtPriceX96);
    }
    const ticks = fullRangeTicks(spacing);
    const sqrtA = sqrtRatioAtTick(ticks.lower);
    const sqrtB = sqrtRatioAtTick(ticks.upper);
    const amounts = liquidityForAmounts(sqrtP, sqrtA, sqrtB, amount0Max, amount1Max);
    if (amounts.amount0Used > amount0Max || amounts.amount1Used > amount1Max) throw new Error("投入数量不足以覆盖计算出的流动性");
    await approveToken(token, tokenAddress, tokenAmount);
    await approveToken(quote, quoteAddress, quoteAmount);
    const coder = ethers.AbiCoder.defaultAbiCoder();
    const actions = ACTION_MINT_POSITION + ACTION_SETTLE_PAIR.slice(2);
    const params = [
      coder.encode(
        ["tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)","int24","int24","uint256","uint128","uint128","address","bytes"],
        [key,ticks.lower,ticks.upper,amounts.liquidity,amount0Max,amount1Max,account,"0x"]
      ),
      coder.encode(["address","address"],[key.currency0,key.currency1])
    ];
    const unlockData = coder.encode(["bytes","bytes[]"],[actions,params]);
    // Revalidate wallet/network and immutable contract binding after approvals, immediately before mint.
    const activeNetwork = await provider.getNetwork();
    if (activeNetwork.chainId !== 56n) throw new Error("钱包网络已变化，请切回 BNB Smart Chain 主网");
    const activeAccount = ethers.getAddress(await signer.getAddress());
    if (activeAccount.toLowerCase() !== account.toLowerCase()) throw new Error("钱包账户已变化，请重新连接并检查授权");
    const [pmPoolManagerNow, hookPoolManagerNow] = await Promise.all([
      pmRead.poolManager(),
      hook.poolManager()
    ]);
    if (pmPoolManagerNow.toLowerCase() !== poolManagerAddress.toLowerCase() ||
        hookPoolManagerNow.toLowerCase() !== poolManagerAddress.toLowerCase()) {
      throw new Error("V4 合约绑定发生变化，已取消铸造");
    }
    setStatus("授权完成，正在提交建池流动性交易。请在钱包中确认。", "pending");
    const tx = await pm.modifyLiquidities(unlockData, Math.floor(Date.now()/1000)+600);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("添加流动性交易失败");
    const transferIface = new ethers.Interface(["event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)"]);
    let mintedId;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== v4.positionManager.toLowerCase()) continue;
      try {
        const parsed = transferIface.parseLog(log);
        if (parsed?.name === "Transfer" && parsed.args.from === ethers.ZeroAddress &&
            parsed.args.to.toLowerCase() === account.toLowerCase()) {
          mintedId = parsed.args.tokenId;
          break;
        }
      } catch { /* Ignore non-ERC721 logs emitted by PositionManager. */ }
    }
    if (mintedId === undefined) throw new Error("交易已确认，但未找到发给当前钱包的 LP NFT Transfer 事件");
    const owner = await pm.ownerOf(mintedId);
    if (owner.toLowerCase() !== account.toLowerCase()) throw new Error("交易已确认，但 LP NFT 所有者与当前钱包不一致");
    const result = $("result");
    result.replaceChildren();
    const p = document.createElement("p");
    p.textContent = "流动性创建成功： " + ts + "/" + qs + "；LP NFT #" + mintedId.toString();
    const a = document.createElement("p");
    a.textContent = "PoolId：" + poolId;
    const txLine = document.createElement("p");
    txLine.textContent = "交易哈希：" + tx.hash;
    result.append(p,a,txLine);
    const link = document.createElement("a");
    link.href = (cfg.explorerUrl || "https://bscscan.com") + "/tx/" + tx.hash;
    link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "查看交易 ↗";
    result.append(link);
    result.hidden = false;
    setStatus("成功！PositionManager 已将 LP NFT 直接铸造给你的钱包，平台没有托管代币或 NFT。", "success");
  } catch (error) {
    setStatus(error?.shortMessage || error?.message || "创建流动性失败", "error");
  } finally {
    updateGate();
  }
}
$("connect-button").addEventListener("click", async()=>{try{await connect();}catch(e){setStatus(e.message||"连接钱包失败","error");}});
$("liquidity-form").addEventListener("submit",createLiquidity);
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged",()=>window.location.reload());
  window.ethereum.on?.("chainChanged",()=>window.location.reload());
}
updateGate();

const tokenFromUrl = new URLSearchParams(window.location.search).get("token");
if (tokenFromUrl && ethers.isAddress(tokenFromUrl)) $("token-address").value = ethers.getAddress(tokenFromUrl);
