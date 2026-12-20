// Pure direction scoring. All bars are closed sessions in descending date order.
const isRef=s=>s?.model==='reference';
const continuousDefaults={model:'continuous',tech:{continuous:true},weights:[15,10,10,10,10,30,30,5,10],cutoff:70};
const isContinuous=s=>!!s?.tech?.continuous;
const continuousHints=['中长期均线日变化率均值，尺度 0.2%。','收盘对中长期均线的平均偏离，尺度 3%。','相邻均线平均偏离，尺度 1.5%。',null,null,'收盘涨跌幅按 1.5% 平滑，再乘当日量与前五日均量之比。','平滑价格方向乘持仓变化率，尺度 3%。减仓反向计分，仅为量价代理。'];
const hintsFor=s=>isBreak(s)?breakHints:isRef(s)?refHints:isContinuous(s)?excelHints.map((v,i)=>continuousHints[i-2]||v):excelHints;
const isBreak=s=>s?.model==='breakout';
const independent=s=>isBreak(s)||isRef(s);
const sixCodes=['A1','A2','B1','B2','C1','C2'];
const sixKeys=['excel','continuous','breakClassic','breakSmooth','setupClassic','setupSmooth'];
const modelKey=s=>isBreak(s)?(s.mode==='continuous'?'breakSmooth':'breakClassic'):isRef(s)?(s.mode==='continuous'?'setupSmooth':s.mode==='classic'?'setupClassic':'reference'):isContinuous(s)?'continuous':'excel';
const comboCode=s=>sixCodes[sixKeys.indexOf(modelKey(s))]||'legacy';
function originalCopy(s){
  return modelKey(s)==='excel'&&(s.cutoff!==70||s.tech||s.analytics||s.extra?.length||JSON.stringify(s.weights)!==JSON.stringify(maxima)||s.curves&&JSON.stringify(s.curves)!==JSON.stringify(identityCurves));
 }
