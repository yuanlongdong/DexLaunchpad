import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
const $=id=>document.getElementById(id);
const PERMIT2="0x000000000022D473030F116dDEE9F6B43aC78BA3";
const RPC="https://bsc-testnet-dataseed.bnbchain.org", EXPLORER="https://testnet.bscscan.com";
const FLAGS=0x44, MASK=0x3fff, MAX_SALT=1000000;
let provider,signer,account,output="";
function status(s,kind=""){ $("status").textContent=s; $("status").dataset.kind=kind; }
async function connect(){
 if(!window.ethereum) throw Error("未检测到 MetaMask，请在钱包内置浏览器打开");
 await window.ethereum.request({method:"eth_requestAccounts"});
 provider=new ethers.BrowserProvider(window.ethereum); signer=await provider.getSigner(); account=await signer.getAddress();
 $("wallet").textContent=account; $("owner").value ||= account; status("钱包已连接："+account,"success");
}
async function ensureChain(){
 let chain=await window.ethereum.request({method:"eth_chainId"});
 if(chain!=="0x61"){
  try{await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:"0x61"}]});}
  catch(e){if(e.code!==4902)throw e;await window.ethereum.request({method:"wallet_addEthereumChain",params:[{chainId:"0x61",chainName:"BNB Smart Chain Testnet",nativeCurrency:{name:"tBNB",symbol:"tBNB",decimals:18},rpcUrls:[RPC],blockExplorerUrls:[EXPLORER]}]});}
 }
 provider=new ethers.BrowserProvider(window.ethereum);signer=await provider.getSigner();
 if((await provider.getNetwork()).chainId!==97n)throw Error("网络不是 BSC 测试网 Chain ID 97");
}
async function artifact(name){
 const r=await fetch("./V4TestnetArtifacts.json",{cache:"no-store"});if(!r.ok)throw Error("V4 部署构建产物不存在，请等待 CI 构建完成");
 const all=await r.json(),a=all[name];if(!a?.abi||!a?.bytecode)throw Error("缺少部署产物："+name);return a;
}
async function deploy(name,args,label){
 status(label+"：请在 MetaMask 确认部署交易…");
 const a=await artifact(name),c=await new ethers.ContractFactory(a.abi,a.bytecode,signer).deploy(...args);
 await c.waitForDeployment();const address=await c.getAddress(),tx=c.deploymentTransaction();
 addStep(label+" 成功："+address,tx.hash);return c;
}
function addStep(msg,hash){const li=document.createElement("li");li.textContent=msg+" · "+hash;$("steps").append(li);}
async function run(){
 $("deploy").disabled=true;$("result").hidden=true;
 try{
  if(!signer)await connect();await ensureChain();
  const owner=ethers.getAddress($("owner").value.trim()),treasury=ethers.getAddress($("treasury").value.trim());
  if(owner===ethers.ZeroAddress||treasury===ethers.ZeroAddress||owner===treasury)throw Error("Owner、Treasury 必须是不同的非零地址");
  const balance=await provider.getBalance(account);if(balance===0n)throw Error("当前钱包没有测试网 BNB，无法支付部署 Gas");
  status("检查 BSC 测试网 Permit2…");if((await provider.getCode(PERMIT2))==="0x")throw Error("当前 BSC 测试网上 Permit2 没有合约代码，停止部署");
  addStep("Permit2 已验证："+PERMIT2,"");
  const pm=await deploy("PoolManager",[owner],"PoolManager");
  const pmAddr=await pm.getAddress();
  const sv=await deploy("StateView",[pmAddr],"StateView");
  const desc=await deploy("PositionDescriptor",[pmAddr,ethers.ZeroAddress,ethers.encodeBytes32String("BNB")],"PositionDescriptor");
  const posm=await deploy("PositionManager",[pmAddr,PERMIT2,50000,await desc.getAddress(),ethers.ZeroAddress],"PositionManager");
  const helper=await deploy("Create2Deployer",[],"Create2Deployer");
  const hookA=await artifact("DexLaunchpadHook");
  const coder=ethers.AbiCoder.defaultAbiCoder();
  const init=hookA.bytecode+coder.encode(["address","address"],[pmAddr,treasury]).slice(2);
  const initHash=ethers.keccak256(init),helperAddr=await helper.getAddress();
  status("正在搜索满足 Hook 权限位 0x44 的 CREATE2 salt…");
  let salt,predicted;
  for(let i=0;i<MAX_SALT;i++){
   const candidate=ethers.toBeHex(i,32),addr=ethers.getCreate2Address(helperAddr,candidate,initHash);
   if((BigInt(addr)&BigInt(MASK))===BigInt(FLAGS)){salt=candidate;predicted=addr;break;}
  }
  if(!salt)throw Error("未能找到 Hook CREATE2 salt，请重试");
  const helperAbi=["function deploy(bytes32 salt, bytes initCode) external returns(address)"];
  const deployer=new ethers.Contract(helperAddr,helperAbi,signer);
  status("Hook 地址已计算："+predicted+"。请在 MetaMask 确认 Hook 部署交易…");
  const tx=await deployer.deploy(salt,init);addStep("Hook 部署交易已发送",tx.hash);await tx.wait();
  if((await provider.getCode(predicted))==="0x")throw Error("Hook 部署后未检测到合约代码");
  const hook=new ethers.Contract(predicted,["function poolManager() view returns(address)","function treasury() view returns(address)"],provider);
  const posmPool=new ethers.Contract(await posm.getAddress(),["function poolManager() view returns(address)"],provider);
  if((await hook.poolManager()).toLowerCase()!==pmAddr.toLowerCase())throw Error("Hook.poolManager 核验失败");
  if((await hook.treasury()).toLowerCase()!==treasury.toLowerCase())throw Error("Hook.treasury 核验失败");
  if((await posmPool.poolManager()).toLowerCase()!==pmAddr.toLowerCase())throw Error("PositionManager.poolManager 核验失败");
  if((BigInt(predicted)&BigInt(MASK))!==BigInt(FLAGS))throw Error("Hook 地址权限位不是 0x44");
  const addresses={poolManager:pmAddr,stateView:await sv.getAddress(),positionDescriptor:await desc.getAddress(),positionManager:await posm.getAddress(),permit2:PERMIT2,create2Deployer:helperAddr,hookAddress:predicted,owner,treasury,hookSalt:salt};
  output=JSON.stringify({chainId:97,enabled:false,...addresses},null,2);
  $("config").textContent=output;$("addresses").replaceChildren();
  for(const [k,v] of Object.entries(addresses)){const p=document.createElement("p");p.textContent=k+": "+v;$("addresses").append(p);}
  const p=document.createElement("p");p.textContent="Hook 地址："+predicted+" · "+EXPLORER+"/address/"+predicted;$("addresses").append(p);
  $("result").hidden=false;status("V4 测试环境部署并通过基础链上核验。注意：尚未验证建池、Swap、手续费结算及 LP 提取。","success");
 }catch(e){status(e.shortMessage||e.message||String(e),"error");}
 finally{$("deploy").disabled=false;}
}
$("connect").addEventListener("click",()=>connect().catch(e=>status(e.message,"error")));
$("deploy").addEventListener("click",run);
$("copy").addEventListener("click",async()=>{await navigator.clipboard.writeText(output);$("copy").textContent="已复制";});
if(window.ethereum){window.ethereum.on?.("accountsChanged",()=>location.reload());window.ethereum.on?.("chainChanged",()=>location.reload());}
