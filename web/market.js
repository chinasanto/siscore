const marketHistory=new Map(),minuteSeries=new Map(),marketRequests=new Map(),marketRules=new Map();
let marketVersion='',marketPrevious='',marketRisk=false,marketDB;
const marketWarm=new Map();
function cacheDB(){
 if(!marketDB)marketDB=new Promise(resolve=>{
  const timeout=setTimeout(()=>resolve(null),1200);
  const req=indexedDB.open('cta-public-market',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');
  req.onerror=req.onblocked=()=>resolve(null);
  req.onsuccess=()=>{clearTimeout(timeout);req.result.onversionchange=()=>req.result.close();resolve(req.result)};
 }).catch(()=>null);
 return marketDB;
}
async function publicCache(key,value){
 try{
  const db=await cacheDB();if(!db)return;
  return await new Promise(resolve=>{
   const store=db.transaction('snapshots',value?'readwrite':'readonly').objectStore('snapshots');
   const req=value?store.put(value,key):store.get(key);
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve();
  });
 }catch{/* Private browsing and quota limits must not prevent analysis. */}
}
function mergeMarket(old,change){
 if(!change)return old;
 const [op,a,b]=change;
 if(op==='set')return a;
 if(op==='list'){
  old.length=a;
  for(const [start,rows] of b)for(let i=0;i<rows.length;i++)old[start+i]=rows[i];
 }else if(op==='map'){
  for(const k of a)delete old[k];
  for(const [k,d] of Object.entries(b))old[k]=mergeMarket(old[k],d);
 }else throw Error('无效增量');
 return old;
}
async function fetchMarket(name,p,low){
 const version=marketVersion||account.generation,key=name+(p?'-'+p:'');
 const immutable=version&&['home','risk','rules','history','minutes','expanded'].includes(name);
 const options={priority:low?'low':'auto'};
 async function get(url,cache){
  const r=await fetch(url,{...options,cache});
  if(!r.ok)throw Error([404,409].includes(r.status)?'行情版本已更新，请刷新页面。':'行情读取失败，请稍后重试。');
  return r.json();
 }
 if(!immutable){
  const params=new URLSearchParams({p});
  if(marketVersion&&name!=='home')params.set('v',marketVersion);
  return get('/api/market/'+name+'?'+params,'no-store');
 }
 const base='/market-v/'+version+'/',cached=await publicCache(key);
 if(cached?.version===version)return cached.data;
 let data;
 if(cached&&marketPrevious&&cached.version===marketPrevious&&['history','minutes'].includes(name)){
  try{
   const d=await get(base+'delta-'+key+'.json','default');
   if(d.from===cached.version)data=mergeMarket(cached.data,d.change);
  }catch{/* An evicted delta is recoverable from the complete snapshot. */}
 }
 if(!data)data=await get(base+key+'.json','default');
 publicCache(key,{version,data});
 return data;
}
function marketRead(name,p='',low=false){
 const key=name+'/'+p;
 if(marketWarm.has(key))return Promise.resolve(marketWarm.get(key));
 if(!marketRequests.has(key))marketRequests.set(key,fetchMarket(name,p,low).then(x=>{
  if(low)marketWarm.set(key,x);
  return x;
 }).finally(()=>marketRequests.delete(key)));
 return marketRequests.get(key);
}
function rememberProduct(p){
 if(!account.uid||!dataset[p])return;
 const recent=readLocal('cta-recent-products',[]);
 if(recent[0]!==p)writeLocal('cta-recent-products',[p,...recent.filter(x=>x!==p)].slice(0,4));
}
function warmMenus(){
 if(!account.generation||warmMenus.started)return;
 warmMenus.started=true;
 const net=navigator.connection;
 if(net?.saveData||/2g/.test(net?.effectiveType||''))return;
 const recent=account.uid?readLocal('cta-recent-products',[]):[];
 const ids=[...new Set([focusProduct,...recent,...favorites])].filter(p=>Object.hasOwn(dataset,p)).slice(0,3);
 const tasks=[['rules',ids[0]],['history',ids[0]],['risk'],...ids.slice(1).map(p=>['history',p])];
 const idle=window.requestIdleCallback||((f)=>setTimeout(f,80));
 function next(){
  if(!tasks.length)return;
  if(document.hidden||location.hash){setTimeout(next,2500);return}
  idle(async()=>{
   const [name,p]=tasks.shift();
   if(!(name==='history'&&marketHistory.has(p)||name==='rules'&&marketRules.has(p)||name==='risk'&&marketRisk)){
    try{await marketRead(name,p,true)}catch{}
   }
   setTimeout(next,120);
  });
 }
 setTimeout(next,250);
}
function defaultStudy(){
 if(typeof DaySession!=="undefined"&&DaySession.day)return false;
 return (typeof MQ==='undefined'||!MQ.enabled())&&account.generation&&period===252&&!independent(config)&&config.cutoff===70&&!config.tech&&!config.analytics&&!config.extra?.length&&
  !Object.keys(saved).length&&!Object.keys(macroBook).length&&JSON.stringify(config.weights)===JSON.stringify(maxima)&&
  (!config.curves||JSON.stringify(config.curves)===JSON.stringify(identityCurves));
}
async function prepareRules(ids){
 if(!defaultStudy())return ensureProducts(ids);
 const queue=ids.filter(p=>marketRules.get(p)?.basis!=='main-3-5-10-v1'&&!marketHistory.has(p));
 await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
  while(queue.length){
   const p=queue.shift();
   try{const data=await marketRead('rules',p);if(data.basis==='main-3-5-10-v1')marketRules.set(p,data);else await ensureProducts([p])}
   catch{await ensureProducts([p])}
  }
 }));
}
function showPending(el,title){
 el.innerHTML='<section class="marketPending" role="status"><strong>'+escapeHtml(title)+'</strong><div></div><div></div><div></div></section>';
}
function installProduct(p,x){
 dataset[p]=x.research;lab.data[p]={rows:x.rows,chain:x.chain};
 x.research.forEach(([day,c],i)=>barsIndex.set(c+'/'+day,[x.bars[c],x.indices[i]]));
 axCache=new WeakMap();
}
async function marketHome(){
 if(!marketVersion){
  const initial=marketHome.initial;delete marketHome.initial;
  const h=(await initial)??await marketRead('home');
  dataset={};lab.data={};barsIndex=new Map();
  for(const [p,x] of Object.entries(h.data))installProduct(p,x);
  for(const [p,bundle] of Object.entries(h.starter||{}))marketRules.set(p,bundle);
  marketHome.sessions=h.sessions||[...new Set(Object.values(h.data).flatMap(x=>x.rows.map(b=>b[0])))].sort();
  marketPrevious=h.previous||'';marketVersion=h.version;marketHome.main=h.universe;
 }
 const a=config.analytics||{};
 if(a.consensus||a.adapt||a.rules||a.mode&&a.mode!=='fixed')await ensureProducts(Object.keys(dataset));
 return expanded?marketRead('expanded'):marketHome.main;
}
async function ensureProducts(ids,minutes=false,archivedSignals=false){
 if(!account.market){
  if(typeof DaySession!=="undefined"&&DaySession.day)await Promise.all([...new Set(ids)].map(DaySession.ensure));
  if(!archivedSignals&&typeof MQ!=='undefined'&&MQ.enabled())await Promise.all([...new Set(ids)].filter(MQ.active).map(MQ.ensure));
  return;
 }
 const queue=[...new Set(ids)].filter(p=>Object.hasOwn(dataset,p));
 await Promise.all(Array.from({length:Math.min(queue.length,4)},async()=>{
  while(queue.length){
   const p=queue.shift();
   await Promise.all([
    typeof DaySession!=="undefined"&&DaySession.ensure(p),
    !archivedSignals&&typeof MQ!=='undefined'&&MQ.enabled()&&MQ.active(p)&&MQ.ensure(p),
    !marketHistory.has(p)&&marketRead('history',p).then(x=>{
     if(!marketHistory.has(p)){installProduct(p,x);marketHistory.set(p,x.baseline)}
     marketWarm.delete('history/'+p);
    }),
    !archivedSignals&&(minutes||config.analytics?.consensus)&&!minuteSeries.has(p)&&marketRead('minutes',p).then(x=>{minuteSeries.set(p,x);axCache=new WeakMap()})
   ]);
  }
 }));
}
async function ensureRisk(){
 if(marketRisk)return;
 const risk=await marketRead('risk');
 for(const [p,x] of Object.entries(risk))if(!marketHistory.has(p))lab.data[p]=x;
 marketRisk=true;
}
function marketError(e){
 const el=$('saveError');el.hidden=false;el.textContent=e.message+' 点击重新加载';el.onclick=()=>location.reload();
}
async function marketPage(){
 if(!account.admin){location.replace('#account');return}
 const s=await marketRead('status');
 if(location.hash!=='#data')return;
 const q=s.quality;
 researchRoot.innerHTML='<section><div class="actions"><a href="#account">‹ 个人中心</a><button id="marketRefresh">刷新</button></div><h2>数据管理</h2><p>行情数据（日线） · '+s.first+' 至 '+s.day+' · '+s.total.toLocaleString()+' 条</p><p>'+s.contracts+' 个历史合约 · '+s.active+' 个当日合约 · '+s.main+' 个主力品种</p><p>收盘更新 · 工作日 18:30（北京时间） · CTP '+escapeHtml(s.feed)+'</p><p>缺失交易日 '+q.missingDays+' · 缺失主力行情 '+q.missingMain+' · 重复 '+q.duplicate+' · 价格或数量异常 '+q.invalid+(q.idle!=null?'（其中零成交 '+q.idle+'）':'')+(q.outsideSessions!=null?' · 已排除合约存续期或交易日历外记录 '+q.outsideSessions:'')+(q.gapWindows41!=null?' · 近 41 根日线不连续的主力历史窗口 '+q.gapWindows41+' 个，另有预热窗口 '+q.gapWarmup+' 个（按可用日线计算，未插补）':'')+'</p><small>异常检查覆盖全部历史合约，保留原始报价。主力缺口按品种首次出现后的交易日统计。</small><h3>主力换月</h3><p>'+(s.rolls.map(([p,a,b])=>a+' → '+b).join('、')||'当日无切换')+'</p><h3>分钟数据</h3>'+s.minutes.map(([m,a,b,n,k])=>'<p>'+m+' 分钟 · '+a+' 至 '+b+' · '+k+' 个品种 · '+n.toLocaleString()+' 条</p>').join('')+'<details><summary>更新记录与管理员补录</summary><div id="jobLog"></div><form id="repairForm"><label>管理员补录密钥<input type="password" autocomplete="off" required></label><button>补录最近 10 个交易日</button><p role="status"></p></form></details></section><section><h2>主力评分与历史覆盖</h2><p>服务器默认参数 · 原表宏观中性 · 参考模型未填宏观</p><label>查看默认原表回测<select id="serverProduct">'+selectOptions(s.items.map(([p,c])=>[p,(defaults[p]||p)+' · '+c]),'AU')+'</select></label><div id="serverChart"></div><div style="overflow:auto"><table><thead><tr><th>合约</th><th>起始</th><th>日数</th><th>原表</th><th>参考</th><th>缺口</th></tr></thead><tbody>'+s.items.map(([p,c,d,n,a,b,g])=>'<tr><td><a href="#lab/'+p+'">'+c+'</a></td><td>'+d+'</td><td>'+n+'</td><td>'+number(a)+'</td><td>'+number(b)+'</td><td>'+g+'</td></tr>').join('')+'</tbody></table></div></section>';
 if(account.mirror){
  $('repairForm').hidden=true;
  $('marketRefresh').textContent='重新同步';
  $('marketRefresh').onclick=()=>location.reload();
 }else $('marketRefresh').onclick=()=>marketPage().catch(marketError);
 $('jobLog').innerText=s.jobs.join('\n')||'暂无记录';
 $('repairForm').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget,key=f.querySelector('input').value;f.reset();
  const r=await fetch('/api/market/repair',{method:'POST',headers:{'Content-Type':'application/json','X-Repair-Key':key},body:'{}'}).catch(()=>null);
  f.querySelector('p').textContent=r?.ok?'已提交，稍后刷新查看结果。':r?.status===403?'密钥无效。':'未提交，请检查更新记录。';
 };
 const select=$('serverProduct');
 async function draw(){
  const p=select.value;await ensureProducts([p]);
  if(!select.isConnected||select.value!==p)return;
  const r=marketHistory.get(p);$('serverChart').replaceChildren();
  returnChart($('serverChart'),{原表:[{label:p,days:dataset[p].slice(0,r.equity.length).map(row=>row[0]),truncated:r.equity.length<dataset[p].length,equity:r.equity,open:!!r.unfilled}]});
 }
 select.onchange=()=>draw().catch(marketError);await draw();
}
