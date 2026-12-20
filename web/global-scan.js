// Global scans use the same daily signals, contract rolls and simulator as the research pages.
const modes=['品种扫描','策略扫描','参数优化','策略优化'];
const captions=[
 '按最新主力合约筛选方向和信号变化。优先用有效实时报价，缺失时用收盘价估算，有手工草稿时按模式、已占保证金和拟仓复核；无草稿时仅显示预算上限。',
 '用同一资金、手数和成本重算各品种。收藏策略复用规则与退出参数，按目标品种的宏观设置和历史记录重算。',
 '固定评分规则，比较止损、止盈 ATR 倍数和持有期。按训练段选出每个品种的参数。',
 '固定退出参数，在六组合下比较均衡、偏中观和偏微观权重，以及不同信号线。'
];
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
const quote=x=>Number.isFinite(x)?String(x):'—';
const pct=x=>Number.isFinite(x)?number(x)+'%':'—';
const money=x=>Number.isFinite(x)?'<span class="'+(x>0?'mcUp':x<0?'mcDown':'')+'">'+(x>0?'+':'')+number(x)+'%</span>':'—';
const names=p=>(defaults[p]||universe.find(q=>q.product===p)?.name?.replace(/\d+$/,'')||p);
const label=p=>names(p)+' · '+p;
const options=(id,desc,values,initial)=>'<label>'+desc+'<select name="'+id+'">'+selectOptions(values,initial)+'</select></label>';
const num=(id,desc,n,min,max,step='1')=>'<label>'+desc+'<input name="'+id+'" type="number" required value="'+n+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
const gridInput=(id,desc,s)=>'<label>'+desc+'<input required name="'+id+'" value="'+s+'" maxlength="60"></label>';
function grid(s,max,int=false){
 const vals=[...new Set(s.trim().split(/[,，\s]+/).map(Number))];
 if(!vals.length||vals.length>6||vals.some(v=>!Number.isFinite(v)||v<=0||v>max||(int&&!Number.isInteger(v))))throw Error('每个参数请输入 1 到 6 个正数，持有期用整数，检查数值范围。');
 return vals;
}
function plan(q,state,param){
 const price=liveFor(q)?.[0]??q.bars?.[0]?.[3];
 if(!(price>0&&q.bars[0][4]>0&&q.tick>0&&q.multiplier>0))return {reason:'报价或成交无效',lots:0};
 if(!['Buy','Sell'].includes(state))return {};
 if(q.bars[0][1]===q.bars[0][2])return {reason:'一价日无法确认成交',lots:0};
 const d=state==='Buy'?1:-1;
 const a=exitScenarios(q,d,price,{atrDays:param.atrDays||14,rangeDays:param.rangeDays||20,platformDays:param.platformDays||5,paddingATR:param.paddingATR??.25,stopATR:param.stop,targetATR:param.target}).plans;
 const scenario=a[param.exit==='range'?0:param.exit==='break'?1:2];
 const plan=costedExit(q,scenario);
 if(!plan)return {name:scenario.name,explanation:scenario.reason,reason:'无有效退出位',lots:0};
 const b=plan?.budget;
 const reason=!plan?.risk?'无有效退出位':!b?'未设预算':b.stale?'预算已过期':b.paused?'冷静期':b.estimated?'预算待确认':plan.ratio<b.ratio?'净盈亏比不足':b.lots<1?'预算不足':'通过';
 return {...plan,entry:price,explanation:plan?.reason,reason,lots:b?(reason==='通过'?b.lots:0):null};
}
function current(q,param,day){
 const record=assessment(q),v=evaluate(record),state=v.complete?signal(v.score,config.cutoff):'待评';
 const prior=dataset[q.product].filter(r=>r[0]<q.day).at(-1);
 const prev=prior?historyPoint(q.product,prior,config):null;
 const a=plan(q,state,param);
 let reason=q.day!==day?'非最新交易日':!v.complete?'评分不完整':state==='Neutral'?'中性':!a.stop?a.reason:
  record.stops.includes('否决')?'止损已否决':!v.pass?'止损待核对':a.reason;
 if(reason==='通过'){
  const why=[];
  // No execution mode allows more margin than the highest original-sheet cap.
  if(a.budget.usedMargin>=a.budget.capital*.8)why.push('已占保证金达到模式上限');
  axChecklist(q,v,state==='Buy'?1:-1,a.entry,a.target,Math.abs(a.entry-a.stop),1,a.lots,a.budget,why);
  if(why.length)reason=why.join('、');
  else{
   const draft=scanDraftLimits(q,v,state,a);
   if(draft){reason=draft.reason;a.lots=draft.lots;a.fromDraft=true}
  }
 }
 if(reason!=='通过'&&a.lots!=null)a.lots=0;
 return {p:q.product,q,state,score:v.score,change:prev?.complete&&v.complete?rounded(v.score-prev.score):null,prev:prev?.complete?prev.signal:'待评',a,reason,
  macro:referenceMacro(q,config,macroInput(q,q.day)).source};

}
const rank=(r,key)=>key==='return'?r.rate:key==='sharpe'?r.sharpe??-Infinity:r.rate-r.dd;
function rejection(r,min){
 if(r.truncated)return '提前中止 · 仅计至 '+r.markedThrough;
 if(r.unfilled.length)return '未完整成交';
 if(!r.equity.every(v=>Number.isFinite(v)&&v>0))return '权益耗尽或异常';
 return r.trades.length<min?'交易笔数不足':'';
}
function metric(r){return {rate:r.rate,dd:r.dd,win:r.win,sharpe:r.sharpe,n:r.trades.length}}
function samePlan(a,b){
 return modelKey(a)===modelKey(b)&&a.cutoff===b.cutoff&&!a.tech&&!a.extra?.length&&!a.analytics&&
  JSON.stringify(a.weights)===JSON.stringify(b.weights)&&JSON.stringify(a.curves||identityCurves)===JSON.stringify(b.curves||identityCurves)&&
  (!isRef(a)||['fast','slow','slope','missing','minimum','ttl'].every(k=>(a[k]??refDefaults[k])===(b[k]??refDefaults[k])));
}
function basePlans(cfg,params){
 const plans=[{name:'当前方案',cfg,params}];
 for(const [name,s] of sixCodes.map(k=>[modelName(factory(k)),comboSettings(k)])){
  const model={...structuredClone(s),curves:s.curves||identityCurves};
  if(comboCode(cfg)!==comboCode(model))plans.push({name,cfg:model,params});
 }
 return plans;
}
function variants(mode,cfg,params,f){
 if(mode===2){
  const items=[];
  for(const stop of grid(f.stop,20))for(const target of grid(f.target,50))for(const hold of grid(f.hold,252,true)){
   items.push({axes:[stop,target,hold],cfg,name:stop+' / '+target+' ATR · '+hold+' 日',params:{...params,exit:'atr',stop,target,hold}});
  }
  if(items.length>100)throw Error('参数组合超过 100 组，请缩小范围。');
  return items;
 }
 const cuts=grid(f.cuts,100);if(cuts.some(c=>c<=50))throw Error('信号上界必须大于 50，且不超过 100。');
 const items=[{name:'当前方案',cfg,params}];
 for(const model of sixCodes.map(comboSettings)){
  for(const [bias,start,end] of [['均衡',0,0],['偏中观',2,5],['偏微观',5,9]]){
   for(const cutoff of cuts){
    const weights=model.weights.map((w,i)=>i>=start&&i<end?w*1.5:w);const extra=(model.extra||[]).map(x=>({...x,weight:(x.group===2&&start===5||x.group===1&&start===2)?x.weight*1.5:x.weight}));
    if(samePlan(cfg,{...model,weights,cutoff}))continue;
    items.push({axes:[comboCode(model),cutoff,bias],name:comboCode(model)+' · '+bias+' · '+cutoff,cfg:{...model,weights,extra,curves:model.curves||identityCurves,cutoff},params});
   }
  }
 }
 return items;
}
function compact(p,item,series,r,extra={}){
 const last=series.at(-1);
 return {p,item,blocked:rejection(r,1)||(extra.baseBlocked?'基准 · '+extra.baseBlocked:''),days:r.equity.length,marked:r.markedThrough,score:last.score,state:last.complete?last.signal:'待评',code:last.code,range:[series[0].day,last.day],...metric(r),unfilled:r.unfilled,...extra};
}
function scanSeries(p,s,rows){
 if(s.neutralMacro&&!independent(s)&&!s.tech&&!s.extra?.length){
    const bars=new Map(lab.data[p].rows.map(b=>[b[0],b]));
    return rows.map(([day,code,tech])=>{
     const bar=bars.get(day);if(!bar||bar[1]!==code)throw Error('主力与评分不匹配');
     const points=[50,50,...tech],v=evaluate({context:{product:p,day,code},points,stops:[]},s.weights,s.curves,s);
     return {...v,points,day,code,bar,signal:signal(v.score,s.cutoff),source:'默认中性'};
    });
 }
 return axSeries(p,s,rows);
}
class InsufficientSample extends Error {}
async function runProduct(p,settings,alive){
 const {mode,items,params,cfg,f}=settings;
 const rows=dataset[p].slice(-Number(f.days));
 if(rows.length<(mode===1?21:70))throw new InsufficientSample('历史不足，仅 '+rows.length+' 日');
 const short=rows.length<Number(f.days);
 if(rows.some((r,i)=>i&&r[0]<=rows[i-1][0]))throw Error('交易日重复或顺序异常');
 if(short&&mode>1)throw new InsufficientSample('仅 '+rows.length+' 日，未达到选定的 '+f.days+' 日，无法同区间验证');
 if(rows.at(-1)[0]!==settings.day)throw Error('最新行情缺失');
 const mid=Math.floor(rows.length*.7),min=Number(f.min);
 const cache=new Map();
 function series(s){
  if(!cache.has(s)){
   if(cache.size>=4)cache.delete(cache.keys().next().value);
   cache.set(s,scanSeries(p,s,rows));
  }
  return cache.get(s);
 }
 if(mode===1){
  const list=[];
  for(const item of items){
   if(!alive())return [];
   const all=series(item.cfg),r=axMetrics(all,item.params);
   list.push(compact(p,item,all,r,{flag:rejection(r,min)||(short?'区间不足':'')}));
   if(items.length>5)await pause();
  }
  return list;
 }
 let best=null;
 const train=[];
 for(const [i,item] of items.entries()){
  if(i%4===0){await pause();if(!alive())return []}
  const a=series(item.cfg).slice(0,mid),r=axMetrics(a,item.params);
  const value=rank(r,f.goal),why=rejection(r,min)||(!Number.isFinite(value)?'目标值无效':''),eligible=!why;
  train.push({axes:item.axes,name:item.name,...metric(r),eligible,why,value});
  if(eligible&&(!best||value>best.value))best={item,value,train:metric(r)};
 }
 if(!best){
  const reasons=new Map();
  for(const {why} of train)reasons.set(why,(reasons.get(why)||0)+1);
  throw new (train.every(t=>t.why==='交易笔数不足')?InsufficientSample:Error)('训练段无合格组合 · '+[...reasons].map(([k,n])=>k+' '+n+' 组').join('，')+'（门槛 '+min+' 笔）');
 }
 const test=series(best.item.cfg).slice(mid),r=axMetrics(test,best.item.params);
 const ref=axMetrics(series(cfg).slice(mid),params);
 const issue=rejection(r,min),baseIssue=rejection(ref,min);
 const flag=issue?'验证 · '+issue:baseIssue?'基准 · '+baseIssue:r.rate<=0?'验证未盈利':r.rate<=ref.rate?'未超基准':'';
 return [compact(p,best.item,test,r,{flag,train:best.train,grid:train,baseline:metric(ref),baseBlocked:rejection(ref,1),baseUnfilled:ref.unfilled,gain:r.rate-ref.rate,first:rows[0][0],end:rows[mid-1][0]})];
}
export function mount(host){
 const basket=new Map();
 let mode=0,token=0,result=[],errors=[],skipped=[],settings,selected,page=0;
 const q=id=>host.querySelector('#'+id);
 const all=[...new Map(universe.filter(x=>x.dominant).map(x=>[x.product,x])).values()];
 const date=all.map(x=>x.day).sort().at(-1);
 host.classList.add('gs');
 host.innerHTML='<div class="gsTabs">'+modes.map((s,i)=>'<button data-mode="'+i+'">'+s+'</button>').join('')+'</div><p id="gsHint"></p><form id="gsForm"></form><div id="gsProgress" role="status"></div><div id="gsResults"></div>';
 const form=q('gsForm'),output=q('gsResults'),msg=q('gsProgress');
 mountSix(host,true);
 const prefs=readLocal('cta-global-scan',{});let latestScope=prefs.scope||'watch';
 function show(i){
  token++;mode=i;page=0;selected=null;
  host.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.mode===i));
  q('gsHint').textContent=captions[i];
  output.replaceChildren();msg.textContent='';
  const common=options('scope','品种范围',[['watch','我的自选'],['all','全部主力'],...([...new Set(all.map(x=>MacroEngine.sector(x.product)))].map(k=>[k,k]))],latestScope);
  const period=options('days','回测周期',[[126,'近 126 日'],[252,'近 252 日'],[504,'近 504 日'],[756,'近 756 日'],[1260,'近 1,260 日']],prefs.days||252);
  const goal=options('goal','训练目标',[['balanced','收益率 − 最大回撤'],['sharpe','夏普比率'],['return','收益率']],prefs.goal||'balanced');
  const strategy=options('pool','策略范围',[['base','当前方案与基础模型'],['all','基础模型和收藏策略'],['saved','仅收藏策略']],prefs.pool||'base');
  form.innerHTML='<fieldset><div class="gsFields">'+common+(i?period+num('min','最低交易笔数',prefs.min||3,1,500)+(i===1?strategy:goal):options('exit','退出方式',[['atr','ATR 倍数'],['range','支撑 / 压力'],['break','平台突破']],lab.params.exit||'atr'))+'</div>'+
   (i===2?'<div class="gsFields">'+gridInput('stop','止损 ATR','1, 1.5, 2')+gridInput('target','止盈 ATR','2, 3, 4')+gridInput('hold','持有日数','5, 10, 20')+'</div>':i===3?'<div class="gsFields">'+gridInput('cuts','信号上界（下界对称）','60, 65, 70')+'</div><small>偏中观或偏微观将对应规则权重乘以 1.5，其他权重不变。当前方案也参与训练。</small>':'')+
   (i?sizingForm(lab.params)+'<details><summary>资金、成本与退出参数</summary><div class="gsFields">'+num('capital','每品种资金（元）',lab.params.capital,1,1e12,'any')+num('lots','每次手数',lab.params.lots,1,100000)+num('fee','往返成本（基点）',lab.params.fee,0,500,'any')+num('trail','移动止损 ATR',lab.params.trail,0,100,'any')+num('losses','连亏笔数（0 关闭）',lab.params.losses,0,10000)+num('cool','冷静期（交易日）',lab.params.cool,1,3650)+'</div><small>其他参数沿用模拟复盘，次日开盘执行，换月按所选方式处理。收藏策略按当前扫描的预算及换月设置重算，沿用原退出和保护参数。当前方案及基础模型使用上方连亏设置。</small></details>':'')+
   (i>1?'<p>前 70% 交易日筛选，后 30% 独立起算，基准为相同区间的当前方案。训练和验证分别检查交易笔数。</p>':'')+
   '<button type="submit" id="gsRun">开始'+modes[i]+'</button></fieldset><button type="button" id="gsCancel" hidden>停止扫描</button>';
  if(i===0)form.elements.exit.value=prefs.exit||lab.params.exit||'atr';
  q('gsCancel').onclick=()=>{token++;finish(true)};
  form.oninput=()=>{if(!form.querySelector('fieldset').disabled){output.replaceChildren();msg.textContent='条件已更改，运行后更新结果。'}};
  for(const input of form.querySelectorAll('input[name]'))if(prefs[input.name]!=null&&!['capital','losses','cool','fee',...Object.keys(sizingFields)].includes(input.name))input.value=prefs[input.name];
  if(i)q('copyBudget').onclick=()=>copyRiskAssumptions(form.elements.capital,form.elements.fee);
  if(!i&&!account.subscription?.enforced)form.requestSubmit();
 }
 function finish(stopped){
  form.querySelector('fieldset').disabled=false;q('gsCancel').hidden=true;
  const events=result.flatMap(x=>[...(x.unfilled||[]),...(x.baseUnfilled||[])].length?
   [[x.p,x.item.name,...(x.unfilled||[]).map(row=>row.join(' ')),...(x.baseUnfilled||[]).map(row=>'基准 '+row.join(' '))].join(' · ')]:x.blocked?[x.p+' · '+x.item.name+' · '+x.blocked]:[]);
  const incomplete=events.length,empty=result.filter(x=>x.blocked?.endsWith('交易笔数不足')&&!x.unfilled.length&&!x.baseUnfilled?.length).length;
  const status=stopped?'已停止':errors.length||skipped.length||incomplete?'部分完成':'完成';
  msg.textContent=status+' · 已处理 '+settings.done+' / '+settings.ids.length+' 个品种，'+result.length+' 条结果'+(skipped.length?'，'+skipped.length+' 项不满足扫描条件':'')+(errors.length?'，'+errors.length+' 项失败':'')+(incomplete>empty?'，'+(incomplete-empty)+' 条成交不完整或权益异常':'')+(empty?'，'+empty+' 条策略或基准无成交':'');
  output.innerHTML=(errors.length||skipped.length||incomplete?'<details><summary>未完成原因</summary>'+[...errors,...skipped,...events].map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'');
  if(!result.length){output.insertAdjacentHTML('beforeend','<p>没有可展示的结果，请检查品种范围、历史长度或样本门槛。</p>');return}
  if(mode)output.insertAdjacentHTML('beforeend','<small>先列出通过检查的结果，再按所选指标排序。最新信号不代表当前持仓。'+(mode>1?'验证增量为相对基准的收益率差，跨品种排名仍需后续行情验证。':'历史不足的结果单独标记。')+'</small>');
  const filter=options('side','方向',[['All','All'],['active','多空信号'],['Buy','Buy'],['Sell','Sell'],['Neutral','Neutral']],'All');
  const sort=options('sort','排序',mode?[...(mode>1?[['gain','验证增量']]:[]),['rate','收益率'],['sharpe','夏普'],['dd','回撤从小到大'],['n','交易笔数']]:[['strength','信号强度'],['change','变化幅度'],['score','综合分']],mode>1?'gain':mode?'rate':'strength');
  output.insertAdjacentHTML('beforeend','<div id="gsFilters">'+filter+sort+'<label><input type="checkbox" id="gsGood">'+(mode===0?'仅预算及止损通过':mode===1?'仅样本合格且盈利':'仅验证盈利且超基准')+'</label><button id="gsExport">导出 CSV</button></div><div id="poolBar" class="poolBar"></div><div id="gsTable"></div><div id="poolHost"></div><div id="gsDetail"></div>');
  q('gsFilters').onchange=()=>{page=0;selected=null;draw()};
  draw();
 }
 const esc=escapeHtml;
 async function run(e){
  e.preventDefault();
  const f=Object.fromEntries(new FormData(form)),id=++token,alive=()=>id===token&&host.isConnected;
  if(mode>1&&!siLevel(2)){msg.textContent='参数验证需要 Pro 版';return}
  if(!await siUse('scan')||!alive())return;
  if(!mode)await connectionInfo();if(!alive())return;
  basket.clear();latestScope=f.scope;page=0;result=[];errors=[];skipped=[];selected=null;output.replaceChildren();
  const ids=all.filter(x=>f.scope==='all'||(f.scope==='watch'?favorites.includes(x.product):MacroEngine.sector(x.product)===f.scope));
  if(!ids.length){msg.textContent='范围内没有主力合约，请选择其他范围。';return}
  const params={exit:'atr',rangeDays:20,platformDays:5,paddingATR:.25,...lab.params};
  if(mode)for(const k of ['capital','lots','fee','trail','losses','cool'])params[k]=Number(f[k]);else params.exit=f.exit;
  if(mode)Object.assign(params,readSizing());
  else{
   // Product scans use today's exit model and account assumptions, even after replaying a legacy strategy.
   Object.assign(params,{atrVersion:2,rollOpen:1});
   for(const [input,key] of Object.entries({atrDays:'atrDays',rangeDays:'rangeDays',platformDays:'platformDays',paddingATR:'paddingATR',stopATR:'stop',targetATR:'target'})){
    const field=document.getElementById(input);
    if(!field.validity.valid){msg.textContent='请先在品种详情核对止盈止损参数。';return}
    params[key]=field.valueAsNumber;
   }
   const budget=readLocal('cta-budget',null);
   if(budget)Object.assign(params,{...sizingDefaults(),capital:budget.capital,fee:0,losses:budget.lossCount??0,cool:budget.coolDays??3});
  }
  const cfg=inputs();
  settings={mode,f,params,cfg,ids,day:date,done:0};
  form.querySelector('fieldset').disabled=true;q('gsCancel').hidden=false;
  msg.textContent='准备扫描 · '+ids.length+' 个品种';
  try{
   if(MQ.enabled()&&ids.some(x=>MQ.active(x.product))){
    await MQ.warm();if(!alive())return;
    settings.revision=MQ.stamp();
   }
   const items=mode>1?variants(mode,cfg,params,f):mode===1&&f.pool!=='saved'?basePlans(cfg,params):[];
   if(mode===1&&f.pool!=='base'){
    for(const meta of await strategyStore('list')){
     if(Pool.isPool(meta))continue;
     if(!alive())return;
     let s;
     try{s=(await strategyStore('read',meta.id)).facts}
     catch{if(!alive())return;errors.push(meta.name+' · 收藏读取失败');continue}
     if(!alive())return;
     if(s.macroStudy||s.macroTemplate){skipped.push(meta.name+' · 宏观验证快照仅可在原区间复盘');continue}
     items.push({name:'★ '+meta.name,cfg:{...s.config,neutralMacro:!!s.neutralMacro},params:{...s.params,...readSizing(),capital:params.capital,lots:params.lots,fee:params.fee}});
    }
    if(!items.length)throw Error([...errors,...skipped].join('，')||'还没有收藏策略，请先在模拟复盘中收藏。');
   }
   if(!alive())return;
   settings.items=items;
   Object.assign(prefs,f);writeLocal('cta-global-scan',prefs);audit('全局扫描 · '+modes[mode]+' · '+ids.length+' 个品种');
   const needVotes=!mode&&readLocal('cta-guard',{}).required?.includes(8);
   const width=mode?3:needVotes?4:12;
   for(let i=0;i<ids.length;i+=width){
    if(!alive())return;
    const batch=ids.slice(i,i+width);
    msg.textContent='扫描中 · '+i+' / '+ids.length+' · '+batch.map(x=>x.product).join('、')+(mode?' · 每品种 '+items.length+' 组':'');
    await pause();if(!alive())return;
    const loads=await Promise.allSettled(batch.map(x=>mode?ensureProducts([x.product],items.some(y=>y.cfg.analytics?.consensus)):needVotes||config.analytics?.consensus?ensureProducts([x.product],true):Promise.resolve()));
    if(!alive())return;
    if(settings.revision&&MQ.stamp()!==settings.revision)throw Error('扫描期间宏观数据已更新，请重新运行，避免混用不同版本。');
    for(const [j,x] of batch.entries()){
     if(!alive())return;
     try{
      if(loads[j].status==='rejected')throw Error(loads[j].reason?.message||'行情读取失败');
      const rows=mode?await runProduct(x.product,settings,alive):[current(x,params,date)];
      if(!alive())return;result.push(...rows);
     }catch(err){if(!alive())return;(err instanceof InsufficientSample?skipped:errors).push(x.product+' · '+err.message)}
     settings.done++;
    }
   }
   if(alive())finish(false);
  }catch(err){if(alive()){msg.textContent=err.message;form.querySelector('fieldset').disabled=false;q('gsCancel').hidden=true}}
 }
 form.onsubmit=run;
 host.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{if(mode!==+b.dataset.mode)show(+b.dataset.mode)});
 function basketBar(){
  const bar=q('poolBar'),target=q('poolHost');
  bar.innerHTML='<b>组合 · '+basket.size+' 个品种</b><button type="button" id="buildPool" '+(basket.size<2?'disabled':'')+'>组合回测</button><button type="button" id="clearPool">清空</button><small>勾选至少两个品种，同品种改选会替换原策略。'+(mode===0?'采用当前评分方案近 252 日。启用预算时沿用账户本金、风险比例、手续费、滑点及连亏设置，持仓与损益按历史重新计算。':mode>1?'仅使用共同验证段。':'采用所选策略的共同区间。')+(mode?'无成交、成交不完整或权益异常的结果仅供复盘。':'')+'</small><div class="poolChips"></div>';
  for(const [k,item] of basket){
   const b=document.createElement('button');b.type='button';b.textContent=k+' · '+(item.item?.name||'当前方案')+' ×';
   b.onclick=()=>{basket.delete(k);target.replaceChildren();draw()};bar.querySelector('.poolChips').append(b);
  }
  q('clearPool').onclick=()=>{basket.clear();target.replaceChildren();draw()};
  q('buildPool').onclick=async e=>{if(!siLevel(2))return alert('此功能需要 Pro 版');
   const control=e.currentTarget,chosen=[...basket.values()],active=()=>control.isConnected&&q('poolHost')===target;
   control.disabled=true;target.textContent='正在对齐行情、合约与信号…';
   try{
    await ensureProducts(chosen.map(x=>x.p),chosen.some(x=>(x.item?.cfg||settings.cfg).analytics?.consensus));
    if(!active())return;
    if(settings.revision&&MQ.stamp()!==settings.revision)throw Error('宏观版本已变化，请重新扫描');
    const sets=chosen.map(x=>{
     const points=mode?dataset[x.p].filter(r=>r[0]>=x.range[0]&&r[0]<=x.range[1]):dataset[x.p].slice(-252);
     if(points.length<2||points.at(-1)[0]!==settings.day)throw Error(x.p+' 行情不足或截止日不一致');
     const a=x.item||{cfg:settings.cfg,params:settings.params,name:'当前方案'};
     const series=scanSeries(x.p,a.cfg,points);
     if(mode){
      const r=axMetrics(series,a.params);
      if(x.blocked||rejection(r,1))throw Error(x.p+' 无完整有效成交，请重新扫描');
      if(r.rate!==x.rate||r.dd!==x.dd||r.trades.length!==x.n||r.equity.length!==x.days||r.markedThrough!==x.marked)throw Error(x.p+' 扫描依据已变化，请重新扫描');
     }
     return {a,series,k:x.p};
    });
    const first=sets.map(x=>x.series[0].day).sort().at(-1);
    const legs=sets.map(({a,series,k})=>Pool.freeze(k,a.name,a.cfg,a.params,series.filter(v=>v.day>=first)));
    if(legs.some(l=>l.rows.length<2))throw Error('共同区间不足两个交易日');
    Pool.show(target,legs,Pool.defaultsFor(settings.params),{market:account.generation||'local',mode:modes[mode],macro:MQ.stamp()||''});
    target.scrollIntoView({block:'start'});
   }catch(err){if(active())target.textContent=err.message}finally{control.disabled=basket.size<2}
  };
 }
 function draw(){
  const filter=q('gsFilters'),side=filter.querySelector('[name=side]').value,sort=filter.querySelector('[name=sort]').value;
  const score=x=>(sort==='gain'&&x.blocked)||x[sort==='strength'?'score':sort]==null?-Infinity:sort==='strength'?Math.abs(x.score-50):sort==='change'?Math.abs(x.change):sort==='dd'?-x.dd:x[sort]??-Infinity;
  const good=x=>mode?!x.blocked&&!x.flag&&x.rate>0:x.reason==='通过';
  const rows=result.filter(x=>(side==='All'||side==='active'&&['Buy','Sell'].includes(x.state)||side===x.state)&&(!q('gsGood').checked||good(x))).sort((a,b)=>(mode?Number(!!a.flag)-Number(!!b.flag):0)||score(b)-score(a));
  const shown=rows.slice(page*12,page*12+12);
  const heads=mode?['品种','策略','最新信号',...(mode>1?['验证收益','增量（百分点）','训练收益']:['收益率']),'最大回撤','交易','胜率','夏普','状态']:['品种','信号','综合分','日变化','前日','止损','止盈','手数上限','风控'];
  const values=(x,raw=false)=>{
   const fmt=raw?pct:money;
   const first=raw?label(x.p):'<button class="gsPick" data-row="'+shown.indexOf(x)+'" aria-pressed="'+(selected===x)+'">'+esc(names(x.p))+'<small>'+esc(x.code||x.q.code)+'</small></button>';
   const state=raw?x.state:tag(x.state);
   return mode?[first,raw?x.item.name:esc(x.item.name),state,fmt(x.rate),...(mode>1?[(x.blocked?'—':signedNumber(x.gain)),fmt(x.train.rate)]:[]),pct(x.dd),x.n,pct(x.win),number(x.sharpe),x.flag||'完成']:
    [first,state,number(x.score),x.change==null?'—':signedNumber(x.change),x.prev,quote(x.a.stop),quote(x.a.target),x.a.lots??'—',x.reason==='通过'?(x.a.fromDraft?'草稿通过':'预算通过'):x.reason];
  };
  q('gsExport').onclick=()=>{if(!siLevel(2))return alert('此功能需要 Pro 版');
   const cell=v=>{let s=String(v);if(/^[\s]*[=+@-]/.test(s)&&!/^[-+]\d+(\.\d+)?%?$/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
   const csv=[['交易日','合约','起始日','估值截止日','实际天数',...heads],...rows.map(x=>[x.q?.day||x.range[1],x.q?.code||x.code,x.range?.[0]||'',x.marked||'',x.days||'',...values(x,true)])].map(row=>row.map(cell).join(',')).join('\r\n');
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));a.download=modes[mode]+'-'+date+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  if(!shown.includes(selected))selected=shown[0];
  q('gsTable').innerHTML='<div class="gsPages"><span>'+date+' · '+rows.length+' 条 · '+(mode?'点品种看曲线':'按品种查看依据')+'</span><button '+(page?'':'disabled')+'>上一页</button><span>'+(page+1)+' / '+Math.max(1,Math.ceil(rows.length/12))+'</span><button '+((page+1)*12<rows.length?'':'disabled')+'>下一页</button></div>'+(rows.length?table(['组合',...heads],shown.map((x,i)=>['<input type="checkbox" class="poolPick" aria-label="选择 '+esc(x.p+' '+(x.item?.name||'当前方案'))+'" data-index="'+i+'" '+(x.blocked?'disabled title="'+esc(x.blocked)+'"':basket.get(x.p)===x?'checked':'')+'>',...values(x)])):'<p>没有符合筛选条件的结果。</p>');
  q('gsTable').querySelectorAll('.gsPages button').forEach((b,i)=>b.onclick=()=>{page+=i?1:-1;draw()});
  q('gsTable').querySelectorAll('.gsPick').forEach(b=>b.onclick=()=>{selected=shown[+b.dataset.row];draw();q('gsDetail').scrollIntoView({block:'start'})});
  basketBar();
  q('gsTable').querySelectorAll('.poolPick').forEach(b=>b.onchange=()=>{
   const x=shown[+b.dataset.index];
   if(x.blocked){b.checked=false;return}
   if(b.checked)basket.set(x.p,x);else basket.delete(x.p);
   q('poolHost').replaceChildren();
   q('gsTable').querySelectorAll('.poolPick').forEach(box=>{const row=shown[+box.dataset.index];box.checked=basket.get(row.p)===row});
   basketBar();
  });
  detail(selected);
 }
 function detail(x){
  const el=q('gsDetail');el.replaceChildren();if(!x)return;
  const p=x.p;
  if(!mode){
   el.innerHTML='<h3>'+esc(label(p))+'　'+tag(x.state)+'</h3><p>'+x.q.day+' · '+esc(x.q.code)+' · 收盘 '+quote(x.q.bars[0][3])+(x.a.entry?' · 测算入场 '+quote(x.a.entry):'')+' · '+esc(x.reason)+(x.a.fromDraft?' · 已核对手工草稿':' · 仅预算测算')+' · 宏观来源 '+esc(x.macro)+'</p><p>'+(x.a.name?esc(x.a.name)+' · '+esc(x.a.explanation||x.a.reason)+' · '+esc(x.a.reason)+(x.a.stop?' · 单手风险 '+number(x.a.risk)+' 元 · '+(x.a.budget?'净盈亏比 ':'毛盈亏比 ')+exitRatio(x.a.ratio):''):'当前没有完整的方向信号。')+'</p><div class="gsLinks"><a href="#contract/'+x.q.code+'">品种详情</a><a href="#macro/scores/'+p+'">宏观依据</a><a href="#lab/'+p+'">模拟复盘</a><a href="#risk/budget">风险预算</a></div>';
   if(['Buy','Sell'].includes(x.state)){
    const link=el.querySelector('.gsLinks a');
    link.onclick=e=>{
     if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
     const signalPlan={code:x.q.code,day:x.q.day,state:x.state,stop:x.a.stop,target:x.a.target,name:x.a.name,reason:x.reason};
     const clear=()=>{if(location.hash!==link.hash)delete lab.scanExit};
     lab.scanExit=signalPlan;window.addEventListener('hashchange',clear,{once:true});
    };
   }
   return;
  }
  const {item,range}=x;
  if(settings.revision&&MQ.stamp()!==settings.revision){el.textContent='宏观版本已更改，请重新扫描。';return}
  const rows=dataset[p].filter(r=>r[0]>=range[0]&&r[0]<=range[1]);
  const series=scanSeries(p,item.cfg,rows),r=axMetrics(series,item.params);
  if(r.rate!==x.rate||r.dd!==x.dd||r.trades.length!==x.n||r.equity.length!==x.days||r.markedThrough!==x.marked){el.textContent='行情或评分已变化，请重新扫描后再复盘。';return}
  const plots=[curveRun(mode===1?'策略':'验证',series,r)];
  if(mode>1){
   const baseline=scanSeries(p,settings.cfg,rows);
   plots.push(curveRun('当前方案',baseline,axMetrics(baseline,settings.params)));
  }
  el.innerHTML='<h3>'+esc(label(p))+'　'+esc(item.name)+'</h3><p>'+esc(modelName(item.cfg))+' · '+item.cfg.cutoff+' / '+(100-item.cfg.cutoff)+' · '+esc(exitRuleText(item.params))+' · 最多 '+item.params.hold+' 日</p><p>'+range.join(' 至 ')+' · '+item.params.capital+' 元 · '+sizingText(item.params)+' · 往返 '+item.params.fee+' 基点 · 净盈亏 '+number(r.net)+' 元</p>'+
   '<p>最新宏观来源 · '+esc(series.at(-1).source||'未记录')+' · '+series.length+' 日中 '+series.filter(v=>/沿用人工|采用中性/.test(v.source)).length+' 日使用宏观回退。'+(x.flag?'状态 · '+esc(x.flag):'')+'</p>'+
   (mode>1?'<p>训练 '+x.first+' 至 '+x.end+' · '+x.grid.length+' 组，'+x.grid.filter(a=>a.eligible).length+' 组合格 · 验证基准 '+pct(x.baseline.rate)+'，增量 '+(x.blocked?'—':signedNumber(x.gain))+' 个百分点。</p>':'')+
   '<div id="gsChart"></div><button id="gsReview">带入模拟复盘 →</button>';
  returnChart(q('gsChart'),{[p]:plots},p,mode>1?'验证段收益对照':'策略收益曲线');
  const facts={product:p,range,market:account.generation||'local',params:item.params,config:item.cfg,version:scoreVersion(item.cfg),samples:series.map(axSnapshot),net:r.net,dd:r.dd,win:r.win,count:r.trades.length,neutralMacro:!!item.cfg.neutralMacro};
  if(mode>1)facts.selection=structuredClone({
   mode:modes[mode],goal:settings.f.goal,min:Number(settings.f.min),train:[x.first,x.end],validation:range,
   baseline:x.baseline,baseConfig:settings.cfg,baseParams:settings.params,gain:x.gain,selected:item.name,
   revision:settings.revision||'',grid:x.grid.map((row,i)=>{
    const {params,cfg}=settings.items[i];
    return {...row,params,model:modelName(cfg),weights:cfg.weights,cutoff:cfg.cutoff};
   })
  });
  if(!x.blocked&&!rejection(r,1))strategySaveButton(q('gsReview'),facts);
  q('gsReview').onclick=()=>{
   const original={...lab.params},offset=window.scrollY;
   const back=()=>{
    clearStudy();lab.params=original;lab.page='全局扫描';studyNav();
    history.replaceState(null,'','#lab/scan');$('labBody').replaceWith(host);
    detail(x);window.scrollTo(0,offset);
   };
   clearStudy();lab.product=p;lab.page='模拟复盘';lab.range=range.slice();lab.params={...item.params};lab.source={facts,back,sourceName:'全局扫描 · '+item.name,neutral:facts.neutralMacro};
   history.replaceState(null,'','#lab/'+p);renderLab();window.scrollTo(0,0);
  };
  if(mode>1)scanHeatmap(el,x.grid,mode);
  if(mode>1)el.insertAdjacentHTML('beforeend','<details><summary>全部训练组合 · '+x.grid.length+'</summary>'+table(['组合','训练收益','回撤','交易','夏普','状态'],[...x.grid].sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.value-a.value).map(a=>[esc(a.name),pct(a.rate),pct(a.dd),a.n,number(a.sharpe),a.eligible?'合格':a.why]))+'</details>');
 }
 const target=location.hash.split('/')[2];
 show(({params:2,strategy:3,build:1})[target]||0);
 if(target==='build')q('gsHint').textContent='运行策略筛选，勾选至少两个不同品种后进入共享账户组合回测。';
}


