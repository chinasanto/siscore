const readLocal=(key,fallback)=>{
 try{
  const value=JSON.parse(profileStore.getItem(key));
  if(key==='cta-budget'){
   if(value?.disabled)return fallback;
   if(value==null)return {...accountDefaults,asOf:universe[0]?.day||'',estimated:true};
  }
  return value??fallback;
 }catch{return fallback}
};
const writeLocal=(key,data)=>profileStore.setItem(key,JSON.stringify(data));
let barsIndex,barRequest;
async function loadRuleBars(){
 if(barsIndex)return;
 barRequest??=fetch('/rule-bars.json').then(r=>{if(!r.ok)throw Error('历史数据不可用');return r.json()}).then(data=>{
  barsIndex=new Map();
  for(const [p,[bars,indices]] of Object.entries(data)){
   dataset[p]?.forEach(([day,code],i)=>barsIndex.set(code+'/'+day,[bars[code],indices[i]]));
  }
 }).catch(err=>{barRequest=null;throw err});
 return barRequest;
}
function studyBars(code,day){
 const item=barsIndex?.get(code+'/'+day);if(!item)return null;
 const [bars,i]=item;return bars.slice(0,i+1).reverse();
}
function alerts(rows){
 const bell=$('bell'),box=$('inbox'),day=universe[0]?.day;if(!bell||!day)return;
 const list=[],seen=new Set(readLocal('desk-read',[]));
 const add=(code,msg,href)=>list.push({id:day+'/'+code,msg,href});
 for(const {product:p,last:l,prev:v,change} of rows){
  if(!favorites.includes(p))continue;
  const link='#lab/attribution/'+p+'/'+day+'/latest';
  if(l.signal!==v.signal)add(p+l.signal,l.code+'　'+v.signal+' → '+l.signal+' · '+number(l.score)+' 分',link);
  else if(Math.abs(change)>=10)add(p+'delta'+l.score,l.code+'　变分 '+signedNumber(change),link);
  if(l.code!==v.code)add(p+'roll',p+' 主力换月　'+v.code+' → '+l.code,'#risk/rollover/'+p);
 }
 for(const q of universe.filter(q=>q.dominant&&favorites.includes(q.product))){
  if(!q.bars[0][4])add(q.code+'vol',q.code+' 当日无成交','#contract/'+q.code);
  if(!evaluate(assessment(q)).complete)add(q.code+'missing',q.code+' 评分待补全','#contract/'+q.code);
 }
 const guard=riskBudget(day);
 if(axWarning(guard))add('budget/'+axWarning(guard),guard.stale?'预算待重新确认':guard.paused?'连亏冷静期':'风险预算预警 · 单笔可用 '+money(guard.available)+' 元','#risk/budget');
 const latestDate=new Date(Date.now()+8*3600000);
 if(latestDate.getUTCHours()>=17&&latestDate.getUTCDay()%6&&day<latestDate.toISOString().slice(0,10))add('data','日线尚未更新 · 最近数据 '+day,account.admin?'#data':'#');
 const count=list.filter(n=>!seen.has(n.id)).length,b=bell.querySelector('b');
 b.hidden=!count;b.textContent=count>99?'99+':count;bell.setAttribute('aria-label','重要提醒，'+count+' 条未读');
 box.innerHTML='<div><strong>重要提醒</strong><button id="readAll">全部已读</button></div><small>自选 · '+day+' · 信号切换、变分 ≥ 10、换月与数据异常</small>';
 const mark=()=>{writeLocal('desk-read',[...seen].slice(-500));alerts(rows)};
 $('readAll').onclick=()=>{list.forEach(n=>seen.add(n.id));mark()};
 if(!list.length)box.insertAdjacentHTML('beforeend','<p>暂无重要变化</p>');
 for(const n of list){const a=document.createElement('a');a.textContent=n.msg;a.href=n.href;a.className=seen.has(n.id)?'seen':'';a.onclick=()=>{seen.add(n.id);mark();box.hidden=true;bell.setAttribute('aria-expanded','false')};box.append(a)}
 bell.onclick=()=>{box.hidden=!box.hidden;bell.setAttribute('aria-expanded',String(!box.hidden))};
}
function closeInbox(){document.getElementById('inbox').hidden=true;document.getElementById('bell').setAttribute('aria-expanded','false')}
document.addEventListener('click',e=>{if(!e.target.closest('#inbox,#bell')&&!document.getElementById('inbox').hidden)closeInbox()},{capture:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeInbox()});
const safe=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const money=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:2}):'—';
const pct=v=>Number.isFinite(v)?(v*100).toFixed(2)+'%':'—';
function field(id,label,value='',type='number',extra=''){
 return '<label>'+label+'<input id="'+id+'" name="'+id+'" type="'+type+'" '+(type==='number'?'step="any" ':'')+extra+' value="'+safe(value)+'"></label>';
}
function choose(id,label,choices){
 return '<label>'+label+'<select id="'+id+'" name="'+id+'">'+choices.map(([k,v])=>'<option value="'+safe(k)+'">'+safe(v)+'</option>').join('')+'</select></label>';
}
function mode20(rows){
 const last=rows.slice(-20),wins=last.filter(x=>x.net>0),losses=last.filter(x=>x.net<0);
 const avg=items=>items.reduce((s,x)=>s+x.net,0)/items.length;
 const ratio=wins.length&&losses.length?avg(wins)/-avg(losses):null;
 const rate=last.length===20?wins.length/20:null;
 const big=last.some(x=>x.capital>0&&-x.net/x.capital>.05);
 const mode=rate==null?'':rate<.30&&big?'C':ratio!==null&&rate>.45&&ratio>2?'A':ratio!==null&&rate>=.30&&rate<=.40&&ratio<1.5?'B':'';
 return {rate,ratio,big,mode,count:last.length};
}
function excelPlan(x,mode){
 const a=x.slice(0,2).reduce((a,b)=>a+b,0),b=x[2]+x[3]+x[4],c=Math.max(x[5],x[6])+x[7]+x[8],score=rounded(a+b+c);
 const band=score>=95?25:score>=90?20:score>=80?15:score>=70?10:0;
 const op=score>=90?'高确定性，坚决入场':score>=80?'可入场，分批建仓':score>=70?'试仓观察，轻仓':'继续等待，不入场';
 return {a,b,c,score,band,op,cap:({A:80,B:50,C:20})[mode]||0};
}
const planKeys=['宏观方向','硬逻辑','均线方向','收盘站位','均线排列','A 组企稳','B 组突破','成交量','盘口开平'];
function executionKey(q){return 'excel/'+(modelKey(config)==='excel'?'':modelKey(config)+'/')+q.code+'/'+q.day}
function executionLimits(q,decision,side,r,actual,valid,xs,globalBudget,val,formValid){
  const num=k=>val(k)===''?NaN:Number(val(k)),m=val('xMode');
  const capital=num('xMoney'),price=num('xPrice'),stop=num('xStop'),lev=num('xLeverage'),risk=num('xRisk')/100,d=Number(val('xSide'));
  const loss=Math.abs(price-stop),move=loss/price,unit=num('xLot')||price*q.multiplier/lev,cap=risk/(move*lev),fund=capital*cap;
  const modeCap=num('xModeCap'),share=num('xShare'),modeOK=m&&modeCap>=({A:60,B:40,C:0})[m]&&modeCap<=r.cap;
  const usedPct=Math.max(num('xUsed'),100*(globalBudget?.usedMargin??0)/capital);
  const possible=Math.max(0,Math.min(cap,r.band/100,(modeCap-usedPct)/100));
  const budget=budgetLimit(q,loss*q.multiplier,globalBudget,price);
  const maxLots=Math.floor(Math.min(possible*capital/unit,capital*risk/(budget?.risk??(loss*q.multiplier)),budget?budget.lots:Infinity)+1e-9);
  const lots=Math.floor(share/100*capital/unit+1e-9);
  const pass=lots>=1&&lots*loss*q.multiplier<=capital*risk+1e-6;
  const why=[];
  const checks=axChecklist(q,decision,d,price,num('xTarget'),loss,lots,maxLots,budget,why);

  {
   if(!budget)why.push('未确认当日风险预算');
   if(!d||!decision.complete||side!==(d>0?'Buy':'Sell'))why.push('综合信号与拟交易方向未确认');
   if(!decision.pass)why.push('评分明细的止损检查未通过');
  }
  if(budget){
   if(budget.estimated)why.push('默认测算，持仓风险待确认');
   if(budget.stale)why.push('风险预算需按当前交易日重新确认');
   if(budget.capital!==capital)why.push('账户权益与预算不一致');
   if(lots>budget.lots||budget.lots<1)why.push(budget.paused?'连亏冷静期':'风险或敞口限额不足');
   if((!num('xTarget')&&budget.ratio>0)||(num('xTarget')&&((num('xTarget')-price)*d*q.multiplier-budget.cost)/budget.risk<budget.ratio))why.push('净盈亏比不足或缺少目标价');
  }
  if(!val('xUser').trim())why.push('请填写评分人');
  if(!val('xOrderDay')||val('xOrderDay')<val('xDay'))why.push('计划下单日期不得早于评分日期');
  if(!formValid)why.push('原表必填字段缺失或格式不符');
  if(val('xDay')!==q.day)why.push('当前行情与评分日期不同，历史记录须复核');
  if(!q.bars[0][4])why.push('当日无成交');
  else if(q.bars[0][1]===q.bars[0][2])why.push('一价日无法确认成交');
  if(!independent(config)&&(!valid||!val('xFlow')||xs[8]>0&&val('xFlow')!==val('xSide')))why.push('评分或盘口待确认');
  if(!val('xReason').trim()&&r.a>0)why.push('补充基本面逻辑');
  if(val('xTech')!=='yes')why.push('技术止损未通过');
  if(!(price>0&&stop>0&&loss>0&&(price-stop)*d>0))why.push('止损价无效');
  if(val('xTarget')&&(num('xTarget')-price)*d<=0)why.push('止盈方向无效');
  if(!modeOK||m!==actual.mode&&!val('xMemo').trim())why.push('核对模式、上限及人工依据');
  if(!r.band&&!independent(config))why.push('评分不足 70');
  if(globalBudget?.usedMargin>0&&share+usedPct>modeCap+1e-8)why.push('已占保证金与拟分配仓位超过模式上限');
  if(!pass||!(share<=possible*100+1e-8&&lots<=maxLots))why.push('拟仓不足一手、超限或止损风险未通过');
  const usable=Number.isFinite(cap)&&cap>0&&price>0&&stop>0&&lev>=1&&risk>=.0001&&risk<=1&&unit>0;
  if(!Number.isInteger(num('xPlatform')))why.push('平台天数须为整数');
  if(!usable)why.push('检查资金与风险输入');
  if([price,stop,num('xTarget')].some(v=>Number.isFinite(v)&&Math.abs(v/q.tick-Math.round(v/q.tick))>1e-6))why.push('价格未对齐最小价位');
  return {checks,budget,cap,fund,unit,move,maxLots,lots,why,usable,usedPct,modeOK,possible,loss};
}
// Recheck the saved plan without changing the form or the user's stored values.
function scanDraftLimits(q,decision,side,plan){
 const f=readLocal(executionKey(q),null);
 if(!f||f.autoDirection||!Object.keys(f).length)return null;
 const fail=reason=>({lots:0,reason});
 if(+f.xSide!==(side==='Buy'?1:-1)||f.xDay!==q.day||+f.xPrice!==(plan.entry??q.bars[0][3])||+f.xStop!==plan.stop||+f.xTarget!==plan.target)
  return fail('草稿与扫描不一致');
 const budget=plan.budget,actual=mode20(readLocal('desk-fills',[]).filter(t=>t.date<=q.day));
 const data={xPlatform:5,...f,xMoney:budget.capital,xRisk:budget.tradePct};
 const val=k=>String(data[k]??'');
 const xs=maxima.map((_,i)=>val('x'+i)===''?NaN:+val('x'+i));
 const r=excelPlan(xs.map(x=>Number.isFinite(x)?x:0),f.xMode);
 const valid=independent(config)?decision.complete:!!f.xFlow&&xs.every((v,i)=>v>=0&&v<=maxima[i]);
 if(independent(config))r.band=referenceBand(decision.score,true);
 const formValid=valid&&+f.xLeverage>=1&&+f.xUsed>=0&&+f.xUsed<=100&&val('xUsed')!==''&&
   (!val('xLot')||+f.xLot>0)&&+data.xPlatform>=5&&+data.xPlatform<=40&&(!val('xLevel')||+f.xLevel>0);
 const result=executionLimits(q,decision,side,r,actual,valid,xs,budget,val,formValid);
 if(!result.why.length)return {lots:result.lots,reason:'通过'};
 if(result.why[0]==='可用手数足够未通过'){
  if(result.modeOK&&+f.xShare+result.usedPct>+f.xModeCap+1e-8)return fail('草稿 · 超过模式仓位上限');
  return fail(result.lots<1?'草稿 · 拟仓不足一手':'草稿 · 拟仓超过可用手数');
 }
 return fail('草稿 · '+result.why[0]);
}
function referenceBand(score,ok){
 const strength=score==null?0:Math.max(score,100-score);
 return !ok?0:strength>=95?25:strength>=90?20:strength>=80?15:10;
}
function execution(q){
 const host=$('execution'),dir=0;
 let scanExit=lab.scanExit?.code===q.code&&lab.scanExit.day===q.day?lab.scanExit:null;delete lab.scanExit;
 let scanNotice='';
 const formId=executionKey(q);
 const allRecords=readLocal('desk-plans',[]),records=allRecords.filter(a=>(a.result.model||'excel')===modelKey(config)),formDraft=readLocal(formId,{});
 const ledger=readLocal('desk-fills',[]);
 let actual=mode20(ledger.filter(t=>t.date<=q.day));
 host.innerHTML=`<section class="excel"><h2>执行条件核对</h2>
 <p>这里按所选多空方向检查入场条件，得分越高代表符合的条件越多。顶部综合分用于判断方向。保存计划不会下单。</p>
 <details id="xAdvanced"><summary>高级设置与原表核对</summary><form id="execForm"><div class="form">${choose('xSide','评估方向',[[0,'观望'],[1,'多头'],[-1,'空头']])}${field('xUser','评分人','','text','required maxlength="40"')}${field('xDay','评分日期',q.day,'date','required')}${field('xOrderDay','计划下单日期',orderDate(q),'date','required')}</div>
 <div id="xSummary" class="labStats"></div><p id="xPending"></p>
 <details><summary>01　核对信号与否决条件</summary>
 <fieldset id="excelEntry" style="border:none;padding:0;margin:0"><div class="form">${choose('xDays','关键位确认天数',[[3,'3 天'],[2,'2 天'],[4,'4 天']])}${field('xLevel','支撑或压力价（可指定）','','number','min="0.000001"')}${field('xPlatform','平台天数',5,'number','min="5" max="40" required')}${choose('xFlow','盘口开平性质',[['','待核实'],['1','多开主导上涨'],['-1','空开主导下跌'],['0','无明确主导']])}</div>
 <button type="button" id="xAuto">按行情与方向重新填分</button><p id="xBasis"></p>
 <div class="form">${planKeys.map((k,i)=>field('x'+i,k+' / '+maxima[i],'','number','required min="0" max="'+maxima[i]+'"')).join('')}</div>
 <small>宏观按品种设置预填，需核对一个月方向无矛盾、至少一条硬逻辑。A、B 只取较高分。盘口未核实不自动得分。</small></fieldset>
 ${field('xReason','一个月方向与基本面硬逻辑','','text','maxlength="500"')}
 ${choose('xTech','技术止损多根 K 线或多周期验证',[['','待确认'],['yes','通过'],['no','否决']])}</details>

 <details><summary>02　用近 20 笔交易评估仓位模式</summary><div id="xModeInfo"></div>
 <div class="form">${choose('xMode','采用模式',[['','待判断'],['A','A 趋势 / 顺风 · 60%–80%'],['B','B 震荡 / 逆风 · 40%–50%'],['C','C 危险 / 休眠 · 0%–20%']])}${field('xModeCap','模式上限 %','','number','min="0" max="80"')}${field('xUsed','已占用总仓 %',0,'number','required min="0" max="100"')}${field('xMemo','模式备注 / 人工判定依据','','text')}</div>
 <small>A 为胜率 &gt;45% 且盈亏比 &gt;2，B 为胜率 30%–40% 且盈亏比 &lt;1.5，C 为胜率 &lt;30% 且有单笔亏损 &gt;5%。不足 20 笔或未命中时可手动选定并备注。</small>
 <p><button type="button" onclick="openCtaTools(&quot;fills&quot;)">导入已平仓交易</button></p></details>
 <details><summary>03　交易计划与总仓测算</summary>
 <div class="form">${field('xMoney','总资金（元）',riskBudget(q.day)?.capital??accountDefaults.capital,'number','readonly required min="1"')}${field('xRisk','单笔风险上限 %',riskBudget(q.day)?.tradePct??accountDefaults.tradePct,'number','readonly required min="0.01" max="100"')}${field('xLeverage','杠杆倍数',10,'number','required min="1"')}${field('xPrice','建仓均价',q.close,'number','required min="0.000001"')}${field('xStop','止损价','','number','required min="0.000001"')}${field('xTarget','止盈价','','number','min="0.000001"')}${field('xLot','每手占用资金（元，留空推算）','','number','min="0.000001"')}${field('xShare','拟分配仓位 %',0,'number','required min="0" max="100"')}</div>
 <button id="xUse" type="button">带入 ATR 止盈止损</button>
 <div class="form">${field('xBuild','建仓计划','分批建仓','text')}${field('xProfit','止盈设置','','text')}${field('xProtect','止损设置','','text')}${field('xInvalid','逻辑失效 / 平仓条件','','text')}</div>
 <div id="xSizing"></div><small>按原表以元计算。每手占用默认按均价 × 合约乘数 ÷ 杠杆估算，可改填实际值。总仓、品种和止损上限取最小值。启用风险预算后额外约束手续费和滑点，跳空损失可能超过估算。</small></details>
 <div class="planActions"><button type="submit">保存执行计划</button></div><p id="xMsg" role="status"></p></form></details> <details><summary>04　已保存的执行计划（${records.length}）</summary><div id="xHistory"></div></details></section>`;
 const form=$('execForm'),num=k=>$(k).valueAsNumber,values=()=>Object.fromEntries(new FormData(form));
 if(independent(config)){
  $('excelEntry').hidden=$('excelEntry').disabled=true;
  host.querySelector('h2').textContent='交易执行 · '+modelName(config);
  host.querySelector('p').textContent='按当前综合分和所选方向检查信号。仓位上限按信号距中性程度分档，止损另行审核。';
 }
 host.querySelector('h2').remove();host.querySelector('p').remove();
 $('xAdvanced').insertAdjacentHTML('beforebegin','<div id="xQuick"></div>');
 $('xUser').value=(account.email||'访客').slice(0,40);
 $('xReason').placeholder='填写已核实的基本面依据';
 $('x0').placeholder='待评方向';$('x1').placeholder='待评逻辑';$('x8').placeholder='待核实开平';
 $('xSide').value=dir;$('xMode').value=actual.mode;
 const modeLimit=()=>{const m=$('xMode').value;$('xModeCap').value=({A:80,B:50,C:20})[m]??''};
 modeLimit();
 $('xModeInfo').textContent='已平仓 '+actual.count+' / 20 笔 · 胜率 '+pct(actual.rate)+' · 盈亏比 '+money(actual.ratio)+' · '+(actual.mode?'模式 '+actual.mode:'待判断')+(actual.big?' · 出现单笔亏损超过 5%':'');
 function auto(){
  const d=+$('xSide').value,n=+$('xDays').value,k=num('xPlatform');
  if(!d){
   maxima.forEach((_,i)=>$('x'+i).value='');
   $('xLevel').placeholder='等待方向信号';
   $('xBasis').textContent='当前无交易方向，暂停原表核对。';
   return;
  }
  if(!(Number.isInteger(k)&&k>=5&&k<=40))return;
  const bars=q.bars,prev=bars[1],recent=bars.slice(0,n),base=bars.slice(n,n+5),[o,h,l,c,v]=bars[0];
  const level=num('xLevel')||(d>0?Math.min(...base.map(b=>b[2])):Math.max(...base.map(b=>b[1])));
  $('xLevel').placeholder='自动 '+money(d>0?Math.min(...base.map(b=>b[2])):Math.max(...base.map(b=>b[1])));
  const platform=levels(bars,k),line=num('xLevel')||(d>0?platform?.top:platform?.bottom);
  const tech=marketConditions(bars,{days:n,platform:k,level:num('xLevel')});
  const stable=tech[3]===(d>0?100:0);
  const broken=tech[4]===(d>0?100:0);
  const macro=macroInput(q,q.day),raw=[...macro.values,...tech.slice(0,3)];
  const scores=raw.map((v,i)=>v==null||i<2&&(macro.missing?.[i]||macro.source==='默认中性'||macro.source.includes('采用中性')||macro.source==='部分默认中性'&&saved[key(q)]?.points[i]==null)?'':rounded(maxima[i]*Math.max(0,d*(v-50)/50)));
  scores.push(base.length===5?stable?30:0:'',platform?broken?30:0:'',prev?v>=prev[4]&&v>0?5:0:'',$('xFlow').value===''?'':+$('xFlow').value===d?10:0);
  scores.forEach((v,i)=>$('x'+i).value=v);
  $('xBasis').textContent='企稳参考 '+money(level)+' · 突破参考 '+money(line)+' · 小实体 ≤ 40%，触位容差 0.5%，平台振幅 ≤ 5%，量比 > 1.2。可人工调整。';
 }
 function calculate(){
  actual=mode20(ledger.filter(t=>t.date<=$('xDay').value));
  $('xModeInfo').textContent='已平仓 '+actual.count+' / 20 笔 · 胜率 '+pct(actual.rate)+' · 盈亏比 '+money(actual.ratio)+' · '+(actual.mode?'模式 '+actual.mode:'待判断')+(actual.big?' · 出现单笔亏损超过 5%':'');
  const xs=maxima.map((_,i)=>num('x'+i)),m=$('xMode').value,r=excelPlan(xs.map(x=>Number.isFinite(x)?x:0),m);
  const decision=evaluate(draft()),side=decision.complete?signal(decision.score,config.cutoff):'待评';
  if(independent(config)){
   const ok=Number($('xSide').value)!==0&&side===(+$('xSide').value>0?'Buy':'Sell');
   const [a,b,c]=decision.dimensions;
   Object.assign(r,{a,b,c,score:decision.score,band:referenceBand(decision.score,ok),op:ok?'方向匹配':'等待方向确认'});
  }
  const valid=independent(config)?decision.complete:!!$('xFlow').value&&xs.every((v,i)=>v>=0&&v<=maxima[i]);
  const missing=xs.flatMap((x,i)=>Number.isFinite(x)?[]:[planKeys[i]]);
  $('xPending').innerHTML=independent(config)?'':('综合分判断方向，原表核对分只统计该方向满足的入场条件。<br>方向评分 '+number(decision.score)+' · '+side+(+$('xSide').value?'　当前按'+(+$('xSide').value>0?'多头':'空头')+'核对':'　观望')+' · '+safe(macroInput(q,q.day).source)+(missing.length?'　待确认 '+safe(missing.join('、'))+'。未填项不算零分。 <a href="#settings/manual">设置宏观分 →</a>':'')+'<br>日线增仓方向仅供参考，无法判定真实盘口开平。');
  $('xSummary').innerHTML=(independent(config)?[['宏观',r.a],['中观',r.b],['微观',r.c],['综合分',r.score??'待评'],['品种上限',valid?r.band+'%':'待确认']]:[['基本面 / 25',xs.slice(0,2).every(Number.isFinite)?r.a:'待确认'],['中期 / 30',xs.slice(2,5).every(Number.isFinite)?r.b:'待确认'],['短期 / 45',xs.slice(5).every(Number.isFinite)?r.c:r.c+'（部分）'],[valid?'原表核对分 / 100':'原表已确认分',xs.some(Number.isFinite)?r.score:'待确认'],['品种上限',valid?r.band+'%':'待确认']]).map(([k,v])=>'<div><small>'+k+'</small><strong>'+money(v).replace('—',String(v))+'</strong></div>').join('');
  if(!+$('xSide').value){
   $('xSummary').replaceChildren();
   $('xPending').textContent='当前观望，暂停入场核对。';
  }
  const globalBudget=riskBudget(q.day);if(globalBudget){$('xMoney').value=globalBudget.capital;$('xRisk').value=globalBudget.tradePct}
  const {checks,budget,cap,fund,unit,move,maxLots,lots,why,usable,usedPct,modeOK,possible,loss}=executionLimits(q,decision,side,r,actual,valid,xs,globalBudget,k=>$(k).value,form.checkValidity());
  $('xSizing').innerHTML='<p>'+modelName(config)+' · '+(valid?r.op:'待补分')+'</p><p>止损波幅 '+pct(move)+' · 风险仓位上限 '+(usable?pct(cap):'—')+' · 原表风险推算金额（未扣占用） '+(usable?money(fund):'—')+' 元 · 原表手数 '+(usable?money(fund/unit):'—')+'</p><p>已占仓位 '+money(usedPct)+'% · 剩余模式额度 '+(usable&&modeOK?money(Math.max(0,num('xModeCap')-usedPct)*num('xMoney')/100):'—')+' 元 · 综合上限 '+(usable&&modeOK?pct(possible):'—')+' · 限额内最多 '+(usable&&modeOK?maxLots:'—')+' 手 · 拟分配 '+money(lots)+' 手 · 止损损失 '+money(lots*loss*q.multiplier)+' 元</p><strong class="'+(why.length?'warn':'')+'">'+(why.length?'暂不执行 · '+why.join('，'):'审核通过 · 拟执行 '+lots+' 手')+'</strong>';
  $('xSizing').insertAdjacentHTML('beforeend','<h3>交易前检查 · '+modelName(config)+'</h3><p>当前信号 '+side+' · 数据 '+(decision.complete?'有效':'待补全')+' · 技术止损 '+($('xTech').value==='yes'?'通过':'待核对')+'</p><p>'+(budget?'预算可用 ¥'+money(budget.available)+' · 含成本单手风险 ¥'+money(budget.risk)+' · 预算上限 '+budget.lots+' 手':'每日风险预算未启用')+'　<a href="#risk/budget">风险预算 →</a></p>');
  $('xSizing').insertAdjacentHTML('beforeend',table(['检查项','方式','结果'],checks)+'<p>'+safe(budget?.note||'')+'</p>');
  return {...r,checks,model:modelKey(config),scoreConfig:inputs(),scoreVersion:scoreVersion(config),directionScore:decision.score,budget,mode:m,actual,cap,fund,unit,move,maxLots,lots,allowed:!why.length,why};
 }
 function showHistory(){
  const box=$('xHistory');box.replaceChildren();
  for(const item of records.slice().reverse()){
   const el=document.createElement('details'),t=item.result;
   el.innerHTML='<summary>'+safe(item.fields.xDay+' · '+item.code+' · '+item.fields.xUser+' · 方向分 '+number(t.directionScore)+(t.model==='reference'||item.fields.xSide==='0'?'':' · 原表核对 '+number(t.score))+' · '+(t.mode||'待判'))+'</summary><p>'+safe('基本面 '+t.a+' / 中期 '+t.b+' / 短期 '+t.c+' · 胜率 '+pct(t.actual.rate)+' · 盈亏比 '+money(t.actual.ratio)+' · 模式上限 '+item.fields.xModeCap+'% · '+item.fields.xMemo)+'</p><p>'+safe((t.allowed?'通过':t.why.join('，'))+' · '+item.fields.xBuild+' · '+item.fields.xInvalid)+'</p>';
   const view=document.createElement('p');view.textContent='下单日期 '+item.fields.xOrderDay+' · '+(item.fields.xSide==='1'?'多头':item.fields.xSide==='-1'?'空头':'观望')+' · 建仓 '+item.fields.xPrice+' · 止损 '+item.fields.xStop+' · 止盈 '+(item.fields.xTarget||'—')+' · 计划 '+t.lots+' 手 · '+item.fields.xReason;el.append(view);
   if(item.id){
    const fills=ledger.filter(f=>f.plan===item.id),line=document.createElement('p');
    line.textContent='计划编号 '+item.id+' · '+(t.allowed?'检查通过':'未通过')+' · '+(fills.length?fills.length+' 笔已平仓，净额 '+money(fills.reduce((n,f)=>n+f.net,0))+' 元':'未关联平仓记录');
    line.style.overflowWrap='anywhere';el.append(line);
   }
   const b=document.createElement('button');b.type='button';b.textContent='载入计划';b.onclick=()=>{if(item.code!==q.code){if(!universe.some(x=>x.code===item.code)){b.textContent='历史合约，当前不可载入';return}if(!confirm('载入该记录将替换目标合约的本地草稿，继续吗？'))return;writeLocal('excel/'+(modelKey(config)==='excel'?'':modelKey(config)+'/')+item.code+'/'+q.day,item.fields);location.hash='contract/'+item.code;return}edited=true;restore(item.fields);delete $("xStop").dataset.method;overview(calculate());advanced.open=true};el.append(b);Favorites.action(el,()=>Favorites.decision(item),'收藏决策');box.append(el);
  }
  if(!records.length)box.textContent='暂无执行记录';
 }
 function restore(data){for(const [key,val] of Object.entries(data))if(form.elements.namedItem(key))form.elements.namedItem(key).value=val}
 const advanced=$('xAdvanced'),quick=$('xQuick');
 const binding=document.createElement('label'),versions=document.createElement('select');
 binding.append('跟踪策略版本',versions);versions.add(new Option('不关联',''));binding.hidden=true;quick.before(binding);
 if(account.uid)strategyStore('list').then(list=>{
  for(const v of list.filter(v=>v.product===q.product||v.members?.includes(q.product)))versions.add(new Option(v.name+' · V'+v.revision,v.id));
  binding.hidden=versions.length===1;
  const intended=lab.trackVersion;
  if(intended?.code===q.code&&[...versions.options].some(o=>o.value===intended.id)){
   versions.value=intended.id;delete lab.trackVersion
  }
 }).catch(()=>{});
 function overview(r){
  const v=evaluate(draft()),side=v.complete?signal(v.score,config.cutoff):'待评';
  const d=side==='Buy'?1:side==='Sell'?-1:0;
  const title=!d?(side==='Neutral'?'观望':'等待评分'):d>0?'做多':'做空';
  const same=d&&+$('xSide').value===d&&$('xDay').value===q.day;
  const priced=same&&num('xPrice')>0&&num('xStop')>0&&num('xTarget')>0&&(num('xPrice')-num('xStop'))*d>0&&(num('xTarget')-num('xPrice'))*d>0;
  const budget=r.budget;
  quick.innerHTML='<h2>'+safe(q.code)+' · '+title+'　'+number(v.score)+' 分</h2>';
  quick.insertAdjacentHTML('beforeend','<div class="fundLine">'+(budget?'<span>账户 ¥'+money(budget.capital)+(budget.estimated?'（默认测算）':'')+'</span><span>单笔上限 '+budget.tradePct+'% · ¥'+money(budget.capital*budget.tradePct/100)+'</span><span>当前可用 ¥'+money(budget.available)+'</span>':'账户预算已停用')+'<a href="#risk/budget">预算设置 →</a></div>');
  if(scanExit&&scanNotice)quick.insertAdjacentHTML('beforeend','<p role="status">'+safe(scanNotice)+'</p>');
  if(!d){quick.insertAdjacentHTML('beforeend','<p>暂无方向信号，不生成开仓计划。</p>');return}
  if(!priced){quick.insertAdjacentHTML('beforeend','<p>'+(same?'缺少有效止盈止损，请核对行情和参数。':'草稿方向或日期与当前信号不同，保留原稿供核对。')+'</p>');return}
  const stats=[['参考入场',num('xPrice')],['止损',num('xStop')],['止盈',num('xTarget')],['单手风险（元）',money(budget?.risk??Math.abs(num('xPrice')-num('xStop'))*q.multiplier)],['预算上限（手）',budget?.lots??'—'],['可执行手数',r.allowed?r.lots:0]];
  quick.insertAdjacentHTML('beforeend','<div class="labStats">'+stats.map(([k,n])=>'<div><small>'+k+'</small><strong>'+n+'</strong></div>').join('')+'</div><p>'+safe(q.day)+' · '+safe(macroInput(q,q.day).source)+' · '+($('xStop').dataset.method||'已填价格')+'</p>');
  const reasons=[...new Set(r.why.map(x=>x==='可用手数足够未通过'?'当前可用手数不足':x))];
  if(!budget||budget.stale)reasons.sort((a,b)=>Number(b.includes('预算'))-Number(a.includes('预算')));
  quick.insertAdjacentHTML('beforeend',reasons.length?'<details><summary>暂不执行 · '+reasons.length+' 项待核对</summary><ul>'+reasons.map(x=>'<li>'+safe(x)+'</li>').join('')+'</ul></details>':'<p>检查通过</p>');
  quick.insertAdjacentHTML('beforeend','<div class="planFoot"><small>仅保存记录，不会下单</small><div class="planButtons"></div></div>');
  const buttons=quick.querySelector('.planButtons');
  const save=document.createElement('button');save.type='button';save.textContent=r.allowed?'保存执行计划':'保存草稿';
  save.onclick=()=>{if(!form.checkValidity()&&r.allowed){advanced.open=true;form.reportValidity();return}storePlan();save.textContent='已保存';save.disabled=true;
   const last=records.at(-1);
   if(last?.result.allowed&&account.uid&&account.permissions?.ctp!==false){
    const order=document.createElement('button');order.type='button';order.textContent='核对模拟委托';buttons.append(order);
    order.onclick=async()=>{try{await flushAccount();await connectionInfo();const error=planCheck(last);if(error)throw Error(error);pendingPlan=last.id;location.hash='trade/orders'}catch(e){order.textContent=e.message}}
   }};buttons.append(save);
  Favorites.action(buttons,()=>Favorites.decision({product:q.product,code:q.code,fields:values(),result:calculate(),version:scoreVersion(config),side}),'收藏决策');
 }
 function fillPlan(){
  const v=evaluate(draft()),s=v.complete?signal(v.score,config.cutoff):'待评';
  if(!['Buy','Sell'].includes(s)){
   $('xSide').value='0';auto();
   for(const id of ['xStop','xTarget','xPrice'])$(id).value='';
   delete $('xStop').dataset.method;
   return;
  }
  const d=s==='Buy'?1:-1;
  $('xSide').value=d;auto();
  const b=riskBudget(q.day);if(b?.capital>0)$('xMoney').value=b.capital;
  $('xPrice').value=$('exitPrice').value;
  const params=Object.fromEntries(['atrDays','rangeDays','platformDays','paddingATR','stopATR','targetATR'].map(k=>[k,num(k)]));
  const plans=exitScenarios(q,d,num('xPrice'),params).plans;
  const match=scanExit?.code===q.code&&scanExit.day===q.day&&scanExit.state===s&&plans.find(x=>x.name===scanExit.name&&x.stop>0&&x.target>0);
  const plan=scanExit?costedExit(q,match):preferredExit(q,plans);
  scanNotice=!scanExit?'':plan?'已按扫描方案重算 · '+plan.name:!scanExit.stop?'扫描方案不可用 · '+scanExit.reason+'，未替换为其他方案。':'信号已变或原方法不再满足条件，请重新核对。';
  $('xStop').value=plan?.stop??'';$('xTarget').value=plan?.target??'';$('xStop').dataset.method=plan?plan.name+' · '+(plan.budget?'净盈亏比 ':'未配置成本，毛盈亏比 ')+exitRatio(plan.ratio):'';
 }
 let edited=!formDraft.autoDirection&&Object.keys(formDraft).length>0;
 if(scanExit&&edited)scanNotice='已保留手工草稿，未套用扫描方案。';
 function refresh(){if(!edited)fillPlan();overview(calculate())}
 auto();restore(formDraft);refresh();showHistory();
 const quoteInfo=document.createElement('p');$('exitPrice').parentElement.after(quoteInfo);
 let fixed=false;
 $('exitPrice').oninput=e=>{if(e.isTrusted)fixed=true};
 function tick(){
  if(!quoteInfo.isConnected||current()?.code!==q.code)return;
  const t=liveFor(q),input=$('exitPrice');
  quoteInfo.textContent=(t?'实时 '+t[0]+' · '+t[1]:'暂无新鲜报价 · 日收盘 '+q.close)+(edited||fixed?' · 已保留手动价格':' · 自动参考');
  if(!edited&&!fixed&&document.activeElement!==input){
   const value=t?.[0]??q.close;
   if(+input.value!==value||$('xOrderDay').value!==orderDate(q)){
    input.value=value;$('xOrderDay').value=orderDate(q);renderExits(q,evaluate(draft()));refresh()
   }
  }
 }
 tick();window.refreshExecution=tick;
 const initial=evaluate(draft());let previousSide=initial.complete?signal(initial.score,config.cutoff):'待评';
 $('detail').oninput=()=>{
  result();
  const decision=evaluate(draft()),next=decision.complete?signal(decision.score,config.cutoff):'待评';
  const changed=next!==previousSide;
  if(changed){edited=false;previousSide=next;$('xTech').value='';$('xFlow').value=''}
  refresh();
  if(changed)writeLocal(formId,{...values(),autoDirection:true});
 };
 $('exitPlans').oninput=()=>{scanExit=null;renderExits(q,evaluate(draft()));refresh()};
 form.addEventListener('input',e=>{edited=true;if(scanExit)scanNotice='已手工调整，按当前计划核对。';if(['xStop','xPrice','xTarget'].includes(e.target.id))delete $('xStop').dataset.method});
 form.oninput=e=>{
  if(['xSide','xStop','xPrice','xTarget'].includes(e.target.id))$('xTech').value='';
  if(e.target.id==='xSide'){
   for(const id of ['xPrice','xStop','xTarget','xFlow'])$(id).value='';
   delete $('xStop').dataset.method;
  }
  if(['xSide','xDays'].includes(e.target.id))auto();
  if(e.target.id==='xDay'){actual=mode20(ledger.filter(t=>t.date<=e.target.value));$('xMode').value=actual.mode;modeLimit()}
  if(e.target.id==='xMode')modeLimit();
  if(e.target.id==='xFlow')$('x8').value=!e.target.value?'':e.target.value===$('xSide').value?10:0;
  overview(calculate());writeLocal(formId,values());
 };
 $('xLevel').onchange=$('xPlatform').onchange=()=>{auto();overview(calculate());writeLocal(formId,values())};
 $('xAuto').onclick=()=>{auto();overview(calculate());writeLocal(formId,values())};
 $('xUse').onclick=()=>{
  if(!+$('xSide').value)return;
  const d=+$('xSide').value,atr=dailyATR(q.bars,+$('atrDays').value),tick=+q.tick;
  if(!atr||!tick||!(num('xPrice')>0))return;
  $('xTech').value='';delete $('xStop').dataset.method;
  const round=(v,s)=>Number(((s>0?Math.ceil(v/tick-1e-8):Math.floor(v/tick+1e-8))*tick).toPrecision(12));
  $('xStop').value=round(num('xPrice')-d*atr*num('stopATR'),-d);$('xTarget').value=round(num('xPrice')+d*atr*num('targetATR'),d);overview(calculate());writeLocal(formId,values());
 };
 Favorites.action(form.querySelector(".planActions"),()=>{const result=calculate();return Favorites.decision({product:q.product,code:q.code,fields:values(),result,version:scoreVersion(config),side:signal(result.directionScore,config.cutoff)})},'收藏决策');
 form.onsubmit=e=>{e.preventDefault();storePlan()};function storePlan(){const result=calculate();records.push({id:crypto.randomUUID(),versionId:versions.value,market:account.generation||'local',override:saved[key(q)]??null,macro:[readLocal('cta-macro-by-product',{})[q.product]??null,readLocal('cta-macro-templates-v1',null)],rules:[readLocal('cta-scoring-config',null),readLocal('cta-guard',null)],version:scoreVersion(config),code:q.code,product:q.product,fields:values(),result,saved:new Date().toISOString()});allRecords.push(records.at(-1));writeLocal('desk-plans',allRecords);showHistory();$('xHistory').previousElementSibling.textContent='04　已保存的执行计划（'+records.length+'）';$('xMsg').textContent='已保存 · '+records.at(-1).id+' · '+(result.allowed?'审核通过':'保留否决状态')};
 $('goLab').onclick=e=>{if([...$('exitPlans').querySelectorAll('input')].some(n=>!n.reportValidity())){e.preventDefault();return}lab.inbound={product:q.product,params:{stop:num('stopATR'),target:num('targetATR'),rangeDays:num('rangeDays'),platformDays:num('platformDays'),paddingATR:num('paddingATR')}}};
}
function extraScores(settings,bars,p,day){
 return (settings.extra||[]).map(r=>{
  if(r.kind==='breakOI')return breakInterest(bars,settings,r);
  if(r.group===0){
   const dates=Object.keys(r.manual?.[p]||{}).filter(x=>x<=day).sort();
   return dates.length?r.manual[p][dates.at(-1)]:null;
  }
  const n=r.n;if(!bars||bars.length<=n)return null;
  const c=bars[0][3],past=bars.slice(1,n+1),field=r.kind==='volume'?4:r.kind==='oi'?5:3;
  const ref=r.kind==='momentum'?bars[n][3]:past.reduce((a,b)=>a+b[field],0)/n;
  if(!(ref>0))return null;
  const shift=100*(bars[0][field]/ref-1);
  if(r.shape&&r.shape!=='binary'){
   const series=past.map(b=>b[field]),value=bars[0][field],scale=Math.max(.001,r.limit);
   const direction=field===3?1:Math.sign(c-bars[1][3]);
   const clamp=x=>Math.max(-1,Math.min(1,x));
   let z=shift/scale;
   if(r.shape==='percentile')z=series.reduce((sum,x)=>sum+Math.sign(value-x),0)/series.length;
   if(r.shape==='zscore'){
    const mean=series.reduce((a,b)=>a+b,0)/n;
    const sd=Math.sqrt(series.reduce((sum,x)=>sum+(x-mean)**2,0)/n);
    if(!sd)return null;
    z=(value-mean)/(sd*scale);
   }
   if(r.shape==='slope')z=100*(value-bars[n][field])/Math.max(.001,bars[n][field])/n/scale;
   if(r.shape==='sigmoid')z=2*sigmoid(z,1)/100-1;
   if(r.shape==='step')z=Math.sign(z)*(Math.abs(z)>=2?1:Math.abs(z)>=1?.6:0);
   if(r.shape==='bell')z=z*Math.exp(1-Math.abs(z));
   return rounded(50+50*direction*clamp(field===3?z:Math.max(0,z)));
  }
  if(field!==3)return shift>r.limit?(c>bars[1][3]?100:c<bars[1][3]?0:50):50;
  return shift>r.limit?100:shift< -r.limit?0:50;
 });
}
const postDesk=async(path,data)=>{
 const r=await userRequest('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(!r.ok)throw Error('请求未完成，请核对配置');return r.status===204?null:r.json();
};
function advancedSettings(){
 const box=$('advanced'),extra=structuredClone(config.extra||[]),tech=config.tech||{};
 box.innerHTML=`<section class="excel"><details><summary>计算条件与规则管理 · ${9+extra.length} / 100</summary>
 <form id="techForm"><div class="form">${(tech.ma||[5,10,20,40]).map((n,i)=>field('ma'+i,'均线周期 '+(i+1),n,'number','min="1" max="40" required')).join('')}${field('tdays','企稳天数',tech.days||3,'number','min="2" max="4" required')}${field('tplatform','平台天数',tech.platform||5,'number','min="5" max="40" required')}${field('twidth','平台振幅上限 %',tech.width||5,'number','min=".01" max="100" required')}${field('tvolume','突破量比',tech.volume||1.2,'number','min=".01" required')}</div><button>应用计算条件</button></form>
 <div id="ruleList"></div>
 <form id="extraForm"><h3>扩展评分规则</h3><div class="form">${field('rName','规则名称','','text','required maxlength="36"')}${choose('rGroup','类型',[[2,'微观'],[1,'中观'],[0,'宏观 · 人工']])}${choose('rKind','指标',[['momentum','区间涨跌幅'],['mean','相对前期均价'],['volume','放量确认涨跌'],['oi','增仓确认涨跌']])}${field('rN','回看交易日',5,'number','required min="1" max="40"')}${field('rLimit','偏离阈值 %',1,'number','min="0" required')}${choose('rShape','评分函数',[['binary','条件判断'],['linear','线性'],['sigmoid','Sigmoid'],['step','分段'],['bell','峰值衰减'],['percentile','历史百分位'],['zscore','Z-Score'],['slope','日均变化率']])}${field('rW','权重（0 停用）',5,'number','required min="0" max="100"')}</div>
 <small>连续函数以偏离阈值为尺度，Z-Score 以标准差为单位，百分位直接按历史排序。量能规则只在超出基准时按价格方向计分。</small><div id="rManual" class="form" hidden>${choose('rP','品种',[...new Set(universe.map(q=>q.product))].sort().map(p=>[p,p]))}${field('rDay','生效日期',universe[0]?.day,'date')}${field('rValue','人工评分',50,'number','min="0" max="100"')}</div>
 <button id="rSave">新增规则</button><p id="rMessage"></p></form></details>
 </section>`;
 $('techForm').hidden=independent(config);
 const apply=async update=>{
  await loadRuleBars();const next={...config,...update};saveModel(next);config=next;clearStudy();lab.recent=null;board();modelPanel();previewWeights();advancedSettings();$('advanced').querySelector('details').open=true;$('rMessage').textContent='已应用，评分与历史重算已更新。';
 };
 $('techForm').onsubmit=e=>{e.preventDefault();const ma=[0,1,2,3].map(i=>+$('ma'+i).value),days=+$('tdays').value,platform=+$('tplatform').value;
 if(![...ma,days,platform].every(Number.isInteger)||ma.some((v,i)=>i&&v<=ma[i-1]))return $('rMessage').textContent='均线周期须递增，天数须为整数';
 apply({tech:{...tech,ma,days,platform,width:+$('twidth').value,volume:+$('tvolume').value}})};
 let editing=-1;
 $('rGroup').onchange=()=>{const manual=$('rGroup').value==='0';$('rManual').hidden=!manual;for(const k of ['rN','rLimit','rKind','rShape'])$(k).disabled=manual};
 for(const [i,x] of extra.entries()){
  const line=document.createElement('div');line.className='actions';
  line.innerHTML='<strong>'+safe(x.name)+'</strong><small>'+groups[x.group]+' · '+x.weight+'</small><button>编辑</button><button>移除</button>';
  if(x.kind==='breakOI'){
   line.innerHTML='<strong>持仓量变化</strong>'+field('oiWeight','权重',x.weight,'number','min="0" max="100"')+field('oiLimit','连续尺度 %',x.limit,'number','min="0.01" max="100"')+'<button type="button">保存持仓参数</button>';
   line.querySelector('button').onclick=()=>{if(![$('oiWeight'),$('oiLimit')].every(e=>e.value&&e.reportValidity()))return;x.weight=+$('oiWeight').value;x.limit=+$('oiLimit').value;apply({extra})};
   $('ruleList').append(line);continue;
  }
  line.querySelector('button').onclick=()=>{editing=i;for(const [id,v] of Object.entries({rName:x.name,rW:x.weight,rN:x.n,rGroup:x.group,rKind:x.kind,rShape:x.shape||'binary',rLimit:x.limit}))$(id).value=v;$('rGroup').onchange();$('rSave').textContent='更新规则';$('rP').onchange()};
  line.lastChild.onclick=()=>{if(confirm('从当前评分方案中移除该规则？')){extra.splice(i,1);const a=structuredClone(config.analytics||{}),k=i+9;
  a.rules=Object.fromEntries(Object.entries(a.rules||{}).filter(([j])=>+j!==k).map(([j,v])=>[+j>k?+j-1:j,v]));
  a.caps=(a.caps||[]).map(c=>({...c,ids:c.ids.filter(j=>j!==k).map(j=>j>k?j-1:j)})).filter(c=>c.ids.length>1);apply({extra,analytics:a})}};
  $('ruleList').append(line);
 }
 $('rP').onchange=$('rDay').onchange=()=>{$('rValue').value=extra[editing]?.manual?.[$('rP').value]?.[$('rDay').value]??50};
 $('extraForm').onsubmit=e=>{
  e.preventDefault();const r={name:$('rName').value.trim(),group:+$('rGroup').value,n:+$('rN').value,kind:$('rKind').value,shape:$('rShape').value,limit:+$('rLimit').value,weight:+$('rW').value,manual:extra[editing]?.manual||{}};
  if(r.group&& !['binary','percentile'].includes(r.shape)&&!(r.limit>0))return $('rMessage').textContent='所选函数需要大于零的尺度';
  if(!r.name||!Number.isInteger(r.n)||editing<0&&extra.length>=91||extra.some((x,i)=>i!==editing&&x.name===r.name))return $('rMessage').textContent='请检查重名、整数天数和规则总数。';
  if(!r.group){if(!$('rDay').value||!$('rValue').value)return $('rMessage').textContent='请填写日期和人工分数';(r.manual[$('rP').value]??={})[$('rDay').value]=+$('rValue').value}
  extra[editing<0?extra.length:editing]=r;apply({extra});
 };

}
function showFills(host){host.innerHTML=`<details open><summary>成交导入与盈亏归因</summary><p>每行一笔已平仓交易，按平仓日排序。列依次为日期、合约、净盈亏（元）、入场前权益（元）、策略、退出原因。可追加第七列计划编号，或再追加方向（多/空）、手数、实际开仓价。相同日期按录入顺序，保存会替换本浏览器的交易清单。</p>
 <input id="fillFile" type="file" accept=".csv,.txt"><textarea id="fillText" placeholder="2026-12-01,AU2702,1200,2500000,趋势,止盈"></textarea><button id="importFills">校验并保存成交</button><div id="fillStats"></div></details>`;fillTools()}
function fillTools(){
 const plans=new Map(readLocal('desk-plans',[]).filter(v=>v.id).map(v=>[v.id,v]));
 function render(rows){
  const stats=new Map(),m=mode20(rows);
  for(const row of rows){const key=JSON.stringify([row.strategy,row.reason]),entry=stats.get(key)||[0,0,0];entry[0]++;entry[1]+=row.net;entry[2]+=row.net>0;stats.set(key,entry)}
  $('fillStats').innerHTML='<p>'+rows.length+' 笔 · 近 20 笔胜率 '+pct(m.rate)+' · 盈亏比 '+money(m.ratio)+' · '+(m.mode||'待判断')+'</p>'+table(['策略','退出原因','笔数','净盈亏','胜率'],[...stats].map(([key,x])=>[...JSON.parse(key).map(v=>safe(v)),x[0],money(x[1]),pct(x[2]/x[0])]));
  if(rows.length){
   const batches=new Map();
   for(const f of rows){
    const plan=plans.get(f.plan);if(!plan)continue;
    const group=batches.get(f.plan)||{lots:0,missing:false,diff:new Set()};
    const side=String(plan.fields.xSide);
    if(!plan.result.allowed)group.diff.add('原计划未通过');
    if(f.date<plan.fields.xOrderDay)group.diff.add('日期早于计划');
    if(f.code!==plan.code)group.diff.add('合约不同');
    if(!['1','-1'].includes(side))group.diff.add('计划无交易方向');
    else if(f.side&&f.side!==(side==='1'?'多':'空'))group.diff.add('方向不同');
    if(f.lots)group.lots+=f.lots;else group.missing=true;
    batches.set(f.plan,group);
   }
   const summary=rows.map(f=>{
    const a=plans.get(f.plan),v=a?.fields;
    const group=batches.get(f.plan),diff=group?[...group.diff]:[];
    if(group){
     const expected=Number(a.result.lots);
     if(!Number.isSafeInteger(expected)||expected<=0)diff.push('计划手数无效');
     else if(group.lots>expected)diff.push('累计超计划 '+(group.lots-expected)+' 手');
     else if(!group.missing&&group.lots<expected)diff.push('已平 '+group.lots+' / '+expected+' 手');
     if(group.missing)diff.push('仅关联编号，明细不全');
     if(f.price&&!(Number(v.xPrice)>0))diff.push('缺计划开仓价');
    }
    const delta=a&&f.price&&Number(v.xPrice)>0?Number((f.price-v.xPrice).toFixed(10)):null;
    return [safe(f.date),safe(f.code),safe(f.plan||'未关联'),!a?'未匹配':diff.join('、')||'已核对',delta==null?'—':(delta>0?'+':'')+delta,money(f.net)];
   });
   $('fillStats').insertAdjacentHTML('beforeend','<h3>计划与成交核对</h3>'+table(['平仓日','合约','计划编号','状态','开仓价差','净盈亏'],summary)+'<small>价差为实际开仓价减计划价。同一计划合计已平手数，缺少明细时不判定为已核对。方向和日期异常按整组提示。</small>');
  }
 }
 const old=readLocal('desk-fills',[]);render(old);
 $('fillText').value=old.filter(r=>!r.simId).map(r=>[r.date,r.code,r.net,r.capital,r.strategy,r.reason,...(r.plan?[r.plan]:[]),...(r.side?[r.side,r.lots,r.price]:[])].join(',')).join('\n');
 $('fillFile').onchange=async e=>{if(e.target.files.length)$('fillText').value=await e.target.files[0].text()};
 $('importFills').onclick=()=>{
  try{
   const lines=$('fillText').value.trim().split(/\r?\n/);
   const start=/^日期[,，\t]/.test(lines[0])?1:0;
   const rows=lines.slice(start).map((line,index)=>{
    const i=index+start;
    const cols=line.split(/[,，\t]/).map(s=>s.trim()),[date,code,net,capital,strategy,reason,plan,side,lots,price]=cols;
    if(![6,7,10].includes(cols.length)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||!code||!net||!Number.isFinite(+net)||!(+capital>0&&Number.isFinite(+capital))||!strategy||!reason)throw Error('第 '+(i+1)+' 行格式错误');
    if(cols.length>6&&plans.get(plan)?.code!==code)throw Error('第 '+(i+1)+' 行计划编号不存在或合约不符，原成交未变更');
    if(cols.length===10&&(!['多','空'].includes(side)||!Number.isSafeInteger(+lots)||+lots<=0||!(+price>0&&Number.isFinite(+price))))throw Error('第 '+(i+1)+' 行方向、手数或开仓价无效');
    return {date,code,net:+net,capital:+capital,strategy,reason,...(plan?{plan}:{}),...(side?{side,lots:+lots,price:+price}:{})};
   }).sort((a,b)=>a.date.localeCompare(b.date));
   if(!rows.length)throw Error('缺少成交行');
   const duplicates=rows.length-new Set(rows.map(row=>JSON.stringify(row))).size;
   if(duplicates&&!confirm('发现 '+duplicates+' 条内容完全相同的重复成交。确认这些是独立成交并全部保留？取消后原记录不变。'))return;
   const merged=rows.concat(readLocal('desk-fills',[]).filter(r=>r.simId)).sort((a,b)=>a.date.localeCompare(b.date));writeLocal('desk-fills',merged);render(merged);board();
  }catch(e){$('fillStats').textContent=e.message}
 };
}
const syncKeys=['cta-scoring-config','cta-model-excel','cta-model-reference','cta-model-versions','cta-budget','cta-guard','cta-parity','cta-execution-v1','cta-weight-plans','cta-macro-by-product','desk-plans','desk-fills','desk-read','desk-holdings'];
async function deviceSync(send){
 const phrase=$('syncPass').value;
 if(phrase.length<12||!crypto.subtle)throw Error('请在本机或 HTTPS 使用至少 12 位同步口令');
 const enc=new TextEncoder(),raw=await crypto.subtle.importKey('raw',enc.encode(phrase),'PBKDF2',false,['deriveBits']);
 const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode('cta-desk-sync-v1'),iterations:250000,hash:'SHA-256'},raw,512));
 const id=Array.from(bits.slice(0,32),v=>v.toString(16).padStart(2,'0')).join('');
 const key=await crypto.subtle.importKey('raw',bits.slice(32),'AES-GCM',false,['encrypt','decrypt']);
 if(send){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const plain=JSON.stringify(Object.fromEntries(syncKeys.map(k=>[k,profileStore.getItem(k)])));
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(plain)));
  const payload=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(new Blob([iv,encrypted]))});
  await postDesk('sync',{id,payload});$('syncStatus').textContent=account.uid?'偏好与交易记录已加密上传':'游客只在本页临时保存，跨设备同步需要登录';
 }else{
  const result=await postDesk('sync',{id});
  const data=Uint8Array.from(atob(result.payload),v=>v.charCodeAt(0));
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},key,data.slice(12));
  const items=JSON.parse(new TextDecoder().decode(plain));
  if(!confirm('将用另一设备上传的配置、收藏、成交与计划替换本机对应记录，继续吗？'))return;
  const previous=Object.fromEntries(syncKeys.map(k=>[k,profileStore.getItem(k)]));
  const restore=x=>syncKeys.forEach(k=>x[k]==null?profileStore.removeItem(k):profileStore.setItem(k,x[k]));
  try{restore(items)}catch(e){restore(previous);throw e}
  if(account.uid){await flushAccount();location.reload()}else $('syncStatus').textContent='游客备份已在本页恢复';
 }
}
function syncTools(){
 const dest=$('syncTools');
 dest.innerHTML=`<h3>跨设备同步</h3><p>两台设备须连接同一服务，在本机或 HTTPS 下用同一口令上传和恢复。同步收藏、评分、宏观、权重方案、交易计划及成交记录。密钥仅在浏览器生成。</p>
 ${field('syncPass','同步口令','','password','autocomplete="new-password"')}<div class="actions"><button id="syncUp">加密上传</button><button id="syncDown">恢复到本机</button></div><p id="syncStatus"></p>
 <h3>日线更新</h3><p id="connState"></p><form id="connForm"><div class="form">${field('license','历史行情数据授权','','password','autocomplete="new-password"')}${field('at','工作日更新时间','18:30','time','required')}</div><label><input id="auto" type="checkbox">自动更新日线</label><div class="actions"><button>保存连接配置</button><button type="button" id="daily">更新日线</button></div><p id="connResult"></p></form>`;
 for(const k of ['syncUp','syncDown'])$(k).onclick=()=>deviceSync(k==='syncUp').catch(e=>$('syncStatus').textContent=e.message);
 async function run(data){
  try{await postDesk('connections',data);$('connResult').textContent='请求已处理';if(data.action==='config')for(const k of ['license'])$(k).value='';connectionInfo()}
  catch{$('connResult').textContent='操作未完成，请在本机检查授权和连接参数。'}
 }
 $('connForm').onsubmit=e=>{e.preventDefault();run({...Object.fromEntries(new FormData(e.target)),action:'config',auto:$('auto').checked})};
 for(const k of ['daily'])$(k).onclick=()=>run({action:k});
 if(account.offlineCopy||!['localhost','127.0.0.1'].includes(location.hostname)){
  $('connForm').hidden=true;
  if(account.market){
   connectionInfo();return;
  }
  $('connState').textContent='服务器使用已发布的行情快照。行情数据配置仅限本机。';
 }else{
  if(account.mirror){
   
   $('connState').insertAdjacentHTML('beforebegin','<p>打开应用时同步服务器已发布的行情 · '+account.day+'</p>');
  }
  connectionInfo(true);
 }
}
let quoteRequest=0;
async function connectionInfo(init=false){
 if(!account.market&&!['localhost','127.0.0.1'].includes(location.hostname))return;
 const ticket=++quoteRequest;
 try{
  const s=await userRequest(account.market&&!account.mirror?'/api/market/live':'/api/connections',{cache:'no-store'}).then(r=>r.json());
  if(ticket!==quoteRequest)return;
  liveQuotes=s.quotes||{};window.refreshExecution?.();
  if($('connState')){
   $('connState').textContent='行情数据 '+(s.licensed?'已配置':'未配置')+' · '+s.state+'　CTP '+(s.ctp?s.feed:'未配置');
   if(init){$('auto').checked=s.auto;$('at').value=s.at}
  }
  for(const el of document.querySelectorAll('[data-live]')){
   const quote=s.quotes?.[el.dataset.live];
   const age=Date.now()/1000-quote?.[2],fresh=age>=0&&age<90&&Number.isFinite(quote?.[0])&&quote[0]>0;
   el.textContent=fresh?'实时 '+quote[0]+' · '+quote[1]:'';
   el.title=fresh?'交易日 '+(quote[3]||'未知')+' · 业务日期 '+(quote[4]||'未知'):'';
  }
 }catch{
  if(ticket!==quoteRequest)return;
  liveQuotes={};window.refreshExecution?.();
  for(const el of document.querySelectorAll('[data-live]'))el.textContent=el.title='';
  if($('connState'))$('connState').textContent='无法读取连接状态';
 }
}
setInterval(()=>{if(!document.hidden&&($('connState')||!$('home').hidden||location.hash.startsWith('#contract')||location.hash==='#trade/orders'))connectionInfo()},8000);
async function singleRuleStudy(){
 const dest=$('singleRuleRows'),button=$('singleRuleRun'),ids=scopeIds(),k=ruleIndex;
 button.disabled=true;dest.textContent='计算中…';
 try{
  await loadRuleBars();
  if(!lab.data)lab.data=await fetch('/lab-data.json').then(r=>r.json());
  const useServer=defaultStudy()&&ids.every(p=>{
   const bundle=marketRules.get(p);
   return bundle&&JSON.stringify(bundle.params)===JSON.stringify(lab.params);
  });
  if(account.market&&!useServer)await ensureProducts(ids);
  if(!dest.isConnected)return;
  const curves=new Map();
  const output=ids.map(p=>{
   if(useServer){
    const {inputs,runs}=marketRules.get(p),r=runs[k];
    curves.set(p,{days:inputs.slice(0,r.equity.length).map(x=>x[0]),equity:r.equity,capital:lab.params.capital,open:r.unfilled,truncated:r.equity.length<inputs.length});
    return [safe(p),r.count,number(r.net),number(r.dd)+'%',r.win==null?'—':number(r.win)+'%',r.equity.length<inputs.length?'中止于 '+safe(curves.get(p).days.at(-1)):r.unfilled?'未平仓':'完成'];
   }
   const rows=lab.data[p].rows;
   const series=dataset[p].slice(-period).map((r,i)=>{
    const pt=historyPoint(p,r),raw=(pt.adjusted||pt.points)[k];
    const score=pt.macroMissing?.[k]?null:ruleScore(raw,k);
    return {...pt,bar:rows[Math.max(0,rows.length-period)+i],score,signal:signal(score,config.cutoff),complete:score!==null};
   });
   const result=simulate(series,lab.params);
   curves.set(p,{days:series.slice(0,result.equity.length).map(x=>x.day),equity:result.equity,capital:lab.params.capital,open:result.unfilled.length,truncated:result.equity.length<series.length});
   return [safe(p),result.trades.length,number(result.net),number(result.dd)+'%',result.win==null?'—':number(result.win)+'%',result.equity.length<series.length?'中止于 '+safe(curves.get(p).days.at(-1)):result.unfilled.length?'未平仓':'完成'];
  });
  if(!curves.size){dest.textContent='所选范围没有可回测的品种';return}
  dest.innerHTML=table(['品种','平仓笔数','已实现净盈亏（元）','最大回撤','胜率','状态'],output);
  const plots=Object.fromEntries([...curves].map(([p,v])=>[p,[{...v,label:defaults[p]||p}]]));
  const product=returnChart(dest,plots,focusProduct,'单规则收益曲线');
  dest.querySelector('.curveCanvas').id='ruleCurvePlot';
  dest.querySelectorAll('tbody tr').forEach((tr,i)=>{
   const b=document.createElement('button');b.className='changeButton';b.textContent=ids[i];
   b.onclick=()=>{product.value=ids[i];product.onchange();product.scrollIntoView({block:'nearest'})};tr.cells[0].replaceChildren(b);
  });
 }catch{dest.textContent='行情加载失败，请重试'}finally{button.disabled=false}
}

