function rollOpenPrice(bar,oldCode){
 const key=oldCode+'/'+bar[0],quote=bar[13];
 // Only legacy rows without a quote field can use the bundled fallback.
 if(13 in bar&&(!Array.isArray(quote)||quote[0]!==oldCode||quote[2]!=null))return null;
 const price=13 in bar?quote[1]:globalThis.ctaRollOpens?.[key];
 // Older data releases included positive-volume, single-price days as executable opens.
 if(globalThis.ctaLockedRollOpens?.[key]===price)return null;
 return Number.isFinite(price)&&price>0?price:null;
}
const lab = {
  data:null, page:'模拟复盘', product:'AU', baseline:null, notes:[],
  params:{stop:1.5,target:3,trail:2,hold:10,losses:3,drawdown:5,cool:5,fee:4,get capital(){return typeof readLocal==="function"?(readLocal("cta-budget",{})?.capital??1000000):1000000},set capital(v){Object.defineProperty(this,"capital",{value:v,writable:true,enumerable:true,configurable:true})},lots:1,rollOpen:1,atrVersion:2},
  selected:new Set(), window:60
};
const settingsLabels={stop:'止损 ATR',target:'止盈 ATR',trail:'移动 ATR（0 关）',hold:'持有上限（日）',losses:'连亏笔数（0 关闭）',drawdown:'回撤阈值 %',cool:'冷静期（日）',fee:'往返成本（基点）',capital:'初始资金（元）',lots:'每次手数'};
// All parameters stay numeric (except exit) so old strategy records remain readable.
const sizingFields={tradePct:'单笔上限 %',dayPct:'每日上限 %',weekPct:'每周上限 %',monthPct:'每月上限 %',marginPct:'保证金比例 %',minRatio:'最低净盈亏比',extraFee:'额外双边费用 / 手',slip:'往返滑点（跳）'};
function syncStudyBudget(){
 const b=readLocal('cta-budget',null);
 if(!b||b.estimated)return;
 Object.assign(lab.params,sizingDefaults(),{capital:b.capital,fee:0,losses:b.lossCount??0,cool:b.coolDays??3});
}
function sizingDefaults(){
 const b=readLocal('cta-budget',{})||{};
 return {tradePct:b.tradePct??10,dayPct:b.dayPct??3,weekPct:b.weekPct??6,monthPct:b.monthPct??12,marginPct:0,minRatio:b.ratio??1.5,extraFee:b.fee??0,slip:b.slip??0};
}
function sizingText(p){
 return (typeof DaySession!=='undefined'&&DaySession.day?'日盘增量 · ':'')+(p.atrVersion===1?'旧版简单平均 ATR · ':'Wilder ATR · ')+(p.budget?'预算 '+p.tradePct+'% · 最多 '+p.lots:'固定 '+p.lots)+' 手 · '+(p.rollOpen?'换月日旧约开盘':'换月前收盘（假设预知）');
}
function budgetRoom(p,day,spent){
 const week=Math.floor((Date.parse(day)/86400000+3)/7);
 const room=(pct,key)=>pct?Math.max(0,p.capital*pct/100-(spent.get(key)||0)):Infinity;
 return Math.min(p.capital*p.tradePct/100,room(p.dayPct,day),room(p.weekPct,week),room(p.monthPct,day.slice(0,7)));
}
function simulate(series,p,trace=false,ongoing=false,dayMode=typeof DaySession!=="undefined"&&DaySession.day){
 const volatility=row=>{
  if(!p.atrDays&&(p.atrVersion??2)===2)return row.bar[9];
  const v=dailyATR(studyBars(row.bar[1],row.day)||[],p.atrDays||14,p.atrVersion);
  return p.atrVersion===1&&v!=null?Number(v.toFixed(8)):v;
 };
 const spent=new Map(),rejected=[];
 const events=trace?[{status:'首日等待信号'}]:null;
 const trades=[],blocks=[],equity=[p.capital],unfilled=[];
 let cash=p.capital,peak=cash,guardPeak=cash,losses=0,pause=-1,position=null,dd=0;
 for(let i=1;i<series.length;i++){
  const day=series[i],prev=series[i-1];
  const event=trace?{status:i<=pause?'风险冷静期':prev.bar[1]!==day.bar[1]?'换月不追单':!prev.complete?'前日评分不足':prev.signal==='Neutral'?'中性信号，空仓':'缺少有效 ATR'}:null;
  if(trace)events.push(event);
  const [date,code,,,,close]=day.bar;
  const daytime=dayMode&&!position;
  const session=daytime?DaySession.entry(prev,date):null;
  if(daytime&&!session){if(trace)event.status='日盘快照缺失，未开仓';equity.push(cash);continue}
  const open=session?.[0]??day.bar[2],high=session?.[1]??day.bar[3],low=session?.[2]??day.bar[4],volume=session?.[3]??day.bar[6];
  const atr=volatility(prev);let mult=day.bar[10]*(position?.lots??prev.macroLots??p.lots);
  const tick=day.bar[11]||0;
  const snap=(x,sign)=>tick?Number(((sign>0?Math.ceil(x/tick-1e-8):Math.floor(x/tick+1e-8))*tick).toPrecision(12)):x;
  const roll=position&&position.code!==code;
  const oldOpen=roll&&p.rollOpen?rollOpenPrice(day.bar,position.code):null;
  if(roll){
   if(!(Number.isFinite(oldOpen)&&oldOpen>0)){
    const quote=day.bar[13],key=position.code+'/'+date;
    const why=quote?.[0]===position.code?quote[2]:null;
    const label=({zero:'旧约成交量为零',missing:'旧约无日线',locked:'旧约一价日，无法确认成交',invalid:'旧约行情异常'})[why];
    const reason=(label||(globalThis.ctaLockedRollOpens?.[key]>0?'旧约一价日，无法确认成交':'缺少换月日旧约有效开盘'))+'，模拟中止';
    if(trace)event.status=reason;unfilled.push([date,position.code,reason]);break;
   }
   mult=series[position.start].bar[10]*position.lots;
  }
  if(!roll&&!(volume>0&&open>0&&low>0&&high>=Math.max(open,close)&&low<=Math.min(open,close))){
   if(position){
    if(i-position.start+1>=p.hold)position.pending=true;
    if(i===series.length-1||!p.rollOpen&&series[i+1].bar[1]!==code)unfilled.push([date,code,'无有效成交，未平仓']);
   }
   if(trace)Object.assign(event,{status:'无有效成交，沿用前日估值',position:position&&{...position}});
   equity.push(equity.at(-1));continue;
  }
  const singlePrice=!roll&&high===low;
  if(singlePrice&&!position){
   if(trace)event.status='一价日，无法确认排队成交，未开仓';
   if(prev.complete&&['Buy','Sell'].includes(prev.signal)&&code===prev.bar[1]&&i>pause)rejected.push([date,code,'一价日无法确认成交',0,0]);
   equity.push(cash);continue;
  }
  if(!position&&(prev.macroLots??p.lots)>0&&i>pause&&code===prev.bar[1]&&volume>0&&open>0&&atr>0&&prev.complete&&['Buy','Sell'].includes(prev.signal)){
   if(p.slip>0&&!(Number.isFinite(tick)&&tick>0)){
    const reason='滑点缺少有效最小价位';
    rejected.push([date,code,reason,0,0]);if(trace)event.status=reason;
    equity.push(cash);continue;
   }
   const d=prev.signal==='Buy'?1:-1;
   let stop=snap(open-d*p.stop*atr,-d),target=snap(open+d*p.target*atr,d);
   if(p.exit&&p.exit!=='atr'){
    const bars=studyBars(prev.bar[1],prev.day);
    const plan=bars&&exitScenarios({bars,tick,multiplier:day.bar[10]},d,open,{rangeDays:p.rangeDays||20,platformDays:p.platformDays||5,paddingATR:p.paddingATR??.25,atrVersion:p.atrVersion,atrDays:p.atrDays||14,stopATR:p.stop,targetATR:p.target}).plans[p.exit==='range'?0:1];
    if(!plan?.stop){if(trace)event.status="退出方案条件未满足";equity.push(cash);continue}
    stop=plan.stop;target=plan.target;
   }
   if(!(stop>0&&target>0)){if(trace)event.status="止盈止损价无效";equity.push(cash);continue}
   let lots=prev.macroLots??p.lots;
   const unit=day.bar[10],cost=open*unit*p.fee/10000+(p.extraFee??0)+(p.slip??0)*tick*unit;
   if(p.budget){
    const available=budgetRoom(p,date,spent),risk=Math.abs(open-stop)*unit+cost;
    const ratio=(Math.abs(target-open)*unit-cost)/risk;
    const margin=open*unit*p.marginPct/100;
    const byRisk=Math.floor((available+1e-8)/risk),byMargin=margin?Math.floor(cash/margin):Infinity;
    const reason=!(unit>0&&risk>0&&Number.isFinite(available)&&Number.isFinite(ratio))?'风险参数缺失':byRisk<1?'风险预算不足':byMargin<1?'保证金不足':ratio<p.minRatio?'净盈亏比不足':'';
    if(reason){
     rejected.push([date,code,reason,available,risk]);
     if(trace)event.status=reason+'，未开仓';
     equity.push(cash);continue;
    }
    lots=Math.min(lots,byRisk,byMargin);mult=unit*lots;
   }
   position={lots,cost,d,code,entry:open,start:i,date,score:prev.score,source:prev.source,points:prev.points,signalDate:prev.day,
    stop,target,unit,mae:0,mfe:0};
   position.firstStop=position.stop;
  }
  if(!position){equity.push(cash);continue}
  const t=position,d=t.d;
  const adverse=d===1?low:high,favourable=d===1?high:low;
  let price=null,reason='';
  if(roll){price=oldOpen;reason='换月'}
  else if(singlePrice){
   if((open-t.stop)*d<=0||(open-t.target)*d>=0||i-t.start+1>=p.hold)t.pending=true;
   if(i===series.length-1||!p.rollOpen&&series[i+1].bar[1]!==code)unfilled.push([date,code,'一价日无法确认平仓，按收盘估值']);
  }
  else if(t.pending){price=open;reason='延期退出'}
  else if((open-t.stop)*d<=0){price=open;reason='跳空止损'}
  else if((open-t.target)*d>=0){price=open;reason='跳空止盈'}
  else if((adverse-t.stop)*d<=0){price=t.stop;reason=t.stop===t.firstStop?'止损':'移动止损'}
  else if((favourable-t.target)*d>=0){price=t.target;reason='止盈'}
  // For intraday fills only include the known path from open to exit.
  t.mae=Math.min(t.mae,((roll?oldOpen:open)-t.entry)*d*mult,((price??adverse)-t.entry)*d*mult);
  t.mfe=Math.max(t.mfe,((roll?oldOpen:open)-t.entry)*d*mult,((price??favourable)-t.entry)*d*mult);
  if(price===null&&!singlePrice){
   if(!ongoing&&i===series.length-1)reason='期末';
   else if(!p.rollOpen&&series[i+1]&&series[i+1].bar[1]!==code)reason='换月';
   else if(i-t.start+1>=p.hold)reason='到期退出';
   if(reason)price=close;
  }
  const trailATR=!singlePrice&&price===null&&p.trail>0?volatility(day):null;
  if(trailATR>0){
   const next=snap(close-d*p.trail*trailATR,-d);
   t.stop=d>0?Math.max(t.stop,next):Math.min(t.stop,next);
  }
  if(trace)Object.assign(event,{position:{...t},status:singlePrice?'一价日，未确认成交，按收盘估值':(t.start===i?'开仓':'持仓')+(reason?' → '+reason+'平仓':'')});
  if(price!==null){
   const net=(price-t.entry)*d*mult-t.cost*t.lots;
   if(p.budget&&net<0)for(const key of [date,Math.floor((Date.parse(date)/86400000+3)/7),date.slice(0,7)])spent.set(key,(spent.get(key)||0)-net);
   cash+=net;trades.push({...t,price,reason,end:date,net});
   if(trace)event.exit=trades.at(-1);
   losses=net<0?losses+1:0;
   position=null;
  }
  const value=position?cash+(close-t.entry)*d*mult:cash;
  equity.push(value);peak=Math.max(peak,value);guardPeak=Math.max(guardPeak,value);
  dd=Math.max(dd,100*(peak-value)/peak);
  const lossTrigger=p.losses>0&&losses>=p.losses;
  if(!position&&(lossTrigger||100*(guardPeak-cash)/guardPeak>=p.drawdown)){
   pause=i+p.cool;
   blocks.push([date,lossTrigger?'连续亏损':'已实现回撤',series[pause+1]?.day||'区间外']);
   losses=0;guardPeak=cash;
  }
  if(cash<=0)break;
 }
 return {...(ongoing?{positions:position?[position]:[]}:{}),trades,blocks,equity,unfilled,rejected,events,floating:equity.at(-1)-cash,net:cash-p.capital,dd,win:trades.length?100*trades.filter(t=>t.net>0).length/trades.length:null};
}
function correlationMatrix(ids,n){
 const maps=ids.map(id=>new Map(lab.data[id].rows.slice(-n).filter(b=>b[8]>0&&b[6]>0).map(b=>[b[0],b[5]/b[8]-1])));
 const dates=[...maps[0].keys()].filter(d=>maps.every(m=>m.has(d)));
 if(dates.length<10)return null;
 const centered=maps.map(m=>{const xs=dates.map(d=>m.get(d)),avg=xs.reduce((s,x)=>s+x,0)/xs.length;return xs.map(x=>x-avg)});
 const cov=centered.map(a=>centered.map(b=>a.reduce((s,x,i)=>s+x*b[i],0)/(dates.length-1)));
 if(cov.some((r,i)=>r[i]<=0))return null;
 const corr=cov.map((r,i)=>r.map((x,j)=>x/Math.sqrt(cov[i][i]*cov[j][j])));
 // Equal-risk contribution by cyclic coordinate descent with diagonal regularization.
 const w=cov.map((r,i)=>1/Math.sqrt(r[i]));
 for(let pass=0;pass<500;pass++){
  let maxChange=0;
  cov.forEach((r,i)=>{
   const a=r[i]*1.01,b=r.reduce((s,x,j)=>s+(i===j?0:x*w[j]),0);
   const value=2/(b+Math.sqrt(b*b+4*a));
   maxChange=Math.max(maxChange,Math.abs(value-w[i])/w[i]);w[i]=value;
  });
  if(maxChange<1e-8)break;
 }
 const total=w.reduce((a,b)=>a+b,0);
 return {weights:w.map(x=>x/total),corr,count:dates.length,cov};
}
async function openRisk(){
 const hash=location.hash,parts=hash.split('/');
 if(!lab.paused&&$('labBody')&&!$('labBody').querySelector('.marketPending')&&document.querySelector('.labTabs:not(.riskTabs) [data-step="0"]')){
  lab.paused={page:lab.page,children:[...researchRoot.childNodes],product:lab.product};
 }
 lab.page=parts[1]==='budget'?'风险预算':parts[1]==='rollover'?'主力换月':'组合风险';
 studyNav();
 const body=$('labBody');
 if(account.market&&!marketRisk){
  showPending(body,lab.page);
  await ensureRisk();
 }
 if(!lab.data){
  body.textContent='读取主力合约数据…';
  try{
   const response=await fetch('/lab-data.json');
   if(!response.ok)throw Error(response.status);
   lab.data=await response.json();
  }catch{
   body.innerHTML='读取行情失败。 <button type="button">重试</button>';
   body.querySelector('button').onclick=openRisk;
   return;
  }
 }
 if(hash!==location.hash||body!==$('labBody'))return;
 if(!lab.selected.size)lab.selected=new Set(favorites.filter(p=>lab.data[p]).slice(0,8));
 if(lab.data[parts[2]])lab.product=parts[2];
 renderRisk(body);
}
let lessonRequest,notesRequest;
async function loadResearchNotes(){
 const [personal,lessons]=await Promise.all([
  userRequest('/api/notes?summary=1',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()}),
  lessonRequest??=fetch('/lessons.json?v=1216r8').then(r=>{if(!r.ok)throw Error();return r.json()}).catch(e=>{lessonRequest=null;throw e})
 ]);
 const ids=new Set(lessons.map(n=>n.id));
 return [...personal.filter(n=>!ids.has(n.id)).map(n=>({...n,builtin:false})),...lessons];
}
async function openLab(){
 const routeParts=location.hash.split('/');
 const stats=routeParts[0]==='#efficacy'||routeParts[1]==='efficacy';
 if(routeParts[2]==='macroRun'&&lab.macroRun?.product===routeParts[1]){
  const facts=lab.macroRun;clearStudy();lab.product=facts.product;lab.page='模拟复盘';lab.range=facts.range.slice();lab.params={...facts.params};
  lab.source={facts,sourceName:'宏观验证 C · 技术＋宏观'};renderLab();return;
 }
 if(routeParts[2]==='resume'&&lab.playback?.facts.product===routeParts[1]){
  const a=lab.playback;clearStudy();lab.product=a.facts.product;lab.page='模拟复盘';lab.range=a.facts.range.slice();lab.params={...a.facts.params};
  lab.source={facts:a.facts,sourceName:a.sourceName,neutral:a.neutral};renderLab();return;
 }
 if(!stats&&lab.paused&&routeParts.length===1){
  const saved=lab.paused;lab.paused=null;lab.page=saved.page;lab.product=saved.product;
  researchRoot.replaceChildren(...saved.children);
  return;
 }
 clearStudy();lab.page=stats||routeParts.length===1?'规则统计':'模拟复盘';

 if(routeParts[1]&&dataset[routeParts[1]]){lab.product=routeParts[1];lab.page='模拟复盘';if(lab.inbound?.product===lab.product)Object.assign(lab.params,lab.inbound.params);lab.inbound=null}

 if(routeParts[1]==='scan')lab.page='全局扫描';
 if(routeParts[1]==='heatmap')lab.page='参数热力图';
 if(routeParts[1]==='attribution'){
  lab.page='归因分析';
  if(dataset[routeParts[2]])lab.product=routeParts[2];
  lab.signalDay=routeParts[3]||'';
  lab.revision=routeParts[4]||'recalc';
 }
 if(routeParts[1]==='knowledge'){lab.page='归因知识库';lab.baseline=null}
 researchRoot.innerHTML='<p>读取历史合约与研究记录…</p>';
 try{
  await loadRuleBars();
  if(!lab.data)lab.data=await fetch('/lab-data.json').then(r=>r.json());
  if(!account.market)lab.notes=await loadResearchNotes();
  if(location.hash!==routeParts.join('/'))return;
  if(!lab.selected.size)lab.selected=new Set(favorites.filter(p=>lab.data[p]).slice(0,8));
  renderLab();
 }catch(e){researchRoot.textContent='读取研究数据失败，请刷新重试。';console.error(e)}
}
const studyPages=['规则统计','模拟复盘','归因分析','参数热力图','归因知识库','全局扫描'];
const riskPages=['组合风险','主力换月','风险预算'];
const studyTips=[
 '按品种和周期比较规则的方向准确率与样本量，再选择规则回测。',
 '先看交易笔数、净盈亏和回撤，再追查具体信号。',
 '拆解信号与盈亏，提出要验证的假设。可直接存档，或继续比较止盈止损。',
 '用前 70% 交易日比较参数，再用后 30% 检查效果。',
 '打开记录查看依据，载入原参数复测，或用后续数据验证。',
 '按日线扫描主力合约。扫描仅用于研究，不会自动下单或覆盖评分设置。',
];
const riskTips=[
 '比较多品种相关性和风险权重。这里使用最新行情窗口。',
 '核对主力切换日期和合约价差。模拟在换月前收盘退出。',
 '结合已导入亏损和持仓风险，限制新计划可用手数。'
];
function clearStudy(){
 if(lab.params.atrVersion===1)lab.params.atrVersion=2;
 Object.assign(lab,{range:null,baseline:null,source:null,signalDay:'',revision:'recalc',openRecent:false,activeStudy:null,paused:null});
}
function goStudy(page,fromMenu=false){
 if(page===lab.page)return;
 if($('simForm')&&lab.dirty&&['模拟复盘','参数热力图','归因分析'].includes(page)){
  if(!$('simForm').reportValidity())return;
  if(account.subscription?.enforced){$('results').textContent='请先提交回测表单';return}
  runStudy();if(lab.dirty)return;
 }
 if(lab.page==='归因分析'&&['参数热力图','模拟复盘'].includes(page)){
  if(!lab.activeStudy){clearStudy();lab.page=page;renderLab();return}
  const {facts,parent,neutral,sourceName}=lab.activeStudy;
  lab.source={facts,neutral,sourceName,hypothesis:$('hypothesis')?.value};lab.baseline=parent||null;
  lab.product=facts.product;lab.range=facts.range.slice();lab.params={...facts.params};
  lab.signalDay='';lab.revision='recalc';
 }
 if(page==='归因分析'&&lab.page==='模拟复盘')lab.openRecent=true;
 if(page==='归因分析'&&lab.page==='参数热力图')lab.openRecent=true;

 lab.page=page;renderLab();
 if(!fromMenu)window.scrollTo(0,0);
}
const studyIcons=[
 'M4 20V10h3v10zm6 0V4h4v16zm7 0V7h3v13z',
 'M4 8V4h4M4 4l3 3a9 9 0 1 1-3.5 8M10 9l6 3-6 3z',
 'M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8z',
 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18M10 10h4v4h-4zm6 6h4v4h-4z',
 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M5 9h4M5 12h4M15 9h4M15 12h4',
 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M3 12h18M8 9V7m4 2V5m4 4V7M8 15v2m4-2v4m4-4v2'
];
function studyIcon(i){
 return '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+studyIcons[i]+'"/></svg>';
}
let tipTimer;
function studyTip(b,duration=1400){
 if(!matchMedia('(max-width:760px)').matches)return;
 const tip=document.getElementById('studyTip')||document.body.appendChild(document.createElement('div'));
 tip.id='studyTip';tip.setAttribute('aria-hidden','true');tip.textContent=b.getAttribute('aria-label');
 const r=b.getBoundingClientRect();
 tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,r.left+(r.width-tip.offsetWidth)/2))+'px';
 tip.style.top=(r.top>50?r.top-tip.offsetHeight-5:r.bottom+5)+'px';
 clearTimeout(tipTimer);tipTimer=setTimeout(()=>tip.remove(),duration);
}
function bindStudyIcons(){
 for(const b of document.querySelectorAll('.labTabs:not(.riskTabs) button')){
  const open=b.onclick;let timer,held=false;
  b.onpointerenter=e=>{if(e.pointerType==='mouse')studyTip(b,4000)};
  b.onfocus=()=>{if(b.matches(':focus-visible'))studyTip(b)};
  b.onpointerdown=e=>{
   held=false;clearTimeout(timer);
   if(e.pointerType!=='mouse')timer=setTimeout(()=>{held=true;studyTip(b,4000)},420);
  };
  b.onpointercancel=b.onpointerleave=e=>{clearTimeout(timer);if(e.pointerType==='mouse'||e.type==='pointercancel')document.getElementById('studyTip')?.remove()};
  b.onpointerup=()=>{clearTimeout(timer);if(held)studyTip(b,900)};
  b.oncontextmenu=e=>{if(matchMedia('(max-width:760px)').matches)e.preventDefault()};
  b.onclick=e=>{
   if(held&&(e.detail||e.pointerType==='touch')){held=false;return}
   if(e.pointerType!=='mouse')studyTip(b);
   open();
  };
 }
}
function studyNav(){
 const risk=riskPages.includes(lab.page),title=risk?'风险管理':lab.page==='全局扫描'?'全局扫描':lab.page==='归因知识库'?'交易管理':'策略研究';
 const pages=risk?riskPages:studyPages,i=pages.indexOf(lab.page);
 const buttons=pages.map((page,index)=>'<button aria-label="'+page+'" data-step="'+index+'" aria-pressed="'+(i===index)+'">'+(risk?page:studyIcon(index)+'<span>'+(index+1)+'</span><b>'+page+'</b>')+'</button>');
 researchRoot.innerHTML='<h1>'+title+'</h1><div class="labTabs'+(risk?' riskTabs':'')+'"><nav aria-label="'+title+'">'+(risk?'':buttons.join(''))+'</nav></div><div class="studyHint">'+(risk?riskTips:studyTips)[i]+'</div><section id="labBody"></section>';
 document.querySelectorAll('.labTabs button').forEach(b=>b.onclick=()=>{
  const index=+b.dataset.step;
  if(index===i)return;
  if(studyPages[index]==='全局扫描'){history.replaceState(null,'','#lab/scan');clearStudy();goStudy('全局扫描',true)}
  else {
   if(lab.page==='全局扫描')history.replaceState(null,'','#lab');
   goStudy(studyPages[index],true);
  }
 });
 {
  const old=researchRoot.querySelector('.labTabs');old.hidden=true;
  const nav=document.createElement('nav');nav.className='routeStrip';old.after(nav);
  nav.setAttribute('aria-label',title);
  const links=risk?riskPages.map((name,j)=>[['risk','risk/rollover','risk/budget'][j],name,j]):i===4?[['trade','交易计划'],['trade/orders','持仓与委托'],['account/fills','成交记录'],['trade/review','交易复盘'],['lab/knowledge','归因知识库']]:i===5?[]:[['lab/backtest','策略回测',1],['compare','模型对照'],['lab','因子研究',0],['lab/heatmap','参数优化',3],['lab/attribution','收益归因',2],['replay','交易回放']];
  for(const [url,label,step] of links){
   const el=document.createElement('a');el.href='#'+url;el.textContent=label;
   if(i===step||i===4&&url==='lab/knowledge')el.setAttribute('aria-current','page');
   if(!risk&&step!=null)el.onclick=e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();if(step!==i){history.replaceState(null,'','#'+url);goStudy(studyPages[step],true)}};
   nav.append(el)
  }
  if(!links.length)nav.remove();else if(!risk&&i!==4)nav.insertAdjacentHTML('beforeend','<a href="#lab/scan/build">组合回测</a>')
 }
 if(risk&&lab.paused){
  const back=document.createElement('a');back.className='resumeStudy';back.textContent='← 返回'+lab.paused.page;back.href='#lab';
  document.querySelector('.studyHint').prepend(back);
 }
}
function renderRisk(body){
 if(lab.page==='风险预算')return budgetView(body);
 if(lab.page==='组合风险')return portfolio(body);
 if(lab.page==='主力换月'){
  body.innerHTML='<div class="studyControls"><label>查看品种<select id="rollProduct">'+selectOptions(Object.keys(lab.data).sort().map(p=>[p,(defaults[p]||p)+' · '+p]),lab.product)+'</select></label><button id="rollStudy">用该品种模拟复盘 →</button></div><div id="labOutput"></div>';
  const draw=()=>rollover(lab.data[$('rollProduct').value].rows,$('rollProduct').value);
  $('rollProduct').onchange=draw;draw();
  $('rollStudy').onclick=()=>{location.hash='lab/'+$('rollProduct').value};return;
 }
}
function sizingForm(p){
 const values={...sizingDefaults(),extraFee:0,slip:0,...p};
 return '<div class="form"><label>仓位方式<select id="simBudget">'+selectOptions([['0','固定手数'],['1','按风险预算减仓']],String(p.budget||0))+'</select></label><label>主力换月<select id="simRoll">'+selectOptions([['0','前日收盘退出（旧口径）'],['1','换月日旧约开盘退出']],String(p.rollOpen||0))+'</select></label></div>'+
 '<details id="riskAssumptions"><summary>预算对照 · 调整历史风控假设</summary><p>按固定本金累计已实现亏损，盈利不补回额度。每次手数是上限。周、月与保证金填 0 关闭。两组都在往返基点之外另计费用和滑点，请勿重复填写。</p><div class="form">'+Object.entries(sizingFields).map(([k,l])=>'<label>'+l+'<input id="sim_'+k+'" type="number" required min="'+(['tradePct','dayPct'].includes(k)?0.01:0)+'" max="'+(k.endsWith('Pct')?100:1000000)+'" step="'+(k==='slip'?1:'any')+'" value="'+Number(values[k])+'"></label>').join('')+'</div><button type="button" id="copyBudget">载入风险预算参数</button><p id="copyStatus" role="status"></p></details>';
}
function copyRiskAssumptions(capital,fee){
 const b=readLocal('cta-budget',null);
 if(!b){$('copyStatus').textContent='风险预算已停用，未更改模拟参数。';return}
 for(const [k,v] of Object.entries(sizingDefaults()))if(k!=='marginPct')$('sim_'+k).value=v;
 capital.value=b.capital;
 const form=capital.form;
 const losses=form.querySelector('#paramlosses,[name="losses"]'),cool=form.querySelector('#paramcool,[name="cool"]');
 if(losses)losses.value=b.lossCount??0;
 if(cool)cool.value=b.coolDays??3;
 // The execution budget quotes round-trip cash and ticks, not an additional notional charge.
 fee.value=0;
 $('simBudget').value='1';
 $('simBudget').dispatchEvent(new Event('input',{bubbles:true}));
 $('copyStatus').textContent=(b.estimated?'默认测算':b.asOf+' 预算')+' · 已载入本金、风险比例及连亏保护。每手往返手续费 '+b.fee+' 元，滑点 '+b.slip+' 跳，额外基点已清零。保证金沿用模拟设置，不带入当前持仓。';
}
function readSizing(){
 return {budget:+$('simBudget').value,rollOpen:+$('simRoll').value,...Object.fromEntries(Object.keys(sizingFields).map(k=>[k,$('sim_'+k).valueAsNumber]))};
}
function sizingComparison(series,p,result){
 const other=simulate(series,{...p,budget:1-p.budget});
 const pair=p.budget?[other,result]:[result,other];
 const budget=pair[1],names=['固定手数','风险预算'];
 const html='<h3>同区间仓位对照</h3>'+table(['方式','成交','预算拒绝','净盈亏（元）','最大回撤'],pair.map((v,i)=>[names[i]+(i===p.budget?' · 当前':''),v.trades.length,v.rejected.length,v.unfilled.length||v.equity.length!==series.length?'未完成':signedNumber(v.net),number(v.dd)+'%']))+
 '<small>单品种独立模拟 · 单笔 '+p.tradePct+'% · 每日 '+p.dayPct+'% · '+(p.marginPct?'保证金 '+p.marginPct+'%':'未计保证金')+'。不套用今天的持仓、人工否决或实盘成交。每条路径独立开平仓，拒绝次数可能超过固定手数成交数。</small>'+
 (budget.rejected.length?'<details id="simRejects"><summary>未开仓原因 · '+budget.rejected.length+' 次</summary>'+table(['日期','合约','原因','可用风险 ¥','每手风险 ¥'],budget.rejected.map(([d,c,m,a,r])=>[d,c,m,number(a),number(r)]))+'</details>':'');
 return {html,other,otherLabel:names[1-p.budget]};
}
function renderLab(){
 const required=['参数热力图','规则统计','组合风险'].includes(lab.page)?2:1;
 if(!siLevel(required)){
  studyNav();$('labBody').innerHTML='<p>此功能需要 '+(required===2?'Pro':'Plus')+' 版或以上。</p><a href="/pricing.html#details">查看方案</a>';return
 }
 if(lab.page==='全局扫描'){
  studyNav();const host=$('labBody');
  import('/global-scan.js?v=si3').then(m=>{if(host.isConnected)m.mount(host)}).catch(e=>{console.error(e);host.textContent='全局扫描加载失败，请刷新重试。'});
  return;
 }
 if(account.market){
  const page=lab.page,hash=location.hash,needsNotes=['归因知识库','归因分析'].includes(page);
  const ids=page==='规则统计'?scopeIds():page==='归因知识库'?[]:[lab.product];
  const ready=ids.every(p=>marketHistory.has(p)&&(MQ.ready(p)||page==='模拟复盘'&&lab.source?.archivedSignals&&lab.source.facts.product===p)||page==='规则统计'&&defaultStudy()&&marketRules.get(p)?.basis==='main-3-5-10-v1');
  if(!ready||needsNotes&&!lab.notesReady){
   studyNav();const host=$('labBody');showPending(host,page);
   const notes=needsNotes&&!lab.notesReady?(notesRequest??=loadResearchNotes().then(n=>{lab.notes=n;lab.notesReady=true}).finally(()=>notesRequest=null)):null;
   Promise.all([notes,page==='规则统计'?prepareRules(ids):ensureProducts(ids)]).then(()=>{
    if(host.isConnected&&hash===location.hash&&lab.page===page){
     if(page!=='规则统计'&&ids.some(p=>!marketHistory.has(p)||!MQ.ready(p)&&!(page==='模拟复盘'&&lab.source?.archivedSignals&&lab.source.facts.product===p))){
      host.textContent='当前品种的数据尚未就绪。';const b=document.createElement('button');b.textContent='重试';b.onclick=renderLab;host.append(b);return
     }
     renderLab()
    }
   }).catch(marketError);return;
  }
 }
 studyNav();
 const body=$('labBody');
 if(lab.page==='归因分析')return attributionPage(body);
 if(lab.page==='归因知识库')return knowledge(body);
 if(lab.page==='规则统计')return efficacy();
 if(lab.baseline||lab.source){
  const info=document.createElement('p');
  info.className='studySource';info.textContent=(lab.baseline?'复测依据 · '+lab.baseline.title:'评分来源 · '+lab.source.sourceName)+'　原区间沿用保存的信号。';
  const reset=document.createElement('button');reset.textContent='切回当前评分方案';reset.onclick=()=>{lab.params.atrVersion=2;lab.baseline=null;lab.source=null;renderLab()};
  researchRoot.insertBefore(info,body);info.append(reset);
  const study=(lab.source||lab.baseline).facts?.macroStudy;
  if(study)info.append(' 宏观验证 · '+study.days+' 日中含历史估算 '+study.estimated+' 日 · '+(study.estimated?'仅供研究':'连续留档')+' · 快照 '+study.stamp);
  const savedMarket=(lab.source||lab.baseline).facts?.market;
  const selection=(lab.source||lab.baseline).facts?.selection;
  if(Array.isArray(selection?.grid)){
   const panel=document.createElement('details');
   const summary=document.createElement('summary');
   summary.textContent='原扫描记录 · '+selection.mode+' · '+selection.grid.length+' 组';
   const description=document.createElement('p');
   description.textContent='训练 '+selection.train.join(' 至 ')+' · 验证 '+selection.validation.join(' 至 ')+' · 目标 '+selection.goal+' · 最少 '+selection.min+' 笔 · 入选 '+selection.selected+' · 验证基准 '+number(selection.baseline.rate)+'% · 增量 '+number(selection.gain)+' 个百分点';
   panel.append(summary,description);
   panel.insertAdjacentHTML('beforeend',table(['候选','信号上界','训练收益率','最大回撤','笔数','筛选结果'],selection.grid.map(row=>[safe(row.name),number(row.cutoff),number(row.rate)+'%',number(row.dd)+'%',number(row.n),safe(row.why||'合格')])));
   info.append(panel);
  }
  if(savedMarket&&savedMarket!==account.generation&&savedMarket!=='local')info.append(' 行情版本已变化，原信号按当前价格复测。');
  if(lab.source?.back){
   const back=document.createElement('button');back.textContent='返回扫描结果';back.id='gsBack';back.onclick=lab.source.back;info.prepend(back);
  }
 }
 const bars=lab.data[lab.product].rows;
 body.innerHTML='<div class="studyControls"><label>品种<select id="labProduct">'+selectOptions(Object.keys(lab.data).sort().map(p=>[p,(defaults[p]||p)+' · '+p]),lab.product)+'</select></label></div><div id="labOutput"></div>';
 $('labProduct').onchange=e=>{lab.product=e.target.value;rememberProduct(lab.product);clearStudy();renderLab()};

 const range=lab.range||[bars.at(-Math.min(252,bars.length))[0],bars.at(-1)[0]];
 const control=$('labProduct').parentElement.parentElement;
 control.insertAdjacentHTML('beforeend',['起始','结束'].map((label,i)=>'<label>'+label+'交易日<input type="date" id="range'+i+'" value="'+range[i]+'" required></label>').join(''));
 $('labOutput').innerHTML='<form id="simForm"><details><summary>调整止盈止损、成本与账户保护</summary><div class="form">'+Object.entries(settingsLabels).map(([k,label])=>'<label>'+label+'<input type="number" id="param'+k+'" min="'+(['fee','trail'].includes(k)?0:0.01)+'" step="'+(['hold','lots','cool','losses'].includes(k)?1:'any')+'" value="'+lab.params[k]+'" required></label>').join('')+'</div></details><button>'+ (lab.page==='参数热力图'?'重新计算热力图':'运行模拟')+'</button></form><div id="results"></div>';
 $('simForm').insertAdjacentHTML('afterbegin','<label>退出方式<select id="exitModel">'+selectOptions([['atr','ATR 倍数'],['range','支撑 / 压力'],['break','平台突破']],lab.page==='参数热力图'?'atr':lab.params.exit||'atr')+'</select></label><small>回测按前一交易日的关键位与 ATR(14) 判断，次日开盘不满足条件时跳过。热力图仅检验 ATR 倍数。</small>');
 $('simForm').querySelector('details').insertAdjacentHTML('afterend',sizingForm(lab.params));
 $('copyBudget').onclick=()=>copyRiskAssumptions($('paramcapital'),$('paramfee'));
 if(lab.page==='参数热力图')body.insertAdjacentHTML('afterbegin','<div class="routeStrip"><b>单品种热力图</b><a href="#lab/scan/params">批量参数优化</a><a href="#lab/scan/strategy">批量策略优化</a></div>');
 $('exitModel').disabled=lab.page==='参数热力图';
 for(const k of ['hold','lots','cool'])$('param'+k).min=1;
 $('paramlosses').min=0;
 control.insertAdjacentHTML('beforeend','<label>回测区间<select id="simPeriod">'+selectOptions([['custom','自定义'],[1,'近 1 年'],[3,'近 3 年'],[5,'近 5 年'],[10,'近 10 年'],['all','全部历史']], 'custom')+'</select></label>');
 $('range0').oninput=$('range1').oninput=()=>{$('simPeriod').value='custom'};
 $('simPeriod').onchange=e=>{
  const n=e.target.value;if(n==='custom')return;
  const end=bars.at(-1)[0],date=new Date(end);date.setUTCFullYear(date.getUTCFullYear()-Number(n==='all'?0:n));
  $('range0').value=n==='all'?bars[0][0]:[bars[0][0],date.toISOString().slice(0,10)].sort()[1];
  $('range1').value=end;$('simForm').requestSubmit();
 };
 $('simForm').onsubmit=async e=>{
  e.preventDefault();const form=e.currentTarget;
  if(!siLevel(2)&&($('range1').valueAsDate-$('range0').valueAsDate)>366*86400000){$('results').textContent='Plus 版最多可回测一年';return}
  if(await siUse('test')&&form.isConnected)runStudy()
 };
 body.oninput=e=>{if(e.target.closest(".returnChart,.strategyTools"))return;lab.dirty=true;$('results').textContent='参数已变更，请重新运行。'};
 if(account.subscription?.enforced){$('results').textContent='提交后使用一次回测额度。';lab.dirty=true}else runStudy();
}
function runStudy(){
 const p=lab.product,params=Object.fromEntries(Object.keys(settingsLabels).map(k=>[k,$('param'+k).valueAsNumber]));
 Object.assign(params,readSizing(),{atrVersion:lab.params.atrVersion??2,...(lab.params.atrDays?{atrDays:lab.params.atrDays}:{}),exit:$('exitModel').value,rangeDays:lab.params.rangeDays||20,platformDays:lab.params.platformDays||5,paddingATR:lab.params.paddingATR??.25});
 const range=[$('range0').value,$('range1').value];
 const origin=lab.source?.facts||lab.baseline?.facts;
 if(origin?.macroStudy&&(range[0]<origin.range[0]||range[1]>origin.range[1])){
  lab.dirty=true;$('results').textContent='超出宏观验证快照区间，请重新进行宏观验证或切回当前评分方案。';return;
 }
 if(lab.source?.archivedSignals&&(range[0]<origin.range[0]||range[1]>origin.range[1])){
  const source=lab.source,form=$('simForm'),output=$('results');
  const pending=document.createTextNode('正在读取原区间以外的评分数据…');
  lab.dirty=true;output.replaceChildren(pending);
  ensureProducts([p],!!origin.config.analytics?.consensus).then(()=>{
   if(form.isConnected&&lab.source===source&&pending.isConnected){
    source.archivedSignals=false;form.requestSubmit();
   }
  }).catch(()=>{if(form.isConnected&&pending.isConnected)output.textContent='区间外数据不可用，请重试或恢复原存档日期。'});
  return;
 }
 const frozen=new Map((origin?.samples||[]).map(s=>[s[0],s]));
 if(origin?.samples&&lab.data[p].rows.some(b=>b[0]>=range[0]&&b[0]<=range[1]&&b[0]>=origin.range[0]&&b[0]<=origin.range[1]&&frozen.get(b[0])?.[1]!==b[1])){
  lab.dirty=true;$('results').textContent='归档信号与当前主力不一致，请切回当前方案重算。';return;
 }
 const series=lab.data[p].rows.flatMap((bar,i)=>{
  if(bar[0]<range[0]||bar[0]>range[1])return [];
  const prior=DaySession.day!==!!origin?.config?.dayEntry?null:frozen.get(bar[0]);
  if(prior&&prior[1]===bar[1]){
    const [,code,points,source,score,signal,complete,adjusted,weights]=prior;
    return [{bar,day:bar[0],code,points,source,score,signal,complete,adjusted,weights}];
  }
  if(lab.source?.neutral||origin?.neutralMacro||lab.baseline?.finding&&lab.baseline.facts.results){
    const points=[50,50,...dataset[p][i][2]],cfg=origin.config;
    const v=evaluate({context:{product:p,code:bar[1],day:bar[0]},points,stops:[]},cfg.weights,cfg.curves,cfg);
    return [{bar,day:bar[0],code:bar[1],points,source:'默认中性',score:v.score,complete:v.complete,signal:signal(v.score,cfg.cutoff)}];
  }
  return [{bar,...historyPoint(p,dataset[p][i],origin?.config||config)}];
 });
 const out=$('results');
 if(!range.every(Boolean)||series.length<2){lab.dirty=true;out.textContent='所选区间至少需要两个交易日。';return}
 lab.dirty=false;lab.range=range;lab.params=params;
 const actualRange=[series[0].day,series.at(-1).day];
 document.querySelector('.openAttribution')?.remove();
 const result=simulate(series,params);
 const facts={archiveParent:lab.source?.archiveParent,product:p,range:actualRange,params,market:account.generation||'local',config:{...(origin?.config||inputs()),dayEntry:DaySession.day},version:scoreVersion(origin?.config||config),net:result.net,dd:result.dd,win:result.win,count:result.trades.length};
 out.innerHTML='<p>'+(DaySession.day?'日盘交易 · 前收评分叠加夜盘增量，日盘开盘入场。缺快照不新开仓。':'夜盘交易 · 基础评分，下一交易日首次开盘入场。')+'日线不提供准确成交时刻，止盈与止损互斥，同日双触按止损优先，移动止损次日生效。一价日不假定成交，触及退出条件时顺延至下一可成交日。触发保护后暂停新仓。</p><p>'+sizingText(params)+' · '+actualRange.join(' 至 ')+' · 行情 '+safe(facts.market)+'。'+(params.rollOpen?'假设开盘前已知主力切换，缺旧约报价时中止。':'旧口径假设前日收盘可知换月，可能存在前视偏差。')+'</p>';
 facts.unfilled=result.unfilled||[];
 if(origin?.macroStudy){
  facts.macroTemplate=origin.macroTemplate;
  facts.version=origin.version;
  facts.macroStudy={...origin.macroStudy,days:series.length,estimated:series.filter(s=>s.source?.includes('历史估算')).length};
 }
 if(origin?.selection)facts.selection=origin.selection;
 facts.neutralMacro=!!(lab.source?.neutral||origin?.neutralMacro||lab.baseline?.finding&&lab.baseline.facts.results);
 const rows=result.trades;
 const attribution={};
 for(const t of rows){
  const key=(t.d>0?'多头':'空头')+' · '+t.reason;
  const a=attribution[key]??={count:0,net:0};a.count++;a.net+=t.net;
 }
 facts.attribution=attribution;
 facts.samples=series.map(axSnapshot);
 const statsByRule=ruleLabels(facts.config).concat((facts.config.extra||[]).map(x=>safe(x.name))).map((name,k)=>{
   const same=rows.filter(t=>t.points[k]!=null&&(t.points[k]-50)*t.d>0);
   const opposite=rows.filter(t=>t.points[k]!=null&&(t.points[k]-50)*t.d<0);
   const average=items=>items.length?number(items.reduce((sum,t)=>sum+t.net,0)/items.length):'—';
   return [name,same.length,average(same),opposite.length,average(opposite)];
 });
 facts.ruleStudy=statsByRule;
 lab.recent={series,equity:result.equity,facts,trades:rows,selected:0,parent:lab.baseline,neutral:facts.neutralMacro,sourceName:lab.source?.sourceName||lab.baseline?.title||'当前策略'};
 if(lab.page==='参数热力图'){
  out.replaceChildren();return heatmap(out,series,params);
 }
 out.innerHTML+='<div class="labStats">'+[['已实现净盈亏（元）',number(result.net)],['浮动盈亏（元）',number(result.floating)],['权益变化（元）',number(result.equity.at(-1)-params.capital)],['最大回撤',number(result.dd)+'%'],['胜率',result.win===null?'—':number(result.win)+'%'],['平仓笔数',rows.length],['触发保护',result.blocks.length]].map(([label,v])=>'<div><small>'+label+'</small><strong>'+v+'</strong></div>').join('')+'</div>';
 if(result.unfilled?.length)out.innerHTML+='<p class="warn">有无法平仓的合约，净盈亏仅统计已平仓交易。</p>'+table(['日期','合约','原因'],result.unfilled);
 const proxies=new Set(rows.filter(t=>series[t.start].bar[12]===false).map(t=>t.code));if(proxies.size)out.innerHTML+='<small>'+proxies.size+' 个历史合约按历史报价间距及同品种近期价位估算。</small>';
 const high=Math.max(...result.equity),low=Math.min(...result.equity);
 out.innerHTML+='<div id="equityPlot"></div><p>区间权益 '+number(low)+' 至 '+number(high)+' 元</p>';
 if(result.blocks.length)out.innerHTML+='<details><summary>保护触发记录</summary>'+table(['触发日','条件','最早恢复日'],result.blocks)+'</details>';
 out.innerHTML+='<details><summary>按入场规则复盘</summary><p>以原始分与持仓方向的关系分组。单笔交易可同时符合多条规则，各行不可相加。</p>'+table(['规则','同向笔数','同向均盈亏','反向笔数','反向均盈亏'],statsByRule)+'</details>';
 out.innerHTML+='<h3>收益归因</h3>'+table(['方向与退出原因','笔数','净盈亏（元）'],Object.entries(attribution).map(([k,a])=>[k,a.count,number(a.net)]));
 out.innerHTML+='<details open><summary>逐笔复盘 · MAE / MFE</summary><p>最大浮亏与浮盈单位为元。盘中退出日只计已知的开盘和退出价格，可能低估日内波动。</p>'+table(['入场','合约','手数','方向','评分','开仓','初始止损','目标','退出日','平仓','原因','净盈亏','MAE','MFE'],rows.map((t,i)=>['<button class="tradeLink" data-trade="'+i+'" title="查看本笔交易归因">'+t.date+' ↗</button>',t.code,t.lots,t.d===1?'多':'空',number(t.score),t.entry,number(t.firstStop),number(t.target),t.end,number(t.price),t.reason,number(t.net),number(t.mae),number(t.mfe)]))+'</details>';
 if(lab.baseline){
  const b=lab.baseline;
  if(range[0]>b.facts.range[1]){
   const benchmark=simulate(series,b.facts.params);
   out.innerHTML+='<h3>后续样本 · 同期验证</h3>'+table(['方案','净盈亏','最大回撤','笔数'],[['原参数',number(benchmark.net),number(benchmark.dd)+'%',benchmark.trades.length],['本次参数',number(result.net),number(result.dd)+'%',rows.length]]);
  }
  out.innerHTML+='<h3>与归因记录对照</h3>'+table(['样本','区间','净盈亏','最大回撤','笔数'],[b.facts,facts].map((v,i)=>[i?'本次':'原记录',v.range.join(' 至 '),number(v.net),number(v.dd)+'%',v.count]))+'<p>'+(range[0]>b.facts.range[1]?'后续独立日期区间':'区间重叠或早于原记录，属于复测')+'</p>';
 }
 if(lab.source?.fromFavorite){
  const savedRun=lab.source.facts;
  const diff=document.createElement('p');
  diff.className='savedCompare';
  diff.textContent='收藏时净盈亏 '+number(savedRun.net)+' 元 · 最大回撤 '+number(savedRun.dd)+'%'+(range.join()===savedRun.range.join()?' · 本次盈亏差 '+signedNumber(facts.net-savedRun.net)+' 元':' · 当前区间已变更');
  out.querySelector('.labStats').after(diff);
 }
 const compare=sizingComparison(series,params,result);
 $('equityPlot').insertAdjacentHTML('afterend',compare.html);
 const lines=[curveRun('本次模拟',series,result)];
 if(!lab.source?.fromFavorite&&!lab.baseline)lines.push(curveRun(compare.otherLabel,series,compare.other));
 if(lab.source?.fromFavorite&&JSON.stringify(lab.source.facts.params)!==JSON.stringify(params))lines.push(curveRun('收藏参数',series,simulate(series,lab.source.facts.params)));
 if(lab.baseline)lines.push(curveRun('原参数',series,simulate(series,lab.baseline.facts.params)));
 returnChart($('equityPlot'),{模拟:lines});
 out.querySelectorAll('.tradeLink').forEach(b=>b.onclick=()=>{lab.recent.selected=+b.dataset.trade;goStudy('归因分析')});
 const next=document.createElement('button');next.className='openAttribution';
 next.textContent=rows.length?'分析本次交易归因 →':'查看信号与未开仓日期 →';
 next.onclick=()=>goStudy('归因分析');out.querySelector('.labStats').after(next);
 strategySaveButton(next,facts);researchChecks(next.parentElement,series,facts);
 const play=document.createElement('button');play.id='runReplay';play.type='button';play.textContent='同区间回放';
 play.onclick=()=>{lab.playback=lab.recent;location.hash='replay/'+p+'/study'};
 next.after(play);
 const macroLink=document.createElement('a');macroLink.href='#macro/validate/'+p+'/study';macroLink.textContent='同区间宏观验证';play.after(macroLink);
 noteForm(out,facts,rows);
}
function noteForm(out,facts,trades,parent=lab.baseline){
 out.insertAdjacentHTML('beforeend','<form id="noteForm"><h3>记录归因与下一轮验证</h3><label>标题<input id="noteTitle" maxlength="120" required></label><label>关联交易<select id="tradePick"><option value="">整个区间</option>'+trades.map((t,i)=>'<option value="'+i+'">'+t.date+' '+t.code+' '+t.reason+' '+number(t.net)+'</option>').join('')+'</select></label><label>归因假设<textarea id="hypothesis" required maxlength="3000" placeholder="例如，震荡期的连续止损可能来自突破条件过宽"></textarea></label><label>下一步测试<textarea id="experiment" required maxlength="3000" placeholder="记录调整的参数、验证区间和判断依据"></textarea></label><label>结论<select id="verdict"><option>待验证</option><option>支持假设</option><option>不支持假设</option><option>样本不足</option></select></label><button>保存到归因知识库</button><p id="noteMsg"></p></form>');
 $('noteTitle').value=parent?('复测 · '+parent.title).slice(0,120):facts.product+' · '+facts.range.join(' 至 ');
 if(parent){$('hypothesis').value=parent.hypothesis;$('experiment').value=parent.experiment}
 const id=crypto.randomUUID();
 Favorites.action($('noteForm'),()=>Favorites.review({facts,title:$('noteTitle').value.trim(),trade:trades[$('tradePick').value],hypothesis:$('hypothesis').value.trim(),experiment:$('experiment').value.trim(),verdict:$('verdict').value}),'收藏复盘');
 $('noteForm').oninput=e=>e.stopPropagation();
 $('noteForm').onsubmit=async e=>{
  e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
  const record={id,title:$('noteTitle').value.trim(),hypothesis:$('hypothesis').value.trim(),experiment:$('experiment').value.trim(),verdict:$('verdict').value,parent:parent?.id,trade:trades[$('tradePick').value],facts};
  try{
   const res=await userRequest('/api/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});
   if(!res.ok)throw Error();
   lab.notes=await loadResearchNotes();
   lab.notesReady=true;
   Object.assign(libraryState,{q:'',product:'',status:'',sort:'recent',page:1});lab.baseline=null;lab.page='归因知识库';lab.source=null;if(/^#(compare|macro)/.test(location.hash))location.hash='lab/knowledge';else renderLab();
  }catch{$('noteMsg').textContent='保存未确认，请重试。';button.disabled=false}
 };
}
async function fullNote(n){
 if(!n.summaryOnly)return n;
 const res=await userRequest('/api/notes?id='+encodeURIComponent(n.id));
 if(!res.ok)throw Error('未找到记录');
 const item=await res.json();
 if(item.id!==n.id)throw Error('记录不匹配');
 Object.assign(n,item,{summaryOnly:false});return n;
}
const libraryState={q:'',status:'',product:'',sort:'recent',page:1,size:15};
function knowledge(body){
 const state=libraryState;
 const products=[...new Set(lab.notes.map(n=>n.facts.product))].sort();
 const statuses=['待验证','支持假设','不支持假设','样本不足'];
 const opts=(values,label,current)=>selectOptions([['',label],...values.map(v=>[v,defaults[v]?defaults[v]+' · '+v:v])],current);
 body.innerHTML=`<div class="kbTools">
 <input id="notesQuery" type="search" aria-label="检索知识库" placeholder="搜索标题、假设、结论或参数">
 <button id="newStudy">＋ 新建归因</button>
 <select id="kbProduct" aria-label="品种">${opts(products,'全部品种',state.product)}</select>
 <select id="noteStatus" aria-label="验证状态">${opts(statuses,'全部状态',state.status)}</select>
 <select id="kbSort" aria-label="排序">${selectOptions([['recent','最新保存'],['old','最早保存'],['count','交易笔数 ↓'],['net','净盈亏 ↓'],['dd','回撤从低到高']],state.sort)}</select></div>
 <div class="kbHead kbGrid"><span>品种</span><span>归因主题</span><span>验证状态</span><span>笔数</span><span>净盈亏（元）</span><span>最大回撤</span><span>保存日期</span><span></span></div>
 <div id="noteList"></div><div class="kbFoot"><span id="kbCount" aria-live="polite"></span><select id="kbSize" aria-label="每页记录数">${selectOptions([10,15,30,50].map(v=>[v,v+' 条 / 页']),state.size)}</select><div id="kbPages"></div></div>
 <dialog id="kbDrawer" aria-label="归因详情"><div class="kbBar"><b>归因详情</b><button id="kbClose" aria-label="关闭详情">×</button></div><div id="kbContent"></div></dialog>`;
 $('notesQuery').value=state.q;
 $('newStudy').onclick=()=>{clearStudy();lab.page='归因分析';renderLab()};
 const drawer=$('kbDrawer');
 $('kbClose').onclick=()=>drawer.close();
 drawer.onclick=e=>{if(e.target===drawer&&e.clientX<drawer.getBoundingClientRect().left)drawer.close()};
 const index=lab.notes.map(n=>{
  const f=n.facts;
  return {n,search:[n.builtin?'内置案例':'我的记录',n.title,n.finding,n.hypothesis,n.experiment,n.verdict,f.product,defaults[f.product],n.trade?.code,f.signalEvidence?.code,settingsLabels[f.variant?.field],...Object.entries(f.params).map(([k,v])=>(settingsLabels[k]||sizingFields[k]||({budget:'按预算减仓',rollOpen:'换月日开盘退出',exit:'退出模型',rangeDays:'区间',platformDays:'平台',paddingATR:'缓冲'})[k]||k)+' '+v)].join(' ').toLowerCase()};
 });
 function list(){
  $('notesQuery').suggestions=()=>index.filter(({n})=>(!state.product||n.facts.product===state.product)&&(!state.status||n.verdict===state.status)).map(({n,search})=>[n.title,n.title,n.facts.product,search]);
  const words=state.q.toLowerCase().trim().split(/\s+/);
  const notes=index.filter(({n,search})=>(!state.product||n.facts.product===state.product)&&(!state.status||n.verdict===state.status)&&words.every(w=>search.includes(w))).map(v=>v.n);
  if(state.sort==='old')notes.reverse();
  if(['count','net','dd'].includes(state.sort))notes.sort((a,b)=>(a.facts[state.sort]-b.facts[state.sort])*(state.sort==='dd'?1:-1));
  const total=Math.max(1,Math.ceil(notes.length/state.size));
  state.page=Math.min(total,state.page);
  const start=(state.page-1)*state.size;
  const root=$('noteList');root.replaceChildren();
  if(!notes.length){
   root.innerHTML='<div class="kbEmpty">'+(lab.notes.length?'没有符合条件的记录。<button>清除筛选</button>':'暂无记录，点击「新建归因」保存第一条。')+'</div>';
   if(lab.notes.length)root.querySelector('button').onclick=()=>{Object.assign(state,{q:'',status:'',product:'',page:1});knowledge(body)};
  }
  for(const n of notes.slice(start,start+state.size)){
   const f=n.facts,p=f.product,row=document.createElement('button');
   row.className='kbGrid kbRow';row.setAttribute('aria-haspopup','dialog');
   const date=new Date(n.created.replace(' ','T')+'Z').toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
   const title=n.title.replace((defaults[p]||p)+' · ','');
   row.innerHTML=`<strong>${escapeHtml(p)}</strong><span class="kbTitle">${n.builtin?'<small class="lessonTag">案例</small>':''}${escapeHtml(title)}</span><span class="kbStatus s${statuses.indexOf(n.verdict)}">${escapeHtml(n.verdict)}</span><span class="kbNum">${Number(f.count)}</span><span class="kbNum ${f.net>0?'profit':f.net<0?'loss':''}">${signedNumber(f.net)}</span><span class="kbNum">${f.dd==null?'—':number(f.dd)+'%'}</span><time>${escapeHtml(date)}</time><span class="kbArrow">›</span>`;
   row.firstChild.title=defaults[p]||p;row.title=n.title;
   row.onclick=async()=>{
    const content=$('kbContent');content.textContent='读取归因详情…';content.dataset.id=n.id;
    drawer.showModal();drawer.scrollTop=0;
    if(f.source==='ledger'){ledgerDetail(content,n);return}
    try{await Promise.all([fullNote(n),ensureProducts([p])]);if(content.dataset.id===n.id){content.replaceChildren();detail(n,content)}}
    catch{if(content.dataset.id===n.id)content.textContent='详情加载失败，请关闭后重试。'}
   };
   root.append(row);
  }
  $('kbCount').textContent='共 '+notes.length+' 条';
  const pages=$('kbPages');pages.replaceChildren();
  function page(label,i){
   const b=document.createElement('button');b.textContent=label;
   b.disabled=i<1||i>total;
   if(label===String(state.page))b.setAttribute('aria-current','page');
   b.onclick=()=>{state.page=i;list();body.scrollIntoView({block:'start'})};pages.append(b);
  }
  page('上一页',state.page-1);
  const first=Math.max(1,Math.min(state.page-1,total-2));
  for(let i=1;i<=total;i++){
   if(i===1||i===total||(i>=first&&i<first+3))page(String(i),i);
   else if(i===2||i===total-1&&i>=first+3)pages.append('…');
  }
  page('下一页',state.page+1);
 }
 for(const [id,key] of Object.entries({notesQuery:'q',noteStatus:'status',kbProduct:'product',kbSort:'sort',kbSize:'size'})){
  $(id)[id==='notesQuery'?'oninput':'onchange']=e=>{state[key]=key==='size'?+e.target.value:e.target.value;state.page=1;list()};
 }
 list();
 function detail(n,content){
   const f=n.facts,card=document.createElement('article'),parent=lab.notes.find(x=>x.id===n.parent);
   card.className='labNote';
   const text=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;card.append(el)};
   text('h3',n.title+' · '+n.verdict);
   if(n.finding&&f.results){
    const k=f.variant.field;
    text('small','历史模拟 · '+f.product+'　'+settingsLabels[k]+'　'+f.params[k]+' → '+f.variant.value+'　·　宏观固定 50 分');
    text('p',n.finding);
    const comparison=document.createElement('div');
    comparison.innerHTML=table(['区间','原净盈亏（元）','调整后（元）','差额（元）','最大回撤变化','成交笔数'],f.results.map(({range,a,b},i)=>[(i?'后续验证':'研究期')+'<br><small>'+escapeHtml(range.join(' 至 '))+'</small>',number(a.net),number(b.net),signedNumber(b.net-a.net),number(a.dd)+'% → '+number(b.dd)+'%',Number(a.count)+' → '+Number(b.count)]));
    card.append(comparison);
   }else text('small',f.product+'　'+f.range.join(' 至 ')+'　'+f.version);
   if(parent)text('p','源自 '+parent.title);
   if(!n.finding)text('p',f.count+' 笔，净盈亏 '+number(f.net)+' 元，最大回撤 '+number(f.dd)+'%');
   if(n.trade)text('p',n.trade.code+' '+n.trade.date+' '+n.trade.reason+' · 净盈亏 '+number(n.trade.net)+' · MAE '+number(n.trade.mae)+' · MFE '+number(n.trade.mfe)+' · 原始分 '+n.trade.points.join(' / '));
   text('p','假设　'+n.hypothesis);text('p',(n.finding?'下一步　':'验证　')+n.experiment);
   const details=document.createElement('details');details.innerHTML='<summary>查看参数与盈亏归因</summary>';
   const lines=document.createElement('p');lines.textContent=Object.entries(f.params).map(([k,v])=>(settingsLabels[k]||sizingFields[k]||({budget:'按预算减仓',rollOpen:'换月日开盘退出',exit:'退出模型',rangeDays:'区间',platformDays:'平台',paddingATR:'缓冲'})[k]||k)+' '+v).join(' · ')+'　评分权重 '+f.config.weights.join(' / ')+'　阈值 '+f.config.cutoff;details.append(lines);
   for(const [key,value] of Object.entries(f.attribution)){
    const item=document.createElement('p');item.textContent=key+'　'+value.count+' 笔　'+number(value.net)+' 元';details.append(item);
   }
   if(f.ruleStudyAblation){
    const matrix=document.createElement('div');
    matrix.innerHTML=table(['中性化规则','信号变化','笔数','净盈亏','原策略盈亏差','回撤'],f.ruleStudyAblation.map(row=>row.map(escapeHtml)));
    details.append(matrix);
   }
   if(f.ruleStudy){
    const matrix=document.createElement('div');
    matrix.innerHTML=table(['规则','同向笔数','同向均盈亏','反向笔数','反向均盈亏'],f.ruleStudy.map(row=>row.map(escapeHtml)));
    details.append(matrix);
   }
   if(f.unfilled?.length)text('p','有未成交记录，仅包含已平仓损益。');
   if(f.gridTest)card.insertAdjacentHTML('beforeend',gridComparison(f.gridTest,f.params));
   if(f.signalEvidence)text('p','关联信号 · '+f.signalEvidence.day+' '+f.signalEvidence.code+' '+f.signalEvidence.signal+' '+f.signalEvidence.score+' 分');
   archivedCurves(card,n);
   card.append(details);
   const actions=document.createElement('div');actions.className='actions';
   Favorites.action(actions,()=>Favorites.review({...n,facts:f}),'收藏复盘');
   if(f.samples){
    const inspect=document.createElement('button');inspect.textContent='查看信号归因';
    inspect.onclick=()=>{lab.product=f.product;lab.signalDay='';lab.revision='recalc';lab.page='归因分析';renderLab();$('atStrategy').value='note:'+lab.notes.indexOf(n);$('atStrategy').onchange()};
    actions.append(inspect);
   }
   for(const next of [false,true]){
    const b=document.createElement('button');b.textContent=next?(f.gridTest?'重跑验证段':'后续区间验证'):'载入原参数复测';
    const after=lab.data[f.product].rows.filter(r=>r[0]>f.range[1]);b.disabled=next&&after.length<2;
    b.onclick=()=>{clearStudy();lab.baseline=n;lab.product=f.product;lab.params={...f.params};if(next&&f.variant)lab.params[f.variant.field]=f.variant.value;if(next&&f.gridTest)Object.assign(lab.params,f.gridTest.candidate);lab.range=next?(f.gridTest?.range.slice()||f.results?.[1]?.range.slice()||[after[0][0],after.at(-1)[0]]):f.range.slice();lab.page='模拟复盘';renderLab()};actions.append(b);
   }
   card.append(actions);content.append(card);
 }
}
function heatInk(rgb){
  const linear=rgb.map(channel=>{
   const v=channel/255;
   return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;
  });
  const luminance=linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
  return luminance>0.179?'#000':'#fff';
 }
const corrScale=[[0,77,56],[63,174,124],[234,234,234],[255,119,119],[255,0,0]];
function corrColor(x){
 const pos=(Math.max(-1,Math.min(1,x))+1)*2,i=Math.min(3,Math.floor(pos));
 return corrScale[i].map((v,k)=>Math.round(v+(corrScale[i+1][k]-v)*(pos-i)));
}
function correlationHeatmap(ids,m){
 const label=id=>escapeHtml(defaults[id]||id);
 const gradient=corrScale.map(c=>'rgb('+c.join(',')+')').join(',');
 const head=ids.map(id=>'<th scope="col" title="'+label(id)+'">'+escapeHtml(id)+'</th>').join('');
 const rows=m.corr.map((row,i)=>{
  const cells=row.map((value,j)=>{
   const x=Number(value.toFixed(2)),color=corrColor(x);
   const title=label(ids[i])+' × '+label(ids[j])+' · '+value.toFixed(4);
   return '<td title="'+title+'" style="background:rgb('+color.join(',')+');color:'+heatInk(color)+'">'+number(x)+'</td>';
  }).join('');
  return '<tr><th scope="row" title="'+label(ids[i])+'">'+escapeHtml(ids[i])+'</th>'+cells+'</tr>';
 }).join('');
 return '<h3>收益相关性</h3><div class="corrKey"><div style="background:linear-gradient(to right,'+gradient+')"></div><span>−1 负相关</span><span>0</span><span>正相关 +1</span></div><div class="corrScroll" tabindex="0" role="region" aria-label="收益相关性矩阵"><table><thead><tr><th scope="col">品种</th>'+head+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function gridComparison(g,p){
 const param=v=>v.stop+' / '+v.target;
 return '<small>验证段 '+g.range.map(escapeHtml).join(' 至 ')+' · 各段独立起算</small>'+table(['区间与方案','止损 / 止盈 ATR','净盈亏（元）','最大回撤','笔数'],[g.train,g.base,g.test].map((v,i)=>[['训练 · 候选','验证 · 原参数','验证 · 候选'][i],escapeHtml(param(i===1?p:g.candidate)),number(v.net),number(v.dd)+'%',Number(v.count)]));
}
function gridIssue(r,length){
 if(r.unfilled.length||r.equity.length!==length)return '成交不完整';
 if(!Number.isFinite(r.net)||!r.equity.every(v=>Number.isFinite(v)&&v>0))return '权益异常';
 return r.trades.length<3?'不足 3 笔':'';
}
function gridWalk(series,p,choices){
 const folds=[];
 for(let k=2;k<5;k++){
  const cut=Math.floor(series.length*k/5),end=Math.floor(series.length*(k+1)/5);
  const train=series.slice(0,cut),test=series.slice(cut,end);
  if(train.length<2||test.length<2)continue;
  let winner=null;
  for(const {stop,target} of choices){
   const r=simulate(train,{...p,exit:'atr',stop,target});
   if(!gridIssue(r,train.length)&&(!winner||r.net>winner.net))winner={stop,target,net:r.net};
  }
  const fold={trainEnd:train.at(-1).day,start:test[0].day,end:test.at(-1).day,winner};
  folds.push(fold);
  if(!winner){fold.issue='无合格训练组合';continue}
  const original=simulate(test,p),candidate=simulate(test,{...p,exit:'atr',stop:winner.stop,target:winner.target});
  const issue=gridIssue(original,test.length),other=gridIssue(candidate,test.length);
  fold.issue=issue?'原参数'+issue:other?'候选'+other:'';
  fold.base=original.net;fold.net=candidate.net;
  if(!fold.issue)fold.delta=candidate.net-original.net;
  fold.test=test;fold.original=original;fold.candidate=candidate;
 }
 return folds;
}
function showGridWalk(host,series,p,choices){
 const folds=gridWalk(series,p,choices),valid=folds.filter(x=>!x.issue);
 const plots={};
 for(const f of folds)if(f.winner)plots[f.start+' 至 '+f.end]=[curveRun('原参数',f.test,f.original),curveRun('候选',f.test,f.candidate)];
 host.innerHTML='<p>从前 40% 开始训练，每轮增加 20%，只用训练净盈亏选参。随后 20% 独立验证，各段空仓起算。训练候选和验证双方各需至少 3 笔完整交易，权益须始终为正。</p>'+
 '<p>可比 '+valid.length+' / '+folds.length+' 段，候选盈利且超过原参数 '+valid.filter(f=>f.delta>0&&f.net>0).length+' 段。'+(valid.length<3?'可比区间不足。':'')+'各轮参数可不同，结果不代表当前选中格子的表现。</p>'+
 table(['训练截至','验证区间','止损 / 止盈 ATR','原参数 ¥','候选 ¥','增量 ¥','状态'],folds.map(f=>[f.trainEnd,f.start+' 至 '+f.end,f.winner?f.winner.stop+' / '+f.winner.target:'—',f.issue?'—':number(f.base),f.issue?'—':number(f.net),f.issue?'—':signedNumber(f.delta),f.issue||'完成']))+'<div id="walkCurve"></div>';
 if(Object.keys(plots).length)returnChart(host.querySelector('#walkCurve'),plots);
}
function heatmap(out,series,p){
 const cut=Math.floor(series.length*.7);
 if(cut<2||series.length-cut<2){out.textContent='请扩大测试区间。';return}
 const stops=[.5,1,1.5,2,2.5,3],targets=[1,1.5,2,3,4,5];
 const cells=stops.map(stop=>targets.map(target=>{
  const params={...p,exit:'atr',stop,target};
  return {stop,target,train:simulate(series.slice(0,cut),params),test:simulate(series.slice(cut),params)};
 }));
 for(const c of cells.flat())c.issue=gridIssue(c.train,cut);
 const values=cells.flat().filter(c=>!c.issue).map(cell=>rounded(cell.train.net));
 const loss=Math.abs(Math.min(0,...values)),gain=Math.max(0,...values);
 const gray=[234,234,234];
 const red=[[255,238,238],[255,119,119],[255,0,0]];
 const green=[[226,248,236],[63,174,124],[0,77,56]];
 function shade(value){
  if(!value)return gray;
  const ramp=value<0?green:red;
  const position=Math.abs(value)/(value<0?loss:gain)*2;
  const start=position<1?0:1;
  return ramp[start].map((channel,k)=>Math.round(channel+(ramp[start+1][k]-channel)*(position-start)));
 }
 const rgb=c=>'rgb('+c.join(',')+')';
 const stopsCSS=[loss?green[2]:gray,loss?green[1]:gray,loss?green[0]:gray,gray,gain?red[0]:gray,gain?red[1]:gray,gain?red[2]:gray];
 const gradient=stopsCSS.map((c,i)=>rgb(c)+' '+[0,25,49,50,51,75,100][i]+'%').join(',');
 const legend='<div class="heatKey"><div style="background:linear-gradient(to right,'+gradient+')"></div><span>'+(loss?number(-loss):'无亏损')+'</span><span>0</span><span>'+(gain?'+'+number(gain):'无盈利')+'</span></div>';
 const matrix=cells.map((row,i)=>[stops[i],...row.map((c,j)=>{
   if(c.issue)return '<button class="heatCell" disabled title="'+c.issue+'" style="background:#eef2f7;color:#465975">'+c.issue+'</button>';
   const amount=rounded(c.train.net),color=shade(amount);
   return '<button class="heatCell" data-i="'+i+'" data-j="'+j+'" style="background:'+rgb(color)+';color:'+heatInk(color)+'">'+number(amount)+'</button>';
 })]);
 out.insertAdjacentHTML('beforeend','<h3>止损 × 止盈 · 样本内净盈亏（元）</h3>'+legend+'<small>盈利为红色，亏损为绿色，零值为灰色。亏损、盈利分别按本次最大亏损和最大盈利连续着色，金额绝对值越大，颜色越深。</small>'+table(['止损／止盈',...targets],matrix)+'<p>前 70% 交易日选参，后 30% 独立验证。仅纳入成交完整、权益为正且至少 3 笔的训练结果。点选格子查看验证结果，多次查看后再选参可能导致过拟合。</p><div id="tile"></div><details id="walkGrid"><summary>三段滚动验证</summary><div></div></details>');
 lab.gridDraft='';
 const reference=simulate(series.slice(cut),p);
 const walk=out.querySelector('#walkGrid');
 walk.ontoggle=()=>{if(walk.open&&!walk.lastElementChild.childElementCount)showGridWalk(walk.lastElementChild,series,p,cells.flat())};
 const buttons=[...out.querySelectorAll('.heatCell:not(:disabled)')];
 if(!buttons.length){$('tile').textContent='没有符合条件的训练组合，请扩大区间或检查未成交记录。';return}
 const originalTrain=simulate(series.slice(0,cut),p);
 for(const b of buttons)b.onclick=()=>{
  const i=+b.dataset.i,j=+b.dataset.j,c=cells[i][j];
  const adjacent=cells.flatMap((row,x)=>row.filter((_,y)=>!row[y].issue&&Math.abs(i-x)+Math.abs(j-y)===1));
  buttons.forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  const hypothesis=$('gridRecord')?.querySelector('#hypothesis')?.value;
  if(hypothesis)lab.gridDraft=hypothesis;
  const candidate={stop:c.stop,target:c.target};
  const metrics=r=>({net:r.net,dd:r.dd,count:r.trades.length});
  const gridTest={candidate,range:[series[cut].day,series.at(-1).day],base:metrics(reference),test:metrics(c.test),train:metrics(c.train)};
  $('tile').innerHTML='<h3>验证所选组合</h3><p>止损 '+c.stop+' ATR · 止盈 '+c.target+' ATR · 邻近组合盈利 '+adjacent.filter(a=>a.train.net>0).length+' / '+adjacent.length+'</p>'+gridComparison(gridTest,p)+'<div class="actions"><button id="useCell">用候选参数复盘全区间</button><button id="keepCell">记录验证结果 →</button></div><div id="gridRecord"></div>';
  returnChart($('tile'),{验证段:[curveRun('原参数',series.slice(cut),reference),curveRun('候选',series.slice(cut),c.test)],训练段:[curveRun('原参数',series.slice(0,cut),originalTrain),curveRun('候选',series.slice(0,cut),c.train)]});
  const issue=gridIssue(originalTrain,cut)||gridIssue(c.test,series.length-cut)||gridIssue(reference,series.length-cut);
  if(issue){$('tile').insertAdjacentHTML('afterbegin','<p class="warn">'+issue+'，不可作为完整验证结果归档。</p>');$('keepCell').disabled=true;$('useCell').disabled=true}
  if(!issue&&lab.recent?.facts)Flow.staging($('tile'),series,{...p,...candidate,exit:'atr'},lab.recent.facts,cut);
  $('useCell').onclick=()=>{lab.params={...p,...candidate};goStudy('模拟复盘')};
  $('keepCell').onclick=()=>{
   const recent=lab.recent,train=series.slice(0,cut),base=simulate(train,p);
   const facts={...recent.facts,range:[train[0].day,train.at(-1).day],samples:recent.facts.samples,gridTest,count:base.trades.length,net:base.net,dd:base.dd,win:base.win,attribution:{}};
   delete facts.ruleStudy;
   for(const t of base.trades){
    const bucket=facts.attribution[(t.d>0?'多头':'空头')+' · '+t.reason]??={count:0,net:0};
    bucket.count++;bucket.net+=t.net;
   }
   noteForm($('gridRecord'),facts,base.trades);
   $('keepCell').disabled=true;
   $('noteTitle').value=facts.product+' · 止损 '+c.stop+' / 止盈 '+c.target+' ATR 验证';
   $('hypothesis').value=lab.gridDraft||lab.source?.hypothesis||'与原参数相比，所选止盈止损组合能否提高验证段净盈亏，同时不增加最大回撤？';
   $('experiment').value='验证段 '+gridTest.range.join(' 至 ')+'，净盈亏变化 '+signedNumber(c.test.net-reference.net)+' 元，最大回撤变化 '+signedNumber(c.test.dd-reference.dd)+' 个百分点。用更新数据再验证。';
   $('noteForm').scrollIntoView({block:'start'});
  };

 };
 buttons.reduce((best,b)=>cells[b.dataset.i][b.dataset.j].train.net>cells[best.dataset.i][best.dataset.j].train.net?b:best).click();
}
function portfolio(body){
 body.innerHTML='<div class="studyControls"><label>收益窗口<select id="riskWindow">'+selectOptions([[20,'20 日'],[60,'60 日'],[120,'120 日']],lab.window)+'</select></label><label>名义配置金额（元）<input type="number" id="allocation" min="1" value="'+Number(readLocal("cta-budget",{})?.capital??1000000)+'"></label></div><details><summary>选择品种</summary><div class="productChoices"></div></details><div id="riskTable"></div>';
 const choices=body.querySelector('.productChoices');
 for(const p of Object.keys(lab.data).sort()){
  const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.checked=lab.selected.has(p);label.append(box,defaults[p]||p);choices.append(label);
  box.onchange=()=>{if(box.checked)lab.selected.add(p);else lab.selected.delete(p);draw()};
 }
 function draw(){
  const ids=[...lab.selected],dest=$('riskTable'),amount=$('allocation').valueAsNumber;
  if(ids.length<2||ids.length>20||!(amount>0)){dest.textContent='请选择 2–20 个品种并填写正数金额。';return}
  const m=correlationMatrix(ids,lab.window);
  if(!m){dest.textContent='共同有效交易日不足或存在零波动品种。';return}
  dest.innerHTML='<h3>等风险贡献 · 多头名义配置</h3><p>使用 '+m.count+' 个共同交易日，同合约收盘收益计算协方差，对角线增加 1% 正则项。金额为名义敞口。</p>'+table(['品种','风险平价权重','配置金额'],ids.map((id,i)=>[defaults[id]||id,number(100*m.weights[i])+'%',number(amount*m.weights[i])]))+correlationHeatmap(ids,m);
  axParity(dest,ids,m,amount);
  const holdings=readLocal('desk-holdings',{});
  dest.insertAdjacentHTML('beforeend','<details id="holdingPanel"><summary>持仓风险 · 录入多空手数</summary><p>正数为多仓、负数为空仓，按最新主力收盘价估算。未计保证金、滑点或调仓成本。</p><div class="form">'+ids.map((id,i)=>field('lots'+i,(defaults[id]||id)+' · '+id,holdings[id]||0,'number','required')).join('')+'</div><div id="holdingStats"></div></details>');
  function exposure(){
   const lots=ids.map((id,i)=>$('lots'+i).valueAsNumber);
   if(lots.some(v=>!Number.isInteger(v))){$('holdingStats').textContent='请输入整数手数';return}
   const x=ids.map((id,i)=>{holdings[id]=lots[i];const b=lab.data[id].rows.at(-1);return lots[i]*b[5]*b[10]});
   writeLocal('desk-holdings',holdings);
   const parts=m.cov.map((row,i)=>x[i]*row.reduce((a,v,j)=>a+v*x[j],0));
   const variance=Math.max(0,parts.reduce((s,v)=>s+v,0));
   $('holdingStats').innerHTML='<p>总名义敞口 '+money(x.reduce((s,v)=>s+Math.abs(v),0))+' 元 · 净敞口 '+money(x.reduce((s,v)=>s+v,0))+' 元 · 日波动金额 '+money(Math.sqrt(variance))+' 元</p>'+table(['品种','方向敞口（元）','方差贡献'],ids.map((id,i)=>[id,money(x[i]),variance?pct(parts[i]/variance):'—']));
  }
  $('holdingPanel').oninput=exposure;exposure();
 }
 $('riskWindow').onchange=e=>{lab.window=+e.target.value;draw()};$('allocation').oninput=draw;draw();
}
function rollover(bars,product=lab.product){
 const last=bars.at(-1),chain=lab.data[product].chain;
 const rolls=bars.flatMap((b,i)=>i&&bars[i-1][1]!==b[1]?[[b[0],bars[i-1][1],b[1],number(b[8]-bars[i-1][5])]]:[]).reverse();
 $('labOutput').innerHTML='<h2>'+last[1]+' · 主力合约</h2><p>截至 '+last[0]+'，按持仓量排列。同日价差为各月收盘减主力收盘。</p>'+table(['合约','到期日','收盘','价差','成交量','持仓量'],chain.map(([c,date,price,vol,oi])=>[c+(c===last[1]?' · 主力':''),date,price,number(price-last[5]),vol,oi]))+'<h3>历史换月 · '+rolls.length+' 次</h3>'+table(['切换日','原合约','新合约','前收价差'],rolls);
}

const attributionCases=[
 {product:'AU',title:'黄金 · 止损距离',reason:'止损',field:'stop',value:2,idea:'扩大初始止损距离，能否减少早期退出，同时控制最大回撤？'},
 {product:'AG',title:'白银 · 浮盈回吐',reason:'移动止损',field:'trail',value:1.5,idea:'收紧移动止损后，能否保留更多浮盈？'},
 {product:'CU',title:'沪铜 · 持有期限',reason:'到期退出',field:'hold',value:15,idea:'延长持仓时间后，净盈亏是否改善，回撤是否加大？'}
];
function caseStudy(index){
 const example=attributionCases[index],p=example.product;
 const params={stop:1.5,target:3,trail:2,hold:10,losses:3,drawdown:5,cool:5,fee:4,capital:500000,lots:1};
 const series=lab.data[p].rows.flatMap((bar,i)=>{
  if(bar[0]>'2025-12-31')return [];
  const points=[50,50,...dataset[p][i][2]];
  const v=evaluate({context:{product:p,day:bar[0],code:bar[1]},points,stops:['','']},maxima,identityCurves,{});
  return [{bar,day:bar[0],points,source:'默认中性',score:v.score,complete:v.complete,signal:signal(v.score,70)}];
 });
 document.querySelector('.openAttribution')?.remove();
 const result=simulate(series,params);
 const facts={unfilled:result.unfilled||[],product:p,range:[series[0].day,series.at(-1).day],params,config:{weights:maxima,curves:identityCurves,cutoff:70},version:engineVersion,net:result.net,dd:result.dd,win:result.win,count:result.trades.length,attribution:{},samples:series.map(axSnapshot)};
 for(const t of result.trades){
  const entry=facts.attribution[(t.d>0?'多头':'空头')+' · '+t.reason]??={count:0,net:0};
  entry.count++;entry.net+=t.net;
 }
 const selected=result.trades.findIndex(t=>t.reason===example.reason);
 return {series,facts,trades:result.trades,selected:Math.max(0,selected),example};
}
function attributionPage(body){
 lab.activeStudy=null;
 body.innerHTML='<div id="analysisControls" class="studyControls"></div><div id="exampleMenu" class="actions"></div><div id="evidence"></div>';
 const products=Object.keys(lab.data).sort().map(k=>[k,(defaults[k]||k)+' · '+k]);
 const sources=[['current','当前策略'],['original','原表权重'],...Object.keys(plans()).map(k=>['plan:'+k,'保存方案 · '+k]),...lab.notes.map((n,i)=>['note:'+i,'归档 · '+n.title])];
 const versions=JSON.parse(profileStore.getItem('cta-snapshots/'+lab.signalDay)||'[]');
 const snap=lab.revision==='latest'?versions.at(-1):versions[Number(lab.revision)];
 const useSnap=snap?.payload.records[lab.product]?.code===dataset[lab.product].find(r=>r[0]===lab.signalDay)?.[1]&&!!snap?.payload.records[lab.product];
 if(useSnap)sources.unshift(['snapshot','回放快照 · '+new Date(snap.timestamp).toLocaleString('zh-CN')]);
 $('analysisControls').innerHTML='<label>策略来源<select id="atStrategy">'+selectOptions(sources,useSnap?'snapshot':'current')+'</select></label><label>品种<select id="atProduct">'+selectOptions(products,lab.product)+'</select></label><label>起始日<input id="atFrom" type="date"></label><label>结束日<input id="atTo" type="date"></label>';
 const resetDates=()=>{
   const rows=dataset[$('atProduct').value],end=rows.findIndex(r=>r[0]===lab.signalDay);
   const last=end<0?rows.length-1:Math.min(rows.length-1,end+10);
   if(!lab.signalDay&&lab.range&&lab.product===$('atProduct').value){[$('atFrom').value,$('atTo').value]=lab.range;return}
   $('atFrom').value=rows[Math.max(0,last-251)][0];$('atTo').value=rows[last][0];
 };
 resetDates();
 const options=[['选择策略与日期',()=>customStudy(snap)]];
 $('atProduct').disabled=!!useSnap;
 if(lab.recent?.series.length)options.push(['我的上次模拟',()=>structuredClone(lab.recent)]);
 for(const [i,c] of attributionCases.entries())options.push(['案例 · '+c.title,()=>caseStudy(i)]);
 $('atStrategy').onchange=async()=>{
  const archive=$('atStrategy').value.startsWith('note:');
  for(const id of ['atProduct','atFrom','atTo'])$(id).disabled=archive||(id==='atProduct'&&$('atStrategy').value==='snapshot');
  if(archive){
    lab.activeStudy=null;
    const select=$('atStrategy'),id=select.value,n=lab.notes[+id.slice(5)];
    if(n.summaryOnly||account.market&&!marketHistory.has(n.facts.product)){
     $('evidence').textContent='正在读取归档…';
     try{await Promise.all([fullNote(n),ensureProducts([n.facts.product])])}catch{if(select===$('atStrategy')&&select.value===id)$('evidence').textContent='归档读取失败，请重新选择。';return}
     if(select!==$('atStrategy')||select.value!==id)return;
    }
    const f=n.facts;
    $('atProduct').value=f.product;$('atFrom').value=f.range[0];$('atTo').value=f.range[1];
  }else resetDates();
  $('exampleMenu').firstChild.click();
 };
 $('atProduct').onchange=async e=>{if(account.market){await ensureProducts([e.target.value]);if(!e.target.isConnected)return}lab.signalDay='';$('atStrategy').querySelector('[value=snapshot]')?.remove();resetDates();$('exampleMenu').firstChild.click()};
 for(const id of ['atFrom','atTo'])$(id).onchange=()=>$('exampleMenu').firstChild.click();
 for(const [label,getStudy] of options){
  const button=document.createElement('button');button.textContent=label;
  button.onclick=async()=>{
   for(const b of $('exampleMenu').children)b.setAttribute('aria-pressed',String(b===button));
   const product=attributionCases.find(c=>'案例 · '+c.title===label)?.product;
   if(account.market&&product&&!marketHistory.has(product)){
    showPending($('evidence'),'读取案例行情');
    try{await ensureProducts([product])}catch(e){return marketError(e)}
    if(!button.isConnected||button.getAttribute('aria-pressed')!=='true')return;
   }
   const out=$('evidence'),study=getStudy();
   lab.activeStudy=study;
   if(!study){out.textContent='区间没有可用的主力行情，请检查日期。';return}
   const {series,facts,trades,selected,example}=study;
   const archive=$('atStrategy').value;
   const recent=label==='我的上次模拟';
   if(!example&&!recent&&archive.startsWith('note:'))study.parent=lab.notes[+archive.slice(5)];
   study.neutral=!!(example||facts.neutralMacro||study.parent?.finding&&study.parent.facts.results);
   study.sourceName=example?.title||study.sourceName||$('atStrategy').selectedOptions[0].textContent;
   facts.neutralMacro=study.neutral;
   if(lab.product!==facts.product||!recent){lab.baseline=null;lab.source=null}
   lab.product=facts.product;lab.range=facts.range.slice();
   $('analysisControls').hidden=!!(example||recent);

   out.innerHTML='<h3>'+escapeHtml(study.sourceName)+' · '+facts.product+' · '+facts.range.join(' 至 ')+'</h3><p>'+trades.length+' 笔模拟交易，净盈亏 '+number(facts.net)+' 元，最大回撤 '+number(facts.dd)+'%。</p>';
   if(facts.unfilled?.length)out.insertAdjacentHTML('beforeend','<p class="warn">存在无法平仓的合约，结果不完整。</p>');
   const next=document.createElement('button');next.className='toGrid';next.textContent='比较止损与止盈参数 →';
   next.onclick=()=>goStudy('参数热力图');out.append(next);
   renderAttribution(out,study);
   if(!trades.length){out.append('本区间无模拟成交，仍可分析每日信号并保存假设。');noteForm(out,facts,trades,study.parent||null);return}
   out.insertAdjacentHTML('beforeend','<div id="tradeEvidence"></div><div id="variant" class="studyControls"><label>复测参数<select id="vary">'+selectOptions(['stop','trail','target','hold','cool'].map(k=>[k,settingsLabels[k]]),example?.field||'stop')+'</select></label><label>候选值<input type="number" id="alternate" required></label><button id="rerun">比较同区间结果</button></div><div id="comparisonEvidence"></div>');
   noteForm(out,facts,trades,study.parent||null);
   const picker=$('tradePick');
   picker.firstElementChild.textContent='仅分析信号与整个区间';picker.value=String(selected||0);
   $('signalFacts').before(picker.parentElement,$('tradeEvidence'));
   const apply=document.createElement('button');apply.id='applyVariant';apply.textContent='用候选参数复盘 →';
   apply.onclick=()=>{if(!facts.variant)return;study.facts.params={...facts.params,[facts.variant.field]:facts.variant.value};goStudy('模拟复盘')};
   $('comparisonEvidence').after(apply);
   function explain(){
    if(picker.value===''){
     $('tradeEvidence').textContent='当前选中信号没有关联的区间内开仓，可另选一笔交易查看其信号。';
     $('noteTitle').value=facts.product+' '+facts.signalEvidence.day+' · '+facts.signalEvidence.signal;
     $('hypothesis').value='';return;
    }
    const t=trades[+picker.value],b=series[t.start].bar;
    const gross=(t.price-t.entry)*t.d*b[10]*(t.lots??facts.params.lots);
    $('tradeEvidence').innerHTML='<h3>'+t.code+' · '+(t.d>0?'做多':'做空')+' · '+t.reason+'</h3><p>'+t.signalDate+' 收盘评分 '+number(t.score)+'，宏观来源为 '+escapeHtml(t.source)+'。'+t.date+' 以 '+number(t.entry)+' 入场，'+t.end+' 以 '+number(t.price)+' 退出。</p>'+table(['毛盈亏','模拟成本','净盈亏','最大浮亏','最大浮盈'],[[gross,gross-t.net,t.net,t.mae,t.mfe].map(number)])+'<p>单位为元。日线无法还原盘中先后顺序，同日双触按止损优先。以下对照重新运行整个区间，后续成交也可能改变。</p>';
    $('noteTitle').value=t.code+' '+t.date+' · '+t.reason;
    $('hypothesis').value=example?.reason===t.reason?example.idea:'';
   }
   function resetValue(){
    const k=$('vary').value;
    $('alternate').step=['hold','cool'].includes(k)?'1':'any';
    $('alternate').min=k==='trail'?0:['hold','cool'].includes(k)?1:0.01;
    $('alternate').value=k===example?.field?example.value:facts.params[k]+1;
    $('comparisonEvidence').replaceChildren();
   }
   function compare(){
    if(!$('alternate').reportValidity())return;
    const k=$('vary').value,v=$('alternate').valueAsNumber;
    const alt=simulate(series,{...facts.params,[k]:v});
    $('comparisonEvidence').innerHTML=table(['参数值','交易笔数','净盈亏','最大回撤'],[[facts.params[k],facts.count,number(facts.net),number(facts.dd)+'%'],[v,alt.trades.length,number(alt.net),number(alt.dd)+'%']]);
    returnChart($('comparisonEvidence'),{复测:[curveRun('原参数',series,simulate(series,facts.params)),curveRun('候选',series,alt)]});
    $('experiment').value=settingsLabels[k]+' 从 '+facts.params[k]+' 调整至 '+v+'，同区间净盈亏变化 '+signedNumber(alt.net-facts.net)+' 元，最大回撤变化 '+signedNumber(alt.dd-facts.dd)+' 个百分点。下一步用后续区间验证。';
    apply.disabled=false;facts.variant={field:k,value:v,net:alt.net,dd:alt.dd,count:alt.trades.length};
   }
   function invalidate(){apply.disabled=true;delete facts.variant;$('experiment').value='';$('comparisonEvidence').replaceChildren()}
   picker.oninput=explain;
   picker.onchange=()=>{if(picker.value!==''){$('atSignal').value=String(trades[+picker.value].start-1);$('atSignal').onchange()}else explain()};$('vary').onchange=()=>{resetValue();invalidate()};$('alternate').oninput=invalidate;$('rerun').onclick=compare;
   if(example||recent)picker.onchange();else $('atSignal').onchange();
   resetValue();
   if(example)compare();else apply.disabled=true;
  };
  $('exampleMenu').append(button);
 }
 $('exampleMenu').children[lab.openRecent&&lab.recent?1:0].click();
 lab.openRecent=false;
}

function customStudy(snap){
 const id=$('atStrategy').value,p=$('atProduct').value;
 const archive=id.startsWith('note:')?lab.notes[+id.slice(5)].facts:null;
 const snapshot=id==='snapshot'?snap:null;
 if(id.startsWith('note:')&&lab.notes[+id.slice(5)].summaryOnly)return null;
 const settings=snapshot?.payload.settings||archive?.config||inputs();
 if(id==='original'){delete settings.mode;settings.model='excel';settings.extra=[];delete settings.tech;delete settings.analytics;settings.weights=maxima;settings.curves=identityCurves;settings.cutoff=70}
 if(id.startsWith('plan:'))settings.weights=plans()[id.slice(5)];
 const params={...(archive?.params||lab.params)};
 const prior=new Map((archive?.samples||[]).map(s=>[s[0],s]));
 const series=[];
 lab.data[p].rows.forEach((bar,i)=>{
   if(bar[0]<$('atFrom').value||bar[0]>$('atTo').value)return;
   const old=prior.get(bar[0]);
   if(old&&old[1]===bar[1]){
     const [day,code,points,source,score,signal,complete,adjusted,weights]=old;
     series.push({day,code,points,source,score,signal,complete,adjusted,weights,bar,origin:'归档快照'});
   }else{
     const captured=!!snapshot&&bar[0]===lab.signalDay;
     series.push({bar,...historyPoint(p,dataset[p][i],settings,captured,lab.revision==='latest'?-1:Number(lab.revision))});
   }
 });
 if(!series.length)return null;
 const result=simulate(series,params);
 const facts={unfilled:result.unfilled||[],product:p,range:[series[0].day,series.at(-1).day],params,config:settings,version:scoreVersion(settings),
   net:result.net,dd:result.dd,win:result.win,count:result.trades.length,attribution:{},
   samples:series.map(axSnapshot)};
 for(const t of result.trades){
   const entry=facts.attribution[(t.d>0?'多头':'空头')+' · '+t.reason]??={count:0,net:0};
   entry.count++;entry.net+=t.net;
 }
 return {series,facts,trades:result.trades,selected:result.trades.length-1,focus:series.findIndex(s=>s.day===(archive?.signalEvidence?.day||lab.signalDay)),snapshot};
}
function splitDimensionNet(net){
 if(net.length!==8||!net.every(Number.isFinite))throw Error('缺少完整的八组净盈亏');
 return [1,2,4].map(bit=>{
  let sum=0;
  for(let mask=0;mask<8;mask++)if(!(mask&bit)){
   const size=(mask&1)+((mask>>1)&1)+(mask>>2);
   sum+=(net[mask|bit]-net[mask])*(size===1?1/6:1/3);
  }
  return sum;
 });
}
function dimensionStudy(series,facts,curves,value){
 const net=[];
 for(let mask=0;mask<8;mask++){
  const map=curves.map((curve,i)=>mask&(1<<axGroup(facts.config,i))?curve:[50,50,50]);
  const alt=series.map(s=>{
   if(!s.complete||mask===7)return s;
   const v=value(s,map);
   return {...s,score:v.score,complete:v.complete,signal:signal(v.score,facts.config.cutoff)};
  });
  const r=simulate(alt,facts.params);
  if(r.unfilled.length||r.equity.length!==series.length||!r.equity.every(x=>x>0))return null;
  net.push(r.net);
 }
 if(!Number.isFinite(facts.net)||Math.abs(net[7]-facts.net)>.005)return null;
 return {net,parts:splitDimensionNet(net)};
}
function renderAttribution(out,{series,facts,trades,example,focus,snapshot}){
 const extra=facts.config.extra||[],ruleNames=ruleLabels(facts.config).concat(extra.map(x=>safe(x.name)));
 const weights=facts.config.weights.concat(extra.map(x=>x.weight)),cutoff=facts.config.cutoff,curves=(facts.config.curves||identityCurves).concat(extra.map(()=>[0,50,100]));
 const value=(point,map)=>{
  const w=point.weights||weights;
  return DaySession.adjust(baseEvaluate({points:point.adjusted||point.points,macroMissing:point.macroMissing,stops:['',''],extra:extra.map((x,i)=>({...x,weight:w[i+9]}))},w,map,facts.config),{day:point.day,code:point.bar[1]});
 };
 const options=series.map((s,i)=>[i,s.day+' · '+s.bar[1]+' · '+s.signal+' · '+number(s.score)]).reverse();
 out.insertAdjacentHTML('beforeend','<h3>信号归因</h3><label>交易日与信号<select id="atSignal">'+selectOptions(options,focus>=0?focus:series.length-1)+'</select></label><div id="signalFacts"></div><h3>策略归因 · 单规则对照</h3><p>逐条把规则输出固定为 50 分，保留权重和其他条件，重跑整个区间。盈亏差为原策略减去中性化后的净盈亏。规则之间有交互，各行不可相加。</p><div id="ruleEffects"></div>');
 const split=dimensionStudy(series,facts,curves,value);
 const names3=['宏观','中观','微观'];
 const panel=document.createElement('section');panel.id='dimensionNet';
 panel.innerHTML='<h3>三维收益归因</h3>';
 if(!split)panel.append('存在未平仓、区间中止或与原记录不一致的结果，暂停分摊。');
 else{
  const {net,parts}=split;
  const rows=['全中性基准',...names3,'原策略合计'].map((name,i)=>{
   const v=i===0?net[0]:i===4?net[7]:parts[i-1];
   return [name,signedNumber(v),signedNumber(100*v/facts.params.capital)+'%'];
  });
  panel.innerHTML+=table(['维度','模拟净盈亏分摊（元）','初始本金贡献'],rows)+
    '<p>按 Shapley 方法对 8 种维度组合重跑回测，平均分摊交互影响。保留原有权重、信号资格和交易成本，未启用的维度固定为 50 分。结果用于解释模拟策略，不能证明实际盈利原因。</p>'+
    '<details><summary>查看 8 组对照</summary>'+table(['启用维度','模拟净盈亏（元）'],net.map((v,i)=>[names3.filter((_,k)=>i&(1<<k)).join('、')||'全中性',signedNumber(v)]))+'</details>';
 }
 $('signalFacts').after(panel);
 const baselineLine=curveRun('原策略',series,simulate(series,facts.params)),tests={};
 const effects=ruleNames.map((name,k)=>{
  const neutral=curves.map((v,i)=>i===k?[50,50,50]:v);
  let changes=0;
  const alt=series.map(s=>{
   if(!s.complete&&facts.config.analytics)return s;
   const v=value(s,neutral),state=signal(v.score,cutoff);
   if(state!==s.signal&&s.complete)changes++;
   return {...s,score:v.score,signal:state,complete:v.complete};
  });
  const test=simulate(alt,facts.params);
  tests[(k+1)+' · '+axLabels(facts.config)[k]]=[baselineLine,curveRun('中性化后',alt,test)];
  return [name,changes,test.trades.length,number(test.net),signedNumber(facts.net-test.net),number(test.dd)+'%'];
 });
 facts.ruleStudyAblation=effects;
 $('ruleEffects').innerHTML=table(['中性化规则','信号改变天数','复测笔数','复测净盈亏','原策略盈亏差','复测回撤'],effects);
 returnChart($('ruleEffects'),tests,'','规则中性化对照');
 returnChart(out,{策略:[baselineLine]},'','策略收益曲线');
 function showSignal(){
  const index=+$('atSignal').value,s=series[index],v=value(s,curves);
  const prev=index?value(series[index-1],curves):null;
  const rows=ruleNames.map((name,k)=>[name,s.points[k]??'缺失',number((s.weights||weights)[k]),signedNumber(v.ruleDelta[k]),prev?signedNumber(v.ruleDelta[k]-prev.ruleDelta[k]):'—']);
  const tradeIndex=trades.findIndex(t=>t.start===index+1);
  const status=tradeIndex>=0?'次日有模拟开仓':index===series.length-1?'区间末日，尚无后续成交数据':'次日未模拟开仓';
  const origin=example?'案例历史重算':s.origin||'模拟记录';
  $('signalFacts').innerHTML='<p>'+tag(s.signal)+'　综合分 '+number(s.score)+' · '+escapeHtml(origin)+' · 宏观 '+escapeHtml(s.source)+' · '+status+'</p>'+table(['规则','原始分','权重','对 50 分的贡献','贡献日变动'],rows)+'<p>50 分基准加各项贡献得到综合分。企稳与突破只采用加权偏离较大的一项。阈值为 '+(100-cutoff)+' / '+cutoff+'。</p>';
  const rawReturns=dataset[facts.product].find(row=>row[0]===s.day&&row[1]===s.bar[1])?.[3];
  const returns=DaySession.forward(s.bar[1],s.day,rawReturns);if(v.baseScore!=null)$('signalFacts').insertAdjacentHTML('beforeend','<p>'+DaySession.text(v,true)+'</p>');
  if(returns)$('signalFacts').insertAdjacentHTML('beforeend','<p>次日开盘起同合约涨跌幅（未扣费）　'+[1,5,10].map((d,i)=>d+' 日 '+(Number.isFinite(returns[i])?signedNumber(returns[i])+'%':'—')).join('　')+'</p>');
  if(snapshot)$('signalFacts').insertAdjacentHTML('beforeend','<p>仅 '+lab.signalDay+' 使用保存的信号输入，区间其他日期按该快照的规则配置重算。</p>');
  facts.signalEvidence={day:s.day,code:s.bar[1],score:s.score,signal:s.signal,contributions:v.ruleDelta};
  if($('tradePick')){
    $('tradePick').value=tradeIndex>=0?String(tradeIndex):'';
    $('tradePick').dispatchEvent(new Event('input'));
  }
 }
 $('atSignal').onchange=showSignal;showSignal();
 out.insertAdjacentHTML('beforeend','<a class="notifyLink" href="#compare/'+encodeURIComponent(facts.product)+'">对该品种的当前模型做减权验证 →</a>');
}


// Per-run diagnostics never mutate the archived signals.
function researchChecks(anchor,series,facts){
 const cfg=facts.config,p=facts.params,product=facts.product;
 const panel=document.createElement('details');anchor.after(panel);panel.oninput=e=>e.stopPropagation();
 panel.innerHTML='<summary>策略检验 · 未来函数、因子贡献、滚动验证与权重优化</summary><div class="strategyTools"><button type="button">真实性检测</button><button type="button">因子贡献</button><button type="button">滚动验证</button><button type="button">宏观覆盖与权重</button></div><section aria-live="polite"></section>';
 const box=panel.querySelector('section');
 function audit(){
  let missing=0,diff=0,atrBad=0,leak=0,roll=0,macro=0,checked=0;
  const bad=[],data=dataset[product],index=new Map(data.map((r,i)=>[r[0],i]));
  for(const [j,x] of series.entries()){
   const i=index.get(x.day),bars=studyBars(x.code,x.day);
   if(!bars?.length||data[i]?.[1]!==x.code||data[i][4]==='invalid'){missing++;continue}
   if(j&&series[j-1].code!==x.code)roll++;
   if(/默认|中性|留档不足|尚无|缺失/.test(x.source||''))macro++;
   const atr=dailyATR(bars,14);
   if(atr!=null&&(!Number.isFinite(x.bar[9])||Math.abs(atr-x.bar[9])>1e-5))atrBad++;
   const tech=modelBars(bars,cfg);
   if(tech.some((v,k)=>v!==x.points[k+2]&&!(Number.isFinite(v)&&Number.isFinite(x.points[k+2])&&Math.abs(v-x.points[k+2])<.011))){diff++;if(bad.length<5)bad.push(x.day)}
   {
    const old=lab.data[product].rows,cache=axCache;
    try{
     const full=historyPoint(product,data[i],cfg);
     dataset[product]=data.slice(0,i+1);for(let k=Math.max(0,i-9);k<=i;k++){const r=data[k];dataset[product][k]=[r[0],r[1],r[2],(r[3]||[]).map((v,h)=>k+[1,5,10][h]>i?null:v),r[4]]}
     lab.data[product].rows=old.slice(0,i+1);axCache=new WeakMap();
     const prefix=historyPoint(product,dataset[product][i],cfg);
     checked++;if(JSON.stringify([full.score,full.signal,full.points,full.complete])!==JSON.stringify([prefix.score,prefix.signal,prefix.points,prefix.complete]))leak++;
    }finally{dataset[product]=data;lab.data[product].rows=old;axCache=cache}
   }
  }
  const last=series.at(-1),b=studyBars(last.code,last.day)||[];
  const vals=a=>[dailyATR(a,14),wilderADX([...a].reverse())?.adx,macdHistogram(a.map(x=>x[3]).reverse()).at(-1)];
  
  box.innerHTML='<p>逐日复算 '+(series.length-missing)+' 天 · '+roll+' 次换月 · 缺失或隔离 '+missing+' 天</p>'+table(['检查项','差异或风险'],[
   ['截断未来数据重算（逐日）',checked?leak+' / '+checked:'无样本'],['同合约技术分与原记录',diff+' 天'],['Wilder ATR14 与日线缓存',atrBad+' 天'],['宏观占位或缺失提示',macro+' 天'],['换月处理',p.rollOpen?'旧约开盘，主力公布时点待核':'存在预知换月风险']])+
   '<p>'+ (bad.length?'技术分差异示例 '+bad.join('、')+'，请核查人工覆盖或历史修订。':'')+'仅检验可见输入，无法证明上游宏观发布日期及历史主力首次可见时间。</p><h4>'+safe(last.code)+' · 预热敏感度</h4>'+
   table(['日线数','ATR14','ADX14','MACD 柱'],[60,120,250,500,b.length].filter((n,i,a)=>n<=b.length&&n&&a.indexOf(n)===i).map(n=>[n+(n===b.length?'（全量）':''),...vals(b.slice(0,n)).map(v=>Number.isFinite(v)?v.toFixed(5):'—')]))+'<small>同合约不同起点对照，非外部指标认证。</small>';
 }
 function ranks(a){
  const b=a.map((v,i)=>({v,i})).sort((x,y)=>x.v-y.v),out=[];
  for(let i=0;i<b.length;){let j=i+1;while(j<b.length&&b[i].v===b[j].v)j++;for(let k=i;k<j;k++)out[b[k].i]=(i+j-1)/2;i=j}return out
 }
 const originalRows=series,originalBox=box;
 async function macroHistory(){
  const packet=await MQ.bundle(product),map=new Map(packet.rows.map(r=>[r[0],r]));
  const template=facts.macroTemplate||MQ.template(product);
  const checks=series.map(x=>{
   const row=map.get(x.day);
   return row?MacroEngine.score(template,row,false,cfg.weights):null;
  });
  const valid=checks.filter(m=>m?.ok),real=valid.filter(m=>m.actual),estimate=valid.length-real.length;
  const group=new Map();
  series.forEach((x,i)=>{
   const k=x.day.slice(0,7),a=group.get(k)||[0,0,0,0],m=checks[i];
   a[0]++;a[m?.ok?(m.actual?1:2):3]++;group.set(k,a)
  });
  box.innerHTML='<h4>宏观历史覆盖 · '+safe(product)+'</h4><p>'+series[0].day+' 至 '+series.at(-1).day+' · 门槛 '+number(template.minimum)+'% · '+(facts.macroTemplate?'归档模板':'当前品种模板')+'</p>'+
   table(['交易日','合格留档','合格估算','不足或缺失'],[[series.length,real.length,estimate,series.length-valid.length]])+
   '<details><summary>按月核对来源</summary>'+table(['月份','交易日','合格留档','合格估算','不足或缺失'],[...group].map(([k,a])=>[k,...a]))+'</details>'+
   '<p>留档保留当日输入。估算按发布时间或保守延迟重建，可能含事后修订。仅在本次研究中使用，不写入历史快照、首页或服务器模拟。</p>'+
   '<label>数据口径<select><option value="strict">仅当日留档</option><option value="estimate">研究副本 · 允许历史估算</option></select></label><div class="macroResult"></div>';
  const sel=box.querySelector('select'),out=box.querySelector('.macroResult');
  function show(){
   const include=sel.value==='estimate';
   const usable=checks.map(m=>!!(m?.ok&&(include||m.actual)));
   const n=usable.filter(Boolean).length;
   out.innerHTML='<p>可用 '+n+' / '+series.length+' 日 · '+(include&&estimate?'含历史估算，仅供研究':'只取真实留档')+'</p>';
   if(n!==series.length){out.insertAdjacentHTML('beforeend','<p>还缺 '+(series.length-n)+' 日，未用 50 分补齐。请缩短区间或切换研究口径。</p>');return}
   if(!p.rollOpen||cfg.analytics?.consensus||facts.macroStudy||cfg.analytics?.rules?.some?.((r,i)=>i<2&&r)||cfg.analytics?.mode&&cfg.analytics.mode!=='fixed'){
    out.insertAdjacentHTML('beforeend','<p>仅支持旧约开盘换月的固定权重策略。请关闭动态权重、宏观再映射及周期共振，并使用原策略。</p>');return
   }
   const recalc=(mult)=>{
    return series.map((x,i)=>{
     const points=[...checks[i].points,...(x.adjusted||x.points).slice(2)];
     const w=(x.weights||cfg.weights).map((v,k)=>k<2?v*mult:v);
     const extra=(cfg.extra||[]).map((e,k)=>({...e,weight:w[9+k]??e.weight}));
     const v=DaySession.adjust(baseEvaluate({points,extra,stops:[]},w,cfg.curves||identityCurves,cfg),{day:x.day,code:x.bar[1]});
     return {...x,...v,macroMissing:[false,false],weights:w,adjusted:points,points,source:checks[i].actual?'当日留档':'历史估算',signal:signal(v.score,cfg.cutoff)}
    })
   };
   const base=recalc(1),r=simulate(base,p),orig=simulate(series,p);
   const validRun=(a,len)=>!a.unfilled.length&&a.equity.length===len&&a.equity.every(v=>v>0&&Number.isFinite(v));
   if(!validRun(r,base.length)||!validRun(orig,series.length)){out.insertAdjacentHTML('beforeend','<p>成交或权益不完整，已停止比较。</p>');return}
   const metric=(name,a)=>[name,a.trades.length,number(a.net),number(a.dd)];
   out.insertAdjacentHTML('beforeend',table(['同区间','平仓','净盈亏 ¥','回撤 %'],[metric('原记录',orig),metric('自动宏观',r)])+'<div class="macroChart"></div><div class="strategyTools"><button type="button">查看重建因子</button><button type="button">优化宏观权重</button><button type="button">全因子滚动优化</button></div><div class="weightResult"></div>');
   returnChart(out.querySelector('.macroChart'),{同区间:[curveRun('原记录',series,orig),curveRun('自动宏观',base,r)]});
   const [review,opt,all]=out.querySelectorAll('.strategyTools button'),dest=out.querySelector('.weightResult');
   review.onclick=()=>factors(5,base,dest);
   all.onclick=async()=>{
    for(const b of [review,opt,all])b.disabled=true;
    try{await optimizeAll(dest,base,cfg,p,facts,template,packet.stamp)}
    catch(e){dest.textContent='优化中止 · '+e.message}
    finally{for(const b of [review,opt,all])b.disabled=false}
   };
   opt.onclick=()=>{
    const split=Math.floor(base.length*.7);
    if(split<60||base.length-split<30||!(cfg.weights[0]+cfg.weights[1]>0)){dest.textContent='至少需要 60 日训练、30 日验证，且宏观权重大于零。';return}
    const list=[1,.5,.75,1.25,1.5].map(m=>{
     const a=m===1?base:recalc(m),train=simulate(a.slice(0,split),p);
     return {m,a,train,issue:gridIssue(train,split)}
    });
    const best=list.filter(x=>!x.issue).sort((a,b)=>b.train.net-a.train.net||Math.abs(a.m-1)-Math.abs(b.m-1))[0];
    dest.innerHTML='<p>前 70% 训练，末 30% 独立空仓验证。只调整宏观两项相对权重，其他权重不变。训练至少 3 笔，按净盈亏选出一个候选。</p>'+table(['倍率','方向 / 逻辑权重','训练笔数','训练净额 ¥','状态'],list.map(x=>[x.m,cfg.weights.slice(0,2).map(w=>number(w*x.m)).join(' / '),x.train.trades.length,number(x.train.net),x.issue||(x===best?'入选':'—')]));
    if(!best||list[0].issue){dest.insertAdjacentHTML('beforeend','<p>训练基准或候选不足。</p>');return}
    const test=base.slice(split),alt=best.a.slice(split),a=simulate(test,p),b=simulate(alt,p);
    if(![a,b].every(v=>validRun(v,test.length))){dest.insertAdjacentHTML('beforeend','<p>验证期成交不完整。</p>');return}
    const msg=a.trades.length<3||b.trades.length<3?'验证交易不足':best.m===1?'原权重入选':b.net>a.net&&b.dd<=a.dd?'候选在本段改善，仍需后续验证':'未同时改善收益和回撤，保留原权重';
    dest.insertAdjacentHTML('beforeend','<p>验证 '+test[0].day+' 至 '+test.at(-1).day+' · '+msg+'。仅供研究，不自动应用。</p>'+table(['验证方案','平仓','净盈亏 ¥','回撤 %'],[metric('等倍率基准',a),metric(best.m+' 倍',b)])+'<div class="weightPlot"></div>');
    returnChart(dest.querySelector('.weightPlot'),{样本外:[curveRun('原权重',test,a),curveRun('训练入选',alt,b)]})
   }
  }
  sel.onchange=show;show()
 }
 function factors(n=5,series=originalRows,box=originalBox){
  const labels=axLabels(cfg),curves=cfg.curves||identityCurves;
  const rows=labels.map((label,k)=>{
   const a=[],b=[],delta=[];
   for(let i=0;i<series.length;i++){
    const x=series[i],v=x.points[k];
    if(!Number.isFinite(v)||!x.complete||k<2&&(x.macroMissing?.[k]||/默认中性|采用中性|尚无当日留档/.test(x.source||'')))continue;
    const calc=baseEvaluate({points:x.adjusted||x.points,extra:(cfg.extra||[]).map((e,h)=>({...e,weight:x.weights?.[9+h]??e.weight})),stops:[],macroMissing:x.macroMissing},x.weights||cfg.weights,curves,cfg);
    if(Number.isFinite(calc.ruleDelta?.[k]))delta.push(calc.ruleDelta[k]);
    const next=series.slice(i+1,i+n+1);
    const px=next.length&&(DaySession.day?DaySession.entry(x,next[0].day)?.[0]:next[0].bar[2]);if(next.length!==n||next.some(t=>t.code!==x.code||!(t.bar[6]>0))||!(px>0&&next.at(-1).bar[5]>0))continue;
    a.push(v);b.push(100*(next.at(-1).bar[5]/px-1))
   }
   const chunks=[];
   for(let j=0;j+20<=a.length;j+=20){const ic=pearson(ranks(a.slice(j,j+20)),ranks(b.slice(j,j+20)));if(Number.isFinite(ic))chunks.push(ic)}
   const mean=axMean(chunks),sd=Math.sqrt(chunks.reduce((z,v)=>z+(v-mean)**2,0)/(chunks.length-1));
   const avg=fn=>number(axMean(b.filter((_,i)=>fn(a[i]))));
   return [safe(label),a.length,a.length>=10?number(pearson(ranks(a),ranks(b))):'—',chunks.length>=3&&sd>0?number(mean/sd):'—',avg(v=>v<40),avg(v=>v>60),number(axMean(delta)),number(axMean(delta.map(Math.abs)))];
  });
  box.innerHTML='<label>观察期<select>'+selectOptions([3,5,10].map(v=>[v,v+' 个交易日']),n)+'</select></label><p>单品种时序 Rank IC · 次日开盘至第 N 日收盘，排除跨合约与无量样本。低分低于 40，高分高于 60。贡献为相对 50 的加权分值，不等于收益。</p>'+table(['因子','样本','Rank IC','ICIR','低分收益 %','高分收益 %','平均贡献','平均绝对贡献'],rows)+'<small>不足 10 个样本或没有变化时 IC 不显示。ICIR 按每 20 个有效样本分组，至少 3 组，未年化。重叠收益仅作描述。</small>';
  box.querySelector('select').onchange=e=>factors(+e.target.value,series,box)
 }
 function walk(train=120,test=40){
  box.innerHTML='<div class="studyControls"><label>训练交易日<select>'+selectOptions([60,120,250].map(v=>[v,v+' 日']),train)+'</select></label><label>验证交易日<select>'+selectOptions([20,40,60].map(v=>[v,v+' 日']),test)+'</select></label></div><p>固定窗口，训练至少 3 笔，按净盈亏选择 ATR 参数。验证段独立空仓起算，段末平仓，按固定本金拼接，尾段不足整窗略去。无合格参数时沿用原版。</p><div class="wf"></div>';
  const controls=[...box.querySelectorAll('select')];controls.forEach(c=>c.onchange=()=>walk(...controls.map(v=>+v.value)));
  const dest=box.querySelector('.wf'),rows=[],days=[],lines=[[],[]];
  if(!p.rollOpen){dest.textContent='请先启用旧约开盘换月，避免预知换月。';return}
  for(let i=train;i+test<=series.length;i+=test){
   const a=series.slice(i-train,i),b=series.slice(i,i+test);let best;
   for(const stop of [1,1.5,2])for(const target of [2,3,4]){
    const param={...p,exit:'atr',stop,target},r=simulate(a,param);
    if(!gridIssue(r,a.length)&&(!best||r.net>best.net))best={param,net:r.net};
   }
   const pair=[simulate(b,p),simulate(b,best?.param||p)];
   if(pair.some(r=>r.unfilled?.length||r.equity.length!==test||r.equity.some(v=>!(v>0)))){dest.textContent='验证期存在无法平仓或权益异常，停止拼接。';return}
   pair.forEach((r,k)=>{const prior=lines[k].at(-1)??p.capital;lines[k].push(...r.equity.map(v=>prior+v-p.capital))});
   days.push(...b.map(t=>t.day));
   rows.push([a[0].day+' ~ '+a.at(-1).day,b[0].day+' ~ '+b.at(-1).day,best?best.param.stop+' / '+best.param.target:'原版',pair[1].trades.length,...pair.map(r=>number(r.net)),signedNumber(pair[1].net-pair[0].net)])
  }
  if(!rows.length){dest.textContent='至少需要 '+(train+test)+' 个交易日，请缩短窗口或延长回测。';return}
  dest.innerHTML='<p>'+rows.length+' 轮 · 样本外 '+days.length+' 日 · 相对原版 '+signedNumber(lines[1].at(-1)-lines[0].at(-1))+' 元</p><div></div>'+table(['训练','验证','止损 / 止盈','候选笔数','原版 ¥','滚动 ¥','增量 ¥'],rows);
  returnChart(dest.querySelector('div'),{样本外:lines.map((equity,i)=>({label:i?'滚动选参':'原版',days,equity}))})
 }
 panel.querySelectorAll('button').forEach((btn,i)=>btn.onclick=async()=>{
  box.textContent='计算中…';try{if(!i){await ensureProducts([product],!!cfg.analytics?.consensus);await loadRuleBars()}await [audit,factors,walk,macroHistory][i]()}catch(e){box.textContent='检验失败 · '+e.message}
 })
}


// Fixed-weight research. Only the training slice is passed to each selector.
function weightCandidates(cfg){
 const w=axWeights(cfg),seen=new Set(),list=[];
 function add(values){
  const v=values.map(x=>Math.min(100,rounded(x))),key=v.join('/');
  if(!seen.has(key)){seen.add(key);list.push(v)}
 }
 add(w);
 for(let k=0;k<w.length;k++)if(w[k])for(const m of [.75,1.25])add(w.map((x,j)=>j===k?x*m:x));
 for(const a of [.75,1,1.25])for(const b of [.75,1,1.25])for(const c of [.75,1,1.25])
  if(a!==b||b!==c)add(w.map((x,j)=>x*[a,b,c][axGroup(cfg,j)]));
 // Joint within-group perturbations, reproducible across sessions.
 let seed=173;
 for(let i=0;i<24;i++)add(w.map(x=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return x*[.75,1,1.25][seed%3]}));
 return list
}
function weightReport(el,r){
 const node=document.createElement('section');node.className='weightReport';
 node.innerHTML='<h3>全因子权重验证 · '+safe(r.verdict)+'</h3><p>'+safe(r.note)+'</p>'+
 table(['训练期','滚动验证期','入选','原版 ¥','滚动 ¥','增量 ¥'],r.folds.map(row=>row.map(safe)))+
 '<details><summary>候选前十与淘汰原因</summary>'+table(['编号','成交段','胜出段','累计净额 ¥','最差回撤 %','筛选'],r.ranking.map(row=>row.map(safe)))+'</details><p>'+safe(r.summary)+'</p><div class="rollingPlot"></div>'+
 '<h4>最终留出期 · '+safe(r.dates)+'</h4>'+table(['固定方案','平仓','净盈亏 ¥','回撤 %'],r.metrics.map(row=>row.map(safe)))+
 '<div class="finalPlot"></div><details><summary>逐条权重与入选频率</summary>'+table(['维度','规则','原权重','候选','变动','本值入选次数'],r.weights.map(row=>row.map(safe)))+'</details>'+
 '<small>权重为归一化前的相对值。滚动期各段从空仓开始，段末平仓。末段只检验一次固定方案，不参与选参。历史估算可能含修订，仅作研究。</small>';
 el.append(node);
 for(const [key,selector] of [['滚动样本外','.rollingPlot'],['最终留出期','.finalPlot']]){
  const x=r.plots[key];returnChart(node.querySelector(selector),{[key]:x.lines.map((equity,i)=>({days:x.days,equity,label:i?(selector==='.finalPlot'?'固定候选':'逐窗选参'):'原权重'}))})
 }
}
async function optimizeAll(dest,base,cfg,p,facts,template,stamp){
 const n=base.length,cut=Math.floor(n*.7),train=60,step=20,rounds=Math.floor((cut-train)/step);
 if(rounds<3||n-cut<30){dest.textContent='至少需要 172 个交易日，保证 3 轮训练验证和独立留出期。';return}
 if(cfg.analytics?.caps?.length||cfg.analytics?.rules?.some?.(x=>x?.veto)){dest.textContent='分组上限或否决规则可能改变入选信号，请使用固定权重、无动态否决的研究副本。';return}
 const grid=weightCandidates(cfg),labels=axLabels(cfg),groups=['宏观','中观','微观'];
 if(grid.length<2||grid[0].some(x=>!Number.isFinite(x)||x<0||x>100))throw Error('权重配置无效或没有可调因子');
 const configs=grid.map(w=>({...cfg,weights:w.slice(0,9),extra:(cfg.extra||[]).map((v,i)=>({...v,weight:w[9+i]}))}));
 function score(rows,j){
  const s=configs[j];
  return rows.map(x=>{
   const v=DaySession.adjust(baseEvaluate({points:x.points,stops:[],extra:s.extra},s.weights,s.curves||identityCurves,s),{day:x.day,code:x.bar[1]});
   return {...x,score:v.score,complete:v.complete,signal:signal(v.score,s.cutoff),weights:grid[j]}
  })
 }
 function run(a){
  const r=simulate(a,p);
  if(r.unfilled.length||r.equity.length!==a.length||!r.equity.every(x=>Number.isFinite(x)&&x>0))throw Error('存在无法平仓或无效权益，停止比较');
  return r
 }
 const folds=[],winners=[],days=[],lines=[[],[]],stats=grid.map(()=>({wins:0,net:0,worst:0,valid:0}));
 let wins=0,qualified=0;
 for(let i=cut-step*rounds;i<cut;i+=step){
  dest.textContent='滚动验证 '+(folds.length+1)+' / '+rounds+' · '+grid.length+' 组候选';
  await new Promise(ok=>setTimeout(ok,0));if(!dest.isConnected)return;
  const a=base.slice(i-train,i),b=base.slice(i,i+step);
  let winner=0,best=-Infinity;
  for(let j=0;j<grid.length;j++){
   const r=simulate(score(a,j),p);
   if(gridIssue(r,a.length))continue;
   const utility=r.net-p.capital*r.dd/100;
   if(utility>best){best=utility;winner=j}
  }
  const benchmark=run(b),results=grid.map((_,j)=>run(score(b,j))),selected=results[winner];
  if(Number.isFinite(best)){qualified++;winners.push(winner)}
  if(selected.net>benchmark.net)wins++;
  results.forEach((r,j)=>{
   const s=stats[j];s.net+=r.net;s.worst=Math.max(s.worst,r.dd);
   if(r.trades.length)s.valid++;if(r.net>benchmark.net)s.wins++
  });
  [benchmark,selected].forEach((r,j)=>{const prior=lines[j].at(-1)??p.capital;lines[j].push(...r.equity.map(v=>prior+v-p.capital))});
  days.push(...b.map(x=>x.day));
  folds.push([a[0].day+' 至 '+a.at(-1).day,b[0].day+' 至 '+b.at(-1).day,Number.isFinite(best)?'#'+winner:'不足 3 笔，沿用原版',number(benchmark.net),number(selected.net),signedNumber(selected.net-benchmark.net)])
 }
 const candidates=stats.map((s,j)=>({...s,j})).filter(s=>s.j&&s.valid>=3&&s.wins>rounds/2&&s.net>stats[0].net&&s.worst<=stats[0].worst);
 candidates.sort((a,b)=>b.wins-a.wins||b.net-a.net||a.worst-b.worst||a.j-b.j);
 const ranked=stats.map((s,j)=>({...s,j})).filter(x=>x.j).sort((a,b)=>b.wins-a.wins||b.net-a.net||a.worst-b.worst||a.j-b.j);
 const j=candidates[0]?.j??ranked[0].j,tail=base.slice(cut),test=score(tail,j),a=run(tail),b=run(test);
 const verdict=!candidates.length?'无稳定候选，保留原权重':qualified<3||Math.min(a.trades.length,b.trades.length)<3?'有效样本不足，保留原权重':b.net>a.net&&b.dd<=a.dd?'留出期通过，仅供研究':'留出期未通过，保留原权重';
 const metric=(name,r)=>[name,r.trades.length,number(r.net),number(r.dd)];
 const report={verdict,note:grid.length+' 组 · 前 70% 每轮训练 60 日、验证 20 日，训练按净收益减最大回撤金额估算选优。#0 为原权重。固定候选须至少 3 段有成交、过半段胜出、累计净额提高且最差段回撤不增加。估算 '+base.filter(x=>x.source==='历史估算').length+' 日。',
 ranking:ranked.slice(0,10).map(x=>['#'+x.j,x.valid,x.wins,number(x.net),number(x.worst),[x.valid<3?'成交段不足':'',x.wins<=rounds/2?'胜出不足':'',x.net<=stats[0].net?'净额未提高':'',x.worst>stats[0].worst?'回撤扩大':''].filter(Boolean).join('、')||'通过']),
 folds,summary:'滚动胜出 '+wins+' / '+rounds+' 轮 · 有效训练 '+qualified+' 轮 · 稳定候选 '+candidates.length+' 组 · '+(candidates.length?'固定候选':'仅作诊断，未入选')+' #'+j,
 dates:tail[0].day+' 至 '+tail.at(-1).day,metrics:[metric('原权重',a),metric((candidates.length?'候选 #':'未入选 #')+j,b)],
 weights:labels.map((label,k)=>[groups[axGroup(cfg,k)],label,grid[0][k],grid[j][k],signedNumber(grid[j][k]-grid[0][k]),winners.filter(v=>grid[v][k]===grid[j][k]).length+' / '+qualified]),
 plots:{滚动样本外:{days,lines},最终留出期:{days:tail.map(t=>t.day),lines:[a.equity,b.equity]}}};
 dest.replaceChildren();weightReport(dest,report);
 const tools=document.createElement('div');tools.className='strategyTools';dest.append(tools);
 const save=document.createElement('button');save.type='button';save.textContent='收藏权重研究';tools.append(save);const note=document.createElement('small');note.textContent='收藏报告和同区间回测。未通过时保留原权重，研究记录不接入交易。';tools.append(note);
 save.onclick=async()=>{
  save.disabled=true;
  try{
   const stored=verdict==='留出期通过，仅供研究'?j:0,rows=score(base,stored),r=run(rows),samples=rows.map(x=>[x.day,x.code,x.points,x.source,x.score,x.signal,x.complete,x.points,x.weights]);
   const payload={product:facts.product,config:configs[stored],params:p,market:facts.market,version:'macro-v1',macroTemplate:template,macroStudy:{days:n,estimated:rows.filter(x=>x.source==='历史估算').length,stamp:String(stamp)},samples,range:facts.range,count:r.trades.length,net:r.net,dd:r.dd,win:r.win,weightReport:report};
   const record=await strategyStore('save','',{name:facts.product+' · 权重研究 #'+stored+' · '+new Date().toISOString().slice(0,19).replace('T',' ' )+' UTC',facts:payload});
   const link=document.createElement('a');link.href='#lab/strategy/'+encodeURIComponent(record.id);link.textContent='重看权重研究';tools.append(link);save.textContent=account.uid?'已收藏':'已临时收藏';
  }catch(e){save.disabled=false;const msg=document.createElement('small');msg.textContent=e.message;tools.append(msg)}
 }
}
