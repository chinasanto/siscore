// Trusted local code only. The request is JSON, never executable source.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),z=require('node:zlib');
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const src=k=>fs.readFileSync(path.join(__dirname,'../web',k+'.js'),'utf8');
function cut(k,a,b){const s=src(k),i=s.indexOf(a),j=s.indexOf(b,i);if(i<0||j<0)throw Error('模块版本不符 '+k);return s.slice(i,j)}
const load=file=>JSON.parse(z.gunzipSync(fs.readFileSync(file)));
const bundle={},macro={};
for(const p of input.ids){
 if(!/^[A-Z]{1,4}$/.test(p))throw Error('品种无效');
 bundle[p]=load(path.join(input.market,'history-'+p+'.json.gz'));
 const file=path.join(input.macro,p+'.gz');
 if(fs.existsSync(file))macro[p]=load(file);
}
const sessions={};
if(input.prefs['cta-entry-session']==='"day"'){
 const read=k=>JSON.parse(fs.readFileSync(path.join(__dirname,'../web/day32',k+'.json'),'utf8'));
 const updates=read('updates');
 for(const p of input.ids)sessions[p]=read(p).concat(updates[p]||[]);
}
const code=[
 'const profileStore={getItem:k=>input.prefs[k]},readLocal=(k,d)=>JSON.parse(input.prefs[k]||"null")??d,dataset={},barsIndex=new Map(),config={},account={market:false};',
 src('day-session'),'Object.values(sessions).forEach(DaySession.install);',
 cut('app','let universe','const defaults'),cut('app','const excelNames','function macroLabel'),cut('app','const identityCurves','function persist'),cut('app','function groupTotals','function scale'),cut('app','const rounded','const tag='),
 src('market-conditions'),src('macro-engine'),src('macro-client').replace('return {ready:p=>','return {prime:(p,r)=>{summary={};install(p,r)},ready:p=>'),
 cut('models','const isRef','function saveModel'),cut('models','function referenceMacro','function evidence'),
 cut('desk','function studyBars','function alerts'),cut('desk','function extraScores','const postDesk'),
 cut('analytics','const axMean','function axState'),cut('research','function historyPoint','function scopeIds'),
 cut('exits','function dailyATR','function exitRatio'),src('roll-prices'),cut('lab','function rollOpenPrice','function correlationMatrix'),src('portfolio'),
 cut('strategies',' const products=f=>',' async function track(id)'),
 `lab.data={};
 for(const [p,x] of Object.entries(bundle)){
  dataset[p]=x.research;lab.data[p]={rows:x.rows,chain:x.chain};
  x.research.forEach(([day,c],i)=>barsIndex.set(c+'/'+day,[x.bars[c],x.indices[i]]));
  if(macro[p])MQ.prime(p,macro[p].rows);
  else if(MQ.active(p))throw Error('宏观数据缺失');
 }
 const f=input.facts;
 if(products(f).some(l=>l.cfg.analytics?.consensus||!l.params.rollOpen)||f.macroStudy)throw Error('不支持分钟共振、预知换月或固定宏观实验');
 const {legs,result:r}=paper(f,input.start,input.day);
 const points=legs.map(l=>l.rows.map(v=>[v.bar[0],v.bar[1],v.signal,v.score]));
 if(r?.unfilled?.length)throw Error('存在未完成平仓');
 JSON.stringify({points,signals:legs.map(l=>l.product+' '+l.rows.at(-1).signal),equity:r?.equity||[f.params.capital],days:r?.days||[input.day],count:r?.trades.length||0,positions:r?.positions?.length??0,dd:r?.dd||0})`
].join('\n');
process.stdout.write(vm.runInNewContext(code,{input,bundle,macro,sessions},{timeout:20000,codeGeneration:{strings:false,wasm:false}}));