function tradeCenter(host,key){
 if(key==='account/fills'){showFills(host);renderTickets(host);return}
 if(key==='trade/orders')return ctpView(host);
 const plans=readLocal('desk-plans',[]),fills=readLocal('desk-fills',[]);
 if(key==='trade/review'){
  host.innerHTML='<h2>成交复盘</h2><a href="#account/fills">导入成交</a>';
  if(!fills.length){host.insertAdjacentHTML('beforeend','<p>还没有平仓记录。导入后可按计划核对执行偏差。</p>');return}
  const wrap=document.createElement('div');host.append(wrap);showFills(wrap);
  wrap.querySelector('details').open=false;tradeJournal(host,fills,plans);simDeviation(host,fills);
  return
 }
 host.innerHTML='<div class="routeStrip"><h2>交易计划</h2><a href="#">从评分总览制定计划</a></div>';
 if(!plans.length){host.insertAdjacentHTML('beforeend','<p>在品种详情的「执行计划」中保存计划后，可在此核对成交。</p>');return}
 const filter=document.createElement('select');filter.setAttribute('aria-label','计划状态');
 for(const label of ['全部','待核对','已通过','已关联成交'])filter.add(new Option(label,label));
 host.append(filter);
 const list=document.createElement('div');host.append(list);
 filter.onchange=()=>{
  list.replaceChildren();
  for(const item of plans.slice().reverse()){
   const f=item.fields,t=item.result,linked=fills.filter(x=>x.plan===item.id),status=linked.length?'已关联成交':t.allowed?'已通过':'待核对';
   if(filter.value!=='全部'&&filter.value!==status)continue;
   const box=document.createElement('details'),summary=document.createElement('summary'),p=document.createElement('p');
   summary.textContent=[f.xOrderDay,item.code,({'1':'多头','-1':'空头'})[f.xSide]||'观望',t.lots+' 手',status].join(' · ');
   p.textContent='入场 '+f.xPrice+'　止损 '+f.xStop+'　止盈 '+(f.xTarget||'—')+'　关联成交 '+linked.length+' 笔　编号 '+item.id;
   box.append(summary,p);
   const links=document.createElement('div');links.className='routeStrip';
   for(const [label,path] of [['查看品种','contract/'+encodeURIComponent(item.code)],['核对成交','account/fills'],['交易复盘','trade/review']]){
    const a=document.createElement('a');a.href='#'+path;a.textContent=label;links.append(a)
   }
   const ticket=readLocal('desk-tickets',[]).find(v=>v.plan===item.id);
   if(ticket){
    const state=document.createElement('p');state.textContent=ticketSummary(ticket);box.append(state)
   }else if(account.uid&&account.permissions?.ctp!==false&&t.allowed&&t.lots>0&&['1','-1'].includes(String(f.xSide))){
    const draft=document.createElement('button');draft.textContent='带入模拟委托';
    draft.onclick=async()=>{await connectionInfo();const why=planCheck(item);if(why){draft.textContent=why+'，请重新制定计划';return}pendingPlan=item.id;location.hash='trade/orders'};links.append(draft)
   }
   box.append(links);list.append(box)
  }
  if(!list.children.length)list.textContent='没有符合条件的计划。'
 };filter.onchange()
}
function tradeJournal(host,fills,plans){
 const form=document.createElement('form');
 form.innerHTML='<h3>记录成交归因</h3><label>平仓记录<select required name="row"></select></label><label>原因与证据<textarea name="why" required maxlength="800"></textarea></label><label>下一步验证<textarea name="next" required maxlength="800"></textarea></label><button>保存到归因知识库</button><p role="status"></p>';
 const a=form.elements;
 fills.forEach((f,i)=>a.row.add(new Option([f.date,f.code,f.strategy,money(f.net)+' 元',f.reason].join(' · '),i)));
 a.row.value=String(fills.length-1);host.append(form);
 const evidence=document.createElement('p');form.prepend(evidence);
 function describe(){
  const x=fills[+a.row.value];
  evidence.textContent=x.archive?'信号日 '+x.signalDate+' · '+x.score+' 分 · 开仓交易日 '+x.entryDay+'（按开盘价模拟，夜盘归下一交易日）'+x.side+x.lots+' 手 · '+x.price+' → '+x.exit+' · 初始止损 '+x.stop+' · 目标 '+x.target+' · 毛额 ¥'+money(x.gross)+' · 成本 ¥'+money(x.fee)+' · 风险 ¥'+money(x.risk)+' · 最大有利 / 不利 ¥'+money(x.mfe)+' / '+money(x.mae):'';
 }
 a.row.onchange=()=>{a.why.value='';a.next.value='';describe()};describe();
 const suggest=document.createElement('button');suggest.type='button';suggest.className='secondary';suggest.textContent='按执行偏差生成验证建议';form.append(suggest);
 suggest.onclick=()=>{const x=fills[+a.row.value];const over=x.risk>0&&-x.net>x.risk;
 a.why.value=(x.archive?x.reason+' · 初始风险 ¥'+money(x.risk)+' · 成本 ¥'+money(x.fee)+' · ':'')+'净盈亏 '+money(x.net)+' 元 · '+(over?'损失超出计划风险':x.slip>0?'入场滑点 '+x.slip+' 元':'核对入场信号与退出时机');
 a.next.value=over?'固定信号与费用，比较止损倍数和跳空损失，检查样本外回撤。':x.slip>0?'保持原策略，增加往返滑点，比较样本外净收益。':'对照原版本，检验参数邻域稳定性与样本外收益。'};
 form.onsubmit=async e=>{
  e.preventDefault();
  const f=fills[+a.row.value],plan=plans.find(p=>p.id===f.plan),product=f.code.match(/^[a-z]+/i)?.[0].toUpperCase(),msg=form.querySelector('p');
  if(!product||!a.why.value.trim()||!a.next.value.trim()){msg.textContent='请核对合约、归因和验证计划';return}
  const record={id:crypto.randomUUID(),title:('成交复盘 · '+f.code+' · '+f.date+' · '+f.reason).slice(0,120),trade:f,hypothesis:a.why.value.trim(),experiment:a.next.value.trim(),verdict:'待验证',facts:{source:'ledger',product,params:{},range:[f.date,f.date],net:f.net,count:1,dd:null,plan:plan?{code:plan.code,version:plan.version,fields:plan.fields,lots:plan.result.lots}:null}};
  const btn=form.querySelector('button');btn.disabled=true;
  try{
   const res=await userRequest('/api/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});
   if(!res.ok)throw Error();
   lab.notesReady=false;Object.assign(libraryState,{q:'',status:'',product:'',sort:'recent',page:1});
   if(host.isConnected)location.hash='lab/knowledge'
  }catch{msg.textContent='未确认保存，请先查看知识库。';btn.disabled=false}
 }
}
function ledgerDetail(content,n){
 const f=n.trade,t=n.facts.plan;
 content.replaceChildren();
 for(const text of [n.title,'净盈亏 '+f.net+' 元 · '+f.strategy+' · '+f.reason,
 f.side?[f.side,f.lots+' 手','开仓 '+f.price].join(' · '):'未提供开仓明细',
 t?'计划 '+f.plan+' · '+t.code+' · '+t.lots+' 手 · 入场 '+t.fields.xPrice+' · 止损 '+t.fields.xStop+' · 止盈 '+t.fields.xTarget:f.archive?'归档信号 '+f.signalDate+' · 开仓 '+f.entryDay+' · 平仓 '+f.date+' · 退出价 '+f.exit+' · 止损 '+f.stop+' · 目标 '+f.target:'未匹配计划',
 '原因与证据',n.hypothesis,'下一步验证',n.experiment]){
 const p=document.createElement('p');p.textContent=text;content.append(p)
 }
 const a=document.createElement('a');a.href='#lab/'+encodeURIComponent(n.facts.product);a.textContent='进入该品种策略回测';content.append(a);
 if(f.versionId){Flow.experiment(content,n);const b=document.createElement('a');b.href='#lab/strategy/'+encodeURIComponent(f.versionId);b.textContent='载入原版本并迭代';b.style.marginLeft='12px';b.onclick=async e=>{
  e.preventDefault();try{const record=await strategyStore('read',f.versionId);if(!content.isConnected)return;
   if(Pool.isPool(record.facts)){const box=document.createElement('div');content.append(box);await Pool.openArchive(f.versionId,box)}
   else location.hash=b.hash
  }catch{b.textContent='版本不可用，请核对策略档案'}
 };content.append(b)}
 for(const [path,label] of [['lab/heatmap','参数优化'],['compare','版本对照']]){const link=document.createElement('a');link.href='#'+path;link.textContent=label;link.style.marginLeft='12px';link.onclick=()=>lab.product=n.facts.product;content.append(link)}
}
