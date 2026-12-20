// Historical market inputs are immutable. Manual overlays and captured assessments belong to this browser.
const researchViews={macro:'宏观数据',strategies:'收藏中心',data:'数据管理',risk:'风险管理',lab:'交易研究',efficacy:'规则统计',compare:'权重方案对照',replay:'交易回放'};
let dataset,loading,playTimer,activeView='',focusProduct='AU',studyScope='one',ruleIndex=5,period=252;
const researchRoot=$('research'),number=v=>Number.isFinite(v)?v.toFixed(2):'—',signedNumber=v=>(v>0?'+':'')+number(v);
const escapeHtml=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const table=(headers,rows)=>'<div class="researchTable"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map((x,i)=>'<td'+(headers[i]==='品种'?' class="instrument"':'')+'>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const inputs=()=>JSON.parse(JSON.stringify({...config,dayEntry:DaySession.day,weights:config.weights,curves:config.curves||identityCurves,cutoff:config.cutoff}));
const engineVersion='excel-cta-v2';
function captureLatest(){
 if(!universe.length)return;
 const settings=inputs(),timestamp=new Date().toISOString(),day=universe[0].day;
 const records={};
 for(const q of universe.filter(q=>q.dominant)){
  const raw=assessment(q),macro=macroInput(q,q.day);
  const evaluated=config.analytics||DaySession.day?evaluate(raw):undefined;
  if(evaluated)delete evaluated.stats;
  records[q.product]={code:q.code,points:raw.points,macroMissing:raw.macroMissing,source:macro.source,stops:raw.stops,evaluated};
 }
 const payload={engineVersion:scoreVersion(settings),settings,records};
 const k='cta-snapshots/'+day,versions=JSON.parse(profileStore.getItem(k)||'[]');
 if(versions.length&&JSON.stringify(versions.at(-1).payload)===JSON.stringify(payload))return;
 try{profileStore.setItem(k,JSON.stringify([...versions,{timestamp,payload}]))}
 catch{ $('status').hidden=false;$('status').textContent='浏览器空间不足，本次评分快照未保存。'}
}
function historyPoint(product,row,settings=config,useSnapshot=false,index=-1,rawOnly=false){
 const [day,code,tech,original]=row;
 const returns=typeof DaySession!=='undefined'&&DaySession.day?DaySession.forward(code,day,original):original;
 if(row[4]==='invalid')return {day,code,points:Array(9+(settings.extra?.length||0)).fill(null),returns,source:'异常行情已隔离',complete:false,score:null,signal:'待评',dimensions:['缺失','缺失','缺失'],ruleDelta:Array(9+(settings.extra?.length||0)).fill(0),settings,coverage:0};
 const q={product,day,code},record=saved[recordKey(q,settings)];
 const macro=referenceMacro(q,settings,macroInput(q,day,settings));
 let points=[...macro.values,...tech],source=macro.source,origin='历史重算',version=scoreVersion(settings);
 let stops=['',''],frozen,macroMissing=macro.missing;
 if(useSnapshot){
  const snapshots=JSON.parse(profileStore.getItem('cta-snapshots/'+day)||'[]');
  const snap=index<0?snapshots.at(-1):snapshots[index],entry=snap?.payload.records[product];
  if(entry&&entry.code===code){points=entry.points;macroMissing=entry.macroMissing??(entry.source?.includes('采用中性')||entry.source==='默认中性'?[true,true]:undefined);frozen=entry.evaluated;source=entry.source;settings=snap.payload.settings;stops=entry.stops;origin='保存快照 '+new Date(snap.timestamp).toLocaleString('zh-CN');version=snap.payload.engineVersion}
 }else if(record)points=[...macro.values,...record.points.slice(2)];
 if(origin==='历史重算'&&(independent(settings)||settings.tech||settings.extra?.length)){
  const bars=studyBars(code,day)||universe.find(q=>q.code===code&&q.day===day)?.bars;
  if(independent(settings)&&!record)points=[...macro.values,...(bars?modelBars(bars,settings):Array(7).fill(null))];
  else if(settings.tech&&!record)points=[...macro.values,...(bars?modelBars(bars,settings):Array(7).fill(null))];
  points=points.slice(0,9).concat(extraScores(settings,bars,product,day));
 }
 if(rawOnly)return {points:points.map((v,i)=>macroMissing?.[i]?null:v),code,returns};
 const v=frozen||evaluate({context:q,points,macroMissing,stops,extra:settings.extra||[]},settings.weights,settings.curves||identityCurves,settings);
 return {...v,macroMissing,day,code,points,returns,source,origin,version,settings,signal:v.delta===null?"待评":signal(v.score,settings.cutoff)};
}
function scopeIds(){return Object.keys(dataset).filter(p=>studyScope==='all'||(studyScope==='watch'?favorites.includes(p):p===focusProduct))}
function selectOptions(items,chosen){return items.map(([v,n])=>'<option value="'+escapeHtml(v)+'" '+(String(v)===String(chosen)?'selected':'')+'>'+escapeHtml(n)+'</option>').join('')}
function controls(scope=true){
 const products=Object.keys(dataset).sort().map(p=>[p,(defaults[p]||p)+' · '+p]);
 return '<div class="studyControls"><label>品种<select id="studyProduct">'+selectOptions(products,focusProduct)+'</select></label>'+(scope?'<label>统计范围<select id="studyScope">'+selectOptions([['one','当前品种'],['watch','我的收藏'],['all','全部主力']],studyScope)+'</select></label><label>回看交易日<select id="studyPeriod">'+selectOptions([[60,'60 日'],[252,'近 1 年 · 252 日'],[756,'近 3 年 · 756 日'],[1260,'近 5 年 · 1260 日'],[2520,'近 10 年 · 2520 日'],[100000,'全部历史']],period)+'</select></label>':'')+'</div>';
}
function wireControls(draw,immediate=false){
 const render=()=>{if(!account.market)return draw();const hash=location.hash;
 rememberProduct(focusProduct);
 if(immediate)return draw();
 (draw===efficacy?prepareRules(scopeIds()):ensureProducts([focusProduct,...scopeIds()])).then(()=>{if(location.hash===hash)draw()}).catch(marketError)};
 $('studyProduct').onchange=e=>{focusProduct=e.target.value;render()};if($('studyScope'))$('studyScope').onchange=e=>{studyScope=e.target.value;render()};if($('studyPeriod'))$('studyPeriod').onchange=e=>{period=+e.target.value;render()}}
