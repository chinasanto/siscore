// Run the same audited scoring and execution functions on trusted server files.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=k=>fs.readFileSync(path.join(__dirname,'../web',k+'.js'),'utf8');
function block(k,from,to){
 const js=source(k),a=js.indexOf(from),b=js.indexOf(to,a);
 if(a<0||b<0)throw Error('missing scoring function '+from);
 return js.slice(a,b);
}
const context=vm.createContext({});
vm.runInContext([source('market-conditions'),block('models','const isRef','function saveModel'),block('app','const maxima','const groups'),block('app','function transform','function persist'),block('app','function groupTotals','function scale'),block('app','const rounded','const tag='),source('roll-prices'),block('lab','function rollOpenPrice','function correlationMatrix'),block('research','function ruleScore','function efficacy'),`
const identityCurves=maxima.map(()=>[0,50,100]),config={weights:maxima,cutoff:70};
function run(x){
 const scores=[],research=[],series=[];
 for(let i=0;i<x.rows.length;i++){
  const bar=x.rows[i],[day,code]=bar,k=x.indices[i],bars=x.bars[code].slice(0,k+1).reverse();
  const tech=marketConditions(bars),excel=baseEvaluate({points:[50,50,...tech],stops:[]});
  const ref=refEvaluate({points:[null,null,...referenceFactors(bars,refDefaults).scores],stops:[]},refDefaults.weights,identityCurves,refDefaults);
  research.push([day,code,tech,x.forward[i]]);
  scores.push([excel.score,ref.score]);
  series.push({bar,day,code,complete:excel.complete,score:excel.score,signal:signal(excel.score,70)});
 }
 const r=simulate(series,lab.params);
 const sample=series.slice(-252),offset=series.length-sample.length;
 const inputs=sample.map(({bar,day,code},i)=>{
  const idx=x.indices[offset+i],bars=x.bars[code],entry=bars[idx+1],exit=bars[idx+3];
  const three=entry?.[0]>0&&entry[4]>0&&exit?.[3]>0&&exit[4]>0?Number((100*(exit[3]/entry[0]-1)).toFixed(6)):null;
  return [day,[50,50,...research[offset+i][2]],x.forward[offset+i],three];
 });
 const rules={params:lab.params,inputs,runs:[],stats:[[],[]]};
 for(let k=0;k<9;k++){
  for(let m=0;m<2;m++){
   const stat=ruleStats('',k);
   for(const [,values,returns,three] of inputs)tallyRule(stat,ruleScore(values[k],k),m?[three,...returns.slice(1)]:returns);
   rules.stats[m].push(stat);
  }
  const run=simulate(sample.map((row,i)=>{
   const score=ruleScore(inputs[i][1][k],k);
   return {...row,score,signal:signal(score,70),complete:score!==null};
  }),lab.params);
  rules.runs.push({net:run.net,dd:run.dd,win:run.win,count:run.trades.length,equity:run.equity,unfilled:run.unfilled.length});
 }
 return {rules,research,scores,baseline:{net:r.net,dd:r.dd,count:r.trades.length,win:r.win,equity:r.equity,unfilled:r.unfilled.length}};
}`].join('\n'),context);
require('node:readline').createInterface({input:process.stdin}).on('line',line=>console.log(JSON.stringify(context.run(JSON.parse(line)))));
