// Point-in-time analytics. Raw observations and transformed scores are kept separate.
const axMean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const axLabels=s=>ruleLabels(s).concat((s.extra||[]).map(x=>x.name));
const axWeights=s=>s.weights.concat((s.extra||[]).map(x=>x.weight));
const axGroup=(s,i)=>i<2?0:i<5?1:i<9?2:s.extra[i-9].group;
const axDay=d=>Date.parse(d)/86400000;
function pearson(a,b){
 const x=axMean(a),y=axMean(b);let xx=0,yy=0,xy=0;
 for(let i=0;i<a.length;i++){xx+=(a[i]-x)**2;yy+=(b[i]-y)**2;xy+=(a[i]-x)*(b[i]-y)}
 return xx*yy>0?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null;
}
function axEnvironment(bars){
 if(!bars||bars.length<41||bars.some(b=>!(b[3]>0)))return {trend:'样本不足',vol:'—'};
 bars=bars.slice(0,41);
 const c=bars.map(b=>b[3]),path=c.slice(1,21).reduce((a,x,i)=>a+Math.abs(c[i]-x),0);
 const er=path?Math.abs(c[0]-c[20])/path:0;
 const changes=c.slice(1).map((x,i)=>Math.abs(c[i]/x-1));
 const ratio=axMean(changes.slice(0,10))/(axMean(changes.slice(10))||1);
 return {er,ratio,trend:er>=.5?'强趋势':er>=.25?'弱趋势':'震荡',vol:ratio>1.4?'高波动':ratio<.7?'低波动':'正常波动'};
}
function wilderADX(rows,n=14){
 if(rows.length<2*n)return null;
 let plus=0,minus=0,tr=0,adx=0,direction=0;
 for(let i=1;i<rows.length;i++){
  const [,h,l]=rows[i], [,ph,pl,pc]=rows[i-1];
  if(i>=n){plus-=plus/n;minus-=minus/n;tr-=tr/n}
  const u=h-ph,d=pl-l;
  if(u>0&&u>d)plus+=u;
  if(d>0&&d>u)minus+=d;
  tr+=Math.max(h-l,Math.abs(h-pc),Math.abs(l-pc));
  if(i<n)continue;
  const a=tr?100*(plus/tr):0,b=tr?100*(minus/tr):0;
  direction=Math.sign(a-b);
  const dx=a+b?100*(Math.abs(a-b)/(a+b)):0;
  if(i<2*n){adx+=dx;if(i===2*n-1)adx/=n}
  else if(a+b)adx=(adx*(n-1)+dx)/n;
 }
 return {adx,direction};
}
function axIndicators(rows){
 const c=rows.map(b=>b[3]),n=c.length,sign=Math.sign;
 if(n<15)return [null,null,null,null,null];
 function ema(k){let x=c.slice(0,k).reduce((a,b)=>a+b,0)/k;for(let i=k;i<n;i++)x+=(c[i]-x)*(2/(k+1));return x}
 const dx=wilderADX(rows);
 const vol=axMean(rows.slice(-11,-1).map(x=>x[4]));
 return [n>=26?sign(ema(12)-ema(26)):null,n>=34?sign(macdHistogram(c).at(-1)):null,
 dx==null?null:dx.adx>=25?dx.direction:0,sign(c.at(-1)-c.at(-15)),vol>0&&rows.at(-1)[4]>vol?sign(c.at(-1)-c.at(-2)):0];
}
const minuteCache=new Map();
function axMinutes(p){
 const text=profileStore.getItem('cta-minutes/'+p);
 if(!text&&typeof minuteSeries!=="undefined"&&account.market)return minuteSeries.get(p)||[];
 if(minuteCache.get(p)?.text!==text)minuteCache.set(p,{text,rows:readLocal('cta-minutes/'+p,[])});
 return minuteCache.get(p).rows;
}
function axPeriods(p,day){
 const rows=lab.data?.[p]?.rows||[],daily=[],weekly=new Map(),monthly=new Map();let last=100;
 let currentCode=null;
 const minuteDays=new Set();
 for(const [date,code,o,h,l,c,v,,prev] of rows){
  if(date>day)break;
  if(code!==currentCode){minuteDays.clear();currentCode=code}
  if(code)minuteDays.add(date);
  if(!(prev>0&&c>0&&l>0))continue;
  const b=[o,h,l,c].map(x=>last*x/prev).concat(v);last=b[3];daily.push(b);
  for(const [map,key] of [[weekly,Math.floor((axDay(date)+3)/7)],[monthly,date.slice(0,7)]]){
   const old=map.get(key);map.set(key,old?[old[0],Math.max(old[1],b[1]),Math.min(old[2],b[2]),b[3],old[4]+v]:b);
  }
 }
 const frames=[Array.from(monthly.values()),Array.from(weekly.values()),daily];
 const mins=axMinutes(p);
 for(const k of [60,15,5]){
  const items=mins.filter(r=>r[0]===k&&minuteDays.has(r[1]));
  frames.push(items.at(-1)?.[1]===day?items.map(r=>r.slice(3)):[]);
 }
 const matrix=frames.map(a=>axIndicators(a)),valid=matrix.flat().filter(Number.isFinite);
 return {matrix,votes:valid.length,score:valid.length?rounded(50+50*axMean(valid)):null};
}
function axMap(x,rule,history=[]){
 if(!Number.isFinite(x))return null;
 let z=(x-50)/50;
 const a=history.filter(Number.isFinite),m=axMean(a);
 switch(rule.shape){
 case 'binary':z=Math.sign(z);break;
 case 'sigmoid':z=Math.tanh(2*z)/Math.tanh(2);break;
 case 'step':z=Math.sign(z)*(Math.abs(z)>=.7?1:Math.abs(z)>=.3?.5:0);break;
 case 'bell':z=2*z*Math.exp(1-2*Math.abs(z));break;
 case 'percentile':if(a.length<2)return null;z=axMean(a.map(v=>Math.sign(x-v)));break;
 case 'zscore':{const sd=Math.sqrt(axMean(a.map(v=>(v-m)**2)));if(!sd)return null;z=(x-m)/(2*sd);break}
 case 'slope':if(!a.length)return null;z=(x-a[0])/(a.length*10);break;
 }
 const cap=(rule.clip??50)/50;
 return rounded(50+50*(rule.reverse?-1:1)*Math.max(-cap,Math.min(cap,z)));
}
let axCache=new WeakMap();
function axRaw(p,s){
 let cache=axCache.get(s);if(!cache){cache=new Map();axCache.set(s,cache)}
 if(!cache.has(p)){
  const rows=dataset?.[p]||[],index=new Map(rows.map((r,i)=>[r[0],i])),values=[];
  cache.set(p,{rows,index,get:i=>values[i]??=historyPoint(p,rows[i],s,false,-1,true)});
 }
 return cache.get(p);
}
function axStats(p,day,s,n){
 const h=axRaw(p,s),end=h.index.get(day)??0;
 const samples=[];
 // At the close of t, t-1 is the last possible labelled observation.
 for(let j=Math.max(0,end-n);j<end;j++){
  const r=h.get(j),y=r.returns[0];
  if(Number.isFinite(y)&&h.rows[j+1][1]===r.code)samples.push([r.points,y]);
 }
 return axWeights(s).map((_,i)=>{
  const xs=[],ys=[];
  for(const [points,y] of samples)if(Number.isFinite(points[i])&&points[i]!==50){xs.push(points[i]-50);ys.push(y)}
  const ic=pearson(xs,ys),hit=axMean(xs.map((x,j)=>+(x*ys[j]>0)));
  const mid=Math.floor(xs.length/2),early=pearson(xs.slice(0,mid),ys.slice(0,mid)),late=pearson(xs.slice(mid),ys.slice(mid));
  const stability=early==null||late==null?.5:1-Math.abs(early-late)/2;
  return {n:xs.length,hit,ic,stability,edge:xs.length>=15?((ic??0)+2*hit-1)*stability/2:0};
 });
}
function evaluate(r,w=config.weights,curves=config.curves||identityCurves,s=config){
 const a=s.analytics,q=r.context;
 const apply=v=>typeof DaySession==='undefined'?v:DaySession.adjust(v,q);
 if(!a||!q||!dataset?.[q.product])return apply(baseEvaluate(r,w,curves,s));
 const {product:p,day,code}=q,h=axRaw(p,s),end=h.index.get(day)??0;
 const weights=w.slice(0,9).concat((s.extra||[]).map(x=>x.weight)),points=r.points.slice(),issues=[];
 const stats=a.mode&&a.mode!=='fixed'?axStats(p,day,s,a.window||60):null;
 const env=axEnvironment(q.bars||studyBars(code,day));
 const multipliers=weights.map((v,i)=>{
  let f=stats?1+stats[i].edge*(a.mode==='blend'?.5:1):1;
  if(a.adapt&&env.er!=null){
   if(axGroup(s,i)===1)f*=env.er>=.5?1.2:env.er<.25?.8:1;
   if(axGroup(s,i)===2)f*=env.ratio>1.4?.8:env.er<.25?1.15:1;
  }
  const bound=(a.bound??30)/100;
  return Math.max(1-bound,Math.min(1+bound,f));
 });
 weights.forEach((v,i)=>{
  weights[i]=v*multipliers[i];
  const rule=a.rules?.[i];if(!rule||!v)return;
  if(rule.only&&!rule.only.split(',').includes(p)){weights[i]=0;points[i]=null;return}
  let x=r.macroMissing?.[i]?null:points[i],age=0;
  const autoMacro=i<2&&typeof MQ!=='undefined'&&MQ.active(p)&&!macroInput(q,day,s).usesManual;
  const manual=autoMacro?null:i<2?macroBook[p]:i>=9&&s.extra[i-9].group===0?s.extra[i-9].manual?.[p]:undefined;
  const date=Object.keys(manual||{}).filter(d=>d<=day).sort().at(-1);
  if(date)age=axDay(day)-axDay(date);
  if(i<2&&!autoMacro&&!date&&!Number.isFinite(saved[recordKey(q,s)]?.points[i])&&x===50&&(rule.ttl||rule.missing))x=null;
  const past=[];
  for(let j=end-1;j>=0&&past.length<(rule.window||20)&&h.rows[j][1]===code;j--)past.unshift(h.get(j).points[i]);
  if(x==null&&rule.missing==='carry'&&i>=2&&axGroup(s,i)!==0){
   const k=past.findLastIndex(Number.isFinite);
   if(k>=0){x=past[k];age=axDay(day)-axDay(h.rows[end-past.length+k][0])}
  }
  x=rule.ttl&&age>=rule.ttl?null:axMap(x,rule,past);
  if(x!=null&&rule.half){
   let days=age;
   if(axGroup(s,i)!==0&&!age)for(const v of past.reverse()){if(v==null||Math.sign(v-50)!==Math.sign(points[i]-50))break;days++}
   x=rounded(50+(x-50)*2**(-days/rule.half));
  }
  if(x==null){
   if(rule.missing==='skip')weights[i]=0;
   if(rule.missing==='neutral'&&!rule.veto)x=50;
   if(rule.missing==='block')issues.push(i+1+' 缺失或过期');
  }
  points[i]=x;
 });
 for(const group of a.caps||[]){
  const sum=group.ids.reduce((t,i)=>t+(weights[i]||0),0);
  if(sum>group.max)for(const i of group.ids)weights[i]*=group.max/sum;
 }
 const extra=(s.extra||[]).map((v,i)=>({...v,weight:weights[9+i]}));
 const v=apply(baseEvaluate({...r,points,extra},weights,curves,s));
 if(!weights.some(Boolean)){v.contributions=[0,0,0];issues.push('无适用规则');v.ruleDelta=weights.map(()=>0);v.coverage=0}
 if(v.score!=null)points.forEach((x,i)=>{
  if(weights[i]&&a.rules?.[i]?.veto&&(r.macroMissing?.[i]||!Number.isFinite(r.points[i])||!Number.isFinite(x)||(transform(x,curves[i]||[0,50,100])-50)*(v.score-50)<0))issues.push(i+1+' 缺失或反向');
 });
 if(a.consensus&&v.score!=null&&Math.abs(v.score-50)>=s.cutoff-50){
  const z=axPeriods(p,day);
  if(z.score==null||(v.score>50?z.score:100-z.score)<a.consensus||a.intraday&&z.matrix.slice(3).some(col=>!col.some(Number.isFinite)))issues.push('周期共振不足');
 }
 if(issues.length)Object.assign(v,{score:null,complete:false,pass:false,bias:issues.join('、')});
 return {...v,issues,weights,adjusted:points,env,stats};
}
function axState(last,prev){
 if(!prev||last.code!==prev.code)return prev?'换月':'首次';
 if(!last.complete||!prev.complete)return '待评';
 if(last.signal!==prev.signal)return last.signal==='Neutral'?'失效':prev.signal==='Neutral'?'新触发':'反转';
 const delta=Math.abs(last.score-50)-Math.abs(prev.score-50);
 return delta>0?'增强':delta<0?'减弱':'持平';
}
function axLife(p){
 const rows=dataset[p],last=historyPoint(p,rows.at(-1));let i=rows.length-1;
 while(i>0&&rows[i-1][1]===last.code){
  const prev=historyPoint(p,rows[i-1]);if(!prev.complete||prev.signal!==last.signal)break;i--;
 }
 return rows[i][0]+' · '+(rows.length-i)+' 日';
}
const axNum=(id,title,value,min=0,max=100,step='any')=>field(id,title,value,'number','required min="'+min+'" max="'+max+'"').replace('step="any"','step="'+step+'"');
const axCheck=(id,title,on)=>'<label class="toggle"><input type="checkbox" id="'+id+'" '+(on?'checked':'')+'>'+title+'</label>';
const axOptions=(id,title,list)=>choose(id,title,list.map((s,i)=>[i,s]));
function axProfile(){
 const a=config.analytics||{},labels=axLabels(config);
 const host=$('analyticsSettings');
 host.innerHTML='<details><summary>因子函数、适用品种与有效期</summary><form id="axRules"><div class="form">'+axOptions('axRule','规则',labels)+choose('axShape','原始分二次映射',[['linear','线性'],['binary','条件'],['step','阶梯'],['sigmoid','S 曲线'],['bell','峰值衰减'],['percentile','历史百分位'],['zscore','标准分'],['slope','斜率']])+field('axOnly','适用品种代码（逗号分隔，留空不限）','','text')+choose('axMissing','缺失时',[['','沿用模型'],['neutral','按 50 分'],['skip','剔除权重'],['carry','沿用同合约上次有效技术分'],['block','暂停评分']])+axNum('axWindow','历史窗口（日）',20,2,252,1)+axNum('axClip','距 50 最大偏离',50,0,50)+axNum('axTTL','有效自然日（0 不限）',0,0,3650,1)+axNum('axHalf','同向半衰期（日，0 关闭）',0,0,365)+axCheck('axReverse','反向计分')+axCheck('axVeto','缺失或逆向时否决信号')+'</div><p id="axFormula"></p><div id="axPreview"></div><button>应用本条规则</button> <button type="button" id="axReset">取消二次映射</button></form></details>'+
 '<details><summary>动态权重、环境与共振过滤</summary><form id="axAllocation"><div class="form">'+choose('axMode','权重模式',[['fixed','固定'],['blend','混合 · 半幅'],['auto','动态']])+axNum('axLook','滚动交易日',a.window||60,20,252,1)+axNum('axBound','最大相对调整 %',a.bound??30,0,90)+axNum('axAgree','最低同向共振分（0 关闭）',a.consensus||0)+axCheck('axAdapt','按行情环境调整权重',a.adapt)+axCheck('axIntra','共振开启时要求三个分钟周期有数据',a.intraday)+'</div><small>按截至评分日已兑现的次日收益计算 IC、命中率与前后半段稳定性，方向样本少于 15 个沿用基础权重。趋势强弱调整中观，高波动降低微观。评分过滤只作用于方向信号。</small><p>同组权重上限，每行填写规则序号和上限，如 3,4,5=25。留空取消。</p><textarea id="axCaps">'+safe((a.caps||[]).map(c=>c.ids.map(i=>i+1).join(',')+'='+c.max).join('\n'))+'</textarea><button>应用权重与过滤</button></form></details><p role="status" id="axNotice"></p>';
 host.insertAdjacentHTML('beforeend','<details><summary>自定义分钟数据</summary><p>默认读取服务器主力分钟线。导入后仅覆盖所选品种在当前账号的共振计算。每行填写周期、交易日、收盘时间、开、高、低、收、量，按交易日归属夜盘。</p>'+choose('axSymbol','品种',universe.filter(q=>q.dominant).map(q=>[q.product,q.name+' · '+q.product]))+'<input type="file" id="axCSV" accept=".csv,.txt"><button type="button" id="axRestore">恢复默认数据</button><p id="axImport" role="status"></p></details>');
 const source=()=>$('axImport').textContent=profileStore.getItem('cta-minutes/'+$('axSymbol').value)?'正在使用自定义数据':'使用默认数据';
 $('axSymbol').onchange=source;source();
 $('axRestore').onclick=async()=>{const p=$('axSymbol').value;if(account.market)await ensureProducts([p],true);profileStore.removeItem('cta-minutes/'+p);minuteCache.delete(p);source();board()};
 $('axCSV').onchange=async e=>{try{
  const p=$('axSymbol').value,file=e.target.files[0];if(!file||!p)return;
  const rows=axParseMinutes(await file.text());writeLocal('cta-minutes/'+p,rows);board();$('axImport').textContent=p+' 已导入 '+rows.length+' 条';
 }catch(err){$('axImport').textContent=err.message}};
 const select=$('axRule');
 const fields={Shape:'linear',Only:'',Missing:'',Window:20,Clip:50,TTL:0,Half:0,Reverse:false,Veto:false};
 const key=k=>k.toLowerCase(),read=()=>Object.fromEntries(Object.keys(fields).map(k=>{
  const el=$('ax'+k);return [key(k),el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value];
 }));
 function preview(){
  const rule=read(),i=+select.value;if(!Number.isInteger(rule.window)||rule.window<2||rule.window>252)return;
  $('axFormula').textContent=axFormula(config,i)+' · 输入原始评分 0–100，历史函数预览使用等距样本。';
  const pts=Array.from({length:101},(_,x)=>x*4+','+(104-axMap(x,rule,Array.from({length:rule.window<=252?rule.window:20},(_,i)=>100*i/(rule.window-1)))));
  $('axPreview').innerHTML='<svg viewBox="-8 -5 420 130" aria-label="函数预览"><path d="M0 54H400 M0 4V104H400" stroke="#bccce2" fill="none"/><polyline points="'+pts.join(' ')+'" stroke="#2459b8" stroke-width="2" fill="none"/><text y="120">0</text><text x="194" y="120">50</text><text x="380" y="120">100</text></svg>';
 }
 select.onchange=()=>{
  const rule=a.rules?.[select.value]||{};
  for(const [k,v] of Object.entries(fields))$('ax'+k)[typeof v==='boolean'?'checked':'value']=rule[key(k)]??v;
  preview();
 };select.onchange();$('axRules').oninput=preview;$('axMode').value=a.mode||'fixed';
 async function apply(update,index){
  if(account.market&&(update.consensus||update.adapt||update.mode&&update.mode!=='fixed'||update.rules)){
   const msg=$('axNotice');msg.textContent='正在补齐历史数据…';
   try{await ensureProducts(Object.keys(dataset),!!update.consensus)}catch(e){msg.textContent=e.message;return}
   if(!msg.isConnected)return;
  }
  activeSettings({...config,analytics:{...a,...update}});
  const panel=$('analyticsSettings').querySelectorAll('details')[index];panel.open=true;
  $('axRule').value=select.value;$('axRule').onchange();$('axNotice').textContent='已保存到当前评分模型';
 }
 $('axRules').onsubmit=e=>{
  e.preventDefault();const rule=read();rule.only=rule.only.toUpperCase().replace(/，/g,',').replace(/\s/g,'');
  if(rule.only&&rule.only.split(',').some(p=>!Object.hasOwn(dataset,p)))return $('axNotice').textContent='品种代码无效';
  apply({rules:{...a.rules,[select.value]:rule}},0);
 };
 $('axReset').onclick=()=>{const rules={...a.rules};delete rules[select.value];apply({rules},0)};
 $('axAllocation').onsubmit=e=>{
  e.preventDefault();const caps=[];
  for(const line of $('axCaps').value.trim().split('\n').filter(Boolean)){
   const match=line.trim().match(/^(\d+(?:,\d+)+)=(\d+(?:\.\d+)?)$/);
   if(!match)return $('axNotice').textContent='请按 3,4,5=25 填写';
   const ids=[...new Set(match[1].split(',').map(x=>x-1))];
   if(ids.some(i=>!labels[i])||ids.length<2)return $('axNotice').textContent='请核对组内规则序号';
   caps.push({ids,max:+match[2]});
  }
  apply({mode:$('axMode').value,window:+$('axLook').value,bound:+$('axBound').value,adapt:$('axAdapt').checked,consensus:+$('axAgree').value,intraday:$('axIntra').checked,caps},1);
 };
}
function axFormula(s,i){
 if(i<9)return hintsFor(s)[i]+(!isRef(s)&&s.tech?' 当前参数 '+JSON.stringify(s.tech):isRef(s)?' 均线 '+s.fast+'/'+s.slow+'，敏感度 '+s.slope:'');
 const x=s.extra[i-9];return x.group===0?'按品种及生效日取人工分':x.kind+' · '+x.n+' 日 · '+x.shape+' · 阈值 '+x.limit+'%';
}
function axParseMinutes(text){
 const seen=new Set(),rows=[];
 for(const line of text.trim().split(/\r?\n/)){
  if(!line.trim()||line.toLowerCase().startsWith('period,'))continue;
  const [k,d,t,...rest]=line.trim().split(',').map(v=>v.trim()),v=rest.map(Number);
  if(![5,15,60].includes(+k)||!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(axDay(d))||new Date(d).toISOString().slice(0,10)!==d||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)||v.length!==5||rest.includes('')||!v.every(Number.isFinite)||v[2]<=0||v[1]<Math.max(v[0],v[3])||v[2]>Math.min(v[0],v[3])||v[4]<0||seen.has([k,d,t].join()))throw Error('第 '+(rows.length+1)+' 条格式、价格或时间重复，请检查');
  seen.add([k,d,t].join());rows.push([+k,d,t,...v]);
 }
 if(!rows.length||rows.length>12000)throw Error('每次导入 1 至 12000 条');
 const time=r=>axDay(r[1])*1440+(+r[2].slice(0,2)+6)%24*60+ +r[2].slice(3);
 return rows.sort((a,b)=>time(a)-time(b));
}
function axDetail(q){
 const p=q.product,host=$('axDetail');if(!host||!dataset?.[p])return;
 const env=axEnvironment(q.bars),z=axPeriods(p,q.day);
 host.innerHTML='<h2>市场环境 · '+env.trend+' / '+env.vol+'</h2><small>20 日效率比 '+number(env.er)+' · 近 10 日相对前 30 日平均绝对涨跌幅 '+number(env.ratio)+' 倍</small><details open><summary>主力周期共振 · '+number(z.score)+' 分</summary>'+
 table(['指标','月','周','日','60分','15分','5分'],['EMA 12/26','MACD 柱','ADX 14 强度与方向','动量 MOM 14','放量方向'].map((name,i)=>[name,...z.matrix.map(col=>col[i]==null?'—':col[i]>0?'<b class="axUp">多</b>':col[i]<0?'<b class="axDown">空</b>':'中性')]))+
 '<small>有效 '+z.votes+' / 30 项 · 多 100、中性 50、空 0 等权。日线按同约前收串联，含当期周月。分钟线换主力后重新预热，样本不足显示 —。动量比较当前与 14 周期前的收盘价。ADX 采用 Wilder 14 周期平滑，低于 25 记中性。缺失不计。</small></details>'+
 '<p class="axData">'+(profileStore.getItem('cta-minutes/'+p)?'自定义分钟线':account.market?'服务器分钟线':'分钟线')+' · '+[5,15,60].map(n=>n+' 分钟 '+safe(axMinutes(p).findLast(r=>r[0]===n&&r[1]<=q.day)?.[1]||'暂无')).join(' / ')+' · '+(config.analytics?.consensus?'已启用共振过滤':'仅用于共振展示')+'</p>'+
 '<details id="axHistory"><summary>因子历史、分布与贡献</summary><div class="form">'+choose('axFactor','查看规则',[[-1,'综合评分'],...axLabels(config).map((v,i)=>[i,v])])+choose('axDays','历史区间',[60,120,252,500].map(n=>[n,n+' 日']))+'</div><div id="axTrace"></div></details>'+
 '<details id="axExits"><summary>三种退出方案历史对照</summary><div class="form">'+axNum('axLow','综合分下限',0)+axNum('axHigh','综合分上限',100)+axNum('axFee','往返成本（基点）',lab.params.fee,0,1000)+'</div><button id="axRunExits">按当前方向和参数回测</button><div id="axExitOut"></div></details>';
 $('axFactor').value='-1';
 $('axRunExits').onclick=()=>axExitTest(q);
 $('axHistory').ontoggle=()=>{if($('axHistory')?.open)trace()};
 $('axFactor').onchange=$('axDays').onchange=trace;
 function trace(){
  const i=+$('axFactor').value,rows=dataset[p].filter(r=>r[0]<=q.day).slice(-$('axDays').value).map(r=>historyPoint(p,r));
  if(!rows.length)return;
  if(i===-1){
   $('axTrace').innerHTML='<p>主力合约 · 综合评分与各维度得分</p><div id="axPlot"></div><div class="axScroll">'+table(['交易日','合约','综合','宏观','中观','微观','信号'],rows.map(x=>[x.day,safe(x.code),number(x.score),safe(x.macroMissing?.every(Boolean)||x.source==='默认中性'?'缺失':x.dimensions[0]),...x.dimensions.slice(1).map(safe),safe(x.signal)]).reverse())+'</div>';
   drawHistoryChart($('axPlot'),rows.map(x=>x.day),rows.map(x=>x.score));return
  }
  const absent=x=>i<2&&(x.macroMissing?.[i]??(['默认中性','未录入','已过期'].includes(x.source)||x.source?.includes('采用中性')));
  const pattern=!independent(config)&&[5,6].includes(i);
  const inactive=x=>pattern&&x.points[i]===50&&!saved[recordKey({product:p,day:x.day,code:x.code},config)];
  const missingText=x=>x.source?.includes('覆盖不足')?'覆盖不足':x.source?.includes('留档')?'无留档':x.source==='已过期'?'已过期':'缺失';
  const vals=rows.map(x=>absent(x)?null:ruleScore((x.adjusted||x.points)[i],i)),bins=[0,0,0,0,0],last=rows.at(-1);
  if(!vals.some(Number.isFinite)){$('axTrace').innerHTML='<p class="axData">'+(i<2?'最新状态 · '+missingText(last)+'。本区间没有可用的宏观记录。默认中性值不计入历史分布。 <a href="#macro/templates/'+p+'">宏观模板 →</a>　<a href="#settings/manual">人工评分 →</a>':'本区间暂无有效指标数据。')+'</p>';return}
  for(const v of vals)if(Number.isFinite(v))bins[Math.min(4,Math.floor(v/20))]++;
  const state=(x,j)=>({code:x.code,score:vals[j],complete:Number.isFinite(vals[j]),signal:signal(vals[j],config.cutoff)});
  let k=rows.length-1;
  while(k>0&&Number.isFinite(vals[k-1])&&rows[k-1].code===last.code&&signal(vals[k-1],config.cutoff)===signal(vals.at(-1),config.cutoff))k--;
  const valid=j=>Number.isFinite(vals[j]);
  const summary=valid(rows.length-1)?'同向始于 '+rows[k].day+'，持续 '+(rows.length-k)+' 日 · 有效权重 '+number((last.weights||axWeights(config))[i]):'最新状态 · '+missingText(last);
  const missing=vals.filter(v=>!Number.isFinite(v)).length;
  const counts='有效 '+(rows.length-missing)+' 日 · 缺失 '+missing+' 日'+(pattern?' · 其中形态未触发 '+rows.filter((x,j)=>valid(j)&&inactive(x)).length+' 日':'');
  $('axTrace').innerHTML='<p>'+safe(axFormula(config,i))+'</p><p>主力 · '+summary+'</p><p>'+counts+'</p><div id="axPlot"></div>'+
  table(['0–19','20–39','40–59','60–79','80–100'],[bins])+
  '<div class="axScroll">'+table(['交易日','原始分','映射分','贡献','日变化','状态'],rows.map((x,j)=>!valid(j)?[x.day,'—','—','—','—',missingText(x)]:[x.day,number(x.points[i]),number(vals[j]),signedNumber(x.ruleDelta[i]),j&&valid(j-1)&&x.code===rows[j-1].code?signedNumber(x.ruleDelta[i]-rows[j-1].ruleDelta[i]):'—',inactive(x)?'未触发':axState(state(x,j),j?state(rows[j-1],j-1):null)]).reverse())+'</div>';
  drawHistoryChart($('axPlot'),rows.map(x=>x.day),vals);
 }
}
function axSeries(p,s,rows=dataset[p]){
 const bars=new Map(lab.data[p].rows.map(b=>[b[0],b]));
 return rows.map(r=>{
  const bar=bars.get(r[0]);if(!bar||bar[1]!==r[1])throw Error(p+' 行情和评分日期或合约不匹配');
  return {bar,...historyPoint(p,r,s)};
 });
}
function axMetrics(series,params){
 const result=simulate(series,params),{trades,equity}=result;
 const truncated=equity.length<series.length,markedThrough=series[equity.length-1]?.day;
 series=series.slice(0,equity.length);
 const ret=equity.slice(1).map((v,i)=>v/equity[i]-1),mean=axMean(ret),sd=Math.sqrt(axMean(ret.map(x=>(x-mean)**2)));
 const signals=series.filter(x=>x.complete&&['Buy','Sell'].includes(x.signal));
 const accuracy=[3,5,10].map(n=>{
  const hits=[];
  series.forEach((x,i)=>{
   const end=series[i+n],entry=series[i+1],px=entry&&(typeof DaySession!=="undefined"&&DaySession.day?DaySession.entry(x,entry.day)?.[0]:entry.bar[2]);
   if(!x.complete||!['Buy','Sell'].includes(x.signal)||!end||series.slice(i+1,i+n+1).some(pt=>pt.code!==x.code)||!(px>0&&entry.bar[6]>0&&end.bar[5]>0&&end.bar[6]>0))return;
   hits.push(+((end.bar[5]-px)*(x.signal==='Buy'?1:-1)>0));
  });
  return hits.length?number(100*axMean(hits))+'% / '+hits.length:'—';
 });
 return {...result,truncated,markedThrough,accuracy,signals:signals.length,sharpe:!truncated&&sd?mean/sd*Math.sqrt(252):null,rate:100*(equity.at(-1)/params.capital-1),annual:!truncated&&ret.length&&equity.at(-1)>0?100*Math.expm1(Math.log(equity.at(-1)/params.capital)*252/ret.length):null,stopRate:trades.length?100*trades.filter(t=>t.reason.includes('止损')).length/trades.length:null};
}
const axPct=x=>Number.isFinite(x)?number(x)+'%':'—';
const axHeaders=['信号日','3日 / 样本','5日 / 样本','10日 / 样本','交易','胜率','权益收益率','年化收益率','最大回撤','夏普','已实现净盈亏 ¥','浮动盈亏 ¥','异常'];
const axStatus=m=>m.truncated?'提前中止 · 仅计至 '+safe(m.markedThrough)+' · 异常 '+m.unfilled.length:m.unfilled.length;
const axCells=m=>[m.signals,...m.accuracy,m.trades.length,axPct(m.win),axPct(m.rate),axPct(m.annual),axPct(m.dd),number(m.sharpe),number(m.net),number(m.floating),axStatus(m)];
function axExitTest(q){
 const out=$('axExitOut'),lo=+$('axLow').value,hi=+$('axHigh').value;
 if(lo>hi||[...document.querySelectorAll('#axExits input,#exitPlans input')].some(el=>!el.checkValidity())){out.textContent='请核对分数区间、成本及退出参数';return}
 const params={...lab.params,stop:+$('stopATR').value,target:+$('targetATR').value,trail:0,fee:+$('axFee').value};
 for(const k of ['rangeDays','platformDays','paddingATR','atrDays'])params[k]=+$(k).value;
 const evaluation=evaluate(draft()),side=evaluation.complete?signal(evaluation.score,config.cutoff):'待评';
 const series=axSeries(q.product,config).map(x=>({...x,complete:x.complete&&x.score>=lo&&x.score<=hi&&(!['Buy','Sell'].includes(side)||x.signal===side)}));
 const data=['atr','range','breakout'].map((exit,i)=>({name:['ATR','支撑压力','平台突破'][i],...axMetrics(series,{...params,exit})}));
 const best=data.filter(m=>!m.truncated&&m.trades.length>=10&&!m.unfilled.length&&m.net>0).sort((a,b)=>b.rate-b.dd-(a.rate-a.dd))[0];
 out.innerHTML='<p>'+series[0].day+' 至 '+series.at(-1).day+' · 主力 · '+(['Buy','Sell'].includes(side)?side:'双向')+' · '+sizingText(params)+' · 最长 '+params.hold+' 日 · 不移动止损</p>'+table(['退出方式','交易','胜率','每笔均盈亏 ¥','收益率','最大回撤','止损率','异常'],data.map(m=>[m.name,m.trades.length,axPct(m.win),number(m.trades.length?m.net/m.trades.length:null),axPct(m.rate),axPct(m.dd),axPct(m.stopRate),axStatus(m)]))+'<p>'+(best?'历史优先复核 · '+best.name:'暂无满足条件的方案')+'</p><small>至少 10 笔、净盈利且无成交异常，按收益率减最大回撤排序。各方案只在条件成立时入场，样本可不同。</small>';
 returnChart(out,{退出:data.map(m=>curveRun(m.name,series,m))},'','退出方案收益对照');
}
function axDiff(a,b){
 const names={weights:'权重',cutoff:'阈值',curves:'映射曲线',extra:'扩展规则',analytics:'因子与过滤',tech:'技术参数',model:'模型',slow:'慢线',fast:'快线',missing:'缺失',ttl:'有效期',minimum:'覆盖率',slope:'敏感度'};
 const rows=[];
 function walk(x,y,path){
  if(JSON.stringify(x)===JSON.stringify(y))return;
  if((x&&typeof x==='object')||(y&&typeof y==='object')){
   for(const k of new Set([...Object.keys(x||{}),...Object.keys(y||{})]))walk(x?.[k],y?.[k],path+' '+(names[k]||(/^\d+$/.test(k)?+k+1:k)));
  }else rows.push([safe(path),safe(x??'—'),safe(y??'—')]);
 }
 walk(a,b,'');return rows.length?table(['配置','A','B'],rows):'配置相同';
}
function axCompare(){
 const versions=readLocal('cta-model-versions',[]);
 const choices=[...sixCodes.map(k=>[modelName(factory(k)),comboSettings(k)]),['原表 · 锁定基准',factory('A1')],['趋势与时机 · 旧版',comboSettings('legacy')],...versions.map((x,i)=>['V'+(versions.length-i)+' · '+modelName(x.config)+' · '+new Date(x.at).toLocaleString('zh-CN'),x.config])];
 const labels=choices.map(x=>x[0]);
 researchRoot.querySelector('section').insertAdjacentHTML('afterbegin','<h2>模型与版本回测</h2><div class="form">'+axOptions('axA','版本 A',labels)+axOptions('axB','版本 B',labels)+axNum('axCost','往返成本（基点）',lab.params.fee,0,1000)+'</div><details><summary>逐项配置差异</summary><div id="axDiff" class="axScroll"></div></details><div class="actions"><button id="axCompare">同区间回测</button><button id="axOptimize">归因优化 · 当前品种与模型</button></div><p id="axProgress"></p><div id="axCompareOut"></div><h2>权重方案对照</h2><small>两个模型共用模拟复盘中的仓位、保护和退出参数。优化只分析所选品种的当前生效模型。</small>');
 const pos=Math.max(0,sixCodes.indexOf(comboCode(config)));$('axA').value=pos;$('axB').value=pos^1;
 const section=researchRoot.querySelector('section');
 mountSix(section);section.prepend($('studyProduct').closest('.studyControls'));
 $('axOptimize').textContent='归因优化 · '+focusProduct+' / '+modelName(config);
 const chosen=()=>[$('axA'),$('axB')].map(el=>choices[+el.value][1]);
 function diff(){$('axDiff').innerHTML=axDiff(...chosen());$('axCompareOut').replaceChildren();$('axProgress').textContent=''}
 $('axA').onchange=$('axB').onchange=$('axCost').onchange=diff;diff();
 async function run(opt){
  const out=$('axCompareOut'),msg=$('axProgress'),btn=$('axCompare'),other=$('axOptimize');
  if(!$('axCost').reportValidity())return;
  const params={...lab.params,fee:+$('axCost').value},pair=chosen();
  const controls=[btn,other,$('axA'),$('axB'),$('axCost')].filter(el=>!el.disabled);
  out.replaceChildren();
  for(const el of controls)el.disabled=true;
  try{
   if(account.market)await ensureProducts(opt?[focusProduct]:scopeIds(),opt?!!config.analytics?.consensus:pair.some(s=>s.analytics?.consensus));
   if(!out.isConnected)return;
   if(opt)return await axOptimize(out,params);
   const rows=[],ids=scopeIds(),plots={};
   for(const p of ids){
    if(!out.isConnected)return;
    msg.textContent='正在回测 '+p+' · '+(rows.length/2+1)+' / '+ids.length;
    await new Promise(resolve=>setTimeout(resolve,0));
    for(const [j,s] of pair.entries()){
     const series=axSeries(p,s,dataset[p].slice(-period)),last=series.at(-1);
     const result=axMetrics(series,params);
     (plots[p]??=[]).push(curveRun(j?'版本 B':'版本 A',series,result));
     rows.push([linkReplay(p),j?'B':'A',number(last.score),tag(last.signal),...axCells(result)]);
    }
   }
   msg.textContent=ids.length?'每品种独立 · '+params.capital+' 元 · '+sizingText(params)+' · '+params.fee+' 基点 · '+(params.exit||'atr')+' · 次日开盘成交 · 次日开盘至第 N 日收盘，排除跨主力切换样本 · 夏普按 252 日年化，零无风险利率。':'范围内没有品种';
   out.innerHTML=table(['品种','版本','最新分','信号',...axHeaders],rows);
   returnChart(out,plots,focusProduct,'同区间收益对照');
  }catch(err){msg.textContent=err.message}finally{for(const el of controls)el.disabled=false}
 }
 $('axCompare').onclick=()=>run(false);$('axOptimize').onclick=()=>run(true);
}
function axChangeWeight(s,i,value){
 const cfg=structuredClone(s);if(i<9)cfg.weights[i]=value;else cfg.extra[i-9].weight=value;return cfg;
}
async function axOptimize(out,params){
 const p=focusProduct,base=inputs(),rows=dataset[p].slice(-period),mid=Math.floor(rows.length*.7);
 if(rows.length<50){out.textContent='至少需要 50 日历史';return}
 const series=axSeries(p,base,rows),train=series.slice(0,mid),test=series.slice(mid),original=axMetrics(train,params),prior=axMetrics(test,params);
 const weights=axWeights(base),labels=axLabels(base),candidates=[];
 const objective=m=>m.rate-m.dd;
 for(const [i,w] of weights.entries()){
  if(!w||!weights.slice(0,9).some((v,j)=>j!==i&&v))continue;
  if(!out.isConnected)return;
  out.textContent='训练段逐因子减权归因 · '+(i+1)+' / '+weights.length;
  await new Promise(r=>setTimeout(r,0));
  const cfg=axChangeWeight(base,i,w/2),alt=axMetrics(axSeries(p,cfg,rows.slice(0,mid)),params);
  if(!gridIssue(alt,mid))candidates.push({i,cfg,alt,gain:objective(alt)-objective(original)});
 }
 candidates.sort((a,b)=>b.gain-a.gain);
 out.innerHTML='<p>'+safe(p)+' · '+modelName(base)+' · 前 70% 训练，后 30% 独立验证。逐条权重减半，按训练收益率减最大回撤的改善选一个候选。</p>'+
 table(['训练段因子','新权重','交易','收益率','回撤','改善（百分点）'],candidates.map(x=>[safe(labels[x.i]),weights[x.i]/2,x.alt.trades.length,axPct(x.alt.rate),axPct(x.alt.dd),signedNumber(x.gain)]));
 if(!candidates.length||gridIssue(original,mid)){returnChart(out,{训练段:[curveRun('原版',train,original)]});out.insertAdjacentHTML('beforeend','<p>训练样本不足或成交异常，不发布。</p>');return}
 const {i,cfg,alt,gain}=candidates[0],after=axSeries(p,cfg,rows.slice(mid)),check=axMetrics(after,params);
 const enough=[prior,check].every(m=>!gridIssue(m,rows.length-mid));
 const passed=enough&&gain>0&&objective(check)>objective(prior)&&check.net>0;
 const desc=labels[i]+' · '+weights[i]+' → '+weights[i]/2;
 out.insertAdjacentHTML('beforeend','<h3>'+safe(desc)+'</h3>'+table(['区间',...axHeaders],[['训练原版',...axCells(original)],['训练候选',...axCells(alt)],['验证原版',...axCells(prior)],['验证候选',...axCells(check)]])+
 '<p>'+(passed?'两段均改善且验证盈利，可人工发布至当前模型的全部适用品种。':enough?'未通过双区间改善及验证盈利条件。':'验证不足 3 笔、成交不完整或权益异常。')+'</p><button id="axPublish" disabled>确认发布新版本</button>');
 const facts={optimization:{original:weights,index:i,trainEnd:train.at(-1).day,gain,validation:objective(check)-objective(prior),passed},product:p,range:[after[0].day,after.at(-1).day],params,config:cfg,version:scoreVersion(cfg),net:check.net,dd:check.dd,count:check.trades.length,win:check.win,attribution:{},samples:after.map(axSnapshot)};
 for(const t of check.trades){const item=facts.attribution[t.reason]??={count:0,net:0};item.count++;item.net+=t.net}
 const plots={验证段:[curveRun('原版',test,prior),curveRun('候选',after,check)]};
 for(const row of candidates)plots['训练 · '+(row.i+1)+' '+labels[row.i]]=[curveRun('原版',train,original),curveRun('候选',train,row.alt)];
 returnChart(out,plots,'验证段','减权前后收益对照');
 noteForm(out,facts,check.trades,null);
 $('noteTitle').value=p+' · 减权测试 · '+desc;$('hypothesis').value='降低该规则权重可能改善收益与回撤的差值。';
 $('experiment').value='训练 '+rows[0][0]+' 至 '+rows[mid-1][0]+' 改善 '+number(gain)+' 个百分点。验证 '+facts.range.join(' 至 ')+' 改善 '+number(objective(check)-objective(prior))+' 个百分点。原版净盈亏 '+number(prior.net)+' 元。用新增行情复测。';
 $('verdict').value=passed?'支持假设':enough?'不支持假设':'样本不足';
 const publish=$('axPublish');publish.disabled=!passed;
 publish.onclick=()=>{if(passed&&confirm('将候选权重发布到整个模型？当前配置将存入版本记录。')){activeSettings(cfg);audit('归因优化发布 '+desc);comparison();$('axProgress').textContent='已发布 '+desc+'，可从设置回滚'}};
}
function axMatrix(holder,pairs,labels){
 const matrix=labels.map((_,i)=>labels.map((_,j)=>i===j?1:null));
 for(const {i,j,r} of pairs)matrix[i][j]=matrix[j][i]=r;
 holder.insertAdjacentHTML('beforeend','<details><summary>完整相关性矩阵 · '+labels.length+' 条</summary><div class="axScroll">'+table(['规则',...labels.map((_,i)=>i+1)],matrix.map((row,i)=>[(i+1)+' '+safe(labels[i]),...row.map((r,j)=>{
 if(r==null)return '—';
 const c=corrColor(r);return '<span class="axCell" title="'+safe(labels[i]+' / '+labels[j])+'" style="background:rgb('+c.join(',')+');color:'+heatInk(c)+'">'+number(r)+'</span>';
 })]))+'</div></details><div class="form">'+axNum('axR','重复阈值 |r|',.8,.5,1)+'</div><button id="axDedup">生成去重方案</button><div id="axProposal"></div>');
 $('axDedup').onclick=()=>{
  if(!$('axR').reportValidity())return;
  const weights=axWeights(config),removed=new Set(),rows=[];
  const order=weights.map((_,i)=>i).filter(i=>weights[i]>0).sort((a,b)=>weights[b]-weights[a]);
  for(const i of order)if(!removed.has(i))for(const j of order){
   if(i===j||removed.has(j)||Math.abs(matrix[i][j])<+$('axR').value)continue;
   if(!independent(config)&&i+j===11&&[5,6].includes(i))continue;
   if(j<9&&weights.slice(0,9).filter((w,k)=>w&&!removed.has(k)).length===1)continue;
   if(independent(config)&&axGroup(config,j)===1&&!order.some(k=>k!==j&&!removed.has(k)&&axGroup(config,k)===1))continue;
   removed.add(j);rows.push([safe(labels[i]),safe(labels[j]),number(matrix[i][j])]);
  }
  $('axProposal').innerHTML=rows.length?table(['保留较高权重','拟停用','相关系数'],rows)+'<button id="axAccept">确认将重复项权重设为零</button>':'暂无可停用规则';
  if(rows.length)$('axAccept').onclick=()=>{
   if(!confirm('对当前模型全部品种应用？可以从设置恢复历史版本。'))return;
   let s=config;for(const j of removed)s=axChangeWeight(s,j,0);activeSettings(s);efficacy();
  };
 };
}
const axChecks=['信号与方向一致','宏观同向','中观同向','微观同向','有效权重达标','ATR 有效','净盈亏比达标','当日及周月预算已确认','同向共振达标','可用手数足够'];
function axGuardUI(host){
 const settings=readLocal('cta-guard',{}),required=settings.required||[4,5,9];
 host.insertAdjacentHTML('beforeend','<details id="axGuards"><summary>交易前检查条件</summary><form id="axGuardForm"><p>勾选设为强制，未勾选仅提示。已启用预算、止损与原有否决项始终生效。</p><div class="form">'+axChecks.map((name,i)=>axCheck('axGate'+i,name,required.includes(i))).join('')+axNum('axCoverage','最低覆盖率 %',settings.cover??65)+axNum('axRatio','最低净盈亏比',settings.rr??1.5,0,1000)+axNum('axConfirm','最低同向共振分',settings.votes??60)+'</div><button>保存检查条件</button><small id="axGuardMsg"></small></form></details>');
 $('axGuardForm').onsubmit=e=>{
  e.preventDefault();writeLocal('cta-guard',{required:axChecks.map((_,i)=>i).filter(i=>$('axGate'+i).checked),cover:+$('axCoverage').value,rr:+$('axRatio').value,votes:+$('axConfirm').value});$('axGuardMsg').textContent='已保存';
 };
}
function axChecklist(q,v,d,price,target,loss,lots,limit,b,why){
 const s=readLocal('cta-guard',{}),z=axPeriods(q.product,q.day),rr=((target-price)*d*q.multiplier-(b?.cost||0))/(b?.risk??loss*q.multiplier);
 const results=[v.complete&&signal(v.score,config.cutoff)===(d>0?'Buy':'Sell'),...v.dimensions.map(x=>(parseFloat(x)-50)*d>0),v.coverage>=(s.cover??65),dailyATR(q.bars,14)>0,Number.isFinite(rr)&&rr>=(s.rr??1.5),!!b&&!b.stale&&b.available>0,z.score!=null&&(d>0?z.score:100-z.score)>=(s.votes??60),lots>=1&&lots<=limit];
 if(v.issues?.length)why.push(...v.issues);
 return axChecks.map((name,i)=>{
  const must=(s.required||[4,5,9]).includes(i);if(must&&!results[i])why.push(name+'未通过');
  return [name,must?'强制':'提示',results[i]?'通过':'待核对'];
 });
}
function axLimits(q,b,entry=q.close){
 const s=readLocal('cta-budget',{}),holdings=readLocal('desk-holdings',{}),sector=s.sectors?.find(g=>g.includes(q.product))||[q.product];
 let same=0,related=0;
 for(const [id,n] of Object.entries(holdings)){
  if(n===0)continue;
  if(!Number.isSafeInteger(n))return {lots:0,note:'持仓手数异常'};
  if(!(s.corrPct||s.sectorPct&&sector.includes(id)))continue;
  const bar=lab.data?.[id]?.rows?.at(-1);
  if(!bar||bar[0]!==q.day||![bar[5],bar[10]].every(v=>Number.isFinite(v)&&v>0)||s.corrPct&&lab.data?.[q.product]?.rows?.at(-1)?.[0]!==q.day)return {lots:0,note:'持仓行情不完整'};
  const amount=Math.abs(n)*bar[5]*bar[10];
  if(sector.includes(id))same+=amount;
  if(!s.corrPct)continue;
  const r=id===q.product?1:correlationMatrix([q.product,id],60)?.corr[0][1];
  if(!Number.isFinite(r))return {lots:0,note:'持仓相关性样本不足'};
  if(Math.abs(r)>=(s.corrThreshold??.8))related+=amount;
 }
 const cost=entry*q.multiplier;
 if(!Number.isFinite(cost)||cost<=0)return {lots:0,note:'新仓名义金额无效'};
 const room=(pct,used)=>pct?Math.max(0,Math.floor((b.capital*pct/100-used)/cost)):Infinity;
 const caps=[room(s.sectorPct,same),room(s.corrPct,related),s.liquidPct?Math.floor(q.bars[0][4]*s.liquidPct/100):Infinity];
 const parity=readLocal('cta-parity',null);
 if(parity&&Object.hasOwn(parity.amounts,q.product)){
  const held=Math.abs(holdings[q.product]||0)*q.close*q.multiplier;
  const amount=parity.amounts[q.product];
  caps.push(parity.day===q.day&&Number.isFinite(held)&&held>=0&&Number.isFinite(amount)?Math.max(0,Math.floor((amount-held)/cost)):0);
 }
 return {lots:Math.min(...caps),note:['板块','相关','流动性','风险平价'].slice(0,caps.length).map((x,i)=>x+' '+(isFinite(caps[i])?caps[i]+' 手':'不限')).join(' · ')};
}
let axLoading;
async function axLabData(){
 if(lab.data)return;
 try{lab.data=await (axLoading??=fetch('/lab-data.json').then(r=>{if(!r.ok)throw Error('主力行情不可用');return r.json()}))}
 catch(e){axLoading=null;throw e}
}
function axSnapshot(s){
 const row=[s.day,s.code||s.bar[1],s.points,s.source,s.score,s.signal,s.complete];
 if(s.adjusted)row.push(s.adjusted,s.weights);
 return row;
}
function axWeightInfo(v){
 if(!v.stats)return '';
 const w=axWeights(config),labels=axLabels(config);
 return '<details><summary>动态权重依据 · '+config.analytics.window+' 日</summary>'+table(['规则','方向样本','IC','命中率','稳定性','原权重','生效权重'],v.stats.map((s,i)=>[safe(labels[i]),s.n,number(s.ic),axPct(s.hit==null?null:s.hit*100),number(s.stability),w[i],number(v.weights[i])]))+'<small>基于原始因子方向与下一交易日开盘至收盘收益，未使用当日信号的未来收益。最终权重含环境、适用范围及组上限。</small></details>';
}
function axParity(host,ids,m,amount){
 host.insertAdjacentHTML('beforeend','<p id="axParityStatus"></p><div class="actions"><button id="axParitySave">用当前配置限制计划手数</button><button id="axParityOff">取消配置限制</button></div><small>仅在启用风险预算时约束选中品种，按收盘名义金额扣除已有持仓，换日须更新。</small>');
 const show=()=>{const v=readLocal('cta-parity',null);$('axParityStatus').textContent=v?'执行限制 · '+v.day+' · '+Object.keys(v.amounts).join(' / '):'风险平价手数限制未启用'};
 $('axParitySave').onclick=()=>{writeLocal('cta-parity',{day:universe[0].day,amounts:Object.fromEntries(ids.map((p,i)=>[p,amount*m.weights[i]]))});show()};
 $('axParityOff').onclick=()=>{profileStore.removeItem('cta-parity');show()};show();
}

function axWarning(b){
 if(!b)return '';
 if(b.stale)return 'stale';
 if(b.paused)return 'pause';
 if(b.available<=0)return 'blocked';
 const s=readLocal('cta-budget',{});
 return b.remaining<=b.daily*.2||b.weekly<=b.capital*s.weekPct/500||b.monthly<=b.capital*s.monthPct/500?'low':'';
}
