// All plots use marked-to-market daily equity from the same run as their metrics.
const curveObservers=new WeakMap();
const curveResize=new ResizeObserver(entries=>{
 for(const {target} of entries){
  if(!target.isConnected){curveResize.unobserve(target);continue}
  curveObservers.get(target)?.();
 }
});
function curveRun(label,series,result){
 return {label,metrics:{count:result.trades.length,win:result.win,net:result.net,dd:result.dd},truncated:result.equity.length<series.length,days:series.slice(0,result.equity.length).map(s=>s.day),equity:result.equity,open:!!result.unfilled?.length};
}
function returnChart(host,sets,preferred='',title='回测收益曲线',initial='rate'){
 const keys=Object.keys(sets);if(!keys.length)return;
 const root=document.createElement('div');root.className='returnChart';
 root.innerHTML='<div class="curveHead"><h3>'+safe(title)+'</h3><select aria-label="曲线分组" class="curveScope" '+(keys.length===1?'hidden':'')+'>'+selectOptions(keys.map(k=>[k,defaults[k]?defaults[k]+' · '+k:k]),keys.includes(preferred)?preferred:keys[0])+'</select><select aria-label="曲线指标" class="curveMode">'+selectOptions([['rate','累计收益率'],['profit','累计盈亏'],['equity','账户权益'],['dd','回撤率']],initial)+'</select></div><div class="curveRead"></div><div class="curveCanvas" role="img" aria-label="回测收益曲线" tabindex="0"></div><small></small>';
 host.prepend(root);
 const [scope,mode]=root.querySelectorAll('select'),read=root.querySelector('.curveRead'),canvas=root.querySelector('.curveCanvas');
 const summary=document.createElement('div');summary.className='runSummary';root.querySelector('.curveHead').after(summary);
 function metrics(){
  const lines=sets[scope.value].filter(x=>x.metrics&&x.equity.length);
  summary.replaceChildren();
  if(!lines.length||host.classList.contains("sixOut")||host.id==="axCompareOut")return;
  const percent=v=>Number.isFinite(v)?number(v)+'%':'—';
  summary.innerHTML=table(['方案','平仓','净盈亏（元）','权益收益率','最大回撤','胜率'],lines.map(l=>{
   const m=l.metrics;
   return [safe(l.label)+(l.truncated?' · 中止':l.open?' · 未平':'') ,m.count,signedNumber(m.net),percent(l.equity[0]>0?100*(l.equity.at(-1)/l.equity[0]-1):null),percent(m.dd),percent(m.win)]
  }))
 }
 metrics();scope.addEventListener('change',metrics);
 const colors=['#2356bd','#ea7617','#8a48bf','#05828e','#cc335a','#754c28'];
 function paint(){
  const width=canvas.clientWidth;if(!width)return;
  const lines=sets[scope.value];
  const days=[...new Set(lines.flatMap(l=>l.days.slice(0,l.equity.length)))].sort();
  const index=new Map(days.map((day,i)=>[day,i]));
  const byDay=lines.map(l=>new Map(l.days.slice(0,l.equity.length).map((day,i)=>[day,i])));
  if(!days.length){canvas.textContent='无有效交易日';return}
  const unit=['rate','dd'].includes(mode.value)?'%':' 元',values=lines.map(l=>{let peak=l.equity[0];return l.equity.map(v=>mode.value==='dd'?100*(v/(peak=Math.max(peak,v))-1):mode.value==='rate'?(v-l.equity[0])*100/l.equity[0]:mode.value==='profit'?v-l.equity[0]:v)});
  const flat=values.flat(),min=Math.min(...flat),max=Math.max(...flat),span=max-min||Math.max(1,Math.abs(max)*.01);
  const power=10**Math.floor(Math.log10(span/4)),step=power*[1,2,2.5,5,10].find(x=>x*power>=span/4);
  const lo=min===max?min-2*step:Math.floor(min/step)*step,hi=min===max?max+2*step:Math.ceil(max/step)*step;
  const fmt=x=>Number(x.toFixed(Math.max(0,Math.min(8,1-Math.floor(Math.log10(step))))))+(unit==='%'?'%':'');
  const left=Math.max(40,Math.max(fmt(lo).length,fmt(hi).length)*7+13),right=width-29,h=width<580?210:265,top=13,bottom=h-30,last=days.length-1;
  const x=i=>left+(right-left)*i/Math.max(last,1),y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);
  let svg='';
  for(let k=0;k<=Math.round((hi-lo)/step);k++){
   const v=lo+step*k;
   svg+='<path d="M'+left+' '+y(v)+'H'+right+'" stroke="'+(Math.abs(v)<step/100?'#9caec8':'#e0e7f2')+'"/><text x="'+(left-7)+'" y="'+(y(v)+4)+'" text-anchor="end">'+fmt(v)+'</text>';
  }
  const ticks=Math.min(days.length,Math.max(2,Math.floor((right-left)/80)+1));
  for(let j=0;j<ticks;j++){
   const i=Math.round(last*j/Math.max(ticks-1,1));
   svg+='<text text-anchor="middle" x="'+x(i)+'" y="'+(h-8)+'">'+safe(days[i].slice(2))+'</text>';
  }
  values.forEach((a,k)=>{
   svg+='<polyline fill="none" stroke="'+colors[k%colors.length]+'" stroke-width="2" stroke-linejoin="round" points="'+a.map((v,i)=>x(index.get(lines[k].days[i])).toFixed(2)+','+y(v).toFixed(2)).join(' ')+'"/>';
  });
  canvas.innerHTML='<svg viewBox="0 0 '+width+' '+h+'">'+svg+'<g class="cursor"></g></svg>';
  let active=last;
  function mark(i){
   active=Math.max(0,Math.min(last,i));
   const pos=x(active),selected=values.map((a,k)=>a[byDay[k].get(days[active])]);
   canvas.querySelector('.cursor').innerHTML='<path d="M'+pos+' '+top+'V'+bottom+'" stroke="#97a8bf" stroke-dasharray="3 3"/>'+selected.map((value,k)=>value==null?'':'<circle cx="'+pos+'" cy="'+y(value)+'" r="3.5" fill="'+colors[k%colors.length]+'"/>').join('');
   read.innerHTML='<time>'+safe(days[active])+'</time>'+lines.map((l,k)=>'<span style="color:'+colors[k%colors.length]+'">'+safe(l.label)+'　'+(selected[k]==null?'—':number(selected[k])+unit)+'</span>').join('');
  }
  mark(last);
  canvas.onpointermove=canvas.onpointerdown=e=>mark(Math.round((e.clientX-canvas.getBoundingClientRect().left-left)*last/Math.max(1,right-left)));
  canvas.onpointerleave=()=>mark(last);
  canvas.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();mark(active+(e.key==='ArrowLeft'?-1:1))}};
  root.querySelector('small').textContent=[...(lines.some(l=>l.open)?['存在未平仓或成交异常，曲线仅展示有效估值。']:[]),...lines.filter(l=>l.truncated).map(l=>l.label+' 提前中止，估值截至 '+l.days.at(-1))].join(' · ');
 }
 root.oninput=e=>e.stopPropagation();scope.onchange=mode.onchange=paint;curveObservers.set(canvas,paint);curveResize.observe(canvas);paint();
 return scope;
}
function playbackTrades(host,series,run,i,params){
 const a=run.events[i],completed=run.trades.filter(t=>t.end<=series[i].day);
 const t=a?.position,eq=run.equity[i],prior=series[i-1];
 const status=!a?'模拟已中止':a.status;
 const change=eq-(run.equity[i-1]??params.capital);
 const money=(v,signed=false)=>Number.isFinite(v)?(signed&&v>0?'+':'')+v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
 const action=t?[`${t.d===1?'多头':'空头'} ${t.lots??params.lots} 手`,t.date+' 开仓 '+number(t.entry),
  '初始止损 '+number(t.firstStop),'止盈 '+number(t.target),
  ...(t.stop!==t.firstStop?['移动止损 '+number(t.stop)]:[]),
  ...(a.exit?['平仓 '+number(a.exit.price),'净盈亏 '+signedNumber(a.exit.net)+' 元']:[])]:[];
 host.innerHTML=`<div class="replayTrade">
  <div class="replayTradeLine"><h3>模拟成交</h3><strong>${safe(status)}</strong></div>
  ${prior?'<div class="replayTimeline"><time>'+safe(prior.day)+'</time> 收盘 '+tag(prior.signal)+'<span>→</span><time>'+safe(series[i].day)+'</time></div>':''}
  <div class="exitSummary">${safe(exitRuleText(params))}</div>
  ${action.length?'<div class="replayFills">'+action.map(v=>'<span>'+safe(v)+'</span>').join('')+'</div>':''}
 </div>
 <dl class="replayMetrics">
  <div><dt>账户权益（元）</dt><dd>${money(eq)}</dd></div>
  <div><dt>当日变动（元）</dt><dd class="${change>0?'profit':change<0?'loss':''}">${money(change,true)}</dd></div>
  <div><dt>已平仓</dt><dd>${completed.length} 笔</dd></div>
 </dl><div class="replayReturn"></div>`+'<details><summary>截至当日的平仓记录（'+completed.length+'）</summary>'+table(['合约','方向','信号日','开仓日','开仓价','平仓日','平仓价','原因','净盈亏'],completed.slice().reverse().map(t=>[t.code,t.d>0?'多':'空',t.signalDate,t.date,number(t.entry),t.end,number(t.price),t.reason,signedNumber(t.net)]))+'</details><small>从所选区间首日按回放配置重算，前一日信号于次日开盘执行。未平仓按收盘估值，成本平仓扣除。最后一个交易日按期末规则结算。</small>';
 returnChart(host.querySelector('.replayReturn'),{回放:[curveRun('模拟策略',series.slice(0,i+1),{equity:run.equity.slice(0,i+1),unfilled:run.unfilled.filter(x=>x[0]<=series[i].day)})]},'','截至当日收益',playbackTrades.mode||'rate');
 host.querySelector('.curveMode').addEventListener('change',e=>playbackTrades.mode=e.target.value);
}
function archivedCurves(card,n){
 const f=n.facts,bars=lab.data[f.product]?.rows;
 if(!bars||!f.samples?.length)return;
 const prior=new Map(f.samples.map(r=>[r[0],r])),sets={};
 for(const [i,range] of (f.results?.map(x=>x.range)||[f.range,...(f.gridTest?[f.gridTest.range]:[])]).entries()){
  const series=[];
  for(const [j,bar] of bars.entries()){
   if(bar[0]<range[0]||bar[0]>range[1])continue;
   const row=prior.get(bar[0]);
   if(row&&row[1]===bar[1]){
    const [day,code,points,source,score,signal,complete]=row;
    series.push({day,code,points,source,score,signal,complete,bar});
   }else if(n.builtin){
    const points=[50,50,...dataset[f.product][j][2]],v=baseEvaluate({points,stops:[]},f.config.weights,f.config.curves||identityCurves,f.config);
    series.push({day:bar[0],code:bar[1],points,bar,score:v.score,signal:signal(v.score,f.config.cutoff),complete:v.complete});
   }else return;
  }
  if(!series.length)continue;
  const lines=[curveRun('归档参数',series,simulate(series,f.params,false,false,!!f.config.dayEntry))];
  if(f.variant||f.gridTest){
   const changes=f.gridTest?f.gridTest.candidate:{[f.variant.field]:f.variant.value};
   lines.push(curveRun('候选',series,simulate(series,{...f.params,...changes})));
  }
  sets[i?'后续验证':'研究期']=lines;
 }
 const slot=document.createElement('div');card.append(slot);
 returnChart(slot,sets,'','归档信号复测');
}