function chart(values){
 const a=values.filter(Number.isFinite);if(!a.length)return '暂无评分';
 const coords=a.map((v,i)=>(6+388*i/Math.max(1,a.length-1))+','+(104-v));
 return '<svg class="researchChart" viewBox="0 0 400 110" role="img" aria-label="综合评分时间序列，纵轴0至100"><path d="M5 54H395" stroke="#bac8bf" stroke-dasharray="4 4"/><polyline points="'+coords.join(' ')+'" fill="none" stroke="#277b67" stroke-width="3"/></svg>';
}
function latestChanges(){
 const latest=universe[0]?.day;
 return Object.entries(dataset).filter(([,rows])=>rows.length>1&&rows.at(-1)[0]===latest).map(([product,rows])=>{
  const last=historyPoint(product,rows.at(-1),config,false),prev=historyPoint(product,rows.at(-2),config,false);
  return {product,last,prev,change:last.score-prev.score};
 }).filter(r=>r.last.complete&&r.prev.complete).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
}
function linkReplay(product){return '<a href="#replay/'+encodeURIComponent(product)+'">'+escapeHtml(defaults[product]||product)+'</a>'}
let accuracySort='index',accuracyHorizon=1;
const ruleMobile=matchMedia('(max-width:760px)');
ruleMobile.addEventListener('change',()=>{if(!$('accuracyTable')||researchRoot.hidden)return;
 if(ruleMobile.matches)mobileHorizon=accuracyHorizon;else accuracyHorizon=mobileHorizon;
 const saved=[$('singleRuleRun'),$('singleRuleRows')].filter(Boolean);
 efficacy();
 for(const node of saved)$(node.id)?.replaceWith(node);});
