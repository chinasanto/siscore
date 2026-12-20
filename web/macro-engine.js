// Pure scoring shared by the nightly publisher and the browser.
const MacroEngine=(()=>{
 const labels=['经济增长','通胀环境','货币信用','利率汇率','产业供需','机构持仓','期限结构','跨资产环境'];
 const profiles={
 AU:[5,10,10,40,15,10,5,5],AG:[10,10,10,25,20,10,10,5],CU:[20,5,10,10,30,10,10,5],FU:[15,5,5,10,40,10,10,5],
 IF:[25,10,30,15,0,10,0,10],IH:[20,10,35,20,0,10,0,5],IC:[30,10,25,10,0,10,0,15],IM:[25,5,35,10,0,10,0,15],
 TS:[15,15,40,15,0,10,0,5],TF:[20,15,35,15,0,10,0,5],T:[20,20,30,15,0,10,0,5],TL:[20,25,20,20,0,10,0,5],
 贵金属:[10,10,10,30,15,10,10,5],有色金属:[20,10,10,10,25,10,10,5],黑色产业:[25,10,15,5,20,10,10,5],
 能源化工:[15,10,10,10,20,10,15,10],农产品:[10,10,10,10,30,10,15,5],其他:[15,10,15,15,20,10,10,5]};
 const sectors={'贵金属':'AU AG PT PD','有色金属':'CU AL AO AD BC ZN NI SN PB LC LI SI PS','黑色产业':'I J JM RB HC WR SS SF SM','能源化工':'SC FU LU BU PG TA EB EG L MA V PP PX BR BZ PR PF NR RU SA FG SH PL','农产品':'A B M Y P OI RM RS C CS RR RI JR WH PM AP CJ CF CY SR JD LH PK SO','股指':'IF IC IH IM','国债':'TS TF T TL'};
 const sector=p=>Object.keys(sectors).find(k=>sectors[k].split(' ').includes(p))||'其他';
 const round=x=>Math.round(x*100)/100;
 function template(p){
  const type=sector(p),b=type==='国债',e=type==='股指',metal=type==='贵金属',fin=b||e,energy=['FU','SC','LU','BU','PG'].includes(p);
  const rules=[];
  function add(g,key,name,sign=1,w=1,lag=0,alt=lag?Math.max(1,Math.trunc(lag/2)):0,op=lag?'diff':'level',suffix=''){
   rules.push({g,key,name,sign,w,lag,alt,op,id:key+suffix,slot:([4,5,6].includes(g)||(fin&&g===2))?1:0});
  }
  const growth=b?-1:1;
  add(0,'PMI_M','制造业 PMI',growth,3);add(0,'PMI_M','PMI 动量',growth,2,3,1,'diff','_D');
  add(0,'IND_Y','工业增加值同比',growth,2);add(0,'EXPORT_Y','出口同比',growth);add(0,'IMPORT_Y','进口同比',growth);
  add(0,'PMI_N','非制造业 PMI',growth,e?3:1);add(0,'GDP_Y','GDP 累计同比变化',growth,1,1,2);
  add(1,'CPI_Y','居民消费价格同比',b||e?-1:1,2);
  add(1,'PPI_Y','工业品同比动量',b?-1:1,2,3,1);
  add(1,'T10YIE','美国通胀预期变化',b?-1:1,metal?3:1,60,20);
  add(2,'M2_Y','M2 同比变化',1,2,3,1);
  add(2,'M1_Y','M1 同比变化',1,1,3,1);
  add(2,'SHIBOR_1W','Shibor 1 周变化',-1,b?4:2,20,5);
  add(2,'SHIBOR_3M','Shibor 3 月变化',-1,2,20,60);
  add(2,'CN_TSF','社融增量同比差',1,1,12,12);
  add(2,'CN_RRR','大型银行准备金率变化',-1,1,1,3);
  add(3,'DFII10','美国实际利率变化',-1,metal?5:2,20,60);
  add(3,'DTWEXBGS','广义美元动量',-1,2,20,60,'rate');
  add(3,'DEXCHUS','美元兑人民币动量',fin?-1:1,2,20,60,'rate');
  if(!metal)add(3,'DGS10','美债收益率变化',-1,1,60,20);
  if(!fin){
   add(4,'stock_'+p,'注册仓单水平',-1,2);
   add(4,'stock_'+p,'注册仓单变化',-1,2,20,5,'diff','_D');
   if(metal){add(4,'GLD','黄金 ETF 持仓变化',1,4,20,60,'rate');add(4,'GOLD_OZ_CN','官方黄金储备变化',1,1,1,3)}
   if(energy){add(4,'WCESTUS1','商业原油库存变化',-1,3,4,1);add(4,'WRESTUS1','燃料油库存变化',-1,p==='FU'?5:2,4,1);add(4,'WPULEUS3','美国炼厂开工率',p==='SC'?1:-1,1)}
   if(['CU','AL','SN','NI','ZN','PB'].includes(p)){add(4,'SHFE_'+p,'上海金属周库存变化',-1,1,4,1);add(4,'LME_'+p,'伦敦金属库存变化',-1,1,20,5)}
   add(6,'CARRY_'+p,'90 / 150 天年化价差',1,2);
   add(6,'CARRY_'+p,'期限斜率变化',1,1,20,5,'diff','_D');
  }
  add(5,'NET_'+p,'前 20 多空持仓差占比',1,2);
  add(5,'NET_'+p,'持仓差占比变化',1,1,20,5,'diff','_D');
  add(7,'BREADTH_'+p,'剔除自身的 60 日市场广度',b||p==='AU'?-1:1);
  return {p,type,weights:[...(profiles[p]||profiles[type])],rules,mode:'auto',auto:70,minimum:60};
 }
 function resolve(p,prefs={}){
  const t=template(p);
  for(const key of ['*',t.type,p]){
   const a=prefs[key];if(!a)continue;
   for(const k of ['mode','auto','minimum'])if(a[k]!=null)t[k]=a[k];
   if(a.weights)t.weights=t.weights.map((w,i)=>a.weights[i]??w);
   for(const r of t.rules){
    const x=a.rules?.[r.id];if(!x)continue;
    for(const k of ['w','sign','short','z'])if(x[k]!=null)r[k]=x[k];
   }
  }
  return t;
 }
 function score(t,row,detail=false,slots=[15,10]){
  const [day,actual,data]=row,tot=Array(8).fill(0),got=tot.slice(),delta=tot.slice(),den=[0,0],side=tot.slice(),list=[];
  const slotSum=slots[0]+slots[1]||1;
  for(const r of t.rules){
   const lag=r.short?r.alt:r.lag,values=data[r.id+':'+lag],x=values?.[r.z?1:0],g=r.g;
   side[g]=r.slot;tot[g]+=r.w;
   const v=x==null?null:(x-50)*r.sign;
   if(v!=null){got[g]+=r.w;delta[g]+=r.w*v}
   if(detail)list.push({...r,period:lag,value:v==null?null:round(50+v)});
  }
  t.weights.forEach((w,g)=>{if(tot[g])den[side[g]]+=w});
  const adj=[0,0],weights=[],groups=[];let coverage=0;
  for(let g=0;g<8;g++){
   const k=side[g],w=tot[g]&&den[k]?t.weights[g]/den[k]:0;
   weights.push(w*slots[k]/slotSum);
   if(tot[g]){coverage+=weights[g]*got[g]/tot[g];adj[k]+=w*delta[g]/tot[g]}
   groups.push(got[g]?round(50+delta[g]/got[g]):null);
  }
  const ok=coverage+1e-9>=t.minimum/100&&coverage>0;
  const points=ok?adj.map(d=>round(50+d)):[50,50];
  const offset=(adj[0]*slots[0]+adj[1]*slots[1])/slotSum;
  const result={day,actual,points,score:ok?round(50+offset):50,confidence:round(coverage*100),ok,groups};
  if(detail){
   result.raw=coverage?round(50+offset/coverage):null;
   result.weights=weights.map(w=>round(w*100));
   result.factors=list.map(r=>{
    const weight=weights[r.g]*r.w/(tot[r.g]||1);
    return {...r,weight:round(weight*100),impact:ok&&r.value!=null?round(weight*(r.value-50)):0};
   });
  }
  return result;
 }
 function combine(manual,t,r){
  if(!['auto','mixed'].includes(t.mode))return manual;
  if(t.mode==='mixed'&&t.auto===0)return {...manual,usesManual:true};
  if(!r?.actual||!r.ok){
   const mixed=t.mode==='mixed';
   const missing=mixed?(manual.missing||manual.values.map(v=>v==null)):[true,true];
   const used=mixed&&!missing.every(Boolean);
   return {missing,values:used?manual.values:[50,50],source:(r?.actual?'宏观覆盖不足':'尚无当日留档')+(used?' · 沿用人工':' · 采用中性'),fallback:true,usesManual:used};
  }
  const a=t.mode==='auto'?1:t.auto/100;
  const missing=manual.missing||manual.values.map(v=>v==null);
  const source=t.mode==='auto'?'自动宏观':'混合宏观'+(a<1&&manual.source==='已过期'?' · 人工已过期，人工部分按中性':'');
  return {values:r.points.map((v,i)=>round(v*a+(missing[i]?50:manual.values[i])*(1-a))),source,usesManual:a<1&&!missing.every(Boolean)};
 }
 return {labels,profiles,sector,template,resolve,score,combine};
})();
if(typeof module!=='undefined'&&module.exports){
 module.exports=MacroEngine;
 if(require.main===module){
  const [cmd,dir,stamp,day]=process.argv.slice(2),fs=require('node:fs'),z=require('node:zlib');
  if(cmd==='templates')console.log(JSON.stringify(Object.fromEntries(process.argv.slice(3).map(p=>[p,MacroEngine.template(p)]))));
  if(cmd==='publish'){
   const pack=x=>z.gzipSync(JSON.stringify(x)),summary={stamp,day,version:'macro-v1',products:{}};
   for(const name of fs.readdirSync(dir).filter(s=>/^[A-Z]+\.gz$/.test(s))){
    const p=name.split('.')[0],t=MacroEngine.template(p),file=dir+'/'+name;
    const bundle=JSON.parse(z.gunzipSync(fs.readFileSync(file)));
    bundle.stamp=stamp;
    bundle.scores=bundle.rows.map(row=>{const v=MacroEngine.score(t,row);return [v.score,v.confidence,...v.points]});
    fs.writeFileSync(file,pack(bundle));
    summary.products[p]=bundle.rows.slice(-21);
   }
   fs.writeFileSync(dir+'/summary.gz',pack(summary));
  }
 }
}
