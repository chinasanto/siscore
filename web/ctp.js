let liveQuotes={},simWallet=null,simPoll=0;
function liveFor(q){
 const t=liveQuotes[q.code],age=Date.now()/1000-t?.[2];
 return t&&t[0]>0&&age>=0&&age<=15&&/^\d{8}$/.test(t[3])?t:null
}
function orderDate(q){return liveFor(q)?.[3].replace(/(....)(..)(..)/,'$1-$2-$3')||q.day}
function planCheck(p){
 const q=universe.find(x=>x.code===p.code&&x.dominant),f=p.fields;
 if(!q||q.day!==f.xDay||p.market!==account.generation||orderDate(q)!==f.xOrderDay||Date.now()-Date.parse(p.saved)>86400000)return '计划过期或合约变更';
 if(!liveFor(q))return '缺少有效实时报价';
 const v=evaluate(assessment(q));
 if(!v.complete||signal(v.score,config.cutoff)!==(+f.xSide===1?'Buy':'Sell')||p.version!==scoreVersion(config)||Math.abs(v.score-p.result.directionScore)>.001)return '最新评分与计划不符';
 const b=riskBudget(q.day);
 if(!b||b.estimated||b.stale||b.paused||b.available<=0)return '无可用风险预算';
 const limit=budgetLimit(q,Math.abs(+f.xPrice- +f.xStop)*q.multiplier,b,+f.xPrice);
 if(!limit||limit.lots<p.result.lots)return '可交易手数已不足';
 return ''
}
function mergeSim(data){
 simWallet={...data.fund,heldRisk:data.heldRisk,accountRef:data.accountRef,positions:data.positions,at:Date.now(),day:data.day};
 reconcileTickets('orders',data.orders);reconcileTickets('trades',data.trades);
 const old=readLocal('desk-fills',[]),known=new Set(old.map(x=>x.simId));
 const rows=data.closed.map(x=>({...x,simId:x.accountRef?x.accountRef+'/'+x.simId:x.simId})).filter(x=>!known.has(x.simId));
 if(rows.length)writeLocal('desk-fills',[...old,...rows].sort((a,b)=>a.date.localeCompare(b.date)))
}
async function pollSim(api,host,epoch){
 if(epoch!==simPoll||!host.isConnected)return;
 if(!document.hidden)try{
  const data=await api({op:'snapshot'});
  if(epoch!==simPoll||!host.isConnected)return;
  mergeSim(data);
  const f=data.fund;
  host.replaceChildren();
  const line=text=>{const p=document.createElement('p');p.textContent=text;host.append(p)};
  line('交易日 '+data.day+' · 权益 ¥'+money(f.Balance)+' · 可用 ¥'+money(f.Available)+' · 保证金 ¥'+money(f.CurrMargin)+' · '+new Date().toLocaleTimeString());
  for(const x of data.positions.filter(x=>x.Position))line(x.InstrumentID+' · '+(x.PosiDirection==='2'?'多':'空')+' '+x.Position+' 手 · 浮盈亏 ¥'+money(x.PositionProfit));
  line('今日委托 '+data.orders.length+' · 成交 '+data.trades.length+' · 已匹配平仓 '+data.closed.length);
  for(const x of data.orders.slice(-4))line(x.InstrumentID+' · '+x.StatusMsg+' · 成交 '+x.VolumeTraded+'/'+x.VolumeTotalOriginal);
  for(const x of data.monitor){
   line(x.code+' · 止损 '+x.stop+' · 止盈 '+x.target+' · '+x.state);
   if(!x.fired){const btn=document.createElement('button');btn.textContent='停止该笔监控';btn.onclick=async()=>{if(confirm('停止监控？已有委托不会撤销。'))try{btn.textContent=(await api({op:'disarm',ticket:x.ticket})).message;btn.disabled=true}catch(e){line(e.message)}};host.append(btn)}
  }
  for(const x of data.renewable||[]){
   const btn=document.createElement('button');btn.type='button';btn.textContent=x.code+' · 核对隔夜保护并续期';
   btn.onclick=async()=>{btn.disabled=true;try{
    const v=await api({op:'preview',kind:'renew',ticket:x.ticket});
    if(confirm(v.message+'\n确认授权本交易日自动模拟平仓？'))line((await api({op:'confirm',nonce:v.nonce,mode:v.mode})).message)
   }catch(e){line(e.message)}finally{btn.disabled=false}};host.append(btn)
  }
  for(const x of data.warnings)line(x);
 }catch(e){
  simWallet=null;host.textContent='柜台数据未更新，保护状态待核对 · '+e.message;
  if(epoch===simPoll&&host.isConnected&&/断开|连接中断|重新连接|请连接个人账户/.test(e.message)){
   const state=await api({op:'status'}).catch(()=>null);
   if(state?.remembered&&state.connected){const err=await resumeSim();host.textContent+=err?' · '+err:' · 正在重新核对持仓和回报'}
  }
 }
 if(epoch===simPoll&&host.isConnected)setTimeout(()=>pollSim(api,host,epoch),15000)
}
async function simDeviation(host,rows){
 const sim=rows.filter(x=>x.simId);if(!sim.length)return;
 const area=document.createElement('section');host.prepend(area);
 const versions=await strategyStore('list').catch(()=>[]);
 area.innerHTML='<h3>模拟执行偏差</h3><small>按成交先后配对。毛盈亏来自成交价，净额按预算手续费估算。历史每笔均值仅作对照，非同期超额收益。</small>';
 for(const id of new Set(sim.map(x=>x.versionId))){
  const v=versions.find(x=>x.id===id),group=sim.filter(x=>x.versionId===id);
  const sum=k=>group.reduce((a,x)=>a+(x[k]||0),0);
  const p=document.createElement('p');p.textContent=(v?v.name+' V'+(v.revision||1):group[0].strategy)+' · '+group.length+' 笔匹配 · 毛额 ¥'+money(sum('gross'))+' · 净额 ¥'+money(sum('net'))+' · 入场不利价差 ¥'+money(sum('slip'))+' · 超计划风险 '+group.filter(x=>x.risk>0&&-x.net>x.risk).length+' 笔';
  if(v?.count)p.textContent+=' · 模拟每笔 ¥'+money(sum('net')/group.length)+' · 回测每笔 ¥'+money(v.net/v.count)+' · 差额 ¥'+money(sum('net')/group.length-v.net/v.count);
  area.append(p)
 }
}
let pendingPlan=null;
function ticketSummary(t){
 const trades=t.trades||[],lots=trades.reduce((s,x)=>s+x.Volume,0);
 return t.code+' · '+(lots?('已成交 '+lots+' / '+t.lots+' 手 · 均价 '+(trades.reduce((s,x)=>s+x.Price*x.Volume,0)/lots).toFixed(3)):'已发送 · 等待成交回报')+(t.status?' · '+t.status:'')
}
function renderTickets(host){
 const items=readLocal('desk-tickets',[]);
 if(!items.length)return;
 const block=document.createElement('details');block.open=true;
 block.innerHTML='<summary>模拟委托与成交回报</summary><p>连接个人账户后进入持仓与委托自动刷新。开仓回报不计作平仓盈亏。</p>';
 for(const t of items.slice().reverse()){
  const p=document.createElement('p');p.textContent=ticketSummary(t)+' · 计划 '+t.plan;block.append(p);
  for(const x of t.trades||[]){
   const line=document.createElement('p');line.textContent=[x.TradingDay,x.TradeTime,x.TradeID,x.Price+' × '+x.Volume].join('　');block.append(line)
  }
 }
 host.prepend(block)
}
function reconcileTickets(op,rows){
 if(!['orders','trades'].includes(op))return;
 const tickets=readLocal('desk-tickets',[]);let changed=false;
 for(const row of rows){
  const t=row.ticket&&tickets.find(t=>t.ticket===row.ticket);
  if(!t||row.Direction!==t.direction||row.InstrumentID!==t.instrument)continue;
  if(op==='orders'){t.status=row.StatusMsg;changed=true;continue}
  if(!row.TradeID?.trim()||!row.TradingDay||row.OffsetFlag!=='0'||!(row.Volume>0&&row.Price>0))continue;
  t.trades??=[];
  if(t.trades.some(x=>x.TradeID===row.TradeID&&x.ExchangeID===row.ExchangeID&&x.TradingDay===row.TradingDay))continue;
  t.trades.push(row);changed=true
 }
 if(changed)writeLocal('desk-tickets',tickets)
}
let simPending;
function resumeSim(){
 if(!account.uid)return Promise.resolve('');
 if(!simPending)simPending=userRequest('/api/ctp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'resume'})})
 .then(r=>r.json()).then(r=>r.error||'').catch(()=>'暂时无法连接模拟账户').finally(()=>{simPending=null});
 return simPending
}
if(account.uid){
 void resumeSim();
 let syncing=false;
 async function syncWallet(){
  if(syncing||document.hidden||!/^#(contract\/|trade$|trade\/review|risk\/budget|account\/fills)/.test(location.hash))return;
  syncing=true;
  try{
   const query=async op=>(await userRequest('/api/ctp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op})})).json();
   if(!(await query('status')).connected){simWallet=null;return}
   const x=await query('snapshot');if(x.fund){mergeSim(x);window.refreshExecution?.()}
  }catch{simWallet=null}finally{syncing=false}
 }
 window.addEventListener('hashchange',syncWallet);setInterval(syncWallet,25000);setTimeout(syncWallet,1800)
}
async function ctpView(host){
 const plan=location.hash==='#trade/orders'&&pendingPlan&&readLocal('desk-plans',[]).find(x=>x.id===pendingPlan&&x.result.allowed);pendingPlan=null;
 host.innerHTML='<div class="ctpBox"><div id="ctpPersonal"></div><p role="status" id="ctpResult"></p></div>';
 const box=host.firstElementChild,id=x=>box.querySelector('#'+x),msg=id('ctpResult');
 async function api(d){
  const r=await userRequest('/api/ctp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});
  const data=await r.json();if(!r.ok||data.error)throw Error(data.error||'请求失败');return data
 }
 const bind=(el,fn)=>{const form=el.tagName==='FORM';el[form?'onsubmit':'onclick']=async e=>{
  e.preventDefault();if(el.dataset.busy)return;el.dataset.busy='1';const b=form?el.querySelector('button'):el;b.disabled=true;msg.textContent='处理中…';
  try{await fn()}catch(err){msg.textContent=err.message}finally{delete el.dataset.busy;b.disabled=false}
 }};
 const creds='<label>SimNow 投资者账号<input name="user" autocomplete="off" inputmode="numeric" required maxlength="12"></label><label>模拟密码<input name="password" type="password" autocomplete="new-password" required></label>';
 async function feedPanel(dest){
  const status=await api({op:'feedStatus'});
  if(!status.available||!dest.isConnected)return;
  const section=document.createElement('section');section.style.cssText='border-top:1px solid #dce4ee;margin-top:20px;padding-top:12px';
  section.innerHTML='<h3>共享行情 · SimNow</h3><p></p><div class="actions"><button type="button" class="secondary">刷新状态</button></div><details><summary></summary><form class="form"><label>行情线路<select name="front"></select></label>'+creds+'<button>加密保存并启用</button></form></details><small>仅共享报价，账户不能用于个人委托。后台保留凭据，退出网站后继续接收行情。</small>';
  dest.append(section);
  const row=section.querySelector('.actions'),f=section.querySelector('form'),details=section.querySelector('details');
  section.querySelector('p').textContent=status.configured?'已保存 · 尾号 '+status.suffix+' · 线路 '+status.port+' · '+status.state:'尚未登记行情账户';
  section.querySelector('summary').textContent=status.configured?'更换账号或密码':'首次登记';
  details.open=!status.configured;
  for(const port of ['30011','30012','30013','40011'])f.elements.front.add(new Option('SimNow · '+port,'tcp://182.254.243.31:'+port,false,status.port===port));
  const refresh=async()=>{section.remove();await feedPanel(dest)};
  bind(row.firstElementChild,async()=>{await refresh();msg.textContent=''});
  if(status.configured)for(const [op,text] of [['reconnect','重新连接'],['disable','停用并清除凭据']]){
   const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=text;row.append(b);
   bind(b,async()=>{if(op==='disable'&&!confirm('确认停止全站共享行情并清除凭据？')){msg.textContent='';return}
    msg.textContent=(await api({op})).message;await refresh()})
  }
  bind(f,async()=>{const d=Object.fromEntries(new FormData(f));f.elements.password.value='';msg.textContent=(await api({...d,op:'public',public:true})).message;await refresh()})
 }
 async function render(auto=false){
  if(auto){
   msg.textContent='正在检查模拟账户…';
   msg.textContent=await resumeSim()
  }
  const s=await api({op:'status'}),dest=id('ctpPersonal');
  if(!s.connected){
   dest.innerHTML='<h3>我的 CTP 模拟账户</h3><form id="ctpLogin"><label>模拟线路<select name="name" required></select></label>'+creds+'<label style="display:flex;align-items:center;gap:7px"><input type="checkbox" name="remember" checked style="width:17px;height:17px">下次自动登录</label><button>连接个人模拟账户</button></form><small>仅支持 SimNow 模拟交易，实盘关闭。勾选后，本站加密保存个人凭据。闲置 15 分钟断开，重新进入时自动连接，已报委托不会自动撤销。</small>';
   const f=id('ctpLogin');f.elements.name.add(new Option('请选择已核对的模拟线路',''));
   for(const opt of s.options)f.elements.name.add(new Option('182.254.243.31:'+opt.name.split('-').pop(),opt.name));
   if(!s.options.length){f.elements.name.add(new Option('模拟线路暂不可用',''));for(const el of f.elements)el.disabled=true}
   bind(f,async()=>{const d=Object.fromEntries(new FormData(f));d.remember=f.elements.remember.checked;f.elements.password.value='';msg.textContent=(await api({...d,op:'connect'})).message;await render()})
  }else{
   dest.innerHTML='<h3></h3><div class="ctpTabs"></div><div id="ctpData"></div><details><summary>模拟限价委托</summary><form id="ctpOrder"><label>交易所合约代码<input name="code" required placeholder="例如 au2702" autocapitalize="off"></label><div class="form"><label>方向<select name="direction"><option value="0">买</option><option value="1">卖</option></select></label><label>开平<select name="offset"><option value="0">开仓</option><option value="1">平仓</option><option value="3">平今</option><option value="4">平昨</option></select></label><label>限价<input type="number" name="price" step="any" min="0" required></label><label>手数<input type="number" name="lots" min="1" required></label></div><p>开仓须通过最新风险预算与资金检查。保护单为服务端触发的模拟限价单，需保持登录和柜台连接，断线或跨日不保证执行。请先在官方终端确认当日结算。</p><button>预览模拟委托</button></form></details><button id="ctpDisconnect" class="secondary">临时断开</button>';
   dest.querySelector('h3').textContent=s.account;
   const orderForm=id('ctpOrder'),fields=orderForm.elements;
   const panel=document.createElement('div');panel.textContent='同步资金、持仓与成交…';dest.querySelector('h3').after(panel);pollSim(api,panel,++simPoll);
   orderForm.querySelector('.form').insertAdjacentHTML('beforeend','<label>止损价<input name="stop" type="number" step="any" min="0"></label><label>止盈价<input name="target" type="number" step="any" min="0"></label><label>关联策略版本<select name="versionId"><option value="">未关联</option></select></label><label class="toggle"><input type="checkbox" name="protect">授权触发时自动模拟平仓</label>');
   strategyStore('list').then(rows=>{
    rows.forEach(x=>fields.versionId.add(new Option(x.name+' · V'+(x.revision||1),x.id)));
    if(plan?.versionId){fields.versionId.value=plan.versionId;fields.versionId.disabled=true}
   }).catch(()=>{});
   fields.offset.onchange=()=>{for(const k of ['stop','target','protect','versionId'])fields[k].disabled=fields.offset.value!=='0'};
   let linked=!!plan;
   if(plan){
    orderForm.closest('details').open=true;
    fields.code.value=plan.code;fields.direction.value=plan.fields.xSide==1?'0':'1';
    fields.offset.value='0';fields.price.value=plan.fields.xPrice;fields.lots.value=plan.result.lots;fields.stop.value=plan.fields.xStop;fields.target.value=plan.fields.xTarget;
    const intro=document.createElement('p');intro.textContent='计划 '+plan.id+' · 仅预填开仓，保护监控须单独勾选授权。修改后转为手动委托。';orderForm.prepend(intro);
    orderForm.oninput=e=>{if(['protect','versionId'].includes(e.target.name))return;linked=false;fields.versionId.disabled=fields.offset.value!=='0';intro.textContent='已转为手动委托，不关联原计划。'}
   }
   async function preview(req){
    const attach=linked&&req.kind==='order'&&req.offset==='0'&&req.lots===Number(plan.result.lots)&&req.price===Number(plan.fields.xPrice)&&req.direction===(plan.fields.xSide==1?'0':'1');
    if(attach&&readLocal('desk-tickets',[]).some(t=>t.plan===plan.id))throw Error('此计划已有委托，请查询回报。');
    if(req.kind==='order'){
     await flushAccount();
     if(attach){await connectionInfo();const error=planCheck(plan);if(error)throw Error(error);req.plan=plan.id;req.versionId=plan.versionId||fields.versionId.value}
     if(req.offset==='0'){
      req.stop=+fields.stop.value;req.target=+fields.target.value;req.protect=fields.protect.checked;
      if(!req.stop||!req.target)throw Error('请先填写止盈止损价')
     }
    }
    const v=await api({...req,op:'preview'});
    if(!confirm(v.message+'\n确认提交到模拟柜台？')){msg.textContent='已取消，未发送';return}
    if(attach){await connectionInfo();const error=planCheck(plan);if(error)throw Error(error)}
    const result=await api({op:'confirm',mode:v.mode,nonce:v.nonce});msg.textContent=result.message;
    if(req.kind==='order'&&result.ticket){
     writeLocal('desk-tickets',[...readLocal('desk-tickets',[]),{ticket:result.ticket,plan:attach?plan.id:'',code:attach?plan.code:req.code,instrument:req.code,lots:req.lots,direction:req.direction,trades:[]}]);
     orderForm.hidden=true
    }
   }
   const names={Balance:'权益',Available:'可用',CurrMargin:'保证金',FrozenMargin:'冻结保证金',CurrencyID:'币种',InstrumentID:'合约',PosiDirection:'持仓方向',Position:'持仓',TodayPosition:'今仓',PositionProfit:'持仓盈亏',Direction:'方向',OrderRef:'报单引用',VolumeTotalOriginal:'委托手数',VolumeTraded:'成交手数',LimitPrice:'限价',StatusMsg:'状态',TradeTime:'成交时间',Price:'成交价',Volume:'手数',OffsetFlag:'开平',CombOffsetFlag:'开平'};
   for(const [op,label] of Object.entries({funds:'资金',positions:'持仓',orders:'委托',trades:'成交'})){
    const btn=document.createElement('button');btn.textContent=label;dest.querySelector('.ctpTabs').append(btn);
    bind(btn,async()=>{
     const {rows}=await api({op}),out=id('ctpData');reconcileTickets(op,rows);out.replaceChildren();msg.textContent=label+' · '+rows.length+' 条';
     for(const row of rows){
      const p=document.createElement('p');p.textContent=Object.entries(row).filter(([k])=>names[k]).map(([k,v])=>names[k]+' '+(k==='Direction'?(v==='0'?'买':'卖'):k==='PosiDirection'?({'2':'多','3':'空'}[v]||v):k.endsWith('OffsetFlag')?({'0':'开仓','1':'平仓','3':'平今','4':'平昨'}[v]||v):v)).join('　');out.append(p);
      if(row.key){const cancel=document.createElement('button');cancel.textContent='预览撤单';out.append(cancel);bind(cancel,()=>preview({kind:'cancel',key:row.key}))}
     }
    })
   }
   bind(id('ctpOrder'),async()=>{if(!await window.resolveInstrument(id('ctpOrder').elements.code))return;const d=Object.fromEntries(new FormData(id('ctpOrder')));return preview({...d,kind:'order',price:+d.price,lots:+d.lots})});
   bind(id('ctpDisconnect'),async()=>{simWallet=null;msg.textContent=(await api({op:'disconnect'})).message;await render()})
  }
  if(s.remembered){
   const forget=document.createElement('button');forget.className='secondary';forget.textContent='取消自动登录并清除凭据';dest.append(forget);
   bind(forget,async()=>{msg.textContent=(await api({op:'forget'})).message;await render()});
   if(!s.connected){
    const again=document.createElement('button');again.textContent='重新连接已登记账户';dest.prepend(again);bind(again,()=>render(true))
   }
  }
  if(s.admin&&location.hash==='#ctp')await feedPanel(dest);
 }
 try{await render(true)}catch(e){msg.textContent=e.message}
}
