import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
const $ = (id) => document.getElementById(id);
const MAINNET_ID = 56n, MAINNET_HEX = "0x38";
const RPC = "https://bsc-dataseed.bnbchain.org";
const EXPECTED = "0x464f877774dcf08ae03bab059979519fc77d5491";
const UINT256_MAX = (1n << 256n) - 1n;
let wallet, provider, signer, account, artifact;
document.querySelector(".network").textContent = "BNB Smart Chain 主网";
function status(message, kind = "") { const n = $("status"); n.textContent = message; n.dataset.kind = kind; }
function shortAddress(a) { return a ? a.slice(0,6)+"..."+a.slice(-4) : ""; }
function addLink(parent,label,url) { const a=document.createElement("a"); a.href=url; a.target="_blank"; a.rel="noopener noreferrer"; a.textContent=label; parent.append(a); }
function getWallet() { const p=window.okxwallet||window.ethereum; if(!p?.request) throw new Error("未检测到 OKX 钱包，请从 OKX App Web3 钱包的 DApp 浏览器打开"); return p; }
async function ensureMainnet() {
  let id=await wallet.request({method:"eth_chainId"});
  if(String(id).toLowerCase()!==MAINNET_HEX) {
    try { await wallet.request({method:"wallet_switchEthereumChain",params:[{chainId:MAINNET_HEX}]}); }
    catch(e) {
      if(e.code!==4902) throw e;
      await wallet.request({method:"wallet_addEthereumChain",params:[{chainId:MAINNET_HEX,chainName:"BNB Smart Chain Mainnet",nativeCurrency:{name:"BNB",symbol:"BNB",decimals:18},rpcUrls:[RPC],blockExplorerUrls:["https://bscscan.com"]}]});
    }
  }
  id=await wallet.request({method:"eth_chainId"});
  if(String(id).toLowerCase()!==MAINNET_HEX || (await provider.getNetwork()).chainId!==MAINNET_ID) throw new Error("钱包网络不是 BNB 主网 Chain ID 56，已阻止部署");
}
async function readMainnetBalance(address) {
  const rpc=new ethers.JsonRpcProvider(RPC);
  if((await rpc.getNetwork()).chainId!==MAINNET_ID) throw new Error("余额 RPC 网络校验失败");
  return rpc.getBalance(address);
}
async function loadArtifact() {
  if(artifact) return artifact;
  const r=await fetch("./LaunchToken.json?v=direct-token-v1",{cache:"no-store"});
  if(!r.ok) throw new Error("LaunchToken 编译产物尚未发布，请稍后刷新");
  const a=await r.json();
  if(!Array.isArray(a.abi)||typeof a.bytecode?.object!=="string"||!a.bytecode.object.startsWith("0x")) throw new Error("LaunchToken 编译产物无效");
  artifact=a; return a;
}
function validate() {
  const name=$("token-name").value.trim(), symbol=$("token-symbol").value.trim(), raw=$("token-supply").value.trim(), decimals=Number($("token-decimals").value);
  if(!name||name.length>64||!symbol||symbol.length>16) throw new Error("请检查代币名称和符号长度");
  if(!/^[1-9][0-9]*$/.test(raw)) throw new Error("发行总量必须为正整数");
  if(!Number.isInteger(decimals)||decimals<0||decimals>18) throw new Error("小数位数必须为 0–18");
  const supply=BigInt(raw);
  if(supply*10n**BigInt(decimals)>UINT256_MAX) throw new Error("发行总量超过 uint256 上限");
  return {name,symbol,supply,decimals};
}
async function connectWallet() {
  wallet=getWallet(); await wallet.request({method:"eth_requestAccounts"});
  provider=new ethers.BrowserProvider(wallet); await ensureMainnet();
  signer=await provider.getSigner(); account=ethers.getAddress(await signer.getAddress());
  if(account.toLowerCase()!==EXPECTED.toLowerCase()) { signer=undefined; throw new Error("当前钱包 "+account+" 不是已确认的部署钱包 "+EXPECTED+"，请切换 OKX 账户"); }
  window.DEX_LAUNCHPAD_WALLET={provider,signer,account};
  $("wallet-status").textContent="已连接："+shortAddress(account);
  $("connect-button").textContent="钱包已连接";
  $("create-button").disabled=false; $("create-button").textContent="直接部署代币";
  status("已连接 BNB 主网。无需 Factory，可以直接部署代币。","success");
}
async function deploy(event) {
  event.preventDefault(); $("create-button").disabled=true; $("result").hidden=true;
  try {
    if(!signer) await connectWallet();
    await ensureMainnet();
    const v=validate(), a=await loadArtifact();
    const factory=new ethers.ContractFactory(a.abi,a.bytecode.object,signer);
    const request=await factory.getDeployTransaction(v.name,v.symbol,v.supply,v.decimals,account);
    const estimate=await provider.estimateGas({...request,from:account});
    const gasLimit=estimate*125n/100n, fee=await provider.getFeeData(), price=fee.gasPrice??fee.maxFeePerGas;
    if(price==null) throw new Error("无法读取主网 Gas 价格");
    const required=gasLimit*price;
    const [walletBalance,mainBalance]=await Promise.all([provider.getBalance(account),readMainnetBalance(account)]);
    $("wallet-status").textContent="已连接："+shortAddress(account)+" · BSC 主网 "+ethers.formatEther(mainBalance)+" BNB";
    if(walletBalance!==mainBalance) status("钱包 RPC 与主网独立 RPC 余额不一致，按主网独立 RPC 核验值计算。","pending");
    if(mainBalance<required) throw new Error("BNB 主网余额不足：预估 Gas "+ethers.formatEther(required)+" BNB，当前 "+ethers.formatEther(mainBalance)+" BNB");
    status("部署交易已准备，请在 OKX 弹窗核对网络、合约创建和 Gas 后确认。","pending");
    const tx=await signer.sendTransaction({...request,gasLimit});
    status("交易已提交，等待 BNB 主网确认…","pending");
    const receipt=await tx.wait();
    if(!receipt||receipt.status!==1||!receipt.contractAddress) throw new Error("部署交易失败或回执缺少合约地址");
    const address=ethers.getAddress(receipt.contractAddress), code=await provider.getCode(address);
    if(!code||code==="0x") throw new Error("链上没有读取到新合约代码");
    const token=new ethers.Contract(address,a.abi,provider);
    const [name,symbol,decimals,total]=await Promise.all([token.name(),token.symbol(),token.decimals(),token.totalSupply()]);
    const expected=v.supply*10n**BigInt(v.decimals);
    if(name!==v.name||symbol!==v.symbol||BigInt(decimals)!==BigInt(v.decimals)||total!==expected) throw new Error("合约已部署，但链上参数核验不一致");
    const result=$("result"); result.replaceChildren();
    const h=document.createElement("strong"); h.textContent="代币部署成功，链上参数核验通过";
    const p=document.createElement("p"); p.textContent="合约地址："+address;
    const t=document.createElement("p"); t.textContent="交易哈希："+tx.hash;
    result.append(h,p,t); addLink(result,"查看合约 ↗","https://bscscan.com/address/"+address); result.append(document.createTextNode(" · ")); addLink(result,"查看交易 ↗","https://bscscan.com/tx/"+tx.hash);
    result.hidden=false; status("部署成功！"+ethers.formatUnits(total,decimals)+" 枚代币已铸造至 "+account,"success");
  } catch(e) { status(e?.shortMessage||e?.message||"部署失败","error"); }
  finally { $("create-button").disabled=!signer; }
}
$("connect-button").addEventListener("click",async()=>{try{await connectWallet();}catch(e){status(e?.shortMessage||e?.message||"连接失败","error");}});
$("create-form").addEventListener("submit",deploy);
try { wallet=getWallet(); wallet.on?.("accountsChanged",()=>location.reload()); wallet.on?.("chainChanged",()=>location.reload()); } catch {}
$("creation-fee").textContent="0 BNB（直接部署，无 Factory 服务费）";
$("create-button").disabled=true; $("create-button").textContent="连接钱包后直接部署";
status("本页面直接部署 LaunchToken，无需部署 TokenFactory。请连接 OKX 钱包。");