const familyName={A:'原表评分',B:'趋势突破',C:'趋势择时'};
const modelName=s=>{
 const k=comboCode(s);
 return k==='legacy'?'趋势与时机 · CTA（旧版）':k+' · '+familyName[k[0]]+' · '+(k[1]==='1'?'经典':'连续')+(originalCopy(s)?' · 自定义':'');
};
const scoreVersion=s=>(typeof DaySession!=='undefined'&&DaySession.day?'day-v1/':'') +(({excel:'excel-cta-v2',continuous:'continuous-v1',reference:'cta-setup-v3'})[modelKey(s)]||comboCode(s)+'-v1');
const breakLabels=['宏观方向','产业与供需','均线趋势','ADX 与方向','多周期一致性','支撑压力','Donchian 通道','ATR 突破幅度','成交量确认'];
const breakHints=['使用当前品种宏观模板的方向分。','使用宏观模板第二项逻辑分，产业数据取决于模板。','20 日均线相对 40 日均线的间距，以 ATR 归一。','Wilder ADX(14) 与正负 DI 方向。','5、10、20 日价格变化方向。','前 20 日区间边缘的影线拒绝强度。','收盘位置相对前 20 日通道，排除当天。','收盘越过前 20 日边界的距离除以 ATR(14)。','当日量对前 5 日均量，按价格方向计分。'];
function factory(k){
 if(k==='A1')return structuredClone(defaultConfig);
 if(k==='A2')return structuredClone(continuousDefaults);
 if(k==='legacy')return structuredClone(refDefaults);
 const mode=k[1]==='1'?'classic':'continuous';
 if(k[0]==='C')return {...structuredClone(refDefaults),mode};
 return {model:'breakout',mode,cutoff:70,minimum:65,missing:'normalize',channel:20,threshold:25,volumeRatio:1.2,weights:[10,15,10,10,10,10,10,10,8],extra:[{kind:'breakOI',group:2,name:'持仓量变化',weight:7,n:1,limit:3,shape:'linear'}]};
}
function comboSettings(k){
 if(comboCode(config)===k)return structuredClone(config);
 const base=factory(k),stored=readLocal(configKey(base),base);
 return structuredClone(comboCode(stored)===k?stored:base);
}
function setupScores(bars,s){
 const f=referenceFactors(bars,s);
 if(!s.mode)return f.scores;
 const [r,slow,fast,turn,dist,hist,flow]=f.raw;
 const band=(x,t)=>x==null?null:x>=t?100:x<=-t?0:50;
 if(s.mode==='classic')return [band(r==null?null:r-50,5),band(slow,1),band(fast,.5),band(turn,3),dist==null?null:Math.abs(dist)>6?50:band(dist,.5),f.scores[5],band(flow,5)];
 const atr=dailyATR(bars,14);
 return f.scores.map((v,i)=>i===5?(hist==null||!(atr>0)?null:rounded(50+50*Math.tanh(hist/(.15*atr)))):v);
}
function breakFactors(bars,s){
 const raw=Array(7).fill(null),scores=raw.slice(),n=s.channel||20;
 if(!bars||bars.length<2)return {scores,raw};
 const [o,h,l,c,v]=bars[0],prev=bars[1][3],dir=Math.sign(c-prev);
 const smooth=s.mode==='continuous',atr=dailyATR(bars,14);
 const put=(i,x,z,d)=>{if(!Number.isFinite(x)||!Number.isFinite(z))return;raw[i]=rounded(x);scores[i]=rounded(50+50*(smooth?Math.tanh(z):d))};
 const ma=k=>bars.slice(0,k).reduce((a,b)=>a+b[3],0)/k;
 if(bars.length>=40&&atr>0){const x=(ma(20)-ma(40))/atr;put(0,x,x,Math.sign(x))}
 const adx=wilderADX(bars.slice().reverse());
 if(adx)put(1,adx.direction*adx.adx,adx.direction*adx.adx/(s.threshold||25),adx.adx>=(s.threshold||25)?adx.direction:0);
 if(bars.length>20&&atr>0){
  const moves=[5,10,20].map(k=>(c-bars[k][3])/(atr*Math.sqrt(k)));
  const votes=moves.reduce((a,x)=>a+Math.sign(x),0);
  put(2,votes,moves.reduce((a,x)=>a+Math.tanh(x),0)/2,Math.abs(votes)===3?Math.sign(votes):0);
 }
 if(bars.length>n&&atr>0){
  const prior=bars.slice(1,n+1),top=Math.max(...prior.map(x=>x[1])),bottom=Math.min(...prior.map(x=>x[2]));
  const tail=h>l?((Math.min(o,c)-l)*Math.exp(-Math.abs(l-bottom)/atr)-(h-Math.max(o,c))*Math.exp(-Math.abs(h-top)/atr))/(h-l):0;
  put(3,tail,3*tail,Math.abs(tail)>=.25?Math.sign(tail):0);
  const x=top>bottom?(2*c-top-bottom)/(top-bottom):0;
  put(4,x,x,c>top?1:c<bottom?-1:0);
  const gap=(Math.max(0,c-top)-Math.max(0,bottom-c))/atr;
  put(5,gap,gap,Math.abs(gap)>=.5?Math.sign(gap):0);
 }
 if(bars.length>=6&&v>0){
  const avg=bars.slice(1,6).reduce((a,b)=>a+b[4],0)/5;
  if(avg>0)put(6,v/avg,dir*Math.max(0,v/avg-1)/(s.volumeRatio-1||.2),v/avg>=(s.volumeRatio||1.2)?dir:0);
 }
 return {raw,scores};
}
function breakInterest(bars,s,r){
 if(!bars?.[1]||!(bars[1][5]>0)||!Number.isFinite(bars[0][5]))return null;
 const x=100*(bars[0][5]/bars[1][5]-1),dir=Math.sign(bars[0][3]-bars[1][3]);
 return rounded(50+50*dir*(s.mode==='continuous'?Math.tanh(x/(r.limit||3)):x>0?1:0));
}
const refNames=['月内方向判断','基本面逻辑强度','RSI 动量','长期均线偏离','中期均线偏离','RSI 三日变化','回踩位置','MACD 柱状态','OBV 量能方向'];
const refHints=['按品种及生效日录入。','使用人工基本面判断。','RSI-SMA(14) 用最近 14 个价差的涨跌幅度简单平均计算，横盘取 50，以 50 为中心平滑映射。','收盘对长期均线的百分比偏离。','收盘对中期均线的百分比偏离。','RSI-SMA(14) 与三日前之差，正值偏多。','偏离长期均线约 3% 时同向最强，过度偏离回落至中性。','12/26/9，越过零轴三日内最强，超过十日衰减。','近 20 日有符号成交量之和除以总成交量。'];
const ruleLabels=s=>isBreak(s)?breakLabels:isRef(s)?refNames:excelNames;
const refDefaults={model:'reference',cutoff:70,weights:[15,10,10.5,12,7.5,11.25,11.25,15.75,6.75],fast:20,slow:40,slope:1,missing:'normalize',minimum:65,ttl:0};
const configKey=s=>'cta-model-'+modelKey(s);
const modelPlans=s=>s.mode&&independent(s)?'cta-plans-'+modelKey(s):isContinuous(s)?'cta-continuous-plans':isRef(s)?'cta-reference-plans':'cta-weight-plans';
const sigmoid=(x,k)=>100/(1+Math.exp(-x*k));
// TA-Lib MACD(12,26,9): both price EMAs start at index 25.
function macdHistogram(c){
 if(c.length<34)return [];
 let fast=0,slow=0,dea=0;
 for(let i=0;i<26;i++){slow+=c[i];if(i>=14)fast+=c[i]}
 fast/=12;slow/=26;
 const hist=[];
 for(let i=25;i<c.length;i++){
  if(i>25){fast+=(c[i]-fast)*(2/13);slow+=(c[i]-slow)*(2/27)}
  const dif=fast-slow;
  if(i<=33){dea+=dif;if(i<33)continue;dea/=9}
  else dea+=(dif-dea)*.2;
  hist.push(dif-dea);
 }
 return hist;
}
function referenceFactors(bars,s){
 const c=bars.map(r=>r[3]),slope=s.slope??1;
 function rsi(j){
  if(c.length<j+15)return null;
  let up=0,down=0;
  for(let i=j;i<j+14;i++){const d=c[i]-c[i+1];up+=Math.max(0,d);down+=Math.max(0,-d)}
  return up+down?100*up/(up+down):50;
 }
 function distance(n){return c.length>=n?100*(c[0]*n/c.slice(0,n).reduce((a,b)=>a+b,0)-1):null}
 const r=rsi(0),prior=rsi(3),slow=distance(s.slow||40),fast=distance(s.fast||20);
 const turn=r==null||prior==null?null:r-prior;
 let macd=null,age=0,hist=null;
 if(c.length>=34){
  const hs=macdHistogram(c.slice().reverse());
  hist=hs.at(-1);const d=Math.sign(hist);
  for(let i=hs.length-1;i>=0&&Math.sign(hs[i])===d;i--)age++;
  const growing=Math.abs(hist)>Math.abs(hs.at(-2));
  macd=50+d*(age<=3?45:growing?(age>10?15:30):(age>10?0:8));
 }
 let flow=null;
 if(bars.length>=21){
  let sum=0,total=0;
  for(let i=0;i<20;i++){total+=bars[i][4];sum+=Math.sign(c[i]-c[i+1])*bars[i][4]}
  if(total>0)flow=100*sum/total;
 }
 const smooth=(v,k)=>v==null?null:sigmoid(v,k*slope);
 const location=slow==null?null:50+Math.sign(slow)*45*Math.abs(slow)/3*Math.exp(1-Math.abs(slow)/3);
 const scores=[smooth(r==null?null:r-50,.1),smooth(slow,.5),smooth(fast,.65),smooth(turn,.18),location,macd,smooth(flow,.06)];
 return {scores:scores.map(v=>Number.isFinite(v)?rounded(v):null),raw:[r,slow,fast,turn,slow,hist,flow],age};
}
function modelBars(bars,s){return isBreak(s)?breakFactors(bars,s).scores:isRef(s)?setupScores(bars,s):marketConditions(bars,s.tech)}
function refEvaluate(r,w,curves,s){
 const extra=r.extra??s.extra??[],weights=w.slice(0,9).concat(extra.map(x=>x.weight));
 const group=weights.map((v,i)=>i<2?0:i<5?1:i<9?2:extra[i-9].group);
 const all=weights.reduce((a,b)=>a+b,0),valid=weights.map((v,i)=>Number.isFinite(r.points[i])?v:0);
 const covered=valid.reduce((a,b)=>a+b,0),coverage=all?100*covered/all:0;
 const effective=s.missing==='neutral'?weights:valid;
 const denom=effective.reduce((a,b)=>a+b,0);
 const parts=effective.map((v,i)=>v&&denom?v*(valid[i]?transform(r.points[i],curves?.[i]||[0,50,100]):50)/denom:0);
 const ruleDelta=parts.map((v,i)=>v-50*effective[i]/(denom||1));
 const contributions=[0,0,0],totals=[0,0,0];
 parts.forEach((v,i)=>{contributions[group[i]]+=v;totals[group[i]]+=effective[i]});
 const dimensions=totals.map((v,i)=>v?rounded(contributions[i]*denom/v):'待评');
 const complete=!!denom&&valid.filter(Boolean).length>=2&&coverage>=(s.minimum??65)&&
  (s.missing!=='strict'||covered>=all-1e-8)&&valid.some((v,i)=>v&&group[i]===1);
 // Weighted sums can fall a few ulps below an exact half cent (30.285).
 const total=contributions.reduce((a,b)=>a+b,0);
 const score=complete?rounded(total+8*Number.EPSILON*Math.abs(total)):null;
 return {score,coverage,complete,dimensions,contributions,ruleDelta,pass:r.stops.every(v=>v==='通过'),bias:score==null?'待评':score===50?'中性':score>50?'偏多':'偏空'};
}
function saveModel(next){
 const versions=readLocal('cta-model-versions',[]);
 if(JSON.stringify(next)!==JSON.stringify(config)){
  versions.unshift({at:Date.now(),config:structuredClone(config)});
  writeLocal('cta-model-versions',versions.slice(0,20));
 }
 writeLocal(configKey(config),config);writeLocal(configKey(next),next);
 writeLocal('cta-scoring-config',next);updateModelLabel(next);
 audit('评分设置 · '+modelName(next)+' · 阈值 '+next.cutoff);
}
function activeSettings(next){
 saveModel(next);config=next;names=ruleLabels(next);hints=hintsFor(next);
 candidate=null;planName='备选方案';lab.recent=null;clearStudy();
 showSettings(next);advancedSettings();board();
}
function modelPanel(){
 axProfile();
 const versions=readLocal('cta-model-versions',[]);
 $('modelSettings').innerHTML='<h2>当前模型 · '+modelName(config)+'</h2><a href="#account">在个人中心切换模型 →</a><p id="modelText"></p><div id="modelOptions"></div><p id="modelStatus" role="status"></p>'+
 (versions.length?'<details><summary>配置历史 · 最近 '+versions.length+' 次</summary><div class="studyControls"><label>恢复之前的参数<select id="oldModel">'+versions.map((v,i)=>'<option value="'+i+'">'+modelName(v.config)+' · '+new Date(v.at).toLocaleString('zh-CN')+'</option>').join('')+'</select></label><button type="button" id="restoreModel">恢复此版本</button></div></details>':'')+
 '<small>'+(account.uid?'个人配置随账号保存':'游客设置只在本页有效，刷新后清除。登录后可保存。')+'</small>';
 $('modelText').textContent=isContinuous(config)?'实验模型 · 均线斜率、偏离、排列、量比和增仓按 50 + 50 × tanh(标准化值) 计分。企稳、突破和宏观沿用原表。尺度为实验初值，未做收益优化。':isRef(config)?'宏观模板 + 趋势 + 入场时机。采用同合约全部可用日线预热 MACD（至少 34 根），微观规则独立加权。最低需两条有效规则且包含中观。':'保留 Excel 2.0 的原始算法。企稳和突破取加权偏离较大的一项，缺失按中性暂估。';
 const apply=async next=>{
  if(independent(next))await loadRuleBars();
  activeSettings(structuredClone(next));$('modelStatus').textContent='已应用 · '+modelName(config);
 };
 if(comboCode(config)==='A1'){
   $('modelText').textContent='标准基准固定保留。修改权重、阈值或因子后自动使用个人副本，不改变标准基准。执行表的盘口开平需独立确认。';
   if(originalCopy(config)){
    const reset=document.createElement('button');reset.type='button';reset.textContent='切回标准基准';
    reset.onclick=()=>{writeLocal('cta-a1-copy',config);apply(factory('A1'))};$('modelOptions').append(reset);
   }else if(readLocal('cta-a1-copy',null)){
    const copy=document.createElement('button');copy.type='button';copy.textContent='载入个人副本';copy.onclick=()=>apply(readLocal('cta-a1-copy',factory('A1')));$('modelOptions').append(copy);
   }
 }
 if($('restoreModel'))$('restoreModel').onclick=()=>apply(versions[+$('oldModel').value].config);
 if(isBreak(config)){
  $('modelText').textContent='按趋势、方向强度、通道位置和突破幅度分别计分，通道不含当日。持仓使用同合约日线。';
  $('modelOptions').innerHTML='<form id="breakForm"><div class="form">'+field('breakDays','通道天数',config.channel,'number','required min="5" max="40" step="1"')+field('breakADX','ADX 强度基准',config.threshold,'number','required min="1" max="100"')+field('breakVol','放量倍数',config.volumeRatio,'number','required min="1.01" max="10"')+'</div><button>应用突破参数</button></form>';
  $('breakForm').onsubmit=e=>{e.preventDefault();apply({...config,channel:+$('breakDays').value,threshold:+$('breakADX').value,volumeRatio:+$('breakVol').value})};
  return;
 }
 if(!isRef(config))return;
 const fieldN=(key,label,min,max,step=1)=>field(key,label,config[key]??refDefaults[key],'number','required min="'+min+'" max="'+max+'"').replace('step="any"','step="'+step+'"');
 $('modelOptions').innerHTML='<form id="refOptions"><div class="form">'+fieldN('fast','中期均线（日）',2,39)+fieldN('slow','长期均线（日）',3,40)+fieldN('slope','S 曲线敏感度',.1,5,.1)+fieldN('minimum','最低有效权重（%）',0,100)+fieldN('ttl','宏观有效自然日（0 不限）',0,3650)+choose('missing','缺失值处理',[['normalize','按有效权重重算'],['neutral','缺失按中性'],['strict','缺失则暂停评分']])+'</div><p>未人工填写的默认中性不计有效权重。阈值、规则权重和映射曲线可在下方独立调整。</p><button>应用模型参数</button></form>';
 if(config.mode==='classic'){
  $('modelText').textContent='RSI、均线偏离、三日动量、回踩和量能按阈值分档，MACD 按柱体方向、强弱与持续天数分档。';
  $('slope').closest('label').hidden=true;
 }
 $('missing').value=config.missing;
 $('refOptions').onsubmit=e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.target));for(const k in data)if(k!=='missing')data[k]=Number(data[k]);
  if(data.fast>=data.slow){$('modelStatus').textContent='中期周期须短于长期周期';return}
  apply({...config,...data});
 };
}
function referenceMacro(q,s,macro){
 if(!independent(s)||macro.source.startsWith('自动宏观')||macro.source.startsWith('混合宏观'))return macro;
 if(macro.fallback&&macro.usesManual&&macro.missing)return {...macro,values:macro.values.map((v,i)=>macro.missing[i]?null:v)};
 if(macro.fallback&&!macro.usesManual)return {...macro,values:[null,null],source:macro.source.replace('采用中性','缺失')};
 const date=Object.keys(macroBook[q.product]||{}).filter(d=>d<=q.day).sort().at(-1);
 if(date&&s.ttl>0&&(Date.parse(q.day)-Date.parse(date))/86400000>=s.ttl)return {values:[null,null],missing:[true,true],source:'已过期'};
 if(macro.source.includes('默认中性')){
  const missing=macro.missing??[true,true];
  return {...macro,missing,values:macro.values.map((v,i)=>missing[i]?null:v),source:missing.every(Boolean)?'未录入':'部分默认中性'};
 }
 return macro;
}
function evidence(q,r){
 const v=evaluate(r),raw=isBreak(config)?breakFactors(q.bars,config):isRef(config)?referenceFactors(q.bars,config):null;

 const rows=names.concat((config.extra||[]).map(x=>x.name)).map((n,i)=>[safe(n),i<2?escapeHtml(macroInput(q,q.day).source):raw&&i<9?number(raw.raw[i-2]):'—',r.points[i]??'缺失',number(ruleScore((v.adjusted||r.points)[i],i)),number((v.weights||axWeights(config))[i]),signedNumber(v.ruleDelta[i])]);
 let state='暂无连续信号';
 const history=dataset?.[q.product];
 if(q.dominant&&history?.length){
  const series=history.slice(-60).map(x=>historyPoint(q.product,x));
  const last=series.at(-1),prev=series.at(-2);
  if(last.complete&&prev?.complete){
   let age=0;
   for(const a of series.reverse()){if(!a.complete||a.signal!==last.signal||a.code!==last.code)break;age++}
   state=(prev.code!==last.code?'换月':last.signal!==prev.signal?(last.signal==='Neutral'?'失效':prev.signal==='Neutral'?'新触发':'反转'):Math.abs(last.score-50)>Math.abs(prev.score-50)?'增强':Math.abs(last.score-50)<Math.abs(prev.score-50)?'减弱':'持续')+' · '+last.signal+' '+age+(age===60?'+':'')+' 个交易日';
  }
 }
 const bars=q.bars,[o,h,l,c,vv,oi]=bars[0],prior=bars[1],ma=(n,j=0)=>bars.length>=n+j?number(bars.slice(j,j+n).reduce((a,b)=>a+b[3],0)/n):'—';
 const [a,b,u,d]=config.tech?.ma||[5,10,20,40],m=referenceMacro(q,config,macroInput(q,q.day));
 if(isBreak(config)&&rows[9]&&config.extra?.[0]?.kind==='breakOI'&&prior?.[5]>0&&Number.isFinite(oi))rows[9][1]=number(100*(oi/prior[5]-1))+'%';
 if(!raw){
  const z=levels(bars,config.tech?.platform||5),days=config.tech?.days||3,base=bars.slice(days,days+5);
  const info=[u+'日 '+ma(u,1)+' → '+ma(u)+' / '+d+'日 '+ma(d,1)+' → '+ma(d),'收盘 '+c+' / 均线 '+ma(u)+'、'+ma(d),[a,b,u,d].map(n=>ma(n)).join(' / '),base.length===5?'区间 '+Math.min(...base.map(x=>x[2]))+'–'+Math.max(...base.map(x=>x[1]))+' · 实体 '+(h>l?number(Math.abs(c-o)*100/(h-l))+'%':'无振幅'):'不足',z?'平台 '+z.bottom+'–'+z.top+' · 量比 '+number(vv/z.volume):'不足',prior?'收盘 '+prior[3]+' → '+c+' · 成交量 '+prior[4]+' → '+vv:'不足',prior?'持仓 '+prior[5]+' → '+oi:'不足'];
  if(isContinuous(config)&&prior){
   const avg=levels(bars,5)?.volume;
   info[5]='量比 '+number(avg>0?vv/avg:null)+' · 日涨跌 '+number((c/prior[3]-1)*100)+'%';
   info[6]='持仓变化 '+number(prior[5]>0?(oi/prior[5]-1)*100:null)+'%';
  }
  info.forEach((x,i)=>rows[i+2][1]=safe(x));
  const computed=marketConditions(bars,config.tech);
  for(const i of [5,6])if(r.points[i]===50)rows[i][2]=computed[i-2]===50?'50（未触发）':'50（已调整）';
  const explain=(i,reason)=>{
   const value=r.points[i+2];
   const text=value==null?'数据不足':value!==computed[i]?'已保存或手动调整':reason;
   if(text)rows[i+2][1]+='<small class="ruleWhy">'+safe(text)+'</small>';
  };
  if(!isContinuous(config)){
   explain(0,'均线'+(computed[0]===50?'未同向变化':computed[0]===0?'同步下降':'同步上升'));
   explain(1,computed[1]===50?'未同时站上或跌破两条均线':computed[1]===0?'低于两条均线':'高于两条均线');
   explain(2,computed[2]===50?'未形成单向排列':computed[2]===0?'空头排列':'多头排列');
   if(prior){
    explain(5,vv<prior[4]?'成交量低于前日，方向未确认':c===prior[3]?'收盘持平':c>prior[3]?'量能确认上涨':'量能确认下跌');
    explain(6,oi<=prior[5]?'持仓未增加':c===prior[3]?'收盘持平':c>prior[3]?'增仓上涨':'增仓下跌');
   }
  }
  explain(3,computed[3]===50?'未满足企稳或承压条件':(computed[3]===0?'压力位承压':'支撑位企稳')+' · 上影 '+number(h-Math.max(o,c))+' / 下影 '+number(Math.min(o,c)-l));
  if(z){
   const why=[],limit=config.tech?.volume||1.2;
   if(z.bottom<=0||z.top/z.bottom-1>(config.tech?.width||5)/100)why.push('平台过宽');
   if(vv<=z.volume*limit)why.push('量比未超过 '+limit);
   if(c<=z.top&&c>=z.bottom)why.push('收盘未突破');
   else if((c>z.top?1:-1)*(c-o)<=0)why.push('实体方向不符');
   explain(4,why.join('，')||(computed[4]===0?'放量下破':'放量上破'));
  }
  if([5,6].includes(v.chosen)){
   rows[11-v.chosen][4]='未采用';
   rows[v.chosen][0]+=' · 计入';
  }

 }
 for(let i=0;i<2;i++)if(m.missing?.[i]){
  rows[i][2]='缺失';rows[i][3]=isRef(config)?'—':'50（占位）';
 }

 const note=m.source==='默认中性'||m.source.includes('采用中性')?' · 宏观未录入或覆盖不足，50 为占位分':m.source==='部分默认中性'?' · 部分宏观项按中性占位':'';
 $('scoreEvidence').innerHTML='<h3>'+modelName(config)+' · '+(v.score??'待评')+'</h3><p>'+state+'　规则计分覆盖 '+number(v.coverage)+'%'+note+'</p>'+(v.issues?.length?'<p>'+safe(v.issues.join('，'))+'</p>':'')+axWeightInfo(v)+'<details open><summary>逐项贡献与计算依据</summary>'+table(['规则','指标值','原始分','映射分','权重','相对 50 分贡献'],rows)+'<small>中性基准 50 分加各项贡献得到综合分。'+(raw?'':'A、B 共用一个权重，取加权后偏离中性较大的一项。')+'人工调整以保存值为准。均线偏离及量能使用百分数。</small></details>';
}

