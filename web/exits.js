function dailyATR(bars,n,version=2){
  if(version===1)bars=bars.slice(0,n+1);
  else if(version!==2)throw Error('无法识别归档 ATR 版本');
  if(bars.length<=n)return null;
  let total=0;
  for(let i=bars.length-2;i>=0;i--){
    const [,high,low]=bars[i],previous=bars[i+1][3];
    if(![high,low,previous].every(Number.isFinite)||high<low)return null;
    const tr=Math.max(high-low,Math.abs(high-previous),Math.abs(low-previous));
    const count=bars.length-1-i;
    if(count<=n){total+=tr;if(count===n)total/=n}
    else total=(total*(n-1)+tr)/n;
  }
  return total;
}
function levels(bars,n){
  if(bars.length<=n)return null;
  const window=bars.slice(1,n+1);
  if(window.some(b=>!Number.isFinite(b[1])||!Number.isFinite(b[2])||b[1]<b[2]))return null;
  return {top:Math.max(...window.map(b=>b[1])),bottom:Math.min(...window.map(b=>b[2])),
    volume:window.reduce((s,b)=>s+b[4],0)/n};
}
function exitScenarios(q,d,entry,params){
  const tick=Number(q.tick),multiplier=Number(q.multiplier);
  const atr=dailyATR(q.bars,params.atrDays,params.atrVersion);
  const range=levels(q.bars,params.rangeDays),platform=levels(q.bars,params.platformDays);
  const plans=[];
  const snap=(x,side)=>Number(((side>0?Math.ceil(x/tick-1e-8):Math.floor(x/tick+1e-8))*tick).toPrecision(12));
  function plan(name,reason,stop,target){
    const row={name,reason};
    if(stop!==undefined){
      stop=snap(stop,-d);target=snap(target,d);
      if(!(stop>0&&target>0&&(entry-stop)*d>0&&(target-entry)*d>0)){
        row.reason+='。目标或止损已越过入场价，当前不适用。';
      }else{
        const distance=Math.abs(entry-stop);
        Object.assign(row,{entry,stop,target,risk:distance*multiplier,ratio:Math.abs(target-entry)/distance});
      }
    }
    plans.push(row);
  }
  const gap=atr*params.paddingATR;
  if(!range||!(atr>0))plan('支撑 / 压力','区间或 ATR 数据不足');
  else if(entry<=range.bottom||entry>=range.top)plan('支撑 / 压力','入场价在前期区间之外或边界上，等待回到区间。');
  else plan('支撑 / 压力','前 '+params.rangeDays+' 日区间 '+range.bottom+' – '+range.top+'。止损放在区间外 '+params.paddingATR+' ATR，止盈取另一侧边界。',(d>0?range.bottom:range.top)-d*gap,d>0?range.top:range.bottom);
  const [open,,,close,volume]=q.bars[0];
  if(!platform||!(atr>0))plan('平台突破','平台或 ATR 数据不足');
  else{
    const boundary=d>0?platform.top:platform.bottom;
    const checks=[];
    if(!(platform.bottom>0&&platform.top/platform.bottom<=1.05))checks.push('平台振幅超过 5%');
    if((close-boundary)*d<=0)checks.push('收盘未越过 '+boundary);
    if((close-open)*d<=0)checks.push('K 线实体方向不符');
    if(!(volume>1.2*platform.volume))checks.push('量能未超过均量的 1.2 倍');
    if((entry-boundary)*d<=0)checks.push('入场价未在突破侧');
    if(checks.length)plan('平台突破',checks.join('，')+'。');
    else plan('平台突破','前 '+params.platformDays+' 日平台突破位 '+boundary+'。止损退回平台内 '+params.paddingATR+' ATR，止盈从突破位延伸一个平台高度。',boundary-d*gap,boundary+d*(platform.top-platform.bottom));
  }
  if(atr>0)plan('ATR 倍数','从入场价向风险方向留 '+params.stopATR+' ATR，目标距离 '+params.targetATR+' ATR。',entry-d*params.stopATR*atr,entry+d*params.targetATR*atr);
  else plan('ATR 倍数','日线不足或真实波幅为零。');
  return {atr,plans};
}
function exitRatio(v){
  if(!Number.isFinite(v))return '—';
  if(v!==0&&Math.abs(v)<.005)return v<0?'−0.005 至 0 之间':'0 至 0.005 之间';
  return v.toFixed(2);
}
function costedExit(q,plan){
  if(!(plan?.risk>0))return null;
  const budget=budgetLimit(q,plan.risk,undefined,plan.entry);
  const risk=budget?.risk??plan.risk;
  const ratio=(plan.ratio*plan.risk-(budget?.cost??0))/risk;
  if(!Number.isFinite(ratio))return null;
  const eligible=!!budget&&!budget.stale&&!budget.paused&&budget.lots>=1&&ratio>=budget.ratio;
  return {...plan,budget,risk,ratio,eligible};
}
function preferredExit(q,plans){
  return plans.map(plan=>costedExit(q,plan)).filter(Boolean).sort((a,b)=>
    Number(b.eligible)-Number(a.eligible)||b.ratio-a.ratio||a.risk-b.risk)[0];
}
function renderExits(q,v){
  const status=$('exitStatus'),container=$('exitList');
  container.replaceChildren();
  const preview=$('exitPreview'),state=v.complete?signal(v.score,config.cutoff):'待评';
  const direction=state==='Buy'?1:state==='Sell'?-1:0;
  const label=direction>0?'Buy · 做多':direction<0?'Sell · 做空':state==='Neutral'?'Neutral · 观望':'待评';
  $('exitSignal').textContent=label;
  preview.replaceChildren();
  if(!direction){
    status.textContent=state==='Neutral'?'当前信号为 Neutral，观望，暂无开仓止盈止损。':'评分未完成，暂不测算止盈止损。';
    preview.textContent=status.textContent;return;
  }
  preview.textContent='止盈止损暂不可用，请核对合约信息和测算参数。';
  if(!(Number(q.tick)>0&&Number(q.multiplier)>0)){status.textContent='缺少合约最小价位或乘数。';return}
  if([...$('exitPlans').querySelectorAll('input')].some(input=>!input.validity.valid)){
    status.textContent='请核对周期、倍数及入场价，最小变动价位为 '+q.tick+'。';return;
  }
  const params={};
  for(const id of ['rangeDays','platformDays','paddingATR','atrDays','stopATR','targetATR'])params[id]=$(id).valueAsNumber;
  const {atr,plans}=exitScenarios(q,direction,$('exitPrice').valueAsNumber,params);
  status.textContent=q.code+' · '+q.day+' · '+(direction>0?'多头':'空头')+'测算 · ATR('+params.atrDays+') '+(atr?.toFixed(3)??'—')+'（Wilder 平滑）';
  preview.textContent=label+' · 参考入场 '+$('exitPrice').value;
  const table=document.createElement('table');
  table.style.cssText='width:100%;min-width:0;table-layout:fixed;font-size:inherit';
  const add=(...cells)=>{
    const row=table.insertRow();
    cells.forEach((value,i)=>{const cell=row.insertCell();cell.textContent=value;
      cell.style.cssText='padding:5px 2px;white-space:normal;overflow-wrap:anywhere;font-size:inherit;text-align:'+(i?'right':'left')});
  };
  add('方案','止损价','止盈价');
  for(const plan of plans)if(plan.stop!==undefined)add(plan.name,plan.stop,plan.target);
  preview.append(table.rows.length>1?table:document.createTextNode(' · 暂无可用方案'));
  for(const plan of plans){
    const card=document.createElement('article');
    const title=document.createElement('h3');title.textContent=plan.name;card.append(title);
    if(plan.stop!==undefined){
      const values=[['止损价',plan.stop],['止盈价',plan.target],['盈亏比',plan.ratio.toFixed(2)+' : 1'],['单手风险','¥'+plan.risk.toFixed(2)]];
      const b=budgetLimit(q,plan.risk,undefined,plan.entry);
      if(b)values.push(['净盈亏比',exitRatio(costedExit(q,plan)?.ratio)+' : 1'],['含成本单手风险','¥'+money(b.risk)],['仅按风险预算上限',b.stale?'当日待确认':b.lots+' 手']);
      for(const [label,value] of values){
        const row=document.createElement('div'),b=document.createElement('b');
        b.textContent=value;row.append(label,b);card.append(row);
      }
      const use=document.createElement('button');use.type='button';use.textContent='带入执行计划';
      use.onclick=()=>{
       if(($('xStop').value||$('xTarget').value)&&!confirm('替换执行计划中的方向、入场价、止损价和止盈价？'))return;
       if(+$('xSide').value!==direction){
        if(!confirm('切换方向将按新方向重算执行分，请重新核对。'))return;
        $('xSide').value=direction;$('xSide').dispatchEvent(new Event('input',{bubbles:true}));
       }
       $('xPrice').value=$('exitPrice').value;$('xStop').value=plan.stop;$('xTarget').value=plan.target;
       $('xTech').value='';$('xStop').dispatchEvent(new Event('input',{bubbles:true}));
       contractPane('plan');$('xQuick').scrollIntoView({block:'nearest'});
      };card.append(use);
    }else card.insertAdjacentHTML('beforeend','<b>条件未满足</b>');
    const reason=document.createElement('p');reason.textContent=plan.reason;card.append(reason);container.append(card);
  }
}
document.getElementById('exitPlans').oninput=()=>renderExits(current(),evaluate(draft()));
