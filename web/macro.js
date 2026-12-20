const num=x=>Number.isFinite(x)?x.toLocaleString('zh-CN',{maximumFractionDigits:5}):'—';
const period=(d,f)=>!d?'—':f==='月'?d.slice(0,7):f==='季'?d.slice(0,4)+' Q'+Math.ceil(+d.slice(5,7)/3):d;
const when=t=>t?t.slice(0,16).replace('T',' '):'—';
const colors=['#235ac1','#c47316'];
const group=k=>/^stock_|^SHFE_|^LME_/.test(k)?'库存仓单':/^(long|short)_/.test(k)?'会员持仓':
 /^(DFII10|DGS10|DFF|DTWEXBGS|DEXCHUS|SHIBOR_|CN_RRR)/.test(k)?'利率汇率':
 /^(WCE|WRE|WPU|GLD|GOLD)/.test(k)?'能源与黄金':/^(M[012]|CN_TSF)/.test(k)?'货币信用':
 /^(PPI|CPI|T10YIE)/.test(k)?'通胀':'经济增长';
const change=m=>{
 const [a,b]=m.values;
 if(b==null||a==null)return '—';
 const v=+(a-b).toFixed(6);
 return '<span class="'+(v>0?'mcUp':v<0?'mcDown':'')+'">'+(v>0?'+':'')+num(v)+(m.unit==='%'?' pp':'')+'</span>';
};
function linked(p){
 const direct=['stock_','long_','short_','SHFE_','LME_'].map(k=>k+p);
 let keys='PMI_M IND_Y PPI_Y EXPORT_Y DEXCHUS M2_Y';
 if(['AU','AG','PT','PD'].includes(p))keys='DFII10 DTWEXBGS DEXCHUS T10YIE GLD GOLD_OZ_CN';
 if(['SC','FU','LU','BU','PG','TA','EB','PX','BR','PP','V','L','EG','PL','BZ'].includes(p))keys='WCESTUS1 WRESTUS1 WPULEUS3 DEXCHUS DTWEXBGS PMI_M';
 if(['IC','IF','IH','IM'].includes(p))keys='PMI_M PMI_N CN_TSF M2_Y SHIBOR_1W CN_RRR IND_Y DEXCHUS';
 if(['T','TL','TF','TS'].includes(p))keys='SHIBOR_ON SHIBOR_1W SHIBOR_3M CN_RRR CPI_Y PPI_Y CN_TSF M2_Y DGS10';
 if(['A','B','M','P','Y','RM','OI','C','CS','SR','CF','JD','LH','AP','CJ','PK','RR','RS'].includes(p))keys='CPI_Y IMPORT_Y EXPORT_Y DEXCHUS DTWEXBGS';
 return [...direct,...keys.split(' ')];
}
function stats(ys){
 const avg=ys.reduce((s,v)=>s+v,0)/ys.length;
 const sd=Math.sqrt(ys.reduce((s,v)=>s+(v-avg)**2,0)/ys.length);
 return {sd,z:sd?ys.map(y=>(y-avg)/sd):[]};
}
function plot(el,dates,lines,freq,raw=lines){
 const n=dates.length,flat=lines.flat(),hi=Math.max(...flat),lo=Math.min(...flat);
 const pad=(hi-lo)*.08||Math.max(.1,Math.abs(hi)*.01),max=hi+pad,min=lo-pad;
 const times=dates.map(Date.parse),x=i=>100*(times[i]-times[0])/(times[n-1]-times[0]),y=v=>100*(max-v)/(max-min);
 const tick=v=>Math.abs(v)>=1e6?num(+(v/1e6).toFixed(2))+'M':num(+v.toFixed(3));
 const grid=[0,25,50,75,100];
 el.innerHTML='<div class="mcRead"></div><div class="mcFrame"><div class="mcY">'+grid.map(t=>'<span>'+tick(max-t/100*(max-min))+'</span>').join('')+'</div><div class="mcGraph" role="slider" tabindex="0" aria-label="历史日期，左右键移动" aria-valuemin="1" aria-valuemax="'+n+'">'+
 '<svg class="mxPlot" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+grid.map(t=>'<path d="M0 '+t+'H100" stroke="#dfe6f0" vector-effect="non-scaling-stroke"/>').join('')+
 lines.map((ys,j)=>'<polyline points="'+ys.map((v,i)=>x(i)+','+y(v)).join(' ')+'" fill="none" stroke="'+colors[j]+'" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>').join('')+'</svg><i></i>'+lines.map((_,j)=>'<b style="background:'+colors[j]+'"></b>').join('')+'</div></div>'+
 '<div class="mcDates">'+[0,Math.floor(n/2),n-1].map((i,j)=>'<span>'+(j===1&&(n<4||x(i)<30||x(i)>70)?'':period(dates[i],freq))+'</span>').join('')+'</div>';
 const g=el.querySelector('.mcGraph'),read=el.querySelector('.mcRead');
 let idx=n-1;
 function show(i){
  idx=Math.max(0,Math.min(n-1,i));
  g.querySelector('i').style.left=x(idx)+'%';
  g.querySelectorAll('b').forEach((b,j)=>{b.style.left=x(idx)+'%';b.style.top=y(lines[j][idx])+'%'});
  read.innerHTML=period(dates[idx],freq)+raw.map((ys,j)=>'<strong style="color:'+colors[j]+'">'+num(ys[idx])+'</strong>').join('');
  g.setAttribute('aria-valuenow',idx+1);g.setAttribute('aria-valuetext',read.innerText);
 }
 function point(e){
  const rect=g.getBoundingClientRect(),pos=100*(e.clientX-rect.left)/rect.width;
  let best=0;for(let i=1;i<n;i++)if(Math.abs(x(i)-pos)<Math.abs(x(best)-pos))best=i;
  show(best);
 }
 g.onpointerdown=g.onpointermove=point;
 g.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();show(idx+(e.key==='ArrowLeft'?-1:1))}};
 show(idx);
}
export function openCenter(host,{items,logs=[],superuser=false},{universe,favorites,defaults,profileStore,escapeHtml:esc,table,refresh}){
 const byKey=new Map(items.map(m=>[m.key,m])),sources=[...new Set(items.map(m=>m.source))];
 const available=m=>m?.status==='正常'&&m.visible&&m.count>0;
 const eligible=items.filter(m=>available(m)&&m.count>=2);
 const history=k=>MQ.series(k);
 const options=(arr,v)=>arr.map(([k,l])=>'<option value="'+esc(k)+'" '+(k===v?'selected':'')+'>'+esc(l)+'</option>').join('');
 const pills=(arr,current)=>arr.map(([k,l])=>'<button data-value="'+k+'" aria-pressed="'+(k===current)+'">'+esc(l)+'</button>').join('');
 const pref='cta-macro-pins-v1';
 let pins;
 try{pins=JSON.parse(profileStore.getItem(pref))}catch{}
 if(!Array.isArray(pins))pins=['DFII10','DTWEXBGS','DEXCHUS','T10YIE','PMI_M','CN_TSF','SHIBOR_1W','WCESTUS1','WPULEUS3','DGS10'];
 pins=pins.filter(k=>byKey.has(k));
 const contracts=new Map();
 for(const q of universe)if(!contracts.has(q.product)||q.dominant)contracts.set(q.product,q);
 const symbols=[...new Set([...favorites,...contracts.keys()])].filter(k=>contracts.has(k));
 const name=p=>defaults[p]||contracts.get(p)?.name?.replace(/\d+$/,'')||p;
 const hash=location.hash.split('/'),page=['scores','templates','environment','validate','product','compare','quality'].includes(hash[1])?hash[1]:'overview';
 if(page==='quality'&&!superuser){location.replace('#macro');return}
 const chosen=symbols.includes(hash[2])?hash[2]:symbols[0];
 const bad=items.filter(m=>m.status!=='正常');
 host.innerHTML='<div id="mc"><div class="mcTop"><h1>宏观数据中心</h1><div>'+(superuser?'最近检查 '+when(logs[0]?.checked):'')+' <button id="mxRefresh" aria-label="重新读取数据" title="重新读取数据">↻</button></div></div>'+
 '<nav class="mcTabs" aria-label="宏观数据">'+[['overview','市场概览'],['scores','品种宏观'],['compare','指标分析'],['validate','模型验证']].map(([k,l])=>'<a href="#macro'+(k==='overview'?'':'/'+k)+'" '+(({environment:'overview',product:'scores'}[page]||page)===k?'aria-current="page"':'')+' aria-label="'+l+'"><span>'+l+'</span><b aria-hidden="true">'+({overview:'概览',scores:'评分',environment:'环境',templates:'模板',validate:'验证',product:'品种',compare:'对比',quality:'质量'})[k]+'</b></a>').join('')+'</nav><div id="mcBody"></div></div>';
 const root=host.querySelector('#mc'),find=id=>root.querySelector('#'+id),body=find('mcBody');
 const tools=find('mxRefresh'),nav=root.querySelector('.mcTabs');
 const bar=document.createElement('div');bar.className='mqNav';nav.before(bar);bar.append(nav,tools);
 tools.onclick=refresh;
 const sub=['overview','environment'].includes(page)?[['overview','概览'],['environment','市场环境']]:['scores','product'].includes(page)?[['scores','宏观评分'],['product','品种观察']]:[];
 if(sub.length)bar.insertAdjacentHTML('afterend','<div class="routeStrip">'+sub.map(([k,l])=>'<a href="#macro/'+k+'" '+(page===k?'aria-current="page"':'')+'>'+l+'</a>').join('')+'</div>');
 if(['templates','quality'].includes(page)){bar.hidden=true;root.querySelector('h1').textContent=page==='templates'?'宏观配置':'数据质量'}
 if(!items.length){body.innerHTML='<section>暂未采集到数据，请稍后刷新。</section>';return}
 const note='<p class="mcNote">较上期为两次观测之差，百分比指标以百分点（pp）表示。'+(items.some(m=>!m.visible)?'内部指标限授权账号查看。':'')+'</p>';
 function toggle(k){
  pins=pins.includes(k)?pins.filter(i=>i!==k):[k,...pins];
  profileStore.setItem(pref,JSON.stringify(pins));
 }
 function pin(k){return pins.includes(k)?'★ 已关注':'☆ 关注'}
 async function expand(box,m){
  if(!box.open||box.dataset.loaded)return;
  box.dataset.loaded='1';
  const target=box.querySelector('.mxDetail');
  target.innerHTML='<div class="mcLine"><span>'+esc(m.key)+' · '+period(m.start,m.freq)+' 至 '+period(m.end,m.freq)+' · '+num(m.count)+' 期</span><span><button class="mcPin">'+pin(m.key)+'</button>'+(eligible.includes(m)?'<a href="#macro/compare/'+m.key+'">加入对比 →</a>':'')+'</span></div>';
  target.querySelector('.mcPin').onclick=e=>{toggle(m.key);e.target.textContent=pin(m.key);if(find('mcFocus')){focus();if(find('mcGroup').querySelector('[data-value=star][aria-pressed=true]'))find('mxSearch').dispatchEvent(new Event('input'))}};
  if(!m.visible){target.insertAdjacentHTML('beforeend','<p>原始数据限内部授权账号查看。</p>');return}
  if(!m.count||m.count===1){target.insertAdjacentHTML('beforeend','<p>'+(m.count?'目前仅有 1 期，后续发布后生成曲线。':'暂无记录')+'</p>');return}
  const area=document.createElement('div');target.append(area);area.textContent='加载走势…';
  try{
   const rows=await history(m.key);
   if(rows.length<2)throw Error();
   const limits=[...new Set([20,60,120,360].map(n=>Math.min(n,rows.length)))];
   area.innerHTML='<div class="mcLine"><select aria-label="历史区间">'+options(limits.map(n=>[String(n),'近 '+n+' 期']))+'</select><span>单位 · '+esc(m.unit)+'</span></div><div class="mcStats"></div><div class="mcChart"></div><div class="mcHistory"></div>';
   const sel=area.querySelector('select');
   function redraw(){
    const sliced=rows.slice(0,+sel.value),points=[...sliced].reverse();
    const values=points.map(r=>r[1]),v=values.at(-1);
    const pct=100*values.reduce((n,x)=>n+(x<v?1:x===v?.5:0),0)/values.length;
    area.querySelector('.mcStats').innerHTML='区间低点 <b>'+num(Math.min(...values))+'</b>　高点 <b>'+num(Math.max(...values))+'</b>　末值分位 <b>'+pct.toFixed(1)+'%</b>';
    plot(area.querySelector('.mcChart'),points.map(r=>r[0]),[points.map(r=>r[1])],m.freq);
    area.querySelector('.mcHistory').innerHTML='<details><summary>历史明细</summary>'+table(['所属期','数值','本版入库时间'],sliced.map(([d,v,t])=>[period(d,m.freq),num(v),when(t)]))+'</details>';
   }
   sel.onchange=redraw;redraw();
  }catch{area.textContent='读取失败，收起后重试';delete box.dataset.loaded}
 }
 function rows(el,list){
  el.innerHTML=list.length?'<div class="mcRow mcHead"><span>指标 / 类型</span><span>最新值</span><span>较上期</span><span>所属期</span><span>状态</span></div>'+list.map(m=>'<details class="mxItem" data-key="'+m.key+'"><summary class="mcRow"><span><b>'+esc(m.name)+'</b><small>'+esc(m.source)+' · '+m.freq+'频</small><small class="mcMobilePeriod">'+period(m.end,m.freq)+'</small></span><span>'+(m.visible?num(m.values[0]):'内部')+'<small>'+(m.visible?esc(m.unit):'')+'</small></span><span>'+change(m)+'</span><span>'+period(m.end,m.freq)+'</span><span class="'+(m.status==='正常'?'':'mxBad')+'">'+esc(m.status==='正常'&&m.count===1?'仅1期':m.status)+' ›</span></summary><div class="mxDetail"></div></details>').join(''):'<p>没有匹配的指标</p>';
  el.querySelectorAll('.mxItem').forEach((box,i)=>box.ontoggle=()=>expand(box,list[i]));
 }
 function focus(){
  const el=find('mcFocus'),list=pins.map(k=>byKey.get(k)).filter(available).slice(0,6);
  el.innerHTML=list.length?list.map(m=>'<button class="mcTile" data-key="'+m.key+'"><span>'+esc(m.name)+'</span><strong>'+num(m.values[0])+' <small>'+esc(m.unit)+'</small></strong><span>'+change(m)+'<small>'+period(m.end,m.freq)+'</small></span><svg viewBox="0 0 108 38" aria-hidden="true"></svg></button>').join(''):'<p>展开下方指标，点击「关注」加入概览。</p>';
  el.querySelectorAll('button').forEach((btn,i)=>{
   const m=list[i];btn.onclick=()=>goItem(m.key);
   if(m.count<2)return;
   (m.spark?.length?Promise.resolve(m.spark.map(v=>[null,v])):history(m.key)).then(rs=>{
    const v=rs.slice(0,20).reverse().map(r=>r[1]),lo=Math.min(...v),hi=Math.max(...v);
    const path=v.map((y,i)=>[2+104*i/Math.max(1,v.length-1),hi===lo?19:35-32*(y-lo)/(hi-lo)].join(',')).join(' ');
    btn.querySelector('svg').innerHTML='<polygon points="2,38 '+path+' 106,38" fill="#eef4ff"/><polyline points="'+path+'" fill="none" stroke="#376eca" stroke-width="1.8" stroke-linejoin="round"/>';
   }).catch(()=>{btn.querySelector('svg').remove()});
  });
 }
 let goItem;
 function overview(){
  body.innerHTML='<div class="mcLine mcIntro"><strong>重点关注</strong>'+(superuser?'<a href="#macro/quality">'+sources.length+' 类数据 · '+items.length+' 项指标 · '+(bad.length?bad.length+' 项异常':'更新正常')+' ›</a>':'<span>'+items.length+' 项指标</span>')+'</div><div id="mcFocus"></div>'+
   '<section class="mxPane"><div class="mcLine"><strong>指标库</strong><span id="mcCount"></span></div>'+
   '<div class="mxControls"><input type="search" id="mxSearch" placeholder="指标、代码或品种" aria-label="搜索指标或品种"><select id="mxSource" aria-label="数据类型"><option value="">全部数据类型</option>'+options(sources.map(s=>[s,s]))+'</select><select id="mxFilter" aria-label="更新状态"><option value="">全部状态</option><option value="bad">异常 '+bad.length+'</option><option value="ok">正常</option></select></div>'+
   '<div class="mcPills" id="mcGroup"></div><div id="mxList"></div><div id="mcPages"></div>'+note+'</section>';
  let category='',index=0;
  const cats=[['','全部'],['star','我的关注'],...[...new Set(items.map(m=>group(m.key)))].map(g=>[g,g])];
  const search=find('mxSearch'),source=find('mxSource'),status=find('mxFilter');
  const aliases=new Map();
  for(const symbol of symbols)for(const key of linked(symbol))aliases.set(key,(aliases.get(key)||'')+' '+symbol+' '+name(symbol));
  const eligible=m=>(!category||(category==='star'?pins.includes(m.key):category===group(m.key)))&&(!source.value||source.value===m.source)&&(!status.value||(status.value==='ok')===(m.status==='正常'));
  search.suggestions=()=>items.filter(eligible).map(m=>[m.key,m.name,m.key,m.source+' '+(aliases.get(m.key)||'')]);
  function render(){
   const q=search.value.toLowerCase().trim();
   const list=items.filter(m=>eligible(m)&&[m.key,m.name,m.source,aliases.get(m.key)].join(' ').toLowerCase().includes(q));
   const pages=Math.max(1,Math.ceil(list.length/20));index=Math.min(index,pages-1);
   find('mcCount').textContent=list.length+' 项';
   find('mcGroup').innerHTML=pills(cats,category);
   rows(find('mxList'),list.slice(index*20,index*20+20));
   find('mcPages').innerHTML=pages>1?'<button '+(!index?'disabled':'')+'>上一页</button><span>'+(index+1)+' / '+pages+'</span><button '+(index===pages-1?'disabled':'')+'>下一页</button>':'';
   find('mcPages').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{index+=i?1:-1;render();find('mcGroup').scrollIntoView({block:'start'})});
  }
  goItem=k=>{
   category=source.value=status.value='';search.value=k;index=0;render();
   const box=[...find('mxList').querySelectorAll('details')].find(b=>b.dataset.key===k);if(box){box.open=true;find('mxSearch').scrollIntoView({block:'start'})}
  };
  for(const el of [search,source,status])el.oninput=()=>{index=0;render()};
  find('mcGroup').onclick=e=>{if(e.target.tagName==='BUTTON'){category=e.target.dataset.value;index=0;render()}};
  focus();render();
 }
 function product(){
  if(!chosen){body.innerHTML='<section>暂无主力品种，请检查行情数据。</section>';return}
  const q=contracts.get(chosen),list=linked(chosen).map(k=>byKey.get(k)).filter(Boolean);
  const direct=m=>/^(stock|long|short)_/.test(m.key);
  const own=list.filter(direct),context=list.filter(m=>!direct(m));
  const ranks=own.filter(m=>/^(long|short)_/.test(m.key)),net=ranks.length===2&&ranks.every(available)&&ranks[0].end===ranks[1].end?ranks[0].values[0]-ranks[1].values[0]:null;
  body.innerHTML='<section class="mxPane"><div class="mcLine"><select id="mcProduct" aria-label="观察品种">'+options(symbols.map(p=>[p,(favorites.includes(p)?'★ ':'')+name(p)+' · '+p]),chosen)+'</select><a href="#contract/'+encodeURIComponent(q.code)+'">'+esc(q.code)+' 评分详情 →</a></div>'+
   '<div class="mcPills" id="mcWatch">'+pills(symbols.filter(p=>favorites.includes(p)).map(p=>[p,name(p)]),chosen)+'</div>'+
   '<div class="mcLine mcIntro"><strong>仓单与持仓</strong>'+(net!=null?'<a href="#macro/compare/long_'+chosen+'/short_'+chosen+'">多空持仓对比 →</a>':'')+'</div>'+
   (net!=null?'<div class="mcNet">前 20 多头合计 − 前 20 空头合计 <strong class="'+(net>0?'mcUp':net<0?'mcDown':'')+'">'+(net>0?'+':'')+num(net)+' 手</strong> · '+ranks[0].end+'</div>':'')+'<div id="mcOwn"></div></section>'+
   '<section class="mxPane"><div class="mcLine mcIntro"><strong>关联宏观指标</strong><span>仅供观察，不计入评分</span></div><div id="mcContext"></div>'+note+'</section>';
  if(own.length)rows(find('mcOwn'),own);else find('mcOwn').textContent='该品种暂无仓单或完整的会员排名。';
  rows(find('mcContext'),context);
  find('mcProduct').onchange=e=>location.hash='macro/product/'+e.target.value;
  find('mcWatch').onclick=e=>{if(e.target.dataset.value)location.hash='macro/product/'+e.target.dataset.value};
 }
 function compare(){
  const pool=eligible.filter(m=>eligible.some(o=>o!==m&&o.freq===m.freq));
  if(!pool.length){body.innerHTML='<section>暂无同频且至少两期的可用指标。</section>';return}
  body.innerHTML='<section class="mxPane"><div class="mcPair"><label>指标 A<select id="mcA"></select></label><label>指标 B · 同频<select id="mcB"></select></label></div>'+
   '<div class="mcLine mcIntro"><div class="mcPills" id="mcRange"></div><select id="mcMode" aria-label="比较方式"><option value="z">标准化</option><option value="raw">原始值</option></select></div><div id="mcResult"></div></section>';
  const a=find('mcA'),b=find('mcB'),mode=find('mcMode'),target=find('mcResult');
  const opts=arr=>arr.map(m=>[m.key,m.name+' · '+m.freq+'频']);
  a.innerHTML=options(opts(pool),hash[2]||'DFII10');
  let limit=60,run=0;
  function choose(preferred){
   const left=byKey.get(a.value),others=pool.filter(m=>m!==left&&m.freq===left.freq);
   const mate=/^(long|short)_/.test(a.value)?a.value.replace(/^(long|short)_/,a.value.startsWith('long_')?'short_':'long_'):'';
   const pick=others.find(m=>m.key===preferred)||others.find(m=>m.key===mate)||others.find(m=>m.unit===left.unit)||others[0];
   b.innerHTML=options(opts(others),pick.key);draw();
  }
  async function draw(){
   const id=++run,left=byKey.get(a.value),right=byKey.get(b.value);
   const same=left.unit===right.unit&&(left.unit!=='交易所原单位'||left.key===right.key);
   mode.options[1].disabled=!same;if(!same)mode.value='z';
   find('mcRange').innerHTML=pills([20,60,120,360].map(n=>[String(n),n+'期']),String(limit));
   target.textContent='正在对齐历史数据…';
   try{
    const [l,r]=await Promise.all([history(left.key),history(right.key)]);
    if(id!==run)return;
    const map=new Map(r.map(row=>[row[0],row[1]])),aligned=l.filter(row=>map.has(row[0])).slice(0,limit).reverse();
    if(aligned.length<2){target.textContent='共同观测不足两期，请更换指标。';return}
    const dates=aligned.map(row=>row[0]),values=[aligned.map(row=>row[1]),dates.map(d=>map.get(d))],z=values.map(v=>stats(v).z);
    const valid=z.every(v=>v.length);
    if(!valid&&mode.value==='z'){target.textContent='区间内存在恒定序列，无法标准化。请更换区间或指标。';return}
    const corr=valid?z[0].reduce((s,v,i)=>s+v*z[1][i],0)/dates.length:null;
    target.innerHTML='<div class="mcSummary"><span>共同观测 <b>'+dates.length+' 期</b></span><span>水平相关系数 <b>'+(dates.length>=10&&valid?corr.toFixed(3):'—')+'</b></span><span>'+(mode.value==='z'?'纵轴 · 标准差':'纵轴 · '+esc(left.unit))+'</span></div>'+
     '<div class="mcLegend">'+[left,right].map((m,i)=>'<span style="color:'+colors[i]+'">● '+esc(m.name)+'（'+esc(m.unit)+'）</span>').join('')+'</div><div class="mcChart"></div><p class="mcNote">仅比较相同所属期，不补缺值。光标显示原始值。'+(mode.value==='z'?'各序列按所选区间去均值后除以标准差。':'')+'不足 10 期不计算相关系数。</p>'+
     '<details class="mcHistory"><summary>对照明细</summary>'+table(['所属期','A · '+esc(left.unit),'B · '+esc(right.unit)],dates.map((d,i)=>[period(d,left.freq),num(values[0][i]),num(values[1][i])]).reverse())+'</details>';
    plot(target.querySelector('.mcChart'),dates,mode.value==='z'?z:values,left.freq,values);
   }catch{if(id===run)target.textContent='未能读取历史数据，请切换指标重试。'}
  }
  a.onchange=()=>choose(b.value);b.onchange=mode.onchange=draw;
  find('mcRange').onclick=e=>{if(e.target.dataset.value){limit=+e.target.dataset.value;draw()}};
  choose(hash[3]||'DGS10');
 }
 function quality(){
  const sparse=items.filter(m=>m.count<20);
  body.innerHTML='<section class="mxPane"><div class="mcSummary"><span>数据类型 <b>'+sources.length+'</b></span><span>指标 <b>'+items.length+'</b></span><span>历史记录 <b>'+num(items.reduce((s,m)=>s+m.count,0))+'</b></span></div>'+
   '<div class="mcLine mcIntro"><strong>采集状态</strong><span>北京时间 07:30 / 12:30 / 19:30</span></div>'+
   sources.map(s=>{
    const ms=items.filter(m=>m.source===s),n=ms.filter(m=>m.status!=='正常').length;
    return '<details class="mcSource"><summary><span>'+esc(s)+'</span><span>'+ms.length+' 项</span><span>'+when(ms.map(m=>m.checked).sort().at(-1)).slice(5)+'</span><span class="'+(n?'mxBad':'')+'">'+(n?n+' 异常':'正常')+' ›</span></summary><div></div></details>';
   }).join('')+'<p class="mcNote">时间为最近检查时间。日、周、月、季数据分别超过 10、17、76、160 天视为滞后。</p></section>'+
   '<section class="mxPane"><div class="mcPills" id="mcChecks">'+pills([['bad','更新异常 '+bad.length],['short','不足 20 期 '+sparse.length],['log','采集日志']],bad.length?'bad':'short')+'</div><div id="mcIssues"></div></section>';
  root.querySelectorAll('.mcSource').forEach((box,i)=>box.ontoggle=()=>{if(box.open&&!box.dataset.loaded){rows(box.querySelector('div'),items.filter(m=>m.source===sources[i]));box.dataset.loaded='1'}});
  const issues=find('mcIssues');
  function check(v){
   find('mcChecks').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.value===v));
   if(v==='log')issues.innerHTML=table(['检查时间','任务','新增或修订','结果'],logs.map(l=>[when(l.checked),esc(items.find(m=>m.job===l.job)?.source||"指标更新"),l.added,l.ok?'完成':esc(l.message)]));
   else if(v==='bad'&&!bad.length)issues.textContent='所有指标均通过当前时效检查。';
   else rows(issues,v==='bad'?bad:sparse);
  }
  find('mcChecks').onclick=e=>{if(e.target.dataset.value)check(e.target.dataset.value)};
  check(bad.length?'bad':'short');
 }
 const active=nav.querySelector('[aria-current]');
 if(active)nav.scrollLeft=Math.max(0,active.offsetLeft-nav.offsetLeft-(nav.clientWidth-active.offsetWidth)/2);
 if(['scores','environment','templates','validate'].includes(page)){
  body.innerHTML='<section role="status">读取宏观评分…</section>';
  if(page!=='templates')MQ.warm().catch(()=>{});
  import('/macro-workspace.js?v=ds32').then(mod=>mod.render({body,page,hash,symbols,name,chosen,esc,table,options,plot,period,items,refresh})).catch(e=>{console.error(e);body.innerHTML='<section>宏观评分读取失败，请稍后刷新。</section>'});
 }else {
  ({overview,product,compare,quality})[page]();
  if(page==='overview'&&!navigator.connection?.saveData&&!/2g/.test(navigator.connection?.effectiveType||'')){
   const idle=window.requestIdleCallback||((fn)=>setTimeout(fn,150));
   idle(()=>{if(body.isConnected&&!document.hidden)Promise.all([import('/macro-workspace.js?v=ds32'),MQ.warm()]).catch(()=>{})});
  }
 }
}