const accountDefaults={capital:1000000,usedMargin:0,dayPct:3,tradePct:10,openRisk:0,fee:0,slip:0,ratio:1.5,weekPct:6,monthPct:12,sectorPct:0,corrPct:0,corrThreshold:.8,liquidPct:0,lossCount:0,coolDays:3};
function riskBudget(day,settings=readLocal('cta-budget',null)){
 if(!settings)return null;
 const {dayPct,tradePct,fee,slip,ratio,asOf}=settings;
 const wallet=typeof simWallet!=='undefined'&&simWallet&&Date.now()-simWallet.at<45000?simWallet:null;
 const capital=wallet?Math.min(settings.capital,wallet.Balance):settings.capital;
 const openRisk=Math.max(settings.openRisk,wallet?.heldRisk||0,wallet?-wallet.positions.reduce((v,x)=>v+x.PositionProfit,0):0);
 const settledDay=day;
 if(wallet?.day)day=wallet.day.replace(/(....)(..)(..)/,'$1-$2-$3');
 const ledger=readLocal('desk-fills',[]).filter(x=>x.date<=day&&(!wallet||!x.accountRef||x.accountRef===wallet.accountRef));
 const records=ledger.filter(x=>x.date===day);
 const losses=records.reduce((sum,x)=>sum+Math.max(0,-x.net),0);
 const daily=capital*dayPct/100,remaining=Math.max(0,daily-losses-openRisk);
 const consumed=rows=>rows.reduce((n,x)=>n+Math.max(0,-x.net),0);
 const monday=Math.floor((Date.parse(day)/86400000+3)/7);
 const weekLoss=consumed(ledger.filter(x=>Math.floor((Date.parse(x.date)/86400000+3)/7)===monday));
 const monthLoss=consumed(ledger.filter(x=>x.date.slice(0,7)===day.slice(0,7)));
 const room=(pct,used)=>pct?Math.max(0,capital*pct/100-used-openRisk):Infinity;
 const weekly=room(settings.weekPct,weekLoss),monthly=room(settings.monthPct,monthLoss);
 let streak=0;for(const x of ledger.slice().reverse()){if(x.net>=0)break;streak++}
 let paused=false;
 if(settings.lossCount>0&&streak>=settings.lossCount&&settings.coolDays>0){
  const since=ledger.at(-1).date;
  paused=true;
  if(since<day){
   const sessions=typeof marketHome==='function'&&marketHome.sessions||
    (typeof dataset!=='undefined'&&dataset?new Set(Object.values(dataset).flatMap(rows=>rows.map(r=>r[0]))):[]);
   // The loss session is excluded. Resume only after N full subsequent sessions.
   paused=[...sessions].filter(d=>d>since&&d<day).length<settings.coolDays;
  }
 }
 return {tradePct,usedMargin:Math.max(settings.usedMargin||0,wallet?Math.max(wallet.CurrMargin+wallet.FrozenMargin,capital-wallet.Available):0),estimated:!!settings.estimated,day,daily,losses,remaining,openRisk,fee,slip,ratio,capital,records:records.length,weekLoss,monthLoss,weekly,monthly,paused,
  stale:asOf!==settledDay,available:asOf===settledDay&&!paused?Math.min(remaining,weekly,monthly,capital*tradePct/100):0};
}
function budgetGroups(form,source){
 const host=form.querySelector('#budgetSectors');
 const examples={'AG,AU':'贵金属','IC,IF,IH,IM':'股指期货','T,TF,TL,TS':'国债期货','AL,CU,NI,PB,SN,ZN':'有色金属'};
 const groups=(source.sectors||[['AU','AG'],['IF','IH','IC','IM'],['TS','TF','T','TL'],['CU','AL','ZN','PB','NI','SN']]).map((g,i)=>({
  name:source.sectorNames?.[i]||examples[[...g].sort().join(',')]||'自定义板块',codes:[...g]
 }));
 const label=k=>(defaults[k]||universe.find(x=>x.product===k)?.name?.replace(/\d+$/,'')||k)+' · '+k;
 const products=Object.keys(lab.data).sort();
 function update(){draw();form.dispatchEvent(new Event('input',{bubbles:true}))}
 function draw(){
  const used=new Set(groups.flatMap(g=>g.codes)),free=products.filter(k=>!used.has(k));
  host.innerHTML='<div class="sectorHead"><h3>板块分组</h3><button type="button" class="secondary">＋ 新建板块</button></div><p class="sectorHint">同组品种合并计算板块敞口。每个品种只能加入一个板块。</p><div class="sectorRows"></div>';
  host.querySelector('button').onclick=()=>{groups.push({name:'',codes:[]});update();host.querySelector('.sectorRow:last-child input').focus()};
  for(const [i,g] of groups.entries()){
   const row=document.createElement('div');row.className='sectorRow';
   row.innerHTML='<div class="sectorHead"><input aria-label="板块名称" maxlength="24" placeholder="输入板块名称"><button type="button" class="secondary">删除组</button></div><div class="sectorTags"></div><select class="addSectorProduct" aria-label="添加品种"></select>';
   const title=row.querySelector('input'),pick=row.querySelector('select');
   title.value=g.name;title.oninput=()=>g.name=title.value;
   row.querySelector('button').onclick=()=>{if(!g.codes.length||confirm('删除该板块？组内品种将改为单独计算。')){groups.splice(i,1);update()}};
   for(const [j,k] of g.codes.entries()){
    const chip=document.createElement('button');chip.type='button';chip.textContent=label(k)+' ×';chip.setAttribute('aria-label','移除 '+label(k));
    chip.onclick=()=>{g.codes.splice(j,1);update()};row.querySelector('.sectorTags').append(chip)
   }
   pick.add(new Option(free.length?'＋ 搜索或选择品种':'所有品种已分组',''));pick.disabled=!free.length;
   for(const k of free)pick.add(new Option(label(k),k));
   pick.onchange=()=>{if(pick.value&&!used.has(pick.value)){g.codes.push(pick.value);update()}};
   host.querySelector('.sectorRows').append(row)
  }
  const rest=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('p');
  summary.textContent='未分组 · '+free.length+' 个品种按单品种计算';list.textContent=free.map(label).join('、');rest.append(summary,list);host.append(rest)
 }
 draw();return groups
}
function budgetView(body){
 const day=universe[0]?.day||'',settings=readLocal('cta-budget',null),stored=JSON.parse(profileStore.getItem('cta-budget')||'null');
 const defaults=accountDefaults;
 const item=(k,title,min,max,step='any')=>field('budget_'+k,title,settings?.[k]??stored?.[k]??defaults[k],'number','required min="'+min+'" max="'+max+'"').replace('step="any"','step="'+step+'"');
 body.innerHTML='<h2>全局账户与风险预算</h2><p>行情交易日 '+safe(day)+' · '+(settings?.estimated?'默认测算 · 未连接真实账户':settings?'上次确认 '+safe(settings.asOf):'已停用，保存后重新启用')+'</p><form id="budgetForm"><h3>账户与持仓</h3><div class="form">'+
 item('capital','总资金（元）',1,1e12)+item('usedMargin','已占保证金（元）',0,1e12)+item('openRisk','持仓止损风险（元）',0,1e12)+item('ratio','最低净盈亏比',0,100)+'</div><h3>风险上限</h3><div class="form">'+
 item('tradePct','单笔上限（%）',.01,100)+item('dayPct','当日上限（%）',.01,100)+item('weekPct','本周上限（%）',0,100)+item('monthPct','本月上限（%）',0,100)+'</div><h3>敞口与流动性上限</h3><div class="form">'+
 item('sectorPct','板块敞口（%）',0,10000)+item('corrPct','高相关敞口（%）',0,10000)+item('corrThreshold','相关阈值 |r|',.01,1)+item('liquidPct','成交量占比（%）',0,100)+'</div><h3>交易成本与冷静期</h3><div class="form">'+
 item('fee','双边手续费（元/手）',0,1e6)+item('slip','往返滑点（跳/手）',0,1000,1)+item('lossCount','连亏触发（笔）',0,100,1)+item('coolDays','冷静期（交易日）',1,365,1)+'</div><p>周月、敞口、流动性和连亏限制填 0 关闭。连亏触发当日暂停开仓，此后经过完整的冷静期交易日再恢复。按组合风险页录入的持仓及收盘名义金额计算，相关性取近 60 日。已占保证金和持仓剩余止损风险需手动录入，敞口按名义金额计算。</p><div id="budgetSectors"></div><div id="budgetPreview"></div><div class="actions"><button>保存全局预算</button><button type="button" id="budgetOff">停用预算限制</button></div></form><p role="status" id="budgetStatus"></p><small>按导入成交的交易日累计亏损，盈利不扩充限额。未导入的成交无法计入，请先核对交易日和持仓风险。资金和比例跨日保留，换日后请重新确认持仓风险。此处仅约束计划测算，不能限制外部交易终端。</small>';
 const form=$('budgetForm'),groups=budgetGroups(form,settings||stored||{});axGuardUI(body);
 function preview(){
  const data={asOf:day};
  for(const k in defaults)data[k]=$('budget_'+k).valueAsNumber;
  if(!form.checkValidity()){$('budgetPreview').textContent='请检查参数';return}
  if(groups.some(g=>!g.codes.length)){$('budgetPreview').textContent='请为新板块添加品种，或删除空组后保存。';return}
  data.sectors=groups.map(g=>g.codes.slice());
  data.sectorNames=groups.map(g=>g.name.trim()||'自定义板块');
  const ids=data.sectors.flat();
  if(ids.some(id=>!lab.data[id])||new Set(ids).size!==ids.length){$('budgetPreview').textContent='板块代码重复或不存在';return}
  const b=riskBudget(day,data);
  $('budgetPreview').innerHTML='<p>已占保证金 ¥'+money(b.usedMargin)+' · 剩余资金 ¥'+money(Math.max(0,b.capital-b.usedMargin))+' · 执行计划按账户和计划已占比例中的较高值扣减。</p><p>成交 '+b.records+' 笔 · 累计亏损 ¥'+money(b.losses)+' · 已占风险 ¥'+money(b.openRisk)+'</p><progress style="width:100%" max="'+b.daily+'" value="'+(b.daily-b.remaining)+'"></progress><p>可用 ¥'+money(b.remaining)+' / ¥'+money(b.daily)+' · 单笔上限 ¥'+money(b.capital*b.tradePct/100)+' · 各项限制后可用 ¥'+money(b.available)+' 元</p><p>本周亏损 ¥'+money(b.weekLoss)+' · 本月亏损 ¥'+money(b.monthLoss)+(b.paused?' · 连亏冷静期':'')+'</p>';
  return data;
 }
 form.oninput=()=>{preview();$('budgetStatus').textContent='当前为预览，确认后生效'};
 form.onsubmit=e=>{e.preventDefault();const data=preview();if(!data||!day)return;writeLocal('cta-budget',data);syncStudyBudget();cost=null;board();budgetView(body);$('budgetStatus').textContent='预算已应用到品种止损和执行检查'};
 $('budgetOff').onclick=()=>{writeLocal('cta-budget',{...(settings||stored),disabled:true});board();budgetView(body)};
 preview();
}
function budgetLimit(q,stopRisk,b=riskBudget(q.day),entry=q.close){
 if(!b)return null;
 const cost=b.fee+b.slip*Number(q.tick)*Number(q.multiplier),risk=stopRisk+cost;
 const limits=q.product?axLimits(q,b,entry):{lots:Infinity};
 return {...b,cost,risk,note:limits.note,lots:risk>0&&Number.isFinite(risk)?Math.min(limits.lots,Math.floor(b.available/risk)):0};
}
function factorReview(){
 const holder=$('factorReview');if(!holder||holder.dataset.ready)return;
 holder.dataset.ready='1';
 const labels=names.concat((config.extra||[]).map(x=>x.name));
 const samples=scopeIds().flatMap(p=>dataset[p].slice(-period).map(row=>((v)=>(v.adjusted||v.points).map((raw,k)=>v.macroMissing?.[k]?null:ruleScore(raw,k)))(historyPoint(p,row))));
 const values=[],n=labels.length;
 for(let i=0;i<n;i++)for(let j=0;j<i;j++){
  let count=0,x=0,y=0,xx=0,yy=0,xy=0;
  for(const a of samples){
   const m=a[i],v=a[j];if(!Number.isFinite(m)||!Number.isFinite(v))continue;
   count++;x+=m;y+=v;xx+=m*m;yy+=v*v;xy+=m*v;
  }
  const den=Math.sqrt((count*xx-x*x)*(count*yy-y*y));
  if(count<10||!(den>1e-7))continue;
  const r=Math.max(-1,Math.min(1,(count*xy-x*y)/den));
  values.push({i,j,r,count});
 }
 values.sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
 const pairs=values.slice(0,30).map(({i,j,r,count})=>{
  const color=corrColor(r);
  return [safe(labels[j]),safe(labels[i]),'<span style="padding:4px 8px;background:rgb('+color.join(',')+');color:'+heatInk(color)+'">'+r.toFixed(2)+'</span>',count,Math.abs(r)>=.8?'检查重复':'—'];
 });
 holder.innerHTML='<p>当前范围按规则映射分计算 Pearson 相关系数，按绝对值展示前 30 对。少于 10 个共同样本或没有波动的规则已排除。|r| ≥ 0.8 仅提示复核。</p>'+(pairs.length?table(['规则 A','规则 B','相关性','样本','提示'],pairs):'<p>没有足够的共同样本。</p>');
 axMatrix(holder,values,labels);
}

