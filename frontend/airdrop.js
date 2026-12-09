import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
const $=id=>document.getElementById(id);
const cfg=window.DEX_AIRDROP_CONFIG;
const ERC20_ABI=["function name() view returns(string)","function symbol() view returns(string)","function decimals() view returns(uint8)","function balanceOf(address) view returns(uint256)","function allowance(address,address) view returns(uint256)","function approve(address,uint256) returns(bool)"];
const DISTRIBUTOR_ABI=["function MAX_RECIPIENTS() view returns(uint256)","function airdrop(address,address[],uint256[])"];
let wallet,provider,signer,account,token,tokenInfo,rows=[],total=0n,valid=false;
function status(s,k=""){ $("status").textContent=s; $("status").dataset.kind=k; }
function short(a){return a.slice(0,6)+"…"+a.slice(-4);}
function getWallet(){const p=window.okxwallet||window.ethereum;if(!p?.request)throw Error("未检测到钱包，请从 OKX Web3 钱包 DApp 浏览器打开");return p;}
async function ensureChain(){let c=await wallet.request({method:"eth_chainId"});if(String(c).toLowerCase()!==cfg.chainHex){await wallet.request({method:"wallet_switchEthereumChain",params:[{chainId:cfg.chainHex}]});}if((await provider.getNetwork()).chainId!==BigInt(cfg.chainId))throw Error("请切换到 BNB Smart Chain 主网");}
async function connect(){wallet=getWallet();await wallet.request({method:"eth_requestAccounts"});provider=new ethers.BrowserProvider(wallet);await ensureChain();signer=await provider.getSigner();account=ethers.getAddress(await signer.getAddress());$("wallet-status").textContent="已连接 "+short(account)+" · BSC 主网";$("connect-button").textContent="钱包已连接";updateReady();}
function parseCsv(text){
 const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(!lines.length)throw Error("CSV 内容为空");
 const parseLine=line=>{const out=[];let v="",quoted=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){v+='"';i++;}else quoted=!quoted;}else if(c===","&&!quoted){out.push(v.trim());v="";}else v+=c;}if(quoted)throw Error("CSV 存在未闭合的引号");out.push(v.trim());return out;};
 let data=lines.map(parseLine);if(data[0].length>=2&&/^(address|wallet|recipient)$/i.test(data[0][0])&&/^(amount|数量)$/i.test(data[0][1]))data=data.slice(1);
 return data.map((r,i)=>{if(r.length!==2)throw Error("第 "+(i+1)+" 行必须只有地址和金额两列");return {address:r[0],amount:r[1],line:i+1};});
}
async function readToken(){
 const raw=$("token-address").value.trim();if(!ethers.isAddress(raw))throw Error("请输入有效的代币合约地址");
 const address=ethers.getAddress(raw);const code=await provider.getCode(address);if(code==="0x")throw Error("该地址没有合约代码");
 const c=new ethers.Contract(address,ERC20_ABI,provider);const [name,symbol,decimals,balance]=await Promise.all([c.name(),c.symbol(),c.decimals(),c.balanceOf(account)]);
 tokenInfo={address,name,symbol,decimals:Number(decimals),balance};token=c;
 $("token-info").textContent=name+" ("+symbol+") · "+tokenInfo.decimals+" 位小数 · 钱包余额 "+ethers.formatUnits(balance,tokenInfo.decimals)+" "+symbol;
 return tokenInfo;
}
function updateReady(){const configured=ethers.isAddress(cfg.distributorAddress)&&cfg.distributorAddress!=="0x0000000000000000000000000000000000000000";$("airdrop-button").disabled=!(valid&&signer&&configured);if(!configured)$("airdrop-button").textContent="空投合约部署后开放";else $("airdrop-button").textContent=signer?"确认并执行批量空投":"连接钱包并执行空投";}
function render(){
 const body=$("preview-body");body.replaceChildren();rows.forEach((r,i)=>{const tr=document.createElement("tr");[String(i+1),r.address,r.amount,"通过"].forEach((v,j)=>{const td=document.createElement("td");td.textContent=v;if(j===3)td.className="ok";tr.append(td);});body.append(tr);});
 $("summary").hidden=false;$("summary").textContent="有效地址 "+rows.length+" 个 · 空投总额 "+ethers.formatUnits(total,tokenInfo.decimals)+" "+tokenInfo.symbol+" · 钱包余额 "+ethers.formatUnits(tokenInfo.balance,tokenInfo.decimals)+" "+tokenInfo.symbol;
 $("cost").querySelector("strong").textContent="待估算网络 Gas";$("cost").querySelector("small").textContent="平台服务费：0 BNB。授权与空投交易的实际 Gas 以钱包确认页为准。";
}
async function validate(){
 valid=false;updateReady();if(!signer)await connect();const info=await readToken();const parsed=parseCsv($("csv-data").value);
 if(parsed.length>cfg.maxRecipients)throw Error("每批最多 "+cfg.maxRecipients+" 个接收地址");
 const seen=new Set();let sum=0n;rows=parsed.map((r,i)=>{if(!ethers.isAddress(r.address))throw Error("第 "+(i+1)+" 行地址无效："+r.address);const address=ethers.getAddress(r.address),key=address.toLowerCase();if(seen.has(key))throw Error("发现重复地址："+address);seen.add(key);if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(r.amount))throw Error("第 "+(i+1)+" 行金额格式无效");let amount;try{amount=ethers.parseUnits(r.amount,info.decimals);}catch{throw Error("第 "+(i+1)+" 行金额超过代币小数精度");}if(amount<=0n)throw Error("第 "+(i+1)+" 行金额必须大于 0");sum+=amount;return {address,amount:r.amount,units:amount};});
 if(sum>info.balance)throw Error("钱包代币余额不足：需要 "+ethers.formatUnits(sum,info.decimals)+"，当前 "+ethers.formatUnits(info.balance,info.decimals));
 total=sum;render();valid=true;updateReady();status("名单校验通过。请逐行核对地址与数量，再执行空投。","success");
}
async function execute(){
 $("airdrop-button").disabled=true;
 try{
  if(!signer)await connect();await ensureChain();if(!valid)await validate();
  const distributor=new ethers.Contract(cfg.distributorAddress,DISTRIBUTOR_ABI,signer);
  const [code,max]=await Promise.all([provider.getCode(cfg.distributorAddress),distributor.MAX_RECIPIENTS()]);
  if(code==="0x")throw Error("配置的空投合约地址没有链上代码，已阻止交易");
  if(BigInt(rows.length)>max)throw Error("地址数量超过合约上限");
  const connectedToken=new ethers.Contract(tokenInfo.address,ERC20_ABI,signer);
  let allowance=await connectedToken.allowance(account,cfg.distributorAddress);
  if(allowance<total){
    status("请在钱包中确认精确额度授权（仅本批次总额）。","pending");
    const approve=await connectedToken.approve(cfg.distributorAddress,total);status("授权交易已提交，等待确认…","pending");await approve.wait();
  }
  const recipients=rows.map(r=>r.address),amounts=rows.map(r=>r.units);
  const estimate=await distributor.airdrop.estimateGas(tokenInfo.address,recipients,amounts);
  const fee=await provider.getFeeData(),price=fee.gasPrice??fee.maxFeePerGas;if(price==null)throw Error("无法读取 Gas 价格");
  const gasCost=estimate*price;$("cost").querySelector("strong").textContent="约 "+ethers.formatEther(gasCost)+" BNB（空投交易预估）";
  status("名单 "+rows.length+" 个，总额 "+ethers.formatUnits(total,tokenInfo.decimals)+" "+tokenInfo.symbol+"。请在钱包中确认空投交易及 Gas。","pending");
  const tx=await distributor.airdrop(tokenInfo.address,recipients,amounts,{gasLimit:estimate*120n/100n});
  status("空投交易已提交，等待链上确认…","pending");const receipt=await tx.wait();if(receipt.status!==1)throw Error("空投交易执行失败");
  const result=$("result");result.replaceChildren();const p=document.createElement("p");p.textContent="批量空投成功："+rows.length+" 个地址，共 "+ethers.formatUnits(total,tokenInfo.decimals)+" "+tokenInfo.symbol;result.append(p);const a=document.createElement("a");a.href=cfg.explorerUrl+"/tx/"+tx.hash;a.target="_blank";a.rel="noopener noreferrer";a.textContent="查看链上交易 ↗";result.append(a);result.hidden=false;status("空投完成。","success");valid=false;updateReady();
 }catch(e){status(e?.shortMessage||e?.message||"空投失败","error");updateReady();}
}
$("connect-button").addEventListener("click",()=>connect().then(()=>status("钱包已连接。","success")).catch(e=>status(e.message,"error")));
$("validate-button").addEventListener("click",()=>validate().catch(e=>status(e.message,"error")));
$("airdrop-button").addEventListener("click",execute);
$("clear-button").addEventListener("click",()=>{$("csv-data").value="";rows=[];total=0n;valid=false;$("preview-body").innerHTML='<tr><td colspan="4">导入 CSV 后点击“校验并预览”。</td></tr>';$("summary").hidden=true;updateReady();status("名单已清空。");});
$("csv-file").addEventListener("change",async e=>{const f=e.target.files?.[0];if(f)$("csv-data").value=await f.text();valid=false;updateReady();});\n$("csv-data").addEventListener("input",()=>{valid=false;updateReady();status("名单已修改，请重新校验。","pending");});\nwindow.addEventListener("load",()=>{const p=window.okxwallet||window.ethereum;if(!p?.on)return;p.on("accountsChanged",()=>{signer=undefined;account=undefined;valid=false;$("wallet-status").textContent="钱包账户已变化，请重新连接并校验";updateReady();});p.on("chainChanged",()=>{signer=undefined;valid=false;$("wallet-status").textContent="网络已变化，请重新连接并校验";updateReady();});});
$("token-address").addEventListener("input",()=>{valid=false;updateReady();});
$("download-template").href="data:text/csv;charset=utf-8,%EF%BB%BFaddress%2Camount%0A0x1111111111111111111111111111111111111111%2C100%0A";
updateReady();