let mobileHorizon=1;
function threeDayReturn(code,day){
 const item=barsIndex?.get(code+'/'+day);
 if(!item)return null;
 const [bars,i]=item,entry=bars[i+1],exit=bars[i+3];
 if(!(entry?.[0]>0&&entry[4]>0&&exit?.[3]>0&&exit[4]>0))return null;
 return Number((100*(exit[3]/entry[0]-1)).toFixed(6));
}
function ruleScore(raw,k){
 return raw==null?null:transform(raw,config.curves?.[k]||[0,50,100]);
}
function ruleForward(rows,i){
 const code=rows[i][1],entry=rows[i+1],px=entry&&(typeof DaySession!=="undefined"&&DaySession.day?DaySession.entry({bar:rows[i]},entry[0])?.[0]:entry[2]);
 const valid=b=>b&&b[1]===code&&b[6]>0&&b[4]>0&&b[3]>=Math.max(b[2],b[5])&&b[4]<=Math.min(b[2],b[5]);
 return [3,5,10].map(h=>{
  if(!(px>0)||!valid(entry)||!valid(rows[i+h]))return null;
  for(let j=i+1;j<=i+h;j++)if(rows[j][1]!==code)return null;
  return Number((100*(rows[i+h][5]/px-1)).toFixed(6));
 });
}
function tallyRule(stat,score,returns){
 if(!Number.isFinite(score)){stat.missing++;return}
 const side=signal(score,config.cutoff);
 if(side==='Neutral'){stat.neutral++;return}
 const sign=side==='Buy'?1:-1;
 stat[side]++;
 for(let i=0;i<3;i++){
  const r=returns[i];if(!Number.isFinite(r))continue;
  const t=stat.tests[i],hit=r*sign>0;
  t.n++;t[side]++;t.sum+=r*sign;
  if(hit){t.hits++;t[side+'Hits']++}
  if(r===0)t.flat++;
 }
}
function ruleStats(label,index){
 return {label,index,missing:0,neutral:0,Buy:0,Sell:0,tests:Array.from({length:3},()=>({n:0,hits:0,Buy:0,Sell:0,BuyHits:0,SellHits:0,flat:0,sum:0}))};
}
function efficacy(){
 const mobile=ruleMobile.matches,horizons=[3,5,10];
 const picker=mobile?'<div id="mobileDays" role="group" aria-label="统计周期">'+horizons.map((n,i)=>'<button data-day="'+i+'" aria-pressed="'+(i===mobileHorizon)+'">'+n+' 日</button>').join('')+'</div>':
 '<select aria-label="多空统计周期" id="accHorizon">'+selectOptions(horizons.map((n,i)=>[i,'多空明细 · 后 '+n+' 日']),accuracyHorizon)+'</select>';
 const labels=names.concat((config.extra||[]).map(x=>x.name));
 if(ruleIndex>=labels.length)ruleIndex=5;
 const stats=labels.map(ruleStats),groups=[[],[],[]];
 const rate=(hit,n)=>n?(hit*100/n).toFixed(1)+'%':'—';
 const ratio=(hit,n)=>n?rate(hit,n)+' <small>('+hit+'/'+n+')</small>':'—';
 $('labBody').innerHTML=controls()+
 '<div class="accuracyBar"><h2>信号方向准确率</h2><select aria-label="规则排序" id="accSort">'+selectOptions([['index','规则顺序'],['rate','准确率从高到低'],['size','有效样本从多到少']],accuracySort)+'</select>'+picker+'</div>'+
 '<div id="accuracyTable"></div><small>单条规则按当前计分曲线独立发出信号，阈值 '+(100-config.cutoff)+' / '+config.cutoff+'。从次日开盘到对应交易日收盘，Buy 上涨、Sell 下跌算命中，持平计未命中。每个品种每天计一次，连续信号分别统计。Neutral、缺分、跨主力合约及缺后续有效价格不计入准确率。未扣费，数值不等于交易胜率。</small>'+
 '<div class="studyControls"><label>查看规则详情<select id="studyRule">'+selectOptions(labels.map((n,i)=>[i,n]),ruleIndex)+'</select></label></div><div id="directionDetail"></div><h3>按分数分组的标的涨跌幅</h3><div id="ruleReport"></div>';
 for(const p of scopeIds()){
  const bundle=defaultStudy()&&marketRules.get(p);
  if(bundle?.basis==='main-3-5-10-v1'){
   bundle.stats[+mobile].forEach((s,k)=>{
    if(k<2){stats[k].missing+=bundle.inputs.length;return}
    for(const field of ['missing','neutral','Buy','Sell'])stats[k][field]+=s[field];
    s.tests.forEach((t,j)=>{for(const key in t)stats[k].tests[j][key]+=t[key]});
   });
   for(const [,values,returns,three] of bundle.inputs){
    const score=ruleIndex<2?null:values[ruleIndex];
    if(score!=null)groups[score<50?0:score>50?2:1].push(mobile?[three,...returns.slice(1)]:returns);
   }
   continue;
  }
  const daily=lab.data[p].rows;
  for(let i=Math.max(0,dataset[p].length-period);i<dataset[p].length;i++){
  const row=dataset[p][i];
  const point=historyPoint(p,row);
  point.returns=ruleForward(daily,i);
  for(let k=0;k<stats.length;k++){
   const score=point.macroMissing?.[k]?null:ruleScore((point.adjusted||point.points)[k],k);
   tallyRule(stats[k],score,point.returns);
   if(k===ruleIndex&&score!=null)groups[score<50?0:score>50?2:1].push(point.returns);
  }
 }
 }
 function ranking(){
  const idx=mobile?mobileHorizon:accuracyHorizon;
  const rank=s=>{const t=s.tests[idx];return accuracySort==='size'?t.n:accuracySort==='rate'?(t.n?t.hits/t.n:-1):-s.index};
  const rows=stats.slice().sort((a,b)=>rank(b)-rank(a)).map(s=>{
   const t=s.tests[idx];
   const button='<button data-rule="'+s.index+'" aria-pressed="'+(s.index===ruleIndex)+'">'+safe(s.label)+'</button>';
   return mobile?[button,rate(t.hits,t.n),t.n]:[button,...s.tests.map(a=>rate(a.hits,a.n)),ratio(t.BuyHits,t.Buy),ratio(t.SellHits,t.Sell),t.n];
  });
  const d=horizons[idx]+'日';
  $('accuracyTable').innerHTML=table(mobile?['规则',d+'准确率','有效样本']:['规则','后3日','后5日','后10日','Buy · '+d,'Sell · '+d,'有效样本 · '+d],rows);
  for(const b of $('accuracyTable').querySelectorAll('button'))b.onclick=()=>{ruleIndex=+b.dataset.rule;efficacy()};
  const scroller=$('accuracyTable').firstChild;
  if(scroller.scrollHeight>scroller.clientHeight&&accuracySort==='index'){
   const selected=scroller.querySelector('[aria-pressed=true]').closest('tr');
   scroller.scrollTop=selected.getBoundingClientRect().top-scroller.getBoundingClientRect().top-scroller.clientHeight/2;
  }
 }
 $('accSort').onchange=e=>{accuracySort=e.target.value;ranking()};
 if(mobile)for(const b of $('mobileDays').children)b.onclick=()=>{
  mobileHorizon=+b.dataset.day;
  for(const item of $('mobileDays').children)item.setAttribute('aria-pressed',item===b);
  ranking();details();
 };
 else $('accHorizon').onchange=e=>{accuracyHorizon=+e.target.value;ranking()};
 ranking();
 function details(){
 const s=stats[ruleIndex],t=s.tests[mobileHorizon],day=horizons[mobileHorizon]+' 日';
 const metrics=[['命中 / 有效',t.hits+' / '+t.n],['准确率',rate(t.hits,t.n)],['Buy 命中率',ratio(t.BuyHits,t.Buy)],['Sell 命中率',ratio(t.SellHits,t.Sell)],['持平',t.flat],['缺后续价格',s.Buy+s.Sell-t.n],['方向平均收益',t.n?signedNumber(t.sum/t.n)+'%':'—']];
 if(mobile)$('directionDetail').innerHTML='<h3>'+day+'信号明细</h3><dl>'+metrics.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl><small>Buy '+s.Buy+' · Sell '+s.Sell+' · Neutral '+s.neutral+' · 缺分 '+s.missing+'</small>'+(!t.n?'<p>该周期暂无可验证的方向信号。</p>':'');
 else $('directionDetail').innerHTML='<p>Buy '+s.Buy+'　Sell '+s.Sell+'　Neutral '+s.neutral+'　缺分 '+s.missing+'</p>'+
 table(['周期','命中 / 有效','准确率','Buy 命中率','Sell 命中率','持平','缺后续价格','方向平均收益'],s.tests.map((t,k)=>['后 '+horizons[k]+' 日',t.hits+' / '+t.n,rate(t.hits,t.n),ratio(t.BuyHits,t.Buy),ratio(t.SellHits,t.Sell),t.flat,s.Buy+s.Sell-t.n,t.n?signedNumber(t.sum/t.n)+'%':'—']))+
 (s.tests.every(t=>!t.n)?'<p>该规则没有可验证的方向信号。可检查宏观录入、品种范围和回看天数。</p>':'');
 const cells=groups.map((rows,i)=>[['低分 <50','中性 =50','高分 >50'][i],rows.length,...(mobile?[mobileHorizon]:[0,1,2]).map(h=>{
 const v=rows.map(r=>r[h]).filter(Number.isFinite);
 return v.length?number(v.reduce((a,b)=>a+b,0)/v.length)+'%（'+v.length+'）':'—';
 })]);
 $('ruleReport').innerHTML=table(['规则分组','观测数',...(mobile?['后 '+day]:['后3日','后5日','后10日'])],cells)+'<p>次日开盘至对应交易日收盘的同合约平均涨跌幅，括号内为有效样本。高低组均按标的涨跌方向展示；未扣费。缺少未来价格的样本不参与该周期均值。</p>';
 }
 details();
 $('ruleReport').insertAdjacentHTML('afterend','<h3>单规则模拟</h3><p>选中规则单独生成信号，各品种独立回测。沿用模拟复盘参数，入场阈值 '+(100-config.cutoff)+' / '+config.cutoff+'，'+sizingText(lab.params)+'，成本 '+lab.params.fee+' 基点。</p><button id="singleRuleRun">运行所选范围回测</button><div id="singleRuleRows"></div>');
 $('singleRuleRun').onclick=singleRuleStudy;
 $('accuracyTable').insertAdjacentHTML('afterend','<details id="factorPanel"><summary>因子相关性与重复计分检查</summary><div id="factorReview"></div></details>');
 $('factorPanel').ontoggle=()=>{if($('factorPanel')?.open){
   const holder=$('factorReview');holder.textContent='读取样本…';
   ensureProducts(scopeIds()).then(()=>{if(holder.isConnected)factorReview()}).catch(marketError)
  }};
 $('studyRule').onchange=e=>{ruleIndex=+e.target.value;efficacy()};wireControls(efficacy);
}
let candidate=null,planName='备选方案',cost=null,compareTab=0;
function plans(){return JSON.parse(profileStore.getItem(modelPlans(config))||'{}')}
function studyLinks(view){
 const nav=document.createElement('nav');nav.className='routeStrip';
 for(const [url,label] of [['lab/backtest','策略回测'],['compare','模型对照'],['lab','因子研究'],['lab/heatmap','参数优化'],['lab/attribution','收益归因'],['replay','交易回放'],['lab/scan/build','组合回测']]){
 const a=document.createElement('a');a.href='#'+url;a.textContent=label;if(url===view)a.setAttribute('aria-current','page');nav.append(a)
 }
 researchRoot.querySelector('h1').after(nav)
}
function comparison(){
 candidate??=config.weights.slice();cost??=lab.params.fee;
 researchRoot.innerHTML='<h1>方案对照</h1><section>'+controls()+'<div class="studyControls"><label>载入方案<select id="choosePlan">'+selectOptions([['','当前草案'],['original','本模型默认权重'],['current','当前设置'],...Object.keys(plans()).map(n=>['plan:'+n,n])],'')+'</select></label><label>方案名称<input id="planName" maxlength="50"></label></div><div class="form">'+names.map((n,i)=>'<label>'+n+'<input id="candidate'+i+'" type="number" min="0" max="100" step="any" value="'+candidate[i]+'"></label>').join('')+'</div><div class="actions"><button id="calcCompare">重新对比</button><button id="savePlan">保存为方案</button><button id="usePlan">启用此方案</button></div><p id="planMsg"></p><div id="compareResults"></div></section>';
 studyLinks('compare');$('planName').value=planName;
 function read(){const w=names.map((_,i)=>$('candidate'+i).valueAsNumber),c=$('axCost').valueAsNumber;if(!validWeights(w)||!Number.isFinite(c)||c<0||c>1000){$('planMsg').textContent='请检查权重及成本。';return false}candidate=w;cost=c;planName=$('planName').value.trim();return true}
 function stats(){
  if(!read())return;
  const sums=[0,0],n=[0,0],valid=[0,0];let changed=0,observed=0;const entries=[];
  const other={...config,weights:candidate},plots={};
  for(const product of scopeIds()){
   const rows=dataset[product].slice(-period);let pair;
   const runs=[config,other].map(s=>axSeries(product,s,rows));
   plots[product]=runs.map((series,i)=>curveRun(i?'候选权重':'当前权重',series,axMetrics(series,{...lab.params,fee:cost})));
   for(const [index,row] of rows.entries()){
    pair=runs.map(series=>series[index]);
    const next=rows[index+1];
    if(!pair.every(x=>x.complete))continue;
    observed++;if(pair[0].signal!==pair[1].signal)changed++;
    pair.forEach((v,i)=>{if(v.signal==='Neutral')return;n[i]++;if(next&&Number.isFinite(v.returns[0])){valid[i]++;sums[i]+=(v.signal==='Buy'?1:-1)*v.returns[0]-cost/100}});
   }
   if(pair?.every(x=>x.complete)&&pair[0].signal!==pair[1].signal)entries.push([linkReplay(product),tag(pair[0].signal),tag(pair[1].signal),number(pair[0].score)+' → '+number(pair[1].score)]);
  }
  $('compareResults').innerHTML=table(['指标','当前','候选'],[['强信号日数',...n],['有效次日收益样本',...valid],['单次扣费后平均收益',...sums.map((v,i)=>valid[i]?number(v/valid[i])+'%':'—')]])+'<p>'+changed+' / '+observed+' 个完整历史样本改变 Signal。表内次日统计只衡量信号，曲线使用策略回测的仓位、持有期和退出规则。</p><h3>最新信号发生变化的品种</h3>'+(entries.length?table(['品种','当前','候选','评分'],entries):'<p>当前范围没有变化。</p>');
  returnChart($('compareResults'),plots,focusProduct,'权重对照 · 按统一持仓与退出规则回测');
 }
 $('choosePlan').onchange=e=>{const v=e.target.value;if(!v)return;candidate=(v==='original'?(factory(comboCode(config)).weights):v==='current'?config.weights:plans()[v.slice(5)]).slice();planName=v.startsWith('plan:')?v.slice(5):'备选方案';comparison()};
 $('calcCompare').onclick=stats;$('savePlan').onclick=()=>{if(!read()||!planName){$('planMsg').textContent='请输入有效权重和方案名';return}profileStore.setItem(modelPlans(config),JSON.stringify({...plans(),[planName]:candidate}));comparison();$('planMsg').textContent='已保存方案'};
 $('usePlan').onclick=()=>{if(!read())return;const next={...config,weights:candidate.slice()};saveModel(next);config=next;clearStudy();lab.recent=null;board();comparison();$('planMsg').textContent='已启用'};
 wireControls(()=>{if(read())comparison()},true);axCompare();
 const section=researchRoot.querySelector('section'),scope=$('studyProduct').closest('.studyControls');
 const fee=$('axCost');fee.value=cost;scope.append(fee.closest('label'));
 const six=section.querySelector('.sixPanel'),versions=document.createElement('div'),weights=document.createElement('div');
 let part=versions;
 for(const el of [...section.children]){
  if(el===scope||el===six)continue;
  if(el.tagName==='H2'&&el.textContent==='权重方案对照')part=weights;
  part.append(el)
 }
 const tabs=document.createElement('div');tabs.className='routeStrip';
 const views=[six,versions,weights];
 function choose(i){
  compareTab=i;views.forEach((el,j)=>{el.hidden=j!==i;tabs.children[j].setAttribute('aria-pressed',String(i===j))});
 }
 for(const [i,label] of ['六模型','版本对照','权重方案'].entries()){
  const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=()=>choose(i);tabs.append(button)
 }
 scope.after(tabs,...views);choose(compareTab);
 fee.addEventListener('change',()=>{six.querySelector('.sixOut').replaceChildren();six.querySelector('p').textContent='';if(fee.reportValidity()){cost=fee.valueAsNumber;if(!$('calcCompare').disabled)stats()}});
 const panel=$('compareResults'),controlsToWait=[$('calcCompare'),$('axCompare'),$('axOptimize')];
 if(!account.market){stats();return}
 const ids=scopeIds();
 if(ids.every(p=>marketHistory.has(p)&&MQ.ready(p)&&(!config.analytics?.consensus||minuteSeries.has(p)))){stats();return}
 controlsToWait.forEach(el=>el.disabled=true);
 panel.textContent='正在载入 '+ids.length+' 个品种的历史行情…';
 ensureProducts(ids).then(()=>{
  if(panel.isConnected){controlsToWait.forEach(el=>el.disabled=false);stats()}
 }).catch(()=>{
  if(!panel.isConnected)return;
  panel.textContent='行情未载入，暂不能回测。';
  const retry=document.createElement('button');retry.textContent='重新载入';
  retry.onclick=()=>{if(read())comparison()};panel.append(retry);
 });
}
let replayObserver;
function drawHistoryChart(host,days,scores,equity=false,unit='元'){
 const min=equity?Math.min(...scores):0,max=equity?Math.max(...scores):100;
 const span=max-min||Math.max(1,Math.abs(min)*.04);
 const base=10**Math.floor(Math.log10(span/4));
 const gap=equity?base*[1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*base>=span/4):25;
 const lo=min===max?min-2*gap:Math.floor(min/gap)*gap;
 const hi=min===max?max+2*gap:Math.ceil(max/gap)*gap;
 const format=v=>equity?v.toLocaleString('zh-CN',{maximumFractionDigits:Math.max(0,Math.min(8,1-Math.floor(Math.log10(gap))))})+(unit==='%'?'%':''):v;
 const acrossYears=days[0].slice(0,4)!==days.at(-1).slice(0,4);
 function paint(){
  const width=host.clientWidth;
  if(!width)return;
  const height=width<560?204:268,left=equity?Math.max(58,15+8*Math.max(format(lo).length,format(hi).length)):36,right=width-(acrossYears?34:24),top=17,bottom=height-35;
  const last=days.length-1;
  const x=i=>last?left+(right-left)*i/last:(left+right)/2;
  const y=v=>bottom-(bottom-top)*(v-lo)/(hi-lo);
  const ticks=Math.min(days.length,Math.max(2,Math.floor((right-left)/(equity?94:acrossYears?77:48))+1));
  const labelIndices=new Set(Array.from({length:ticks},(_,i)=>Math.round(i*last/Math.max(1,ticks-1))));
  let plot='';
  for(let k=0;k<=Math.round((hi-lo)/gap);k++){
   const v=lo+k*gap;
   plot+='<line x1="'+left+'" x2="'+right+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="'+(k===0?'#9cb4ae':!equity&&v===50?'#96b6ad':'#dfeae6')+'" '+(!equity&&v===50?'stroke-dasharray="5 5"':'')+'/><text x="'+(left-9)+'" y="'+(y(v)+4)+'" text-anchor="end">'+format(v)+'</text>';
  }
  const lines=[];let segment=[];
  days.forEach((day,i)=>{
   const px=x(i);
   if(labelIndices.has(i)||days.length<=20)plot+='<line x1="'+px+'" x2="'+px+'" y1="'+bottom+'" y2="'+(bottom+5)+'" stroke="#9cb4ae"/>';
   if(labelIndices.has(i))plot+='<text class="tradeDate" x="'+px+'" y="'+(bottom+22)+'" text-anchor="middle">'+day.slice(acrossYears?2:5).replaceAll('-','/')+'</text>';
   if(Number.isFinite(scores[i]))segment.push(px+','+y(scores[i]));
   else if(segment.length){lines.push(segment);segment=[]}
  });
  if(segment.length)lines.push(segment);
  for(const points of lines)plot+='<polyline points="'+points.join(' ')+'" fill="none" stroke="#187660" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>';
  scores.forEach((v,i)=>{
   if(!Number.isFinite(v))return;
   const px=x(i),py=y(v);
   if(days.length>30&&i!==last&&(Number.isFinite(scores[i-1])||Number.isFinite(scores[i+1])))return;
   plot+='<circle cx="'+px+'" cy="'+py+'" r="'+(i===last?5:3.3)+'" fill="'+(i===last?'#187660':'white')+'" stroke="#187660" stroke-width="1.8"><title>'+days[i]+' · '+number(v)+(equity?' '+unit:' 分')+'</title></circle>';
  });
  host.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+days[0]+' 至 '+days[last]+(equity?' 回测曲线，单位'+unit:' 综合评分，纵轴为 0 至 100 分')+'">'+plot+'</svg>';
 }
 replayObserver?.disconnect();paint();
 replayObserver=new ResizeObserver(paint);replayObserver.observe(host);
}
function replay(){
 clearInterval(playTimer);
 const paired=location.hash.split('/')[2]==='study',run=paired&&lab.playback?.facts.product===focusProduct?lab.playback:null;
 if(paired&&!run){researchRoot.innerHTML='<section>本次复盘会话已结束，请从模拟复盘重新进入。 <a href="#lab/'+focusProduct+'">返回复盘</a></section>';return}
 const rows=run?run.series.map(v=>[v.day,v.bar[1]]):dataset[focusProduct]||[];if(!rows.length)return;
 const params=run?run.facts.params:lab.params;
 const linked=run&&{series:run.series,run:simulate(run.series,params,true)};
 researchRoot.innerHTML='<h1>交易回放</h1><section class="replayPanel"><div class="replayFilters">'+controls(false)+'<div class="studyControls replayFields"><label>交易日<input type="date" id="replayDate" min="'+rows[0][0]+'" max="'+rows.at(-1)[0]+'"></label><label>评分记录<select id="revision"></select></label></div></div><div class="replayTransport"><input id="timebar" type="range" aria-label="交易日" min="0" max="'+(rows.length-1)+'" value="'+(rows.length-1)+'"><div class="actions"><button id="previous">上一日</button><button id="playing">播放</button><button id="following">下一日</button></div></div><div id="frame"></div></section>';
 studyLinks('replay');const panel=researchRoot.querySelector('.replayPanel');
 panel.insertAdjacentHTML('afterbegin','<div class="studySource" id="replayScope">'+(run?'本次复盘 · ':'全部历史 · ')+rows[0][0]+' 至 '+rows.at(-1)[0]+' · '+params.capital+' 元 · '+safe(sizingText(params))+' · '+params.fee+' 基点 '+(run?'<a href="#lab/'+focusProduct+'/resume">返回复盘</a> <a href="#replay/'+focusProduct+'">全部历史</a>':'<a href="#lab/'+focusProduct+'">模拟复盘</a>')+'</div>');
 if(run){$('studyProduct').disabled=true;$('revision').disabled=true}
 function frozen(i){
  const v=run.series[i],c=run.facts.config;
  const breakdown=baseEvaluate({points:v.adjusted||v.points,stops:[],extra:c.extra||[]},v.weights||c.weights,v.adjusted?identityCurves:c.curves||identityCurves,c);
  return {...breakdown,...v,code:v.bar[1],origin:'复盘信号',settings:c,version:run.facts.version};
 }
 const cache=new WeakMap();
 function frame(reset=true){
  const i=+$('timebar').value,row=rows[i],revisions=JSON.parse(profileStore.getItem('cta-snapshots/'+row[0])||'[]');
  $('timebar').style.setProperty('--progress',(rows.length>1?100*i/(rows.length-1):100)+'%');
  if(reset){const opts=revisions.flatMap((s,j)=>s.payload.records[focusProduct]?[[''+j,modelName(s.payload.settings)+' · 保存于 '+new Date(s.timestamp).toLocaleString('zh-CN')]]:[]);$('revision').innerHTML=selectOptions([['recalc','按当前配置重算'],...opts],'recalc')}
  if(run)$('revision').innerHTML='<option value="recalc">本次复盘信号</option>';
  const id=$('revision').value,point=run?frozen(i):historyPoint(focusProduct,row,config,id!=='recalc',+id),prev=i?run?frozen(i-1):historyPoint(focusProduct,rows[i-1],point.settings,false):null;
  const windowRows=rows.slice(Math.max(0,i-19),i+1);
  const last20=run?run.series.slice(Math.max(0,i-19),i+1).map(v=>v.score):windowRows.map(r=>historyPoint(focusProduct,r,point.settings,false).score);
  last20[last20.length-1]=point.score;
  $('replayDate').value=row[0];$('previous').disabled=i===0;$('following').disabled=i===rows.length-1;
  const model=modelName(point.settings);
  const roll=prev&&prev.code!==point.code?'<span>换月 '+safe(prev.code)+' → '+safe(point.code)+'</span>':'';
  const source=point.source==='默认中性'?'宏观中性':'宏观 · '+safe(point.source);
  $('frame').innerHTML=`<div class="replayQuote">
   <h2>${safe(point.code)}</h2><strong aria-label="综合评分">${number(point.score)}</strong>${tag(point.signal)}
   ${run?'<a href="#lab/'+focusProduct+'/resume">复盘明细 ›</a>':'<a href="#lab/attribution/'+focusProduct+'/'+row[0]+'/'+id+'">信号归因 ›</a>'}
  </div><div class="replayMeta">${point.baseScore==null?'':'<span>'+safe(DaySession.text(point,true))+'</span>'}<span>${safe(point.origin)}</span><span>${model}</span><span>${source}</span>${roll}</div>`+'<h3>近 '+windowRows.length+' 个交易日</h3><div id="replayPlot"></div>'+table(['分项','评分','贡献分','较前日贡献变化'],groups.map((g,k)=>[g,point.dimensions[k],number(point.contributions[k]),prev?signedNumber(point.contributions[k]-prev.contributions[k]):'—']))+'<details><summary>当日规则输入与配置</summary><p>评分版本 · '+safe(point.version)+'</p>'+table(['规则','原始分','权重','换算锚点'],ruleLabels(point.settings).concat((point.settings.extra||[]).map(x=>safe(x.name))).map((n,k)=>[n,point.points[k]??'缺失',point.settings.weights[k]??point.settings.extra[k-9].weight,((point.settings.curves||identityCurves)[k]||[0,50,100]).join(' / ')]))+'</details>';
  let replayRun=linked||cache.get(point.settings);
  if(!replayRun){
   const series=axSeries(focusProduct,point.settings);
   if(id!=='recalc')series[i]={...point,bar:series[i].bar};
   replayRun={series,run:simulate(series,lab.params,true)};cache.set(point.settings,replayRun);
  }
  const history=document.createElement('div');history.id='tradePlayback';
  $('frame').querySelector('h3').before(history);
  playbackTrades(history,replayRun.series,replayRun.run,i,params);
  drawHistoryChart($('replayPlot'),windowRows.map(r=>r[0]),last20);
 }
 const paths={上一日:'M5 5h2v14H5z M18 5 8 12l10 7z',下一日:'M17 5h2v14h-2z M6 5l10 7-10 7z',播放:'M6 4l13 8-13 8z',暂停:'M5 5h5v14H5zM14 5h5v14h-5z'};
 function icon(id,label){
  const button=$(id);button.title=label;button.setAttribute('aria-label',label);
  button.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="'+paths[label]+'"/></svg><span>'+label+'</span>';
 }
 icon('previous','上一日');icon('following','下一日');icon('playing','播放');
 function pause(){clearInterval(playTimer);playTimer=null;icon('playing','播放')}
 function step(d){$('timebar').value=Math.min(rows.length-1,Math.max(0,+$('timebar').value+d));frame()}
 $('timebar').oninput=()=>{pause();frame()};
 $('revision').onchange=()=>{pause();frame(false)};
 $('previous').onclick=()=>{pause();step(-1)};
 $('following').onclick=()=>{pause();step(1)};
 $('replayDate').onchange=e=>{pause();const j=rows.findIndex(r=>r[0]>=e.target.value);$('timebar').value=j<0?rows.length-1:j;frame()};
 $('playing').disabled=rows.length<2;
 $('playing').onclick=()=>{
  if($('playing').getAttribute('aria-label')==='暂停')return pause();
  if(+$('timebar').value===rows.length-1)step(-Math.min(19,rows.length-1));
  icon('playing','暂停');
  playTimer=setInterval(()=>{step(1);if(+$('timebar').value>=rows.length-1)pause()},750);
 };
 wireControls(replay);frame();
}
async function researchRoute(){
 try{await dispatchStudy()}catch(e){console.error(e);marketError(e)}
}
async function dispatchStudy(){
 document.getElementById('studyTip')?.remove();
 if(account.market&&!marketVersion)return;
 if(!account.market&&location.hash==='#data'){location.hash='settings';return}
 const hash=location.hash;
 if(!location.hash.startsWith('#risk')&&!/^#lab\/(portfolio|rollover)/.test(location.hash))replayObserver?.disconnect();
 clearInterval(playTimer);
 const [view,p]=location.hash.slice(1).split('/');
 if(!['risk','lab'].includes(view))lab.paused=null;
 activeView=Object.hasOwn(researchViews,view)?view:'';
 if(view==='contract'&&account.market&&universe.some(q=>q.code===p))return;
 researchRoot.hidden=!activeView;
 if(activeView){$('home').hidden=true;$('analysis').hidden=true;$('cases').hidden=true;$('settings').hidden=true}
 const minLevel=({'compare':2,'efficacy':2,'replay':1,'risk':p==='budget'||p==='rollover'?1:2})[view]||0;
 if(!siLevel(minLevel)){researchRoot.innerHTML='<section>此功能需要 '+(minLevel===2?'Pro':'Plus')+' 版或以上。 <a href="/pricing.html#details">查看方案</a></section>';return}
 if(view==='macro')return macroPage();
 if(view==='strategies')return strategyPage();
 if(view==='lab'&&p==='strategy'){
  showPending(researchRoot,'载入收藏中心');
  return loadStrategy(hash.split('/')[2]);
 }
 if(account.market){
  if(activeView&&!(view==='risk'&&$('labBody'))&&!(view==='lab'&&lab.paused&&!p))showPending(researchRoot,researchViews[view]);
  if(view==='data')return marketPage();
  if(view==='risk'||view==='lab'&&['portfolio','rollover'].includes(p))return openRisk();
  else if(['compare','efficacy','lab','replay'].includes(view)){
   if(p&&Object.hasOwn(dataset,p))focusProduct=p;
   if(view==='efficacy'||view==='lab'&&(!p||p==='efficacy'))await prepareRules(scopeIds());
   else if(view==='compare')return comparison();
   else if(view==='replay'){rememberProduct(focusProduct);await ensureProducts([focusProduct])}
   else if(!['knowledge','scan','attribution'].includes(p))await ensureProducts([dataset[p]?p:hash.split('/')[2]||lab.product]);
  }
  if(hash!==location.hash)return;
 }
 if(view==='risk'||(view==='lab'&&['portfolio','rollover'].includes(p)))return openRisk();
 if(!dataset){loading??=fetch('/research-data.json').then(r=>{if(!r.ok)throw Error();return r.json()});try{dataset=await loading}catch{loading=null;researchRoot.textContent='历史数据加载失败。';return}}
 await Promise.all([loadRuleBars(),axLabData()]);
 if((location.hash.slice(1).split('/')[0]||'')!==view)return;
 if(p&&Object.hasOwn(dataset,p))focusProduct=p;
 if(activeView)return ({lab:openLab,efficacy:openLab,compare:comparison,replay}[activeView])();
 else if(universe.length&&!view)board();
}
window.addEventListener('hashchange',researchRoute);

function prepareMacro(){
 // Reuse in-flight requests and the current session's memory cache.
 Promise.all([import('/macro.js?v=si-data5'),MQ.center()]).catch(()=>{});
}
let macroRequest=0;
async function macroPage(force=false){
 const ticket=++macroRequest,hash=location.hash;
 const current=()=>ticket===macroRequest&&location.hash===hash;
 if(!MQ.cached())researchRoot.innerHTML='<section role="status">读取宏观数据…</section>';
 try{
  const [module,data]=await Promise.all([import('/macro.js?v=si-data5'),MQ.center(force===true)]);
  if(current())module.openCenter(researchRoot,data,{universe,favorites,defaults,profileStore,escapeHtml,table,refresh:()=>macroPage(true)});
 }catch(e){
  if(!current())return;
  console.error(e);
  researchRoot.innerHTML='<section>暂时无法读取宏观数据。 <button id="mxRetry">重试</button></section>';
  $('mxRetry').onclick=macroPage;
 }
}
