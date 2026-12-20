// Memory-only data caches never survive account reloads. Saved preferences are user scoped.
const MQ=(()=>{
 const key='cta-macro-templates-v1',ttl=5*60000;
 let prefs={},centerData=null,checked=0,loading,summary=null,loaded=0,pending;
 try{prefs=JSON.parse(profileStore.getItem(key)||'{}')||{}}catch{}
 const complete=new Set();
 const metrics=new Map(),packets=new Map(),live=new Map(),templates=new Map();
 const template=p=>{if(!templates.has(p))templates.set(p,MacroEngine.resolve(p,prefs));return templates.get(p)};
 const active=p=>['auto','mixed'].includes(template(p).mode);
 const enabled=()=>!prefs['*']?.mode||Object.values(prefs).some(t=>['auto','mixed'].includes(t.mode));
 async function request(url){
  if(typeof account!=='undefined'&&account.mirror&&url.startsWith('/api/macro/scores')){
   if(!account.macroPin)throw Error('本地缓存缺少配套的宏观快照');
   url+=(url.includes('?')?'&':'?')+'pin='+encodeURIComponent(account.macroPin);
  }
  const r=await userRequest(url,{cache:'no-store'});
  if(!r.ok)throw Error('宏观数据不可用');
  return r.json();
 }
 function memo(map,k,url){
  if(!map.has(k)){
   if(map.size>=48)map.delete(map.keys().next().value);
   const promise=request(url).catch(e=>{if(map.get(k)===promise)map.delete(k);throw e});
   map.set(k,promise);
  }
  return map.get(k);
 }
 function center(force=false){
  if(force){metrics.clear();packets.clear();loaded=0}
  if(!force&&centerData&&Date.now()-checked<ttl)return centerData;
  loading??=request('/api/macro').then(d=>{
   const accessChanged=centerData&&(centerData.superuser!==d.superuser||centerData.items.some((m,i)=>m.visible!==d.items[i]?.visible));
   const changed=centerData&&(centerData.revision!==d.revision||accessChanged);
   if(changed){metrics.clear();packets.clear();loaded=0}
   centerData=d;checked=Date.now();
   if(changed&&!force&&location.hash.startsWith('#macro')&&(accessChanged||['#macro','#macro/quality'].includes(location.hash)))setTimeout(()=>{if(location.hash.startsWith('#macro')&&(accessChanged||['#macro','#macro/quality'].includes(location.hash)))macroPage()},0);
   return d;
  }).finally(()=>loading=null);
  if(!force&&centerData){loading.catch(()=>{});return centerData}
  return loading;
 }
 function install(p,rows){
  if(!live.has(p))live.set(p,new Map());
  for(const row of rows)if(row[1])live.get(p).set(row[0],row);
 }
 function warm(){
  if(summary&&Date.now()-loaded<ttl)return Promise.resolve(summary);
  return pending??=request('/api/macro/scores').then(s=>{
   if(summary?.stamp!==s.stamp){packets.clear();live.clear();complete.clear();if(typeof axCache!=='undefined')axCache=new WeakMap()}
   summary=s;loaded=Date.now();
   for(const [p,rows] of Object.entries(s.products))install(p,rows);
   return s;
  }).finally(()=>pending=null);
 }
 async function ensure(p){
  if(!active(p))return;
  await warm();
  if(!complete.has(p))await bundle(p);
 }
 async function bundle(p){
  await warm();
  const url='/api/macro/scores?product='+encodeURIComponent(p);
  let data=await memo(packets,p,url);
  if(data.stamp!==summary.stamp){
   packets.delete(p);loaded=0;await warm();
   data=await memo(packets,p,url);
   if(data.stamp!==summary.stamp){packets.delete(p);throw Error('宏观版本不一致，本次未采用该数据')}
  }
  if(!complete.has(p)){install(p,data.rows);complete.add(p);if(typeof axCache!=='undefined')axCache=new WeakMap()}
  return data;
 }
 function input(p,day,s,manual){
  if(!active(p))return manual;
  const row=live.get(p)?.get(day),t=template(p);
  const score=row&&MacroEngine.score(t,row,false,s.weights);
  const result=MacroEngine.combine(manual,t,score);
  if(!summary&&result.fallback)result.source=result.source.replace('尚无当日留档','宏观数据未加载');
  if(!result.fallback&&row&&t.mode==='auto')result.source+=' · 覆盖 '+score.confidence+'%';
  return result;
 }
 function save(scope,rule){
  const next={...prefs};
  if(rule)next[scope]=rule;else delete next[scope];
  profileStore.setItem(key,JSON.stringify(next));prefs=next;templates.clear();
  axCache=new WeakMap();audit('宏观评分模板 · '+scope);
 }
 return {ready:p=>!active(p)||complete.has(p),stamp:()=>summary?.stamp,cached:()=>!!centerData,center,series:k=>memo(metrics,k,'/api/macro?series='+encodeURIComponent(k)).then(d=>d.rows),
  warm,bundle,ensure,active,enabled,input,template,save,preferences:()=>JSON.parse(JSON.stringify(prefs))};
})();
