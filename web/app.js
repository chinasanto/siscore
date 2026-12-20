const $=id=>document.getElementById(id);
let universe=[], saved={}, favorites=[];
try{const prefs=JSON.parse(profileStore.getItem('cta-execution-v1')||'{}');saved=prefs.saved||{};favorites=prefs.favorites||[];}catch{}
const defaults={AU:'黄金',FU:'燃料油',AG:'白银',CU:'沪铜',IF:'沪深300',IH:'上证50',IC:'中证500',IM:'中证1000',TS:'2年期国债',TF:'5年期国债',T:'10年期国债',TL:'30年期国债'};
if(!profileStore.getItem('cta-seeded-watch-v1')){
 favorites=[...new Set([...favorites,...Object.keys(defaults).slice(0,siLevel(1)?12:5)])];persist();
 profileStore.setItem('cta-seeded-watch-v1','1');
}
let expanded=false;
let watchOnly=false;
function setScope(flag){watchOnly=flag;$('watch').setAttribute('aria-pressed',flag);$('all').setAttribute('aria-pressed',!flag);board()}
$('watch').onclick=()=>setScope(true);$('all').onclick=()=>setScope(false);
$('qualified').onchange=board;
$('changeSort').onchange=board;
$('rankFilter').onchange=()=>{
 if($('rankFilter').value!=='all'&&$('changeSort').value==='default')$('changeSort').value='abs';
 board();
};
const excelNames=['月内方向判断','基本面逻辑强度','20／40 日均线方向','收盘价站位','5／10／20／40 日均线排列','A 组 · 关键位企稳','B 组 · 放量突破','关键位成交量确认','增仓方向（日线代理）'];
const maxima=[15,10,10,10,10,30,30,5,10];
const groups=['宏观 · 基本面','中观 · 中期趋势','微观 · 短期形态'];
const excelHints=['一个月内核心逻辑明确支持所选方向。','至少一条清晰硬逻辑。','两条均线较上一日同向倾斜。','收盘价同时位于两条均线的对应一侧。','四线依次多头或空头排列。','近三日守住前五日区间边界、触位容差 0.5%，当日实体不超振幅 40%，比较上下影线。','前五日高低差不超区间低点 5%，当日成交量超过五日均量 1.2 倍，顺向实体收盘突破。','日线量价确认：成交量不低于前日，按收盘涨跌计 100／0，其余计 50。','日线代理：增仓上涨计 100，增仓下跌计 0，其余计 50。原表盘口开平性质需另行确认。'];

const current=()=>universe[$('symbol').selectedIndex];
const recordKey=(q,s)=>[q.code,q.day,modelKey(s)==='excel'?'composite':modelKey(s)].join('/');
const key=q=>recordKey(q,config);
// Bars are newest first: open, high, low, close, volume, open interest.
function macroConditions(values){
 const sum=values.reduce((a,b)=>a+b,0);
 return [Math.round((50+50*sum/3)*100)/100, sum>=2?100:sum<=-2?0:50];
}
function initial(q){return {points:[null,null,...modelBars(q.bars,config)],stops:['','']}}

