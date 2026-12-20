// Shared account. Snapshots include executable inputs, independent of current preferences.
const Pool=(()=>{
 const version='portfolio-v1';
 const isPool=s=>s.version===version;
 const snap=(x,tick,d)=>tick?Number(((d>0?Math.ceil(x/tick-1e-8):Math.floor(x/tick+1e-8))*tick).toPrecision(12)):x;
 function freeze(product,name,cfg,params,series){
  const rows=series.map((s,i)=>{
   const bar=s.bar.slice(0,14);
   if(params.atrVersion===1||params.atrDays)bar[9]=dailyATR(studyBars(bar[1],bar[0])||[],params.atrDays||14,params.atrVersion);
   const prev=series[i-1],day=bar[0],code=bar[1];
   const daytime=typeof DaySession!=='undefined'&&DaySession.day;
   const session=daytime&&prev?DaySession.entry(prev,day):null;
   let levels=null,old=null;
   if(prev&&prev.bar[1]!==code){
    old=rollOpenPrice(bar,prev.bar[1]);
   }else if((!daytime||session)&&prev?.complete&&['Buy','Sell'].includes(prev.signal)){
    const d=prev.signal==='Buy'?1:-1,open=session?.[0]??bar[2],tick=bar[11]||0;
    const bars=params.atrDays||params.exit&&params.exit!=='atr'?studyBars(code,prev.day):null;
    const atr=params.atrDays||params.atrVersion===1?dailyATR(bars||studyBars(code,prev.day)||[],params.atrDays||14,params.atrVersion):prev.bar[9];
    if(atr>0&&open>0){
     if(!params.exit||params.exit==='atr')levels=[snap(open-d*params.stop*atr,tick,-d),snap(open+d*params.target*atr,tick,d)];
     else if(bars){
      const x=exitScenarios({bars,tick,multiplier:bar[10]},d,open,{rangeDays:params.rangeDays||20,platformDays:params.platformDays||5,paddingATR:params.paddingATR??.25,atrVersion:params.atrVersion,atrDays:params.atrDays||14,stopATR:params.stop,targetATR:params.target}).plans[params.exit==='range'?0:1];
      if(x?.stop)levels=[x.stop,x.target];
     }
    }
   }
   // Preserve explicit quote failures and isolate the snapshot from later feed edits.
   if(Array.isArray(bar[13]))bar[13]=bar[13].slice();
   else if(!(13 in bar))bar.length=Math.min(bar.length,13);
   return {bar,score:s.score,signal:s.complete?s.signal:'待评',source:s.source,levels,old,session};
  });
  const prior=(lab.data?.[product]?.rows||[]).filter(b=>b[0]<rows[0].bar[0]).slice(-59).map(b=>[b[0],dailyReturn(b)]);
  const sector=typeof readLocal==='function'?readLocal('cta-budget',{})?.sectors?.find(g=>g.includes(product)):null;
  return {product,name,cfg,params,rows,prior,sector:sector?.slice()||[product]};
 }
 function dailyReturn(b){
  return b[8]>0&&b[6]>0&&b[5]>0?b[5]/b[8]-1:null;
 }
 // Only earlier closes enter the opening decision. b[8] is the same contract's prior close.
 function history(leg,i){
  const values=new Map((leg.prior||[]).filter(([day])=>day<leg.rows[0].bar[0]).slice(-Math.max(0,60-i)));
  if(i>=60)values.clear();
  for(let j=Math.max(0,i-60);j<i;j++){
   const b=leg.rows[j].bar;values.set(b[0],dailyReturn(b));
  }
  return values;
 }
 function correlation(a,b){
  let n=0,mx=0,my=0,xx=0,xy=0,yy=0;
  for(const [date,x] of a){
   const y=b.get(date);if(!Number.isFinite(x)||!Number.isFinite(y))continue;
   n++;const dx=x-mx,dy=y-my;mx+=dx/n;my+=dy/n;
   xx+=dx*(x-mx);xy+=dx*(y-my);yy+=dy*(y-my);
  }
  return n>=10&&xx>0&&yy>0?Math.min(1,Math.abs(xy)/Math.sqrt(xx*yy)):null;
 }
 function run(legs,p,ongoing=false){
  if(!legs.length||new Set(legs.map(x=>x.product)).size!==legs.length)throw Error('每个品种只能选择一个策略');
  const days=legs[0].rows.map(r=>r.bar[0]);
  if(days.some(d=>!/^\d{4}-\d\d-\d\d$/.test(d))||legs.some(l=>l.rows.some(x=>!x.bar.slice(2,7).every(Number.isFinite)||!Number.isFinite(x.bar[10]))))throw Error('行情含缺失值，已停止');
  if(days.length<2||days.some((d,i)=>i&&d<=days[i-1])||legs.some(l=>l.rows.length!==days.length||l.rows.some((x,i)=>x.bar[0]!==days[i])))throw Error('交易日未对齐，已停止以避免跳过行情。');
  const byId=new Map(legs.map(l=>[l.product,l]));
  // Each saved sector is a separate limit, even across different saved configurations.
  const sectors=p.sectorPct?legs.map(l=>new Set([l.product,...(l.sector||[])])):[];
  const lastMarks=new Map(),positions=new Map(),spent=new Map(),equity=[p.capital],trades=[],rejected=[],blocks=[],ledger=[];
  let cash=p.capital,peak=cash,guard=cash,dd=0,pause=-1,losses=0,maxMargin=0,maxRisk=0;
  for(let i=1;i<days.length;i++){
   const day=days[i],candidates=[],closing=[],prior=equity.at(-1);
   let margin=0,risk=0,carriedLoss=0,openValue=cash;
   const suspended=new Map(),exposure=new Map(),returns=new Map(),pairs=new Map();
   function related(a,b){
    if(a===b)return true;
    const key=[a,b].sort().join('/');
    if(!pairs.has(key)){
     for(const id of [a,b])if(!returns.has(id))returns.set(id,history(byId.get(id),i));
     pairs.set(key,correlation(returns.get(a),returns.get(b)));
    }
    const r=pairs.get(key);return r==null?null:r>=(p.corrThreshold??.8);
   }
   function room(k){
    const memberships=sectors.filter(group=>group.has(k));
    let same=0,high=0;
    for(const [id,amount] of exposure){

     if(p.corrPct){
      const match=related(k,id);if(match==null)return {missing:true};
      if(match)high+=amount;
     }
    }
    for(const group of memberships){
     let amount=0;
     for(const id of group)amount+=exposure.get(id)||0;
     same=Math.max(same,amount);
    }
    return {sector:p.capital*p.sectorPct/100-same,corr:p.capital*p.corrPct/100-high};
   }
   const deny=(product,reason,need=0,room=0)=>rejected.push({day,product,reason,need,room});
   for(const leg of legs){
    const {product:k,rows}=leg,x=rows[i],prev=rows[i-1],t=positions.get(k);
    const [,code,o,h,l,c,v]=x.bar;
    const ok=v>0&&o>0&&l>0&&h>=Math.max(o,c)&&l<=Math.min(o,c);
    if(t){
     // Zero volume has no executable open. Retain the last observed valuation
     // for both account limits and P&L, including consecutive idle sessions.
     const idle=t.code===code&&v===0;
     const mark=idle?lastMarks.get(k):t.code===code?o:x.old;
     if(idle)suspended.set(k,mark);
     if(t.code!==code&&globalThis.ctaLockedRollOpens?.[t.code+'/'+day]===mark&&mark>0)throw Error(day+' '+t.code+' 旧约一价日，无法确认换月成交');
     if(t.code!==code&&13 in x.bar&&rollOpenPrice(x.bar,t.code)!==mark)
      throw Error(day+' '+t.code+' 旧约报价与组合快照不一致，已停止');
     if(!Number.isFinite(mark)||!(mark>0)||t.code===code&&!idle&&!ok)throw Error(day+' '+t.code+' 持仓缺少有效行情，已停止');
     const units=t.unit*t.lots;
     openValue+=(mark-t.entry)*t.d*units;
     exposure.set(k,mark*units);
     margin+=mark*units*t.margin/100;
     // Period limits charge realized losses from entry. Reserve adverse marks before approving new orders.
     carriedLoss+=Math.max(0,(t.entry-mark)*t.d)*units;
     risk+=Math.max(0,(mark-t.stop)*t.d)*units+t.cost*t.lots;
    }else if(['Buy','Sell'].includes(prev.signal)){
     if(prev.bar[1]!==code)deny(k,'换月不追单');
     else if(!ok)deny(k,'无有效成交');
     else if((x.session?x.session[1]===x.session[2]:h===l))deny(k,'一价日无法确认成交');
     else if(i<=pause)deny(k,'账户冷静期');
     else if(!x.levels)deny(k,'退出条件不满足');
     else candidates.push(leg);
    }
   }
   // Reserve carried positions through the opening auction. No same-day recycling.
   const base=Math.max(0,Math.min(prior,openValue));
   candidates.sort((a,b)=>Math.abs(b.rows[i-1].score-50)-Math.abs(a.rows[i-1].score-50)||a.product.localeCompare(b.product,'en'));
   for(const leg of candidates){
    const {product:k,rows,params:q}=leg,x=rows[i],prev=rows[i-1],bar=x.bar;
    const o=x.session?.[0]??bar[2],unit=bar[10],tick=bar[11]||0,d=prev.signal==='Buy'?1:-1,[stop,target]=x.levels;
    if(p.slip>0&&!(Number.isFinite(tick)&&tick>0)){deny(k,'滑点缺少有效最小价位');continue}
    const cost=o*unit*p.fee/10000+p.extraFee+p.slip*tick*unit,per=Math.abs(o-stop)*unit+cost;
    const rate=leg.margin??p.marginPct,deposit=o*unit*rate/100;
    if(!(unit>0&&stop>0&&target>0&&(o-stop)*d>0&&(target-o)*d>0&&deposit>0&&Number.isFinite(per))){deny(k,'价格或保证金无效');continue}
    const limits=[
     ['单笔限额',p.capital*p.tradePct/100,per],
     ['日周月风险余额',budgetRoom({...p,tradePct:100},day,spent)-risk-carriedLoss,per],
     ['组合止损风险',base*p.poolPct/100-risk,per],
     ['保证金占用上限',base*p.marginCap/100-margin,deposit]
    ];
    if(p.corrPct||p.sectorPct){
     const available=room(k);
     if(available.missing){deny(k,'持仓相关性样本不足');continue}
     if(p.sectorPct)limits.push(['板块名义敞口',available.sector,o*unit]);
     if(p.corrPct){
      // An addition must also respect each already-held member's correlation group.
      let cap=available.corr;
      for(const id of exposure.keys())if(related(k,id)){
       const other=room(id);cap=Math.min(cap,other.missing?0:other.corr);
      }
      limits.push(['相关名义敞口',cap,o*unit]);
     }
    }
    if(p.liquidPct)limits.push(['前日成交量上限',Math.max(0,prev.bar[6])*p.liquidPct/100*o*unit,o*unit]);
    if(positions.size>=p.slots){deny(k,'同时持仓上限');continue}
    if(((target-o)*d*unit-cost)/per<p.minRatio){deny(k,'净盈亏比不足');continue}
    const fail=limits.find(([,room,need])=>room+1e-8<need);
    if(fail){deny(k,fail[0],fail[2],Math.max(0,fail[1]));continue}
    const lots=Math.min(q.lots,...limits.map(([,room,need])=>Math.floor((room+1e-8)/need)));
    if(!Number.isSafeInteger(lots)||lots<1)throw Error(k+' 手数无效');
    positions.set(k,{mae:0,mfe:0,product:k,code:bar[1],start:i,day,entry:o,score:prev.score,d,unit,lots,cost,firstStop:stop,stop,target,margin:rate,signalDate:days[i-1]});
    exposure.set(k,o*unit*lots);
    margin+=deposit*lots;risk+=per*lots;
   }
   maxMargin=Math.max(maxMargin,margin);maxRisk=Math.max(maxRisk,risk);
   const count=positions.size;
   const groups=p.corrPct||p.sectorPct?[...exposure.keys()].map(room):[];
   const breach=[groups.some(x=>x.missing)?'相关样本不足':'',p.corrPct&&groups.some(x=>x.corr< -1e-6)?'相关敞口':'',p.sectorPct&&groups.some(x=>x.sector< -1e-6)?'板块敞口':'',margin>base*p.marginCap/100+1e-6?'保证金':'',risk>base*p.poolPct/100+1e-6?'组合风险':'',risk+carriedLoss>budgetRoom({...p,tradePct:100},day,spent)+1e-6?'周期余额':''].filter(Boolean).join('、');
   let floating=0;
   for(const {product:k,params:q,rows} of legs){
    const t=positions.get(k);if(!t)continue;
    const x=rows[i],[,code,,,,c,,,,atr,,tick]=x.bar,d=t.d;
    const [o,h,l]=t.start===i&&x.session?x.session:x.bar.slice(2,5);
    const mark=px=>(px-t.entry)*d*t.unit*t.lots;
    if(suspended.has(k)){
     if(!ongoing&&i===days.length-1)throw Error(day+' '+code+' 零成交，无法确认期末平仓，结果不完整');
     if(i-t.start+1>=q.hold)t.pending=true;
     floating+=mark(suspended.get(k));
     continue;
    }
    if(t.code===code)lastMarks.set(k,c);
    const first=mark(t.code===code?o:x.old);
    t.mae=Math.min(t.mae,first);t.mfe=Math.max(t.mfe,first);
    let price=null,reason='';
    if(t.code!==code){price=x.old;reason='换月'}
    else if(h===l){
     if(!ongoing&&i===days.length-1)throw Error(day+' '+code+' 一价日无法确认期末平仓，结果不完整');
     if((o-t.stop)*d<=0||(o-t.target)*d>=0||i-t.start+1>=q.hold)t.pending=true;
     floating+=(c-t.entry)*d*t.unit*t.lots;continue;
    }
    else if(t.pending){price=o;reason='延期退出'}
    else if((o-t.stop)*d<=0){price=o;reason='跳空止损'}
    else if((o-t.target)*d>=0){price=o;reason='跳空止盈'}
    else if(((d>0?l:h)-t.stop)*d<=0){price=t.stop;reason=t.stop===t.firstStop?'止损':'移动止损'}
    else if(((d>0?h:l)-t.target)*d>=0){price=t.target;reason='止盈'}
    else if((!ongoing&&i===days.length-1)||i-t.start+1>=q.hold){price=c;reason=!ongoing&&i===days.length-1?'期末':'到期退出'}
    // At the close the day's range is known. An intraday fill only proves open and exit.
    const fullDay=price===null||reason==='期末'||reason==='到期退出';
    t.mae=Math.min(t.mae,mark(fullDay?(d>0?l:h):price));
    t.mfe=Math.max(t.mfe,mark(fullDay?(d>0?h:l):price));
    if(price===null){
     floating+=(c-t.entry)*d*t.unit*t.lots;
     if(q.trail>0&&atr>0){const next=snap(c-d*q.trail*atr,tick,-d);t.stop=d>0?Math.max(t.stop,next):Math.min(t.stop,next)}
    }else{
     const net=((price-t.entry)*d*t.unit-t.cost)*t.lots;
     closing.push({...t,end:day,price,reason,net});positions.delete(k);
    }
   }
   let hit=false;
   for(const t of closing.sort((a,b)=>a.product.localeCompare(b.product,'en'))){
    trades.push(t);cash+=t.net;losses=t.net<0?losses+1:0;hit=hit||(p.losses>0&&losses>=p.losses);
    if(t.net<0)for(const key of [day,Math.floor((Date.parse(day)/86400000+3)/7),day.slice(0,7)])spent.set(key,(spent.get(key)||0)-t.net);
   }
   const value=cash+floating;
   if(!(value>0&&Number.isFinite(value)))throw Error(day+' 账户权益耗尽或异常，已停止');
   equity.push(value);peak=Math.max(peak,value);guard=Math.max(guard,value);dd=Math.max(dd,(peak-value)/peak*100);
   if(hit||(guard-value)/guard*100>=p.drawdown){
    pause=i+p.cool;blocks.push([day,hit?'连续亏损':'权益回撤',days[pause+1]||'区间外']);guard=value;losses=0;
   }
   ledger.push({day,idle:[...suspended.keys()],breach,carriedLoss,count,margin,risk,cash,floating,value});
  }
  return {...(ongoing?{positions:[...positions.values()]}:{}),days,equity,ledger,trades,rejected,blocks,maxMargin,maxRisk,net:cash-p.capital,dd,win:trades.length?100*trades.filter(t=>t.net>0).length/trades.length:null};
 }
 const fields={
  capital:['共享本金（元）',1,1e12],slots:['同时持仓品种数',1,100,1],tradePct:['单笔风险 %',.01,100],poolPct:['组合止损风险 %',.01,100],
  marginPct:['默认保证金率 %',.01,100],marginCap:['保证金占权益上限 %',.01,100],
  dayPct:['当日风险 %',.01,100],weekPct:['每周风险 %',0,100],monthPct:['每月风险 %',0,100],
  minRatio:['最低净盈亏比',0,100],fee:['往返基点',0,1000],extraFee:['每手额外费用（元）',0,1e6],slip:['滑点（跳）',0,10000,1],
  corrPct:['相关名义敞口上限 %',0,10000],corrThreshold:['相关阈值 |r|',.01,1],sectorPct:['板块名义敞口上限 %',0,10000],liquidPct:['前日成交量上限 %',0,100],
  losses:['连亏笔数（0 关闭）',0,10000,1],drawdown:['回撤保护 %',.01,100],cool:['冷静期（交易日）',1,3650,1]
 };
 function defaultsFor(p){
  const b=readLocal('cta-budget',{})||{};
  const a={corrPct:b.corrPct??0,corrThreshold:b.corrThreshold??.8,sectorPct:b.sectorPct??0,liquidPct:b.liquidPct??0,...sizingDefaults(),slots:4,poolPct:5,marginCap:60,...p,marginPct:p.marginPct||15};
  return Object.fromEntries(Object.keys(fields).map(k=>[k,a[k]]));
 }
 const field=(id,key,v)=>{const [title,min,max,step='any']=fields[key];return '<label>'+title+'<input type="number" name="'+id+'" required min="'+min+'" max="'+max+'" step="'+step+'" value="'+Number(v)+'"></label>'};
 const fmt=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
 const pnl=v=>'<span class="'+(v>0?'mcUp':v<0?'mcDown':'')+'">'+(v>0?'+':'')+fmt(v)+'</span>';
 function attribution(trades,legs,dimension){
  const names=new Map(legs.map(l=>[l.product,l.name]));
  const groups=new Map();
  for(const t of trades){
   const key=({strategy:names.get(t.product),side:t.d>0?'多头':'空头',exit:t.reason,month:t.end.slice(0,7),product:t.product})[dimension];
   const row=groups.get(key)||{key,n:0,wins:0,gross:0,cost:0,net:0};
   row.n++;row.wins+=Number(t.net>0);
   row.gross+=(t.price-t.entry)*t.d*t.unit*t.lots;
   row.cost+=t.cost*t.lots;row.net+=t.net;groups.set(key,row);
  }
  return [...groups.values()].sort((a,b)=>b.net-a.net);
 }
 function show(host,legs,initial,meta,archive){
  const start=safe(legs[0].rows[0].bar[0]),end=safe(legs[0].rows.at(-1).bar[0]),keys=Object.keys(fields);
  const formFields=keys.map(k=>field(k,k,initial[k]??(k==='corrThreshold'?.8:0)));
  host.innerHTML='<div class="poolDesk"><h2>组合账户回测</h2><p>'+start+' 至 '+end+' · '+legs[0].rows.length+' 日 · '+legs.length+' 个品种共享一份本金</p>'+
   '<form id="poolConfig"><div class="form">'+formFields.slice(0,6).join('')+'</div><details><summary>费用、周期预算与账户保护</summary><div class="form">'+formFields.slice(6).join('')+'</div><small>单笔及日周月限额按初始本金计算，已实现亏损扣减周期余额，盈利不扩充额度。周月、敞口及成交量限制填 0 关闭。相关性使用开仓前 60 个交易日的同合约收益率，至少 10 个共同有效样本。正负相关均按绝对值计入，样本不足时不新增相关持仓。板块沿用建组时设置，未分组按单品种。组合止损风险和保证金使用前日权益、开盘估值中的较低值。冷静期只暂停新开仓。</small></details>'+
   '<details><summary>成员策略与保证金率</summary>'+legs.map((l,i)=>'<div class="poolLeg"><b>'+safe(l.product+' · '+l.name)+'</b><small>'+safe(modelName(l.cfg)+' · '+l.cfg.cutoff+' / '+(100-l.cfg.cutoff)+' · '+exitRuleText(l.params)+' · 最多 '+l.params.lots+' 手 · 持有 '+l.params.hold+' 日')+'</small><label>独立保证金率 %<input type="number" name="rate'+i+'" min="0.01" max="100" step="any" placeholder="跟随默认" value="'+(l.margin==null?'':Number(l.margin))+'"></label></div>').join('')+'</details>'+
   '<p class="mcNote">按前日评分偏离 50 的幅度优先，同分按品种代码。开盘先预留原持仓风险与保证金，当日平仓额度次日释放。假设开盘前已知换月，按旧约开盘退出。保证金率为模拟假设，不模拟强平。一价日不假定成交，期末无法平仓时停止。扫描筛选后的历史结果存在选择偏差。</p>'+
   '<button type="submit" id="poolRun">运行组合回测</button></form><div id="poolOutput" role="status"></div></div>';
  const form=host.querySelector('form'),out=host.querySelector('#poolOutput');
  form.oninput=()=>{out.textContent='参数已改变，请重新运行组合回测。'};
  function calculate(original=false){
   const accountParams=Object.fromEntries(keys.map(k=>[k,form.elements[k].valueAsNumber]));
   const members=legs.map((l,i)=>({...l,margin:form.elements['rate'+i].valueAsNumber||null}));
   let r;try{r=original?archive.result:run(members,accountParams)}catch(e){out.textContent=e.message;return}
   const {trades,rejected,net,dd,win,ledger}=r;
   const rows=members.map(l=>{
    const fills=trades.filter(t=>t.product===l.product);
    return [safe(l.product),safe(l.name),fills.length,rejected.filter(t=>t.product===l.product).length,pnl(fills.reduce((a,t)=>a+t.net,0)),fmt(fills.reduce((a,t)=>a+t.cost*t.lots,0))];
   });
   const stats=[['期末权益（元）',fmt(r.equity.at(-1))],['净盈亏（元）',pnl(net)],['组合收益率',pnl(net/accountParams.capital*100)+'%'],['最大回撤',fmt(dd)+'%'],['平仓 / 拒绝',trades.length+' / '+rejected.length],['胜率',win==null?'—':fmt(win)+'%'],['峰值保证金',fmt(r.maxMargin)],['峰值开盘风险',fmt(r.maxRisk)]];
   const details=(label,cols,values)=>values.length?'<details><summary>'+label+' · '+values.length+'</summary>'+table(cols,values)+'</details>':'';
   out.innerHTML='<div class="labStats">'+stats.map(([k,v])=>'<div><small>'+k+'</small><strong>'+v+'</strong></div>').join('')+'</div>'+
    (original?'<p>公共案例 · 原始回测快照 · 本金 '+fmt(initial.capital)+' 元 · 最多持仓 '+initial.slots+' 个品种</p>':archive?'<p>原档案净盈亏 '+fmt(archive.net)+' 元 · 本次差额 '+pnl(net-archive.net)+' 元 · 使用归档行情与信号</p>':'')+
    '<div id="poolCurve"></div><h3>品种贡献</h3>'+table(['品种','策略','平仓','拒绝','净盈亏 ¥','成本 ¥'],rows)+
    '<h3>组合收益归因</h3><label>拆分维度<select id="poolDimension"><option value="strategy">策略</option><option value="product">品种</option><option value="side">多空方向</option><option value="exit">退出原因</option><option value="month">平仓月份</option></select></label><div id="poolAttribution"></div>'+
    details('存量持仓超限 · 不强平',['日期','超限项','开盘保证金','开盘风险','存量浮亏预留'],ledger.filter(t=>t.breach).map(t=>[t.day,t.breach,fmt(t.margin),fmt(t.risk),fmt(t.carriedLoss)]))+
    details('风险保护',['触发日','原因','最早恢复'],r.blocks)+
    details('开仓拒绝',['交易日','品种','原因','一手所需 ¥','可用 ¥'],rejected.map(t=>[t.day,safe(t.product),t.reason,t.need?fmt(t.need):'—',t.need?fmt(t.room):'—']))+
    '<p class="mcNote">MAE / MFE 为持仓期间最大浮亏和浮盈（元），未扣费用。盘中退出日仅计开盘价与成交价，换月仅计旧约开盘。</p>'+details('逐笔成交',['品种','合约','信号日','入场','方向','手数','开仓价','初始止损','止盈','退出','平仓价','原因','净盈亏 ¥','MAE ¥','MFE ¥'],trades.map(t=>[safe(t.product),safe(t.code),t.signalDate,t.day,t.d>0?'多':'空',t.lots,t.entry,safe(t.firstStop),safe(t.target),t.end,safe(t.price),t.reason,pnl(t.net),fmt(t.mae),fmt(t.mfe)]))+
    details('零成交持仓 · 沿用上次有效收盘估值',['日期','品种'],ledger.filter(t=>t.idle?.length).map(t=>[t.day,t.idle.join('、')]))+
    details('每日账户',['交易日','开盘持仓数','开盘保证金','开盘风险','存量浮亏预留','结余','浮动盈亏','收盘权益'],ledger.map(t=>[t.day,t.count,fmt(t.margin),fmt(t.risk),fmt(t.carriedLoss),fmt(t.cash),pnl(t.floating),fmt(t.value)]))+
    '<div class="poolSave"><label>组合档案名称<input id="poolName" maxlength="48" required></label><button id="poolSave">保存组合档案</button></div><small class="poolMsg">'+(account.uid?'保存至当前账号的收藏中心。':'访客仅在当前页面会话保留档案。')+'</small>';
   const picker=out.querySelector('#poolDimension'),panel=out.querySelector('#poolAttribution');
   function breakdown(){
    const grouped=attribution(trades,members,picker.value);
    const total=grouped.reduce((v,x)=>v+x.net,0);
    const balanced=Math.abs(total-net)<.005&&grouped.every(x=>Math.abs(x.gross-x.cost-x.net)<.005);
    panel.innerHTML=table(['分组','成交笔数','胜率','毛盈亏 ¥','成本 ¥','净盈亏 ¥','收益贡献'],grouped.map(x=>[safe(x.key),x.n,fmt(100*x.wins/x.n)+'%',pnl(x.gross),fmt(x.cost),pnl(x.net),pnl(100*x.net/accountParams.capital)+'%']))+
     '<p class="mcNote">'+(balanced?'已核对':'金额未对平，请检查归档成交')+' · '+trades.length+' 笔 · 合计 '+pnl(total)+' 元。各组净盈亏除以共享初始本金。同一成交只在当前维度计一次。</p>';
   }
   picker.onchange=breakdown;breakdown();
   const plots=[{label:'组合账户',metrics:{count:trades.length,win,net,dd},days:r.days,equity:r.equity}];
   if(archive&&!original)plots.push({label:'原档案',metrics:archive,days:archive.result.days,equity:archive.result.equity});
   returnChart(out.querySelector('#poolCurve'),{组合:plots},'组合','共享账户权益与收益');
   const title=out.querySelector('#poolName'),btn=out.querySelector('#poolSave'),msg=out.querySelector('.poolMsg');
   if(original)btn.textContent='另存为个人组合';
   title.value=(members.slice(0,4).map(l=>l.product).join(' + ')+' · '+end+(original?' · 案例':archive?' · 复测':'')).slice(0,48);
   btn.onclick=async()=>{
    if(!title.value.trim()){msg.textContent='请填写名称';return}
    btn.disabled=true;
    try{
     const facts={version,product:'BASKET',members:members.map(l=>l.product),range:[start,end],params:{...accountParams,exit:'portfolio'},config:{kind:'portfolio',...meta},samples:members,net,dd,win,count:trades.length,result:r};
     const data={name:title.value.trim(),parent:archive&&!archive.builtin?meta.parent:null,facts};
     if(new Blob([JSON.stringify(data)]).size>15500000)throw Error('档案超过容量，请减少品种或缩短区间。');
     await strategyStore('save','',data);btn.textContent='已保存';msg.innerHTML='<a href="#strategies">查看策略档案 →</a>';
    }catch(e){btn.disabled=false;msg.textContent=e.message}
   };
  }
  form.onsubmit=e=>{e.preventDefault();calculate()};
  if(archive?.builtin){
   const panel=document.createElement('details');panel.innerHTML='<summary>调整参数并复测</summary>';form.before(panel);panel.append(form);
   calculate(true);
  }else if(form.checkValidity())calculate();
 }
 async function openArchive(id,host,builtin=false){
  host.textContent='读取组合档案…';
  try{
   const record=builtin?await fetch(id==='example'?'/portfolio-example.json?v=cases19':'/gallery-'+encodeURIComponent(id)+'.json?v=cases19').then(r=>{if(!r.ok)throw Error('案例加载失败，请刷新重试');return r.json()}):await strategyStore('read',id),f=record.facts;
   if(builtin)f.builtin=true;
   if(!isPool(f))throw Error('不是组合档案');
   if(!host.isConnected)return;
   host.innerHTML='<div class="poolBar"><b>'+safe(record.name)+'</b><button type="button">收起档案</button></div><small>行情版本 '+safe(f.config.market)+' · '+safe(f.config.mode)+' · '+safe(f.version)+'</small><div class="poolReview"></div>';
   host.querySelector('button').onclick=()=>{if(builtin)location.hash='strategies';else host.replaceChildren()};
   show(host.querySelector('.poolReview'),f.samples,f.params,{...f.config,parent:id},f);
   if(builtin)publicCaseValidation(host.querySelector('.poolBar'),record);
   host.scrollIntoView({block:'start'});
  }catch(e){host.textContent=e.message}
 }
 return {version,freeze,run,attribution,isPool,show,openArchive,defaultsFor};
})();