function scanHeatmap(el,grid,mode){
 const esc=escapeHtml,pct=v=>Number.isFinite(v)?number(v)+"%":"—";
 const rows=grid.filter(r=>r.axes);
 if(!rows.length)return;
 const panel=document.createElement('div');panel.className='scanHeat';
 const values=i=>[...new Set(rows.map(r=>r.axes[i]))].sort((a,b)=>typeof a==='number'?a-b:a.localeCompare(b));
 const peak=Math.max(.01,...rows.filter(r=>r.eligible).map(r=>Math.abs(r.rate)));
 panel.innerHTML='<h3>训练段收益率热力图</h3><label>'+(mode===2?'持有上限（日）':'权重偏好')+'<select></select></label><div class="corrScroll"></div><p role="status"></p>';
 const pick=panel.querySelector('select'),target=panel.querySelector('div'),msg=panel.querySelector('p');
 for(const v of values(2))pick.add(new Option(String(v),String(v)));
 function draw(){
  const cols=values(1),matrix=rows.filter(r=>String(r.axes[2])===pick.value);
  target.innerHTML='<table><thead><tr><th>'+(mode===2?'止损 / 止盈 ATR':'模型 / 阈值')+'</th>'+cols.map(v=>'<th>'+esc(String(v))+'</th>').join('')+'</tr></thead><tbody></tbody></table>';
  msg.textContent='红盈绿亏，灰色为零。点击数值查看样本和回撤，— 表示缺少合格结果。';
  for(const y of values(0)){
   const tr=target.querySelector('tbody').insertRow();tr.insertCell().textContent=y;
   for(const x of cols){
    const r=matrix.find(r=>r.axes[0]===y&&r.axes[1]===x),cell=tr.insertCell();
    if(!r){cell.textContent='—';continue}
    const btn=document.createElement('button'),color=corrColor(r.eligible?r.rate/peak:0);
    btn.type='button';btn.className='heatCell';btn.style.background='rgb('+color.join(',')+')';btn.style.color=heatInk(color);
    btn.textContent=r.eligible?pct(r.rate):'—';btn.setAttribute('aria-label',r.name+' '+btn.textContent);
    btn.onclick=()=>msg.textContent=r.name+' · '+r.n+' 笔 · 回撤 '+pct(r.dd)+' · '+(r.eligible?'收益 '+pct(r.rate):r.why);
    cell.append(btn)
   }
  }
 }
 pick.onchange=draw;draw();el.append(panel)
}