let macroBook={};
try{macroBook=JSON.parse(profileStore.getItem('cta-macro-by-product')||'{}')||{}}catch{}
function effectiveMacro(product,day){
 const entries=macroBook[product]||{};
 const date=Object.keys(entries).filter(d=>d<=day).sort().pop();
 return date?entries[date]:null;
}
function macroInput(q,day,s=config){
 const manual=referenceMacro({...q,day},s,manualMacro(q,day,s));
 if(typeof MQ==='undefined'||s.neutralMacro)return manual;
 return MQ.input(q.product,day,s,manual);
}
function manualMacro(q,day,s=config){
 const custom=effectiveMacro(q.product,day);
 if(custom)return {values:custom,source:'品种设定'};
 const prior=day===q.day?saved[recordKey(q,s)]:null;
 const previous=prior?.manualValues??prior?.points.slice(0,2);
 const neutral=macroConditions([0,0,0]);
 const count=previous?.filter(v=>v!=null).length||0;
 return {missing:neutral.map((_,i)=>previous?.[i]==null),values:neutral.map((v,i)=>previous?.[i]??v),source:['默认中性','部分默认中性','已保存评估'][count]};
}
function macroLabel(m,value){
 if(value==='已停用')return value;
 if(m.missing?.every(Boolean)||m.values.every(v=>v==null))return '缺失';
 return value;
}
function assessment(q){
 const record=saved[key(q)]||initial(q);
 const macro=referenceMacro(q,config,macroInput(q,q.day));
 return {...record,macroMissing:macro.missing,context:q,extra:config.extra||[],points:[...macro.values,...record.points.slice(2,9),...extraScores(config,q.bars,q.product,q.day)]};
}
function renderMacro(){
 for(let i=0;i<3;i++)if($('mc'+i))$('mc'+i).value='0';
 const q=universe.find(q=>q.product===$('macroProduct').value);
 if(!q)return;
 const day=$('macroDay').value;
 const {values,source}=manualMacro(q,day);
 for(let i=0;i<2;i++)$('macro'+i).value=values[i]??'';
 const use=referenceMacro(q,config,macroInput(q,day));
 $('usedMacro').textContent=(defaults[q.product]||q.product)+' · '+use.source+'。模板和验证在「宏观数据」管理，综合权重在下方设置。';
 $('macroNotice').textContent='人工输入 · '+source+'　当前采用 · '+use.source+'（'+use.values.map(x=>x??'缺失').join(' / ')+'）';

}
$('macroProduct').onchange=renderMacro;$('macroDay').onchange=renderMacro;
$('macroForm').onsubmit=e=>{
 e.preventDefault();
 const product=$('macroProduct').value,day=$('macroDay').value;
 if(!product||!day)return;
 const values=[0,1].map(i=>$('macro'+i).value===''?null:$('macro'+i).valueAsNumber);
 const next={...macroBook,[product]:{...macroBook[product],[day]:values}};
 try{profileStore.setItem('cta-macro-by-product',JSON.stringify(next))}catch{$('macroNotice').textContent='未能保存至浏览器。';return}
 macroBook=next;board();renderMacro();$('macroNotice').textContent='已保存 '+product+' · '+day+' 起生效。'+$('macroNotice').textContent;
};
const identityCurves=excelNames.map(()=>[0,50,100]);
function transform(x,curve){
 const segment=x<=50?0:1;
 return curve[segment]+(curve[segment+1]-curve[segment])*(x-50*segment)/50;
}
function persist(){profileStore.setItem('cta-execution-v1',JSON.stringify({saved,favorites}))}
const defaultConfig={weights:maxima.slice(),cutoff:70};
let config=defaultConfig;
let names=excelNames,hints=excelHints;
function groupTotals(w,s=config){return [w[0]+w[1],w[2]+w[3]+w[4],(independent(s)?w[5]+w[6]:Math.max(w[5],w[6]))+w[7]+w[8]]}
function scale(w){return groupTotals(w).reduce((a,b)=>a+b,0)}
function displayedWeights(w){
 const g=groupTotals(w);
 for(const r of config.extra||[])g[r.group]+=r.weight;
 return g.map(v=>rounded(100*v/g.reduce((a,b)=>a+b,0)));
}
function validWeights(w){return Array.isArray(w)&&w.length===9&&w.every(v=>Number.isFinite(v)&&v>=0&&v<=100)&&scale(w)>0}
try{
 const value=JSON.parse(profileStore.getItem('cta-scoring-config'));
 if(value&&validWeights(value.weights)&&Number.isFinite(value.cutoff)&&value.cutoff>=50&&value.cutoff<=100)config=value;
}catch{}

