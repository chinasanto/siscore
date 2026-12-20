// Decision key = prior completed daily bar + exact contract. Never use entry-day OHLC to score.
const DaySession=(()=>{
 const key='cta-entry-session',records=new Map(),pending=new Map();
 let day=profileStore.getItem(key)==='"day"';
 const id=(code,date)=>code+'/'+date;
 function install(rows){
  for(const x of rows){
   if(x.length!==11||!(x[0]<x[2])||!x[1]||!(x[9]>0))continue;
   records.set(id(x[1],x[0]),x)
  }
 }
 async function read(p){
  const response=await fetch('/day32/'+p+'.json'+(p==='updates'?'?t='+Math.floor(Date.now()/60000):''),{cache:p==='updates'?'no-store':'default'});
  if(!response.ok)throw Error('日盘数据未就绪');
  return response.json()
 }
 async function init(){
  if(!day)return;
  for(const name of ['recent','updates']){
   try{Object.values(await read(name)).forEach(install)}catch(e){console.warn(e.message)}
  }
 }
 async function ensure(p){
  if(!day||!/^[A-Z]{1,4}$/.test(p))return;
  if(!pending.has(p))pending.set(p,read(p).then(install).catch(e=>{pending.delete(p);throw e}));
  return pending.get(p)
 }
 function adjust(v,q){
  if(!day||!q||!Number.isFinite(v.score)||v.baseScore!=null)return v;
  const x=records.get(id(q.code,q.day)),baseScore=v.score;
  const wait=reason=>({...v,baseScore,delta:null,sessionReason:reason,complete:false,pass:false});
  if(!x)return wait('缺少对应时段快照');
  const [,,tradeDay,price,oi,,,,,close,priorOI]=x;
  if(price===null)return {...v,baseScore,tradeDay,delta:0,sessionReason:'无夜盘 · 沿用基础分'};
  const bars=q.bars||studyBars(q.code,q.day),atr=bars?.length>=20?dailyATR(bars.slice(0,41),14):null;
  if(!(price>0&&atr>0&&Math.abs(bars[0][3]-close)<1e-6))return wait('同合约基准或 ATR 不足');
  const prev=bars.slice(0,20),ma=prev.reduce((a,b)=>a+b[3],0)/20;
  const hi=Math.max(...prev.map(b=>b[1])),lo=Math.min(...prev.map(b=>b[2]));
  const move=price-close;
  const components=[Math.max(-5,Math.min(5,5*move/atr)),price>ma&&close<=ma?3:price<ma&&close>=ma?-3:0,
   price>hi?4:price<lo?-4:0,priorOI>0&&oi>priorOI?Math.sign(move)*Math.min(3,100*(oi-priorOI)/priorOI):0];
  const score=rounded(Math.max(0,Math.min(100,baseScore+components.reduce((a,b)=>a+b,0))));
  return {...v,score,baseScore,tradeDay,delta:rounded(score-baseScore),components:components.map(rounded),bias:score===50?'中性':score>50?'偏多':'偏空'}
 }
 function entry(prev,date){
  if(!day)return;
  const x=records.get(id(prev.code||prev.bar[1],prev.day||prev.bar[0]));
  if(x&&x[2]===date&&x[5]>0&&x[8]>0)return x.slice(5,9)
 }
 function forward(code,date,returns){
  if(!day)return returns;
  const x=records.get(id(code,date)),item=barsIndex.get(id(code,date));
  if(!x||!(x[5]>0&&x[8]>0)||!item)return [null,null,null];
  return [1,5,10].map((n,i)=>Number.isFinite(returns?.[i])&&item[0][item[1]+n]?.[3]>0?100*(item[0][item[1]+n][3]/x[5]-1):null)
 }
 function text(v,full=false){
  if(v.baseScore==null)return '';
  const d=v.delta==null?'待核对':(v.delta>0?'+':'')+v.delta.toFixed(2);
  if(!full)return d;
  return '日盘 · 基础 '+v.baseScore.toFixed(2)+' · 增量 '+d+' · '+(v.sessionReason||v.components.map((a,i)=>['偏离','穿越均线','突破','增仓'][i]+' '+(a>0?'+':'')+a).join(' / '))+(v.tradeDay?' · '+v.tradeDay:'')
 }
 function panel(host){
  const box=document.createElement('div');box.className='sessionPref';
  box.innerHTML='<h3>交易时段</h3><div class="personalChoices sixModes" role="group" aria-label="交易时段"><button type="button" data-session="night">夜盘</button><button type="button" data-session="day">日盘</button></div><p role="status"></p><details><summary>增量计算规则</summary><p>夜盘收盘价相对前收每偏离 1 ATR 计 ±5 分（封顶），穿越 20 日均线 ±3，突破前 20 日区间 ±4，增仓每 1% 按涨跌方向计 1 分（最多 3）。总分限制在 0–100。日盘新仓使用日盘开盘价，已有持仓保留夜间风险。</p></details>';
  host.querySelector('#personalModels').before(box);
  const msg=box.querySelector('p');
  const describe=()=>msg.textContent=day?'日盘开盘 · 基础分加夜盘增量。无夜盘沿用基础分，缺数据暂停新开仓。':'下一交易日首次开盘 · 使用日线基础分。无夜盘品种按日盘开盘。';
  describe();
  for(const b of box.querySelectorAll('button')){
   b.setAttribute('aria-pressed',day===(b.dataset.session==='day'));
   b.onclick=async()=>{
    if(!account.uid||b.getAttribute('aria-pressed')==='true')return;
    box.querySelectorAll('button').forEach(el=>el.disabled=true);
    msg.textContent='正在保存并重新计算…';
    profileStore.setItem(key,JSON.stringify(b.dataset.session));audit('交易时段切换为'+b.textContent);
    try{
     await flushAccount();
     day=b.dataset.session==='day';
     if(day)await init();
     axCache=new WeakMap();
     lab.recent=null;
     lab.playback=null;
     clearStudy();
     updateModelLabel(config);
     board();
     describe();
     for(const button of box.querySelectorAll('button'))button.setAttribute('aria-pressed',day===(button.dataset.session==='day'));
    }catch{msg.textContent='切换未完成，请重试'}
    finally{box.querySelectorAll('button').forEach(el=>el.disabled=false)}
   }
  }
 }
 return {get day(){return day},install,init,ensure,adjust,entry,forward,text,panel}
})();