function updateModelLabel(s){
 const label=document.getElementById('activeScoreModel');
 if(label)label.textContent='评分模型 · '+modelName(s)+(DaySession.day?' · 日盘增量':' · 夜盘优先');
}
function personalModels(host){
 const panel=document.createElement('div');panel.id='personalModels';
 host.querySelector('.actions').after(panel);
 const current=comboCode(config);
 let family=current==='legacy'?'C':current[0],mode=current==='legacy'?'':current[1];
 panel.innerHTML='<div class="modelHead"><h3>评分偏好</h3><a href="#settings">调整当前模型参数 →</a></div><div class="personalChoices">'+['客户执行表 · 企稳与突破择一计分','趋势、通道突破、量能和持仓','RSI、均线偏离、MACD 与量能'].map((desc,i)=>'<button type="button" data-family="'+'ABC'[i]+'"><strong>'+familyName['ABC'[i]]+'</strong><span>' +['Excel 2.0','Breakout','Trend & Setup'][i]+'</span><small>'+desc+'</small></button>').join('')+'</div><h3 style="margin:16px 0 8px">打分模式</h3><div class="personalChoices sixModes"><button type="button" data-mode="1">经典打分</button><button type="button" data-mode="2">连续打分</button></div><p id="sixPreview"></p><div class="modelHead"><b id="sixActive"></b><button id="applySix" type="button">保存并应用</button></div><p role="status"></p>';
 const btn=panel.querySelector('#applySix'),msg=panel.querySelector('[role=status]');
 function refresh(){
  panel.querySelectorAll('[data-family]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.family===family));
  panel.querySelectorAll('[data-mode]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.mode===mode));
  panel.querySelector('#sixActive').textContent='当前 · '+modelName(config);
  btn.disabled=!mode||family+mode===comboCode(config);
  const next=mode?comboSettings(family+mode):config;
  const totals=groupTotals(next.weights,next);for(const x of next.extra||[])totals[x.group]+=x.weight;
  const sum=totals.reduce((a,b)=>a+b,0);
  panel.querySelector('#sixPreview').textContent=(mode?modelName(next):'旧版保持生效，选择模式后再切换')+'　'+totals.map((w,i)=>['宏观','中观','微观'][i]+rounded(w*100/sum)+'%').join(' · ');
 }
 for(const b of panel.querySelectorAll('[data-family],[data-mode]'))b.onclick=()=>{if(b.dataset.family)family=b.dataset.family;else mode=b.dataset.mode;msg.textContent='';refresh()};
 btn.onclick=async()=>{
  if(!account.uid||!universe.length){msg.textContent='请等待行情载入完成';return}
  const next=comboSettings(family+mode);
  panel.querySelectorAll('button').forEach(x=>x.disabled=true);msg.textContent='正在更新评分…';
  try{
   if(independent(next))await loadRuleBars();
   if(!panel.isConnected)return;
   activeSettings(next);await flushAccount();msg.textContent='已保存，首页评分已更新';
  }catch(e){msg.textContent=comboCode(config)===comboCode(next)?'已在本页切换，请检查同步状态。':'切换失败，请检查历史数据。'}
  finally{panel.querySelectorAll('button').forEach(x=>x.disabled=false);refresh()}
 };
 refresh();
}
function mountSix(host,scan=false){
 const panel=document.createElement('div');panel.className='sixPanel';
 panel.innerHTML='<div class="modelHead"><b>'+(scan?'多模型共振与分歧':'六组合对照')+'</b> <button type="button" class="sixRun">'+(scan?'扫描六组合':'六组同区间回测')+'</button></div><small>A 原表 · B 趋势突破 · C 趋势择时　1 经典 · 2 连续</small><p role="status"></p><div class="sixOut"></div>';
 host.prepend(panel);
 const btn=panel.querySelector('button'),out=panel.querySelector('.sixOut'),msg=panel.querySelector('p');
 btn.onclick=async()=>{
  const scope=scan?host.querySelector('[name=scope]')?.value:null;
  const ids=scan?universe.filter(q=>q.dominant&&(scope==='all'||(scope==='watch'?favorites.includes(q.product):MacroEngine.sector(q.product)===scope))).map(q=>q.product):scopeIds();
  if(!ids.length){msg.textContent='所选范围没有品种';return}
  if(!scan&&!$('axCost').reportValidity())return;
  const configs=sixCodes.map(comboSettings),params={exit:"atr",...structuredClone(lab.params)},days=period;
  if(!scan)params.fee=+$('axCost').value;
  const runKey=Symbol();panel.runKey=runKey;
  const guard=scan?host.querySelector('[name=scope]'):$('axCost');
  if(guard)guard.oninput=()=>{panel.runKey=null;out.replaceChildren();msg.textContent='条件已改变，请重新运行。'};
  btn.disabled=true;out.replaceChildren();
  const rows=[],plots={},heat=[],env=[],archives=[],failed=[];
  const tile=x=>Number.isFinite(x)?'<span class="sixCell" style="background:rgba('+(x>0?'255,0,0':x<0?'0,158,85':'150,160,175')+','+Math.min(.55,.08+Math.abs(x)/100)+')">'+axPct(x)+'</span>':'—';
  try{
   for(const [idx,p] of ids.entries()){
    if(!panel.isConnected||runKey!==panel.runKey)return;
    msg.textContent=(idx+1)+' / '+ids.length+' · '+p;
    await new Promise(r=>setTimeout(r,0));
    try{
     if(account.market)await ensureProducts([p],configs.some(x=>x.analytics?.consensus));
     const seriesRows=dataset[p].slice(scan?-1:-days);
     if(scan&&seriesRows.at(-1)?.[0]!==universe.find(q=>q.product===p&&q.dominant)?.day)throw Error('主力交易日未对齐');
     if(!seriesRows.length||!scan&&seriesRows.length<10)throw Error('样本不足');
     if(!panel.isConnected)return;
     const data=configs.map(s=>axSeries(p,s,seriesRows)),latest=data.map(x=>x.at(-1));
     if(scan){
      const votes=[0,2,4].map(i=>latest[i].complete&&latest[i+1].complete&&latest[i].signal===latest[i+1].signal?latest[i].signal:'—');
      const buy=votes.filter(x=>x==='Buy').length,sell=votes.filter(x=>x==='Sell').length;
      const sides=new Set(latest.filter(x=>x.complete).map(x=>x.signal));
      const divided=sides.has('Buy')&&sides.has('Sell');
      rows.push([linkReplay(p),latest[0].day,...latest.map((x,j)=>x.complete?number(x.score)+' '+tag(x.signal):'<details><summary>待评</summary>'+safe(x.points.map((v,i)=>v==null?axLabels(configs[j])[i]:'').filter(Boolean).join('、')||x.issues?.join('、')||'覆盖不足')+'</details>'),(divided?'多空分歧 · ':'')+buy+' 多 / '+sell+' 空']);
      continue;
     }
     const metric=series=>{
      const m=axMetrics(series,params),v=m.equity.at(-1)/params.capital;
      m.truncated=m.equity.length!==series.length;
      m.rate=100*(v-1);m.sixAnnual=!m.truncated&&v>0&&series.length>1?100*(v**(252/(series.length-1))-1):null;
      return m;
     };
     const results=data.map(metric);
     const cut=Math.floor(seriesRows.length*.7);
     const train=data.map(s=>metric(s.slice(0,cut))),test=data.map(s=>metric(s.slice(cut)));
     const valid=m=>!m.truncated&&!m.unfilled.length&&m.trades.length>=3&&m.equity.every(x=>x>0);
     const best=train.map((m,i)=>i).filter(i=>valid(train[i])).sort((i,j)=>train[j].rate-train[j].dd-train[i].rate+train[i].dd)[0];
     const delta=i=>valid(results[i])&&valid(results[i-1])?number(results[i].rate-results[i-1].rate)+' 点':'—';
     heat.push([linkReplay(p),...results.map(m=>tile(valid(m)?m.rate:null)),...[1,3,5].map(delta),best==null?'—':sixCodes[best],best==null?'—':tile(valid(test[best])?test[best].rate:null)]);
     plots[p]=data.map((series,j)=>curveRun(sixCodes[j],series,results[j]));
     const regimes=seriesRows.map(([day,code])=>axEnvironment(studyBars(code,day))?.trend);
     for(const [j,r] of results.entries()){
      const series=data[j],last=series.at(-1),key=sixCodes[j],s=configs[j];
      const gains=r.trades.filter(x=>x.net>0),losses=r.trades.filter(x=>x.net<0);
      const avg=a=>a.reduce((t,x)=>t+x.net,0)/a.length;
      rows.push([linkReplay(p),key,number(last.score),tag(last.signal),...axCells(r),gains.length&&losses.length?number(-avg(gains)/avg(losses)):'—',axPct(train[j].rate),axPct(test[j].rate)]);
      env.push([p,key,...['强趋势','弱趋势','震荡'].map(k=>{
       let sum=0,n=0;for(let i=1;i<r.equity.length;i++)if(regimes[i-1]===k){sum+=r.equity[i]-r.equity[i-1];n++}
       return n?number(sum)+' / '+n:'—';
      })]);
      if(!r.truncated&&!r.unfilled.length&&r.trades.length)archives.push({product:p,range:[series[0].day,last.day],market:account.generation||'local',params,config:s,version:scoreVersion(s),samples:series.map(axSnapshot),net:r.net,dd:r.dd,win:r.win,count:r.trades.length});
     }
    }catch(e){failed.push(p+' '+e.message)}
   }
   if(!panel.isConnected||runKey!==panel.runKey)return;
   msg.textContent=(scan?'每个模型两种模式同向才投一票，最多三票。':'同一资金、成本与退出规则 · 前 70% 按收益率减回撤选型，后 30% 独立验证。热力图和选型要求至少 3 笔平仓、权益为正且完整成交。')+(failed.length?' 未完成：'+failed.join('，'):'');
   if(scan){
    out.innerHTML='<select aria-label="共振筛选"><option>全部结果</option><option>多模型共振</option><option>多空分歧</option></select><div></div>';
    const filter=out.querySelector('select');filter.onchange=()=>out.lastChild.innerHTML=table(['品种','日期',...sixCodes,'模型投票'],rows.filter(r=>!filter.selectedIndex||(filter.selectedIndex===1?/[23] 多|[23] 空/.test(r.at(-1)):r.at(-1).includes('分歧'))));filter.onchange();return;
   }
   out.innerHTML='<h3>品种收益与连续打分增量</h3>'+table(['品种',...sixCodes,'A 增量','B 增量','C 增量','训练优选','样本外'],heat)+table(['品种','方案','最新分','信号',...axHeaders,'盈亏比','训练收益','样本外收益'],rows)+'<details><summary>按前一交易日环境归因 · 权益变动（元）/ 天数</summary>'+table(['品种','组合','强趋势','弱趋势','震荡'],env)+'</details>';
   if(archives.length){
    const tools=document.createElement('div');tools.className='strategyTools';
    const select=document.createElement('select');select.setAttribute('aria-label','选择收藏组合');
    archives.forEach((f,i)=>select.add(new Option(f.product+' · '+modelName(f.config),i)));
    const save=document.createElement('span');tools.append(select,save);out.prepend(tools);
    select.onchange=()=>{save.replaceChildren();const slot=document.createElement('span');save.append(slot);strategySaveButton(slot,archives[select.selectedIndex]);const b=save.querySelector('button');b.removeAttribute('id');b.addEventListener('click',()=>{const input=document.getElementById('strategyName');if(input)input.value=comboCode(archives[select.selectedIndex].config)+' · '+input.value})};select.onchange();
   }
   returnChart(out,plots,focusProduct,'六组合收益与回撤');
  }finally{btn.disabled=false}
 };
}