names=ruleLabels(config);hints=hintsFor(config);
const rounded=v=>Math.round(v*100)/100;
function baseEvaluate(r,w=config.weights,curves=config.curves||identityCurves,s=config){
 if(independent(s))return refEvaluate(r,w,curves,s);
 const extra=r.points.length>9?(r.extra??s.extra??[]):[];
 w=w.slice(0,9).concat(extra.map(x=>x.weight));
 curves=curves.slice();while(curves.length<w.length)curves.push([0,50,100]);
 const centered=r.points.slice(0,w.length).map((v,i)=>v===null||r.macroMissing?.[i]?0:(transform(v,curves[i])-50)*w[i]);
 const chosen=Math.abs(centered[5])>=Math.abs(centered[6])?5:6;
 const shape=centered[chosen];

 const sums=[centered[0]+centered[1],centered[2]+centered[3]+centered[4],shape+centered[7]+centered[8]];
 const limits=groupTotals(w,s);
 const slots=[[[0],[1]],[[2],[3],[4]],[[5,6],[7],[8]]];
 extra.forEach((x,k)=>{const g=x.group;sums[g]+=centered[k+9]||0;limits[g]+=x.weight;slots[g].push([9+k])});
 const denom=limits.reduce((a,b)=>a+b,0);
 const ruleDelta=centered.map((v,i)=>i===11-chosen?0:v/denom);
 let filled=0,needed=0;
 const dimensions=slots.map((group,g)=>{
   const active=group.filter(slot=>slot.some(i=>w[i]>0));
   const done=active.filter(slot=>slot.some(i=>w[i]>0&&r.points[i]!==null));
   filled+=done.length;needed+=active.length;
   if(!active.length)return '已停用';
   if(!done.length)return '待评';
   return rounded(50+sums[g]/limits[g])+(done.length<active.length?'（部分）':'');
 });
 const score=filled?rounded(50+sums.reduce((a,b)=>a+b,0)/denom):null;
 const bias=score===null?'待评':score===50?'中性':score>50?'偏多':'偏空';
 const validWeight=w.reduce((total,v,i)=>total+([5,6].includes(i)||!Number.isFinite(r.points[i])?0:v),0)+Math.max(...[5,6].map(i=>Number.isFinite(r.points[i])?w[i]:0));
 return {score,coverage:100*validWeight/denom,dimensions,bias,ruleDelta,chosen,contributions:sums.map((s,g)=>(50*limits[g]+s)/denom),complete:filled===needed,pass:r.stops.every(v=>v==='通过')};
}
const signal=(score,cut)=>score==null?'待评':score===50?'Neutral':score>=cut?'Buy':score<=100-cut?'Sell':'Neutral';
const tag=s=>'<b class="signal '+s+'">'+s+'</b>';
let signalFilter='All';
const sortFields=['综合','微观','中观','宏观'];
const sortMenu=$('changeSort');
for(const field of sortFields){
 sortMenu.add(new Option(field+'从高到低',field+'Desc'));
 sortMenu.add(new Option(field+'从低到高',field+'Asc'));
}
$('lookup').oninput=board;
const sortHeadings=[];
for(const th of document.querySelectorAll('.scoreTable th')){
 const field=th.textContent;
 if(!sortFields.includes(field)&&field!=='日变分')continue;
 const desc=field==='日变分'?'up':field+'Desc';
 const asc=field==='日变分'?'down':field+'Asc';
 const button=document.createElement('button');
 button.textContent=field;
 button.onclick=()=>{sortMenu.value=sortMenu.value===desc?asc:desc;board()};
 th.replaceChildren(button);sortHeadings.push({th,desc,asc});
}
function showChange(row,entry,button){
 const open=button.getAttribute('aria-expanded')==='true';
 document.querySelectorAll('.changeRow').forEach(r=>r.remove());
 document.querySelectorAll('.changeButton').forEach(b=>b.setAttribute('aria-expanded','false'));
 if(open)return;
 button.setAttribute('aria-expanded','true');
 const {prev,last}=entry;
 const line=document.createElement('tr');line.className='changeRow';
 const cell=line.insertCell();cell.colSpan=9;
 const note=document.createElement('div');note.className='changeNote';
 const dates=document.createElement('span'),transition=document.createElement('span');
 dates.textContent=prev.day+' → '+last.day;
 transition.textContent=prev.signal+' '+number(prev.score)+' → '+last.signal+' '+number(last.score);
 note.append(dates,transition);
 const life=document.createElement('div');life.className='changeLife';
 const describe=()=>{life.textContent='当前信号自 '+axLife(entry.product)};
 describe();
 if(account.market&&!marketHistory.has(entry.product)){
  life.textContent=axState(last,prev)+' · 正在核对持续天数…';
  ensureProducts([entry.product]).then(describe).catch(()=>{life.textContent=axState(last,prev)+' · 暂无法读取持续天数'});
 }
 if(prev.code!==last.code)note.append('换月 '+prev.code+' → '+last.code);
 const breakdown=document.createElement('div');breakdown.className='changeGrid';
 for(const [i,label] of ['微观','中观','宏观'].entries()){
   const k=2-i,amount=rounded(last.contributions[k]-prev.contributions[k]);
   const item=document.createElement('div');
   item.innerHTML='<small>'+label+'贡献</small><strong>'+signedNumber(amount)+'</strong>';
   breakdown.append(item);
 }
 const replay=document.createElement('a');replay.href='#replay/'+entry.product;replay.textContent='查看逐日回放 →';
 const attribution=document.createElement('a');attribution.href='#lab/attribution/'+entry.product+'/'+last.day+'/latest';attribution.textContent='信号归因 →';
 cell.append(note,life,breakdown,replay,attribution);row.after(line);
}
function board(){
 updateModelLabel(config);
 axCache=new WeakMap();
 if(typeof captureLatest==="function")captureLatest();
 const cutoff=config.cutoff;
 const query=$('lookup').value.trim().toLowerCase();
 const scope=universe.filter(q=>!watchOnly||favorites.includes(q.product))
  .filter(q=>[q.code,q.name,q.product,defaults[q.product]].some(v=>v&&v.toLowerCase().includes(query)))
  .map(q=>{
   const result=evaluate(assessment(q));
   result.dimensions[0]=macroLabel(referenceMacro(q,config,macroInput(q,q.day)),result.dimensions[0]);
   return {q,result};
 });
 const matches=r=>r.complete&&r.pass&&r.score!==50&&(r.score>=cutoff||r.score<=100-cutoff);
 const changes=new Map(),entries=new Map();
 if(typeof latestChanges==='function'&&dataset){
   const latest=latestChanges();
   alerts(latest);
   for(const entry of latest){changes.set(entry.last.code,rounded(entry.change));entries.set(entry.last.code,entry)}
 }
 const state=$('rankFilter').value;
 const filtered=state==='all'?scope:scope.filter(({q})=>{
  const e=entries.get(q.code);
  if(!e)return false;
  return state==='Buy'||state==='Sell'?e.last.signal===state&&e.prev.signal!==state:axState(e.last,e.prev)===state;
 });
 const base=$('qualified').checked?filtered.filter(({result})=>matches(result)):filtered;
 const counts={All:base.length,Buy:0,Neutral:0,Sell:0};
 for(const {result} of base){const state=signal(result.score,cutoff);if(state in counts)counts[state]++}
 $('signals').replaceChildren();
 for(const [label,count] of Object.entries(counts)){
   const filter=document.createElement('button');filter.textContent=label+' '+count;
   filter.setAttribute('aria-pressed',String(label===signalFilter));
   filter.onclick=()=>{signalFilter=label;board()};$('signals').append(filter);
 }
 const list=base.filter(({result})=>signalFilter==='All'||signal(result.score,cutoff)===signalFilter);
 const rows=list.sort((a,b)=>watchOnly?favorites.indexOf(a.q.product)-favorites.indexOf(b.q.product):a.q.product.localeCompare(b.q.product));
 const mode=$('changeSort').value;
 for(const {th,desc,asc} of sortHeadings)th.setAttribute('aria-sort',mode===desc?'descending':mode===asc?'ascending':'none');
 const fieldIndex=sortFields.findIndex(field=>mode.startsWith(field));
 if(fieldIndex>=0){
   const value=r=>fieldIndex===0?r.result.score:parseFloat(r.result.dimensions[3-fieldIndex]);
   rows.sort((a,b)=>{
     const x=value(a),y=value(b);
     if(!Number.isFinite(x)||!Number.isFinite(y))return Number.isFinite(y)-Number.isFinite(x);
     return mode.endsWith('Asc')?x-y:y-x;
   });
 }else if(mode!=='default'){
   const rank=value=>mode==='abs'?Math.abs(value):mode==='up'?value:-value;
   rows.sort((a,b)=>{
     const x=changes.get(a.q.code),y=changes.get(b.q.code);
     if(x===undefined||y===undefined)return Number(x===undefined)-Number(y===undefined);
     return rank(y)-rank(x);
   });
 }
 const byChange=state!=='all'||['abs','up','down'].includes(mode);

 const body=$('scoreRows');
 body.replaceChildren();
 $('emptyScores').hidden=rows.length>0;
 $('emptyScores').textContent=watchOnly&&!favorites.length?'自选列表为空，可从全部品种添加。':'当前筛选范围内没有匹配品种。';
 for(const {q,result} of rows){
   const row=body.insertRow();
   const star=document.createElement('button');
   const selected=favorites.includes(q.product),productName=defaults[q.product]||q.name;
   star.textContent=selected?'★':'☆';
   star.setAttribute('aria-pressed',String(selected));
   star.setAttribute('aria-label',(selected?'取消收藏':'收藏')+productName);
   star.onclick=()=>toggleFavorite(q.product);
   row.insertCell().append(star);
   const link=document.createElement('a'),code=document.createElement('small');
   link.href='#contract/'+encodeURIComponent(q.code);
   link.textContent=productName;
   code.textContent=q.code;
   link.append(code);const live=document.createElement('small');live.dataset.live=q.code;link.append(live);
   row.insertCell().append(link);
   row.onclick=e=>{if(!e.target.closest('button,a'))location.hash=link.hash};
   const signalCell=row.insertCell();
   const badge=tag(result.baseScore!=null&&!result.complete?'待评':signal(result.score,cutoff));
   signalCell.innerHTML=q.dominant?'<a title="查看信号归因" href="#lab/attribution/'+q.product+'/'+q.day+'">'+badge+'</a>':badge;
   if(byChange&&entries.has(q.code)){
    const {last,prev}=entries.get(q.code);
    const info=document.createElement('small');info.className='changeState';
    info.textContent=axState(last,prev)==='持平'?'强度持平':axState(last,prev);info.title=prev.signal+' → '+last.signal;
    signalCell.append(info);
   }
   const total=row.insertCell();
   total.textContent=result.score===null?'—':result.score.toFixed(2);
   if(result.baseScore!=null){const note=document.createElement('small');note.textContent='增量 '+DaySession.text(result);note.title=DaySession.text(result,true);total.append(note)}
   if(!result.complete&&result.delta!==null)total.insertAdjacentHTML('beforeend','<small>暂估</small>');
   const change=changes.get(q.code),delta=row.insertCell();
   if(change===undefined)delta.textContent='—';
   else{
     const button=document.createElement('button');button.className='changeButton';
     button.textContent=signedNumber(change);
     button.setAttribute('aria-label',productName+' 日变分 '+button.textContent+'，展开贡献');
     button.setAttribute('aria-expanded','false');
     button.onclick=()=>showChange(row,entries.get(q.code),button);delta.append(button);
   }
   delta.className=change>0?'gain':change<0?'loss':'';
   for(const value of result.dimensions.slice().reverse()){
     row.insertCell().textContent=String(value).replace(/^[0-9.]+/,n=>Number(n).toFixed(2));
   }
   const trend=row.insertCell();
   trend.textContent='—';
   if(q.dominant&&typeof dataset!=='undefined'&&dataset?.[q.product]){
     const series=dataset[q.product].slice(-20).map(r=>historyPoint(q.product,r,config,false).score);
     const replay=document.createElement('a');
     replay.href='#replay/'+q.product;
     replay.setAttribute('aria-label',productName+'近20日评分回放');
     replay.innerHTML=chart(series);
     replay.className=change<0?'falling':'rising';
     trend.replaceChildren(replay);
   }
 }
 $('history').textContent=Object.entries(saved).map(([id,r])=>{
   if(!sixKeys.some(k=>id.endsWith('/'+k))&&!id.endsWith('/composite')&&!id.endsWith('/reference')&&!id.endsWith('/continuous'))return id+' · 旧版方向评估';
   const v=evaluate(r,r.weights||maxima,r.curves||identityCurves,r.settings||{});return id.replace('/composite','')+'　'+(v.score??'待评')+'　'+v.bias+(v.complete?'':' · 暂估');
 }).reverse().join('\n')||'暂无已保存评估';
}
function route(){
 if(location.hash==='#changes'){
  history.replaceState(null,'',location.pathname+location.search);
  $('changeSort').value='abs';$('rankFilter').value='all';
 }
 const code=location.hash.slice(1).split('/'),q=code[0]==='contract'&&universe.find(x=>x.code===code[1]);
 const [root,child]=code;
 const navKey=root==='lab'&&child==='scan'?'lab/scan':root==='lab'&&['rollover','portfolio'].includes(child)?'risk':
 root==='trade'||root==='account'&&child==='fills'||root==='lab'&&child==='knowledge'?'trade':
 ['compare','efficacy','replay','lab'].includes(root)?'lab/backtest':
 ['data','settings','account','ctp'].includes(root)||root==='macro'&&['quality','templates'].includes(child)?'account':
 root==='cases'?'strategies':root==='contract'?'':root;
 for(const link of document.querySelectorAll('.desktopNav nav a,.navTools a,.navTools button.accountAccess,.mobileTools a,.researchNav a:not(.wordmark)')){
 const active=link.closest('.mobileTools')?({macro:'',risk:'trade',strategies:'account'}[navKey]??navKey):navKey;
 if((link.getAttribute('href')||'#account')==='#'+active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
 }
 const settingsOpen=code[0]==='settings',casesOpen=code[0]==='cases';
 $('cases').hidden=!casesOpen;if(casesOpen)showCase();
 $('settings').hidden=!settingsOpen;
 if(settingsOpen){
  const manual=code[1]==='manual';
  const section=$('manualScore').closest('section');
  for(const node of $('settings').children)node.hidden=node.tagName==='A'||(node.tagName!=='H1'&&(manual?node!==section:node===section));
  $('settings').querySelector('h1').textContent=manual?'人工宏观':'因子规则';
  if(manual)$('manualScore').open=true;
 }
 if(settingsOpen&&typeof lab!=='undefined'){showSettings(config);renderMacro();if(universe.length)advancedSettings()}
 $('home').hidden=!!q||settingsOpen||casesOpen;$('analysis').hidden=!q;
 if(q){$('symbol').value=q.code;$('heading').textContent=(defaults[q.product]||q.name)+' · '+q.code;
 if(account.market){
  const hash=location.hash;$('analysis').hidden=true;rememberProduct(q.product);
  if(!marketHistory.has(q.product)||!minuteSeries.has(q.product)){
   $('research').hidden=false;showPending($('research'),'品种详情');
  }
  ensureProducts([q.product],true).then(()=>{if(hash===location.hash){$('research').hidden=true;$('analysis').hidden=false;detail()}}).catch(marketError);
 }else detail()}
 window.scrollTo(0,0);
}
window.addEventListener('hashchange',route);

function draft(){return {macroMissing:MQ.active(current().product)?macroInput(current(),current().day).missing:undefined,context:{product:current().product,code:current().code,day:current().day},points:names.map((_,i)=>{const v=$('p'+i).value;return v===''?null:Number(v)}).concat(extraScores(config,current().bars,current().product,current().day)),stops:[$('v0').value,$('v1').value]}}
function contractPane(id){
 for(const el of document.querySelectorAll('#analysis [data-view]'))el.hidden=el.dataset.view!==id;
 for(const b of document.querySelectorAll('.contractTabs button'))b.setAttribute('aria-pressed',b.dataset.pane===id);
}
for(const b of document.querySelectorAll('.contractTabs button'))b.onclick=()=>contractPane(b.dataset.pane);
function result(){const record=draft(),v=evaluate(record);
 const q=current(),badge=v.complete?signal(v.score,config.cutoff):'待评';
 $('contractScore').innerHTML='<div><small>综合评分</small><strong>'+number(v.score)+' '+tag(badge)+'</strong></div>'+['微观','中观','宏观'].map((t,i)=>'<div><small>'+t+'</small><strong>'+safe(i===2?macroLabel(referenceMacro(q,config,macroInput(q,q.day)),v.dimensions[0]):v.dimensions[2-i])+'</strong></div>').join('')+'<small>'+safe(q.code)+' · '+q.day+' · 收盘 '+q.close+' · '+safe(modelName(config))+' · '+safe(referenceMacro(q,config,macroInput(q,q.day)).source)+'</small>';
 if(v.baseScore!=null){const info=document.createElement('small');info.className='dayInfo';info.textContent=DaySession.text(v,true);$('contractScore').append(info)}
 if(typeof dataset!=='undefined')evidence(current(),record);renderExits(current(),v);$('outcome').textContent='综合评分 '+(v.score??'—')+' / 100 · '+v.bias+(v.complete?'':isRef(config)?' · 有效规则不足':' · 暂估（未填项按中性）')+(v.pass?' · 止损通过':' · 止损未通过或待确认')}
function detail(){
 contractPane('basis');$('adjustScore').open=false;
 const q=current(),r=assessment(q);
 $('goLab').href='#lab/'+q.product;
 $('exitPrice').step=q.tick||'any';$('exitPrice').min=q.tick||'0';$('exitPrice').value=liveFor(q)?.[0]??q.close;$('fav').textContent=favorites.includes(q.product)?'★ 已收藏':'☆ 收藏品种';
 let html='<p>收盘 '+q.close+'　交易日 '+q.day+'　宏观来源：'+referenceMacro(q,config,macroInput(q,q.day)).source+'　单项 0 强空／50 中性／100 强多'+'</p>';
 [[0,2],[2,5],[5,9]].forEach(([a,b],g)=>{html+='<h3>'+groups[g]+' · '+displayedWeights(config.weights)[g]+' 分</h3><div class="form">';for(let i=a;i<b;i++)html+='<label>'+names[i]+'（0–100）<input type="number" step="any" min="0" max="100" id="p'+i+'" value="'+(r.points[i]??'')+'" placeholder="待确认"><small>'+hints[i]+' 权重 '+config.weights[i]+'。</small></label>';html+='</div>'});
 html+='<h3>止损否决项</h3><div class="form">'+['技术止损位明确且经验证','止损风险符合资金约束'].map((n,i)=>'<label>'+n+'<select id="v'+i+'"><option value="">待确认</option><option>通过</option><option>否决</option></select></label>').join('')+'</div>';
 if(config.extra?.length)html+='<details><summary>扩展规则 · '+config.extra.length+'</summary>'+config.extra.map((x,i)=>'<p>'+safe(x.name)+'　'+(r.points[i+9]??'缺失')+' 分 · 权重 '+x.weight+'</p>').join('')+'</details>';
 $('detail').innerHTML=html;
 if(MQ.active(q.product)){
  for(const i of [0,1])$('p'+i).readOnly=true;
  $('detail').querySelector('p').insertAdjacentHTML('beforeend','　<a href="#macro/templates/'+q.product+'">调整宏观模板</a> · <a href="#settings/manual" id="changeManual">编辑人工分</a>');
  $('changeManual').onclick=()=>{$('manualScore').open=true;$('macroProduct').value=q.product;$('macroDay').value=q.day;setTimeout(()=>$('macroForm')?.scrollIntoView({block:'center'}),50)};
 }
 r.stops.forEach((v,i)=>$('v'+i).value=v);result();execution(q);axDetail(q);
}
$('detail').oninput=result;$('symbol').onchange=()=>location.hash='contract/'+current().code;
$('save').onclick=()=>{for(const input of $('detail').querySelectorAll('input'))if(!input.reportValidity())return;const q=current(),record=draft();
 if(MQ.active(q.product)){
  const manual=manualMacro(q,q.day);
  record.manualValues=manual.values.map((v,i)=>manual.missing?.[i]?null:v);
 }else if(effectiveMacro(q.product,q.day)){macroBook[q.product][q.day]=record.points.slice(0,2);profileStore.setItem('cta-macro-by-product',JSON.stringify(macroBook))}
 saved[key(q)]={...record,settings:inputs(),extra:config.extra||[],weights:config.weights.slice(),curves:config.curves||identityCurves};persist();board();$('outcome').textContent+=' · 已保存'};
function toggleFavorite(product){
 if(!siLevel(1)&&!favorites.includes(product)&&favorites.length>=5)return alert('标准版最多自选 5 个品种');
 favorites=favorites.includes(product)?favorites.filter(x=>x!==product):[...favorites,product];
 persist();board();
 if(current())$('fav').textContent=favorites.includes(current().product)?'★ 已收藏':'☆ 收藏品种';
}
$('fav').onclick=()=>toggleFavorite(current().product);
function readWeights(){return names.map((_,i)=>$('weight'+i).valueAsNumber)}
function previewWeights(){
 const w=readWeights(),sum=scale(w);
 displayedWeights(w).forEach((v,i)=>$('share'+i).textContent=sum>0&&Number.isFinite(sum)?v+' / 100 分':'—');
}
function showSettings(value){
 modelPanel();
 $('settingsMessage').textContent='';
 $('defaultCut').value=value.cutoff;$('expanded').checked=expanded;
 $('ruleWeights').innerHTML=[[0,2],[2,5],[5,9]].map(([a,b],g)=>{
   const fields=names.slice(a,b).map((name,j)=>{
     const i=a+j,curve=(value.curves||identityCurves)[i];
     return '<div class="ruleSetting"><h3>'+name+'</h3><label>计分权重<input required type="number" step="any" min="0" max="100" id="weight'+i+'" value="'+value.weights[i]+'"></label><details><summary>调整计算规则</summary><p>'+hints[i]+'</p><p>设置原始分 0、50、100 对应的输出分。中间值按相邻两点线性计算，再计入权重。</p>'+curve.map((v,k)=>'<label>原始 '+(k*50)+' 分对应<input required type="number" step="any" min="0" max="100" id="curve'+i+'-'+k+'" value="'+v+'"></label>').join('')+'</details></div>';
   }).join('');
   return '<section><h2>'+groups[g]+' <small id="share'+g+'"></small></h2>'+(g===2&&!independent(value)?'<p>企稳与突破二选一，取偏离中性加权幅度较大的一项。</p>':'')+'<div class="form">'+fields+'</div></section>';
 }).join('');
 previewWeights();
}
$('ruleWeights').oninput=previewWeights;
$('resetWeights').onclick=()=>{showSettings(factory(comboCode(config)));$('settingsMessage').textContent='已填入模型默认值，保存后生效。'};
$('settingsForm').onsubmit=async e=>{
 e.preventDefault();const weights=readWeights();
 if(!validWeights(weights)){$('settingsMessage').textContent='请至少保留一个大于零的权重。';return}
 const curves=names.map((_,i)=>[0,1,2].map(k=>$('curve'+i+'-'+k).valueAsNumber));
 const next={...config,weights,curves,cutoff:$('defaultCut').valueAsNumber};
 try{if($('expanded').checked!==expanded){expanded=$('expanded').checked;writeLocal('cta-expanded',expanded);await loadUniverse()}saveModel(next)}
 catch{$('settingsMessage').textContent='当前浏览器无法保存设置。';return}
 config=next;candidate=null;lab.recent=null;clearStudy();showSettings(config);board();$('settingsMessage').textContent='已保存，品种评分与筛选已更新。';
};
const macroLabels=['供需变化','库存与基差','政策与外部需求'];
function macroPicker(id){
 return macroLabels.map((label,i)=>'<label>'+label+'<select id="'+id+i+'"><option value="1">利多</option><option value="0" selected>中性</option><option value="-1">利空</option></select></label>').join('');
}
$('conditionPicker').innerHTML=macroPicker('mc');
$('applyConditions').onclick=()=>{
 const scores=macroConditions([0,1,2].map(i=>Number($('mc'+i).value)));
 scores.forEach((v,i)=>$('macro'+i).value=v);
 $('macroNotice').textContent='已按三项条件计算。保存后应用到当前品种。';
};
const examples=[
 {trend:1,macro:[1,1,0],stop:'通过：已确认技术止损和预算。'},
 {trend:0,macro:[1,-1,0],stop:'否决：区间中部缺少明确止损位。'},
 {trend:-1,macro:[-1,-1,0],stop:'通过：已确认技术止损和预算。'}
];
function caseBars(trend){
 return Array.from({length:41},(_,i)=>{
   const c=i===0?100+trend*4:100-trend*(i-1)*.35;
   return [c-trend*.4,c+.25,c-(trend?.55:.25),c,i===0?1800:1000,12000-i*80];
 });
}
const caseOrder=[[2,[5,6,7,8]],[1,[2,3,4]],[0,[0,1]]];
function showCase(){
 const ex=examples[$('caseSelect').selectedIndex],q=universe.find(item=>item.code===$('caseData').value);
 const candles=q?q.bars:caseBars(ex.trend);
 const pts=[...macroConditions(ex.macro),...modelBars(candles,config),...extraScores(config,candles,q?.product||'',q?.day||'')];
 $('conditionTrace').textContent='宏观输入：'+macroLabels.map((n,i)=>n+' '+({1:'利多',0:'中性','-1':'利空'}[ex.macro[i]])).join('，')+'。微观、中观输入：'+(q?q.code+' 的真实日线':'41 根模拟日线')+'。';
 $('caseFields').innerHTML=caseOrder.map(([g,ids])=>'<h3>'+groups[g]+'</h3><div class="form">'+ids.map(i=>'<label>'+names[i]+'<input id="example'+i+'" type="number" min="0" max="100" step="any" value="'+(pts[i]??'')+'" placeholder="未采用"><small>'+hints[i]+'</small></label>').join('')+'</div>').join('');
 if(config.extra?.length)$('caseFields').insertAdjacentHTML('beforeend','<h3>其他因子</h3><div class="form">'+config.extra.map((x,i)=>'<label>'+safe(x.name)+'<input id="example'+(9+i)+'" type="number" min="0" max="100" step="any" value="'+(pts[i+9]??'')+'"></label>').join('')+'</div>');
 $('caseStop').textContent='独立止损检查 · '+ex.stop;
 caseResult();
}
function caseResult(){
 const inputs=axLabels(config).map((_,i)=>$('example'+i));
 if(inputs.some(input=>!input.validity.valid)){ $('caseSummary').textContent='各项分数须在 0–100 之间。';return }
 const r=evaluate({points:inputs.map(el=>el.value===''?null:el.valueAsNumber),stops:['','']});
 const caps=groupTotals(config.weights);for(const x of config.extra||[])caps[x.group]+=x.weight;const full=caps.reduce((a,b)=>a+b,0);
 $('caseSummary').innerHTML='<table><thead><tr><th>分项</th><th>评分</th><th>权重</th><th>贡献分</th></tr></thead><tbody>'+caseOrder.map(([g])=>'<tr><th>'+groups[g].split(' · ')[0]+'</th><td>'+r.dimensions[g]+'</td><td>'+(100*caps[g]/full).toFixed(2)+'%</td><td>'+r.contributions[g].toFixed(2)+'</td></tr>').join('')+'</tbody></table><p><b>'+ (r.complete?'综合评分':'暂估综合分')+'　'+(r.score??'—')+' / 100　'+r.bias+'</b></p>';
}
$('caseSelect').onchange=showCase;$('caseData').onchange=showCase;$('caseFields').oninput=caseResult;
route();
async function loadUniverse(){
 expanded=readLocal('cta-expanded',false);
 const macroReady=typeof MQ!=='undefined'&&MQ.enabled()?MQ.warm().catch(()=>{}):null;
 let q;
 if(account.market)q=await marketHome();
 else{
 const response=await fetch('/api/universe?expanded='+(expanded?1:0),{cache:'no-store'});
 if(!response.ok)throw Error();
 q=await response.json();
 if(!dataset)dataset=await (loading??=fetch('/research-data.json').then(r=>r.json()));
 await Promise.all([loadRuleBars(),axLabData()]);
 }
 universe=q;
 await macroReady;
 const products=[...new Set(q.map(x=>x.product))].sort();$('macroProduct').replaceChildren(...products.map(code=>new Option((defaults[code]||code)+' · '+code,code)));$('macroProduct').value=products.includes('AU')?'AU':products[0]||'';$('macroDay').value=q[0]?.day||'';
 $('caseData').replaceChildren(new Option("使用案例模拟日线",""),...q.map(x=>new Option(x.code+" · 真实日线",x.code)));
 $('symbol').replaceChildren(...q.map(x=>new Option((defaults[x.product]||x.name)+' · '+x.code,x.code)));
 $('status').hidden=q.length>0;$('status').textContent=q.length?'':'暂无当前交易日合约';
 if(q.length)$('symbol').value=(q.find(x=>favorites.includes(x.product))||q[0]).code;
 board();route();if(location.hash&&typeof researchRoute==='function')researchRoute();if(account.market)warmMenus();
}
