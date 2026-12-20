export async function render({body,page,hash,symbols,name,chosen:p,esc,table,options,plot}){
 if(!siLevel(page==='scores'?1:2)){body.innerHTML='<p>此功能需要 '+(page==='scores'?'Plus':'Pro')+' 版或以上。 <a href="/pricing.html#details">对比功能</a></p>';return}
 const E=MacroEngine,t=MQ.template(p),get=id=>body.querySelector('#'+id),fmt=x=>Number.isFinite(x)?x.toFixed(2):'—';
 const link=(k,s,id=p)=>'<a href="#macro/'+k+'/'+id+'">'+esc(s)+'</a>';
 const select=(id,arr,v)=>'<select id="'+id+'" aria-label="'+id+'">'+options(arr,v)+'</select>';
 const header=()=>'<div class="mcLine">'+select('mqProduct',symbols.map(k=>[k,name(k)+' · '+k]),p)+[["scores","评分明细"],["templates","评分模板"],["validate","宏观验证"]].filter(([k])=>page!==k).map(([k,s])=>link(k,s)).join('')+'</div>';
 const bind=()=>get('mqProduct').onchange=e=>location.hash='macro/'+page+'/'+e.target.value;
 const signed=x=>!Number.isFinite(x)?'—':'<span class="'+(x>0?'mcUp':x<0?'mcDown':'')+'">'+(x>0?'+':'')+fmt(x)+'</span>';
 const heat=x=>{if(x==null)return '—';const c=corrColor((x-50)/50);return '<span class="mqHeat" style="background:rgb('+c+');color:'+heatInk(c)+'">'+fmt(x)+'</span>'};
 const slots=!config.weights.slice(0,2).some(Boolean)?[15,10]:config.weights.slice(0,2);
 const prod=k=>universe.find(x=>x.dominant&&x.product===k);
 const using=k=>{
  const q=prod(k);if(!q)return '无主力合约';

  if(!slots.some(Boolean))return '当前模型宏观权重为零';
  return macroInput(q,q.day).source;
 };
 const source=k=>{const a=MQ.preferences();return a[k]?'品种':a[MacroEngine.sector(k)]?'板块':a['*']?'全局':'系统默认'};
 const currentUse=()=>{
  const q=prod(p);if(!q)return '';
  const v=assessment(q),score=evaluate(v);
  return '<div class="mqApplied"><strong>首页实际采用 · '+esc(using(p))+'</strong><br>'+q.day+' · '+esc(q.code)+' · '+esc(modelName(config))+'<br>方向 '+fmt(v.points[0])+'　基本面 '+fmt(v.points[1])+'　综合 '+fmt(score.score)+'　'+tag(score.complete?signal(score.score,config.cutoff):'待评')+'<br><a href="#contract/'+q.code+'">查看品种详情</a>　<a href="#lab/scan">全局扫描</a></div>';
 };
 const note='<p class="mcNote">评分以 50 为中性。覆盖率是有数据的因子权重占比，低于模板门槛时回到中性。历史估算可能包含修订值，不进入首页自动分。研究权重按方向与基本面 '+slots.join(' / ')+' 分配。</p>';
 const field=(k,v,max=100)=>'<input type="number" id="'+k+'" required step="any" min="0" max="'+max+'" value="'+v+'">';
 const labels=[['parallel','并行观察'],['manual','人工评分'],['auto','自动评分'],['mixed','人机混合']];
 body.classList.add('mq');
 if(page==='templates'){
  if(MQ.active(p)){await MQ.warm().catch(()=>{});if(!body.isConnected)return}
  body.innerHTML='<section>'+header()+'<div id="mqForm"></div></section>';bind();
  function edit(scope,msg=''){
   const prefs=MQ.preferences(),own=scope===p;
   if(!own)delete prefs[p];if(scope==='*')delete prefs[t.type];
   const a=E.resolve(p,prefs);
   const assigned=MQ.template(p);
   const coverage=scope===p?'':symbols.filter(k=>(scope==='*'||E.sector(k)===scope)&&!prefs[k]&&!(scope==='*'&&prefs[E.sector(k)])).length+' 个品种会采用此层设置。';
   const inactive=E.labels.map((_,i)=>!a.rules.some(r=>r.g===i));
   get('mqForm').innerHTML='<p class="mcNote">'+esc(name(p))+' · 生效层级为'+source(p)+' · '+labels.find(x=>x[0]===assigned.mode)[1]+'。'+coverage+'</p>'+currentUse()+'<form id="mqEditor"><div class="mqGrid"><label>应用范围'+select('scope',[[p,name(p)],[t.type,t.type],['*','全部品种']],scope)+'</label><label>当前模型宏观模式'+select('mode',labels,a.mode)+'</label><label>最低覆盖率 %'+field('minimum',a.minimum)+'</label><label>混合时自动占比 %'+field('auto',a.auto)+'</label></div><p class="mcNote">品种设置优先于板块和全局。并行观察保留人工评分。自动模式缺少有效留档时取 50，混合模式回退人工。仅影响原表模型。</p>'+
    (own?'<h3>维度权重 · 合计 100</h3><div class="mqGrid">'+E.labels.map((s,i)=>'<label>'+s+(inactive[i]?'（不适用）':a.rules.find(r=>r.g===i).slot?' · 基本面':' · 方向')+field('w'+i,a.weights[i])+'</label>').join('')+'</div><p class="mcNote">按原表两个宏观槽位分别归一化。因子权重设为 0 即停用，周期按来源观测期数计算。</p>'+
     table(['维度','因子','权重','方向','周期','算法'],a.rules.map((r,i)=>[E.labels[r.g],r.name,field('f'+i,r.w,1000),select('s'+i,[['1','正向'],['-1','反向']],String(r.sign)),select('l'+i,[...new Set([r.lag,r.alt])].map(n=>[String(n),n||'水平']),String(r.short?r.alt:r.lag)),select('z'+i,[['0','分位'],['1','Z 分数']],r.z?'1':'0')])):'<p>板块和全局只调整模式及覆盖率、混合比例，保留各品种的因子和权重。</p>')+
     '<div class="mcLine"><button type="submit" aria-pressed="true">保存设置</button><button type="button" id="mqReset">恢复继承</button><span role="status" id="mqMsg">'+msg+'</span></div></form>';
   const ratio=get('auto');
   const syncRatio=()=>{ratio.disabled=get('mode').value!=='mixed'};syncRatio();get('mode').onchange=syncRatio;
   if(own)inactive.forEach((disabled,i)=>{if(disabled){get('w'+i).value=0;get('w'+i).readOnly=true}});
   get('scope').onchange=e=>edit(e.target.value);
   async function apply(v){
    const proposed=MQ.preferences();if(v)proposed[scope]=v;else delete proposed[scope];
    const editor=get('mqEditor'),msg=get('mqMsg');
    editor.querySelectorAll('button,select').forEach(b=>b.disabled=true);
    try{
     if(Object.values(proposed).some(r=>['auto','mixed'].includes(r.mode)))await MQ.warm();
     if(!editor.isConnected)return;
     MQ.save(scope,v);board();edit(scope,account.uid?'已应用，账户自动同步':'已应用，仅本次访问有效');
     get('mqMsg').scrollIntoView({block:'nearest'});
    }catch(e){msg.textContent='更新失败，请检查数据后重试';editor.querySelectorAll('button,select').forEach(b=>b.disabled=false)}
   }
   get('mqReset').onclick=()=>apply(null);
   get('mqEditor').onsubmit=e=>{
    e.preventDefault();const val=k=>+get(k).value,x={mode:get('mode').value,auto:val('auto'),minimum:val('minimum')};
    if(own){
     x.weights=E.labels.map((_,i)=>val('w'+i));
     if(Math.abs(x.weights.reduce((s,n)=>s+n,0)-100)>1e-6)return get('mqMsg').textContent='维度权重合计必须为 100';
     x.rules=Object.fromEntries(a.rules.map((r,i)=>[r.id,{w:val('f'+i),sign:val('s'+i),short:val('l'+i)!==r.lag,z:!!val('z'+i)}]));
     for(let i=0;i<8;i++)if(x.weights[i]&&!a.rules.some(r=>r.g===i&&x.rules[r.id].w))return get('mqMsg').textContent=E.labels[i]+'没有启用的因子，请将对应维度权重设为 0 或启用因子。';
     for(const side of [0,1])if(slots[side]>0&&!a.rules.some(r=>r.slot===side&&x.weights[r.g]&&x.rules[r.id].w))return get('mqMsg').textContent=(side?'基本面':'方向')+'至少需要一条有权重的因子。';
    }
    apply(x);
   };
  }
  edit(p);return;
 }
 const summary=await MQ.warm();if(!body.isConnected)return;
 const products=summary.products,ids=symbols.filter(k=>products[k]?.length);
 const rowsFor=k=>products[k].map(row=>E.score(MQ.template(k),row,false,slots));
 if(page==='scores'&&!hash[2]){
  body.innerHTML='<section><div class="mcLine">'+select('mqScope',[['mine','我的自选'],['all','全部品种']],favorites.length?'mine':'all')+select('mqSort',[['score','评分从高到低'],['low','评分从低到高'],['day','日变化幅度'],['week','周变化幅度'],['confidence','覆盖率']], 'score')+'<button id="mqToggle" aria-pressed="false">维度热力图</button></div><div id="mqList"></div>'+note+'</section>';
  const list=ids.map(k=>{const a=rowsFor(k),v=a.at(-1);return {...v,k,a,day:v.score-a.at(-2)?.score,week:v.score-a.at(-6)?.score}});
  function draw(){
   const mode=get('mqSort').value,grid=get('mqToggle').getAttribute('aria-pressed')==='true';
   const key=x=>mode==='low'?-x.score:['day','week'].includes(mode)?(Number.isFinite(x[mode])?Math.abs(x[mode]):-Infinity):x[mode];
   const sub=list.filter(x=>get('mqScope').value==='all'||favorites.includes(x.k)).sort((a,b)=>key(b)-key(a));
   get('mqList').innerHTML='<p class="mcNote">'+summary.day+' · '+sub.length+' 个品种 · '+sub.filter(x=>!x.ok).length+' 个覆盖不足 · '+sub.filter(x=>x.actual).length+' 个已留档，其余为估算</p>'+table(['品种','宏观分',...(grid?E.labels:['日变化','5 日变化','覆盖率','近 20 日','首页来源','模板'])],sub.map(x=>[link('scores',name(x.k)+' · '+x.k,x.k),heat(x.score),...(grid?x.groups.map(heat):[signed(x.day),signed(x.week),fmt(x.confidence)+'%','<svg width="110" height="30" viewBox="0 0 110 30"><polyline fill="none" stroke="#245ac2" stroke-width="1.8" points="'+x.a.slice(-20).map((v,i)=>i*5.7+','+(29-v.score*.28)).join(' ')+'"/></svg>',esc(using(x.k)),link('templates',MQ.template(x.k).type,x.k)])]));
  }
  get('mqScope').onchange=get('mqSort').onchange=draw;get('mqToggle').onclick=e=>{e.target.setAttribute('aria-pressed',e.target.getAttribute('aria-pressed')!=='true');draw()};draw();return;
 }
 if(page==='environment'){
  const data=products.CU||[],ref=E.template('CU');
  const env=data.map(row=>{
   const v=E.score(ref,row),[g,i,m]=v.groups;
   const all=ids.map(k=>products[k].find(x=>x[0]===v.day)?.[2]['BREADTH_'+k+':0']?.[0]).filter(Number.isFinite);
   return [v.day,g==null||i==null?'待补充':(g>=50?'增长偏强':'增长偏弱')+' · '+(i>=50?'通胀偏高':'通胀偏低'),heat(g),heat(i),heat(m),heat(row[2]['DTWEXBGS:20']?.[0]),heat(all.length?axMean(all):null)];
  }).reverse();
  body.innerHTML='<section><h3>'+esc(env[0]?.[1]||'暂无数据')+'</h3><p class="mcNote">使用基础工业品模板的增长、通胀和信用分组。美元和市场广度显示原方向分位，广度取各品种剔除自身后的均值。仅供观察，不追加计分。</p>'+table(['交易日','市场环境','增长','通胀','信用','美元','市场广度'],env)+'</section>';return;
 }
 if(!products[p]){body.innerHTML='<section>'+header()+'暂无该品种的评分。</section>';bind();return}
 const packet=await MQ.bundle(p);if(!body.isConnected)return;
 const rows=packet.rows;
 if(page==='validate'){
  const prior=lab.recent?.facts.product===p?lab.recent:null;
  const linked=hash[3]==='study'&&prior;
  if(hash[3]==='study'&&!prior){body.textContent='原复盘已失效，请从模拟复盘重新进入。';return}
  body.innerHTML='<section>'+header()+'<div class="mcLine">'+select('mqWindow',[...(prior?[['study','本次复盘区间']]:[]),['252','近一年'],['756','近三年'],['1260','近五年']],linked?'study':'252')+select('mqStrict',[['0','含历史估算'],['1','仅连续留档']], '0')+'<button id="mqRun" aria-pressed="true">运行对照回测</button></div><p class="mcNote">检验当前因子模板的独立效果，不套用首页人工或混合比例。使用原表基础规则。复盘区间沿用其资金、手数、费用、风控和信号线；原表方案同时沿用九项基础权重与曲线。扩展规则和趋势模型另列为原复盘对照，次日开盘执行。估算使用滞后观测，可能包含后期修订，仅用于研究。自动截至评分与行情最近的共同交易日，仅连续留档从该日向前取连续样本。</p><div id="mqResults"></div></section>';bind();
  const out=get('mqResults');
  get('mqWindow').onchange=get('mqStrict').onchange=()=>out.replaceChildren();
  get('mqRun').onclick=async()=>{
   const run=get('mqRun');run.disabled=true;out.textContent='正在校验交易日并计算…';
   try{
    await ensureProducts([p]);if(!body.isConnected)return;
    const origin=get('mqWindow').value==='study'?prior:null;
    const calendar=lab.data[p].rows.map(b=>b[0]);
    const data=(await MQ.bundle(p)).rows;
    if(!body.isConnected)return;
    const part=origin?data.filter(r=>r[0]>=origin.facts.range[0]&&r[0]<=origin.facts.range[1]):commonWindow(data,calendar,Number(get('mqWindow').value));
    if(origin&&(part.length!==origin.series.length||part.some((x,i)=>x[0]!==origin.series[i].day))){out.textContent='宏观数据未覆盖完整复盘区间，无法同区间比较。';return}
    if(!part.length){out.textContent='评分与行情没有共同交易日。';return}
    const dates=new Set(part.map(r=>r[0]));
    if(+get('mqStrict').value){
     let n=0;
     const end=calendar.indexOf(part.at(-1)?.[0]);
     while(n<part.length&&part.at(-1-n)[1]&&part.at(-1-n)[0]===calendar[end-n])n++;
     if(origin&&n!==part.length){out.textContent='复盘区间仅有 '+n+' 天连续留档，无法完整对照。';return}
     part.splice(0,part.length-n);
    }
    if(part.length&&calendar.some(day=>day>=part[0][0]&&day<=part.at(-1)[0]&&!dates.has(day))){out.textContent='区间内有评分缺口，已停止回测，避免跨缺失日模拟成交。';return}
    validate(out,p,part,t,table,fmt,origin);
   }catch(e){console.error(e);out.textContent='行情或评分读取失败，请重试'}finally{run.disabled=false}
  };return;
 }
 const v=E.score(t,rows.at(-1),true,slots),prev=rows.length>1?E.score(t,rows.at(-2),true,slots):null;
 body.innerHTML='<section>'+header()+'<p><a href="#macro/scores">‹ 全部评分</a>　'+v.day+' · '+(v.actual?'当日留档':'历史估算')+' · '+labels.find(x=>x[0]===t.mode)[1]+'</p><div class="mqGrid">'+[['研究评分',fmt(v.score)],['覆盖率',fmt(v.confidence)+'%'],['方向估值',fmt(v.points[0])],['基本面估值',fmt(v.points[1])]].map(([s,n])=>'<div>'+s+'<strong>'+n+'</strong></div>').join('')+'</div>'+currentUse()+note+
 '<div class="mcLine"><h3>宏观评分走势</h3>'+select('mqDays',[20,60,120,252].map(n=>[String(n),n+' 日']),'60')+'</div><div id="mqPlot"></div>'+
 table(['维度','评分','实际权重','贡献变化'],E.labels.map((s,i)=>[s,heat(v.groups[i]),fmt(v.weights[i])+'%',signed(prev?v.factors.reduce((sum,r,j)=>sum+(r.g===i?r.impact-prev.factors[j].impact:0),0):null)]))+
 '<h3>因子明细</h3>'+table(['因子','方向','观测期数','数据日期','评分','分配权重','贡献','状态'],v.factors.map(r=>[r.name,r.sign>0?'正向':'反向',r.period||'水平',esc(packet.meta[r.key]?.[0]||'—'),heat(r.value),fmt(r.weight)+'%',signed(r.impact),!r.weight?'停用':r.value==null?'缺数据或历史不足':!v.ok?'覆盖不足':'参与计算']))+'</section>';bind();
 function graph(){const a=rows.slice(-get('mqDays').value);if(a.length>1)plot(get('mqPlot'),a.map(x=>x[0]),[a.map(x=>E.score(t,x,false,slots).score)],'日')}
 get('mqDays').onchange=graph;graph();
}
// Choose the end before slicing so a trailing mismatch never shortens the window.
export function commonWindow(rows,calendar,n){
 const sessions=new Set(calendar);
 let end=rows.length;
 while(end&&!sessions.has(rows[end-1][0]))end--;
 return rows.slice(Math.max(0,end-n),end);
}
function validate(out,p,rows,t,table,fmt,origin){
 const bars=new Map(lab.data[p].rows.map(b=>[b[0],b])),tech=new Map(dataset[p].map(r=>[r[0],r]));
 const model=origin?.facts.config||config;
 const cfg={...structuredClone(model),curves:model.curves||identityCurves,cutoff:model.cutoff??70},params={...(origin?.facts.params||lab.params)};
 const size=params.lots;
 const obs=rows.map(r=>{
  const [day]=r,bar=bars.get(day),row=tech.get(day);
  if(!bar||!row||row[1]!==bar[1])return null;
  const history=studyBars(bar[1],day);
  const technical=[...(independent(cfg)||cfg.tech?history?modelBars(history,cfg):Array(7).fill(null):row[2]),...extraScores(cfg,history,p,day)];
  const m=MacroEngine.score(t,r,false,cfg.weights),points=[...m.points,...technical];
  const calc=missing=>evaluate({context:{product:p,day,code:bar[1],bars:history},points:missing?[50,50,...technical]:points,extra:cfg.extra||[],stops:[]},cfg.weights,cfg.curves,cfg);
  const a=calc(true),c=calc(!m.ok);
  return {day,code:bar[1],bar,m,a,c,points};
 });
 if(obs.length<21){out.textContent='仅有 '+obs.length+' 天，至少需要 21 个连续交易日。';return}
 if(obs.includes(null)){out.textContent='评分与主力行情交易日不一致，请同步行情或缩短区间。';return}
 const names=['A 中性宏观','B 仅宏观','C 技术＋宏观','D 方向过滤','E 动态手数'];
 const runs=names.map((label,j)=>{
  const series=obs.map(({day,code,bar,m,a,c,points})=>{
   const score=[a.score,m.score,c.score,a.score,a.score][j],dir=Math.sign(score-50)*Math.sign(m.score-50);
   return {day,code,bar,source:label,points:j===2?points:[50,50,...points.slice(2)],score,complete:j===1?m.ok:j===2?c.complete:a.complete,signal:j===3&&dir<0?'Neutral':signal(score,cfg.cutoff),macroLots:j===4?Math.min(params.budget?size:size+1,Math.max(0,size+dir)):size};
  });
  return {label,series,r:axMetrics(series,params)};
 });
 if(origin)runs.push({label:'原复盘',series:origin.series,r:axMetrics(origin.series,params)});
 const lo=obs[0].day,hi=obs.at(-1).day;
 const validDays=obs.filter(o=>o.m.ok).length;
 const usable=r=>!r.unfilled.length&&r.equity.length===obs.length&&r.equity.every(v=>v>0);
 const comparable=validDays>0&&[runs[0].r,runs[2].r].every(r=>usable(r)&&r.trades.length);
 const warning=!comparable?'有效宏观样本或完整成交不足，无法判断相对表现。':'C 相对 A 收益变化 '+fmt(runs[2].r.rate-runs[0].r.rate)+' 个百分点，回撤变化 '+fmt(runs[2].r.dd-runs[0].r.dd)+' 个百分点。';
 out.innerHTML='<div class="mqApplied">'+modelName(cfg)+' · 覆盖合格 '+validDays+' / '+obs.length+' 日 · '+(rows.some(r=>!r[1])?'含估算，仅供研究':'连续留档')+'<br>'+warning+'</div><p class="mcNote">'+lo+' 至 '+hi+' · '+obs.length+' 日 · 留档 '+rows.filter(r=>r[1]).length+' 日 · 初始 '+params.capital+' 元 · 往返 '+params.fee+' 基点。'+sizingText(params)+' · 信号线 '+cfg.cutoff+' / '+(100-cfg.cutoff)+'。A–D 同仓位规则，D 剔除逆向信号，E 同向加一手、逆向减一手，预算模式受上限限制。</p>'+
 table(['策略','交易','胜率 %','收益率 %','最大回撤 %','夏普','状态'],runs.map(({label,r})=>[label,r.trades.length,fmt(r.win),fmt(r.rate),fmt(r.dd),fmt(r.sharpe),!usable(r)?(r.unfilled.length?'未完整成交':'权益耗尽'):r.trades.length?'完成':'无交易']))+'<div id="mqCurve"></div>';
 returnChart(out.querySelector('#mqCurve'),{[p]:runs.map(x=>curveRun(x.label,x.series,x.r))});
 function rank(a){
  const sorted=a.map((v,i)=>({v,i})).sort((x,y)=>x.v-y.v),r=[];
  for(let i=0,j;i<a.length;i=j){j=i+1;while(j<a.length&&sorted[j].v===sorted[i].v)j++;for(let k=i;k<j;k++)r[sorted[k].i]=(i+j-1)/2}
  return r;
 }
 function corr(a,b){
  if(a.length<3)return '—';
  const x=axMean(a),y=axMean(b),s=a.map((v,i)=>(v-x)*(b[i]-y));
  const den=Math.sqrt([a,b].reduce((d,v,i)=>d*v.reduce((z,n)=>z+(n-(i?y:x))**2,0),1));
  return den?(s.reduce((z,v)=>z+v,0)/den).toFixed(3):'—';
 }
 const ic=[5,10,20,60].map(n=>{
  const a=[],b=[],groups=[[],[],[]];
  for(let i=0;i+n<obs.length;i++){
   const x=obs[i],o=obs[i+1].bar,e=obs[i+n].bar;
   if(!x.m.ok||obs.slice(i+1,i+n+1).some(v=>v.code!==x.code)||!(o[2]>0&&e[5]>0&&o[6]>0&&e[6]>0))continue;
   const price=DaySession.day?DaySession.entry(x,o[0])?.[0]:o[2];if(!(price>0))continue;const ret=100*(e[5]/price-1);
   a.push(x.m.score);b.push(ret);groups[x.m.score<40?0:x.m.score>60?2:1].push(ret);
  }
  return [n+' 日',a.length,corr(a,b),corr(rank(a),rank(b)),...groups.map(g=>g.length?fmt(axMean(g))+'%':'—')];
 });
 out.insertAdjacentHTML('beforeend','<h3>宏观分与未来收益</h3><p class="mcNote">次日开盘至第 N 日收盘，剔除跨合约、覆盖不足样本。分组为未扣成本的平均价格涨跌幅，样本可能重叠。</p>'+table(['周期','样本','IC','秩 IC','低于 40','40 至 60','高于 60'],ic));
 const {series,r}=runs[2];
 if(!usable(r))return;
 const facts={product:p,range:[lo,hi],params,config:cfg,version:'macro-v1',macroTemplate:t,market:account.generation||'local',net:r.net,dd:r.dd,win:r.win,count:r.trades.length,samples:series.map(axSnapshot),attribution:{}};
 const review=document.createElement('button');review.id='mqReview';review.textContent='带入 C 组复盘';
 review.onclick=()=>{lab.macroRun=facts;location.hash='lab/'+p+'/macroRun'};out.append(review);
 if(!comparable)return;
 noteForm(out,facts,r.trades,null);
 $('noteTitle').value=p+' · 宏观增量验证 · '+hi;
 $('hypothesis').value='C 相对 A 收益率变化 '+fmt(r.rate-runs[0].r.rate)+' 个百分点，最大回撤变化 '+fmt(r.dd-runs[0].r.dd)+' 个百分点。含估算 '+rows.filter(x=>!x[1]).length+' 日。';
 $('experiment').value='固定模板和成本，用后续连续留档数据复测。';
}

