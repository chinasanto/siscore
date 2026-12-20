// Saved simulations belong to the signed-in user. Guests keep an in-memory collection only.
const guestStrategies=new Map();
function exitRuleText(p){
 const method=p.exit==='range'?'支撑 / 压力 · '+p.rangeDays+' 日区间':p.exit==='break'?'平台突破 · '+p.platformDays+' 日平台':'止损 '+p.stop+' ATR · 止盈 '+p.target+' ATR';
 return method+(['range','break'].includes(p.exit)?' · 缓冲 '+p.paddingATR+' ATR':'')+' · '+(p.trail?'移动止损 '+p.trail+' ATR':'移动止损关闭');
}
async function strategyStore(action,id='',data={}){
 if(account.uid){
  if(action==='list'||action==='read')return accountAPI('/strategies'+(id?'?id='+encodeURIComponent(id):''));
  return accountAPI('/strategies',action==='remove'?{uid:account.uid,remove:id}:{uid:account.uid,...data});
 }
 if(action==='list')return [...guestStrategies.values()].reverse();
 if(action==='read'){
  if(!guestStrategies.has(id))throw Error('未找到策略，游客收藏只在当前页面有效。');
  return structuredClone(guestStrategies.get(id));
 }
 if(action==='remove')return guestStrategies.delete(id);
 if([...guestStrategies.values()].some(s=>s.name===data.name))throw Error('已经有同名策略，请换个名称');
 const record=structuredClone({...data.facts,...data,id:crypto.randomUUID(),created:Date.now()});
 const prev=guestStrategies.get(data.parent);
 if(data.parent&&!prev)throw Error('原档案已移除');
 record.root=prev?.root||record.id;record.revision=(prev?.revision||0)+1;
 if(prev){
  record.parentName=prev.name;
  record.changes=Object.fromEntries([...new Set([...Object.keys(prev.params),...Object.keys(record.params)])].filter(k=>prev.params[k]!==record.params[k]).map(k=>[k,[prev.params[k],record.params[k]]]));
 }
 guestStrategies.set(record.id,record);return record;
}
function strategySaveButton(next,facts){
 const parent=facts.archiveParent;
 const tools=document.createElement('div');tools.className='strategyTools';
 const save=document.createElement('button');save.type='button';save.id='saveStrategy';save.textContent='☆ 收藏策略';
 next.before(tools);tools.append(save,next);
 save.onclick=()=>{
  const dialog=document.createElement('dialog');dialog.className='strategyDialog';
  dialog.innerHTML='<form><h2>收藏策略</h2><label>策略名称<input required maxlength="48" autocomplete="off" id="strategyName"></label><p></p><small></small><div role="status"></div><div class="actions"><button type="button">取消</button><button type="submit">确认收藏</button></div></form>';
  const form=dialog.querySelector('form'),input=form.querySelector('input'),status=form.querySelector('[role=status]'),submit=form.querySelector('[type=submit]');
  input.value=(defaults[facts.product]||facts.product)+' · '+({atr:'ATR',range:'支撑压力',break:'平台突破'}[facts.params.exit])+' · '+facts.range[1];
  form.querySelector('p').textContent=facts.range.join(' 至 ')+'　'+exitRuleText(facts.params);
  form.querySelector('small').textContent=account.uid?'保存到当前账号，包括评分规则、原始信号和模拟参数。':'游客收藏仅在本页有效，刷新或登录后清除。';
  form.querySelector('[type=button]').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async e=>{
   e.preventDefault();const name=input.value.trim();if(!name){status.textContent='请输入策略名称';return}
   submit.disabled=true;status.textContent='正在保存…';
   const {product,range,params,config:sourceConfig,version,samples,net,dd,win,count,neutralMacro,market}=facts;
   try{
    await strategyStore('save','',{name,parent,facts:{product,range,params,config:{...sourceConfig,dayEntry:DaySession.day},version,samples,net,dd,win,count,neutralMacro,market}});
    save.textContent='★ 已收藏';save.disabled=true;
    const link=document.createElement('a');link.href='#strategies';link.textContent='查看收藏 →';tools.append(link);dialog.close();
   }catch(err){status.textContent=err.message;submit.disabled=false}
  };
  document.body.append(dialog);dialog.showModal();input.select();
 };
}
const Favorites=(()=>{
 const prefix='cta-flow-v1-',labels={all:'全部',study:'策略研究',decision:'每日决策',review:'复盘迭代'};
 const list=()=>Object.keys(account.prefs).filter(k=>k.startsWith(prefix)).map(k=>readLocal(k,null)).filter(x=>x&&Array.isArray(x.rows)).sort((a,b)=>b.time-a.time);
 function action(host,build,label){
  const box=document.createElement('div');box.className='strategyTools flowAction';
  const btn=document.createElement('button'),msg=document.createElement('small');
  btn.type='button';btn.textContent='☆ '+label;msg.setAttribute('role','status');box.append(btn,msg);host.append(box);
  btn.onclick=async()=>{
   btn.disabled=true;
   try{
    const item=build(),raw=JSON.stringify(item);
    if(!list().some(({id,time,...rest})=>JSON.stringify(rest)===raw)){
     const id=crypto.randomUUID();writeLocal(prefix+id,{...item,id,time:Date.now()});
    }
    await flushAccount();
    msg.innerHTML='<a href="#strategies/'+item.kind+'">'+(account.uid?'已收藏':'已临时收藏')+' · 查看收藏 →</a>';
   }catch(e){msg.textContent=e.message}
   finally{btn.disabled=false}
  };
 }
 function decision({product,code,fields:v,result:r,version,side}){
  return {kind:'decision',product,name:code+' · '+(v.xSide==='1'?'多头':'空头')+'计划',date:v.xDay,rows:[
   ['评分版本',version],['综合评分',r.directionScore],['信号',side],['执行评分',r.score],['基本面 / 中期 / 短期',[r.a,r.b,r.c].join(' / ')],['可用预算（元）',r.budget?.available],['每手风险（元）',r.budget?.risk],['下单日期',v.xOrderDay],['建仓价',v.xPrice],['止损价',v.xStop],['止盈价',v.xTarget],['计划手数',r.lots],['资金（元）',v.xMoney],['风险限制（%）',v.xRisk],['审核',r.allowed?'通过':'未通过'],['未通过原因',r.why?.join(' · ')],['计划理由',v.xReason]
  ]};
 }
 function review({facts:f,title,trade:t,hypothesis,experiment,verdict}){
  return {kind:'review',product:f.product,name:title||f.product+' · 交易复盘',date:f.range.join(' 至 '),rows:[
   ['评分版本',f.version],['平仓笔数',f.count],['区间净盈亏（元）',f.net==null?null:number(f.net)],['最大回撤',f.dd==null?null:number(f.dd)+'%'],
   ...Object.entries(f.attribution||{}).filter(([,a])=>a?.net!=null).map(([k,a])=>[k,a.count+' 笔 · '+number(a.net)+' 元']),
   ...(t?[['关联交易',t.date+' · '+t.code],['方向',t.d>0?'多头':t.d<0?'空头':null],['退出原因',t.reason],['交易净盈亏（元）',number(t.net)]]:[]),
   ['归因假设',hypothesis],['下一步测试',experiment],['结论',verdict]
  ]};
 }
 function detail(host,item,close){
  host.innerHTML='<div class="poolBar"><b>'+safe(item.name)+'</b><button type="button">收起</button></div><p>'+safe(item.date)+' · '+safe(item.product)+' · 历史快照</p><dl class="flowFacts">'+item.rows.filter(([,v])=>v!=null&&v!=='').map(([k,v])=>'<dt>'+safe(k)+'</dt><dd>'+safe(v)+'</dd>').join('')+'</dl>';
  host.querySelector('button').onclick=close;
 }
 const examples=[{"kind":"study","type":"pool","path":"example","name":"黄金、白银、沪铜 · 共享账户","product":"AU AG CU","date":"2025-12-03 至 2026-12-16","stats":"A1 · 收益 +30.95% · 回撤 6.70% · 39 笔","decision":"signal","review":"trade"},{"product":"AU","pool":"example","decision":"signal","review":"trade","kind":"decision","path":"signal","name":"黄金 AU2702 · 收盘信号","date":"2026-11-19","stats":"27.50 · Sell","rows":[["评分模型","A1 · 原表评分 · 经典"],["综合评分","27.50 · Sell"],["宏观来源","尚无当日留档 · 采用中性"],["收盘价",804.32],["ATR（14）",17.9625],["账户预算","初始 100 万元 · 单笔上限 10% · 日上限 3% · 组合风险 5%"],["下一交易日开仓","2026-11-20 · 空 1 手 · 801.88"],["初始止损 / 止盈","828.84 / 747.98"],["计划风险（含成本）","27,280.75 元"],["执行方式","历史日线撮合，不可带入当日委托"]]},{"product":"AU","pool":"example","decision":"signal","review":"trade","kind":"review","path":"trade","name":"黄金 AU2702 · 止盈复盘","date":"2026-11-20 至 2026-11-26","stats":"净盈亏 53,579.25 元","rows":[["评分模型","A1 · 原表评分 · 经典"],["信号日期","2026-11-19 · Sell"],["模拟开仓","801.88 · 空 1 手"],["初始 / 退出时止损","828.84 / 799.1"],["止盈价",747.98],["模拟平仓","2026-11-26 · 747.98 · 止盈"],["毛盈亏 / 成本（元）","53,900.00 / 320.75"],["净盈亏（元）","53,579.25"],["最大有利 / 不利波动（元）","53,900.00 / -1,860.00"],["初始止损风险（含成本）","27,280.75 元"],["归因","价格到达止盈位，按目标价退出。"],["验证实验","保持原信号，组合往返成本增加一跳。"],["组合验证区间","2026-08-25 至 2026-12-16"],["组合净额变化（元）","-420.00"]]},{"kind":"study","type":"pool","path":"metals","name":"贵金属 · 黄金与白银","product":"AU AG","date":"2025-12-03 至 2026-12-16","stats":"B2 · 收益 +34.23% · 回撤 3.81% · 21 笔","decision":"signal-metals","review":"trade-metals"},{"product":"AG","pool":"metals","decision":"signal-metals","review":"trade-metals","kind":"decision","path":"signal-metals","name":"白银 AG2612 · 收盘信号","date":"2026-10-30","stats":"21.30 · Sell","rows":[["评分模型","B2 · 趋势突破 · 连续"],["综合评分","21.30 · Sell"],["宏观来源","尚无当日留档 · 缺失"],["收盘价",12093],["ATR（14）",490.4396],["账户预算","初始 100 万元 · 单笔上限 10% · 日上限 3% · 组合风险 5%"],["下一交易日开仓","2026-11-02 · 空 1 手 · 11908"],["初始止损 / 止盈","12644 / 10436"],["计划风险（含成本）","11,111.45 元"],["执行方式","历史日线撮合，不可带入当日委托"]]},{"product":"AG","pool":"metals","decision":"signal-metals","review":"trade-metals","kind":"review","path":"trade-metals","name":"白银 AG2612 · 换月复盘","date":"2026-11-02 至 2026-11-05","stats":"净盈亏 -8,801.45 元","rows":[["评分模型","B2 · 趋势突破 · 连续"],["信号日期","2026-10-30 · Sell"],["模拟开仓","11908 · 空 1 手"],["初始 / 退出时止损","12644 / 12644"],["止盈价",10436],["模拟平仓","2026-11-05 · 12490 · 换月"],["毛盈亏 / 成本（元）","-8,730.00 / 71.45"],["净盈亏（元）","-8,801.45"],["最大有利 / 不利波动（元）","5,805.00 / -8,730.00"],["初始止损风险（含成本）","11,111.45 元"],["归因","主力切换，按旧合约开盘价退出。"],["验证实验","保持原信号，组合往返成本增加一跳。"],["组合验证区间","2026-08-25 至 2026-12-16"],["组合净额变化（元）","-120.00"]]},{"kind":"study","type":"pool","path":"energy","name":"能源 · 原油与燃油","product":"SC FU","date":"2025-12-03 至 2026-12-16","stats":"C2 · 收益 +10.35% · 回撤 2.38% · 43 笔","decision":"signal-energy","review":"trade-energy"},{"product":"FU","pool":"energy","decision":"signal-energy","review":"trade-energy","kind":"decision","path":"signal-energy","name":"燃油 FU2701 · 收盘信号","date":"2026-11-19","stats":"18.15 · Sell","rows":[["评分模型","C2 · 趋势择时 · 连续"],["综合评分","18.15 · Sell"],["宏观来源","尚无当日留档 · 缺失"],["收盘价",3928],["ATR（14）",250.5885],["账户预算","初始 100 万元 · 单笔上限 10% · 日上限 3% · 组合风险 5%"],["下一交易日开仓","2026-11-20 · 空 1 手 · 3940"],["初始止损 / 止盈","4316 / 3188"],["计划风险（含成本）","3,775.76 元"],["执行方式","历史日线撮合，不可带入当日委托"]]},{"product":"FU","pool":"energy","decision":"signal-energy","review":"trade-energy","kind":"review","path":"trade-energy","name":"燃油 FU2701 · 移动止损复盘","date":"2026-11-20 至 2026-12-01","stats":"净盈亏 -1,605.76 元","rows":[["评分模型","C2 · 趋势择时 · 连续"],["信号日期","2026-11-19 · Sell"],["模拟开仓","3940 · 空 1 手"],["初始 / 退出时止损","4316 / 4099"],["止盈价",3188],["模拟平仓","2026-12-01 · 4099 · 移动止损"],["毛盈亏 / 成本（元）","-1,590.00 / 15.76"],["净盈亏（元）","-1,605.76"],["最大有利 / 不利波动（元）","4,050.00 / -1,590.00"],["初始止损风险（含成本）","3,775.76 元"],["归因","移动止损触发，按调整后的止损位退出。"],["验证实验","保持原信号，组合往返成本增加一跳。"],["组合验证区间","2026-08-25 至 2026-12-16"],["组合净额变化（元）","-110.00"]]},{"kind":"study","type":"pool","path":"industry","name":"工业品 · 沪铜、螺纹钢与甲醇","product":"CU RB MA","date":"2025-12-03 至 2026-12-16","stats":"A2 · 收益 -5.29% · 回撤 10.64% · 49 笔","decision":"signal-industry","review":"trade-industry"},{"product":"CU","pool":"industry","decision":"signal-industry","review":"trade-industry","kind":"decision","path":"signal-industry","name":"沪铜 CU2610 · 收盘信号","date":"2026-09-08","stats":"79.97 · Buy","rows":[["评分模型","A2 · 原表评分 · 连续"],["综合评分","79.97 · Buy"],["宏观来源","尚无当日留档 · 采用中性"],["收盘价",110620],["ATR（14）",1155.2975],["账户预算","初始 100 万元 · 单笔上限 10% · 日上限 3% · 组合风险 5%"],["下一交易日开仓","2026-09-09 · 多 1 手 · 111170"],["初始止损 / 止盈","109430 / 114640"],["计划风险（含成本）","8,922.34 元"],["执行方式","历史日线撮合，不可带入当日委托"]]},{"product":"CU","pool":"industry","decision":"signal-industry","review":"trade-industry","kind":"review","path":"trade-industry","name":"沪铜 CU2610 · 跳空止损复盘","date":"2026-09-09 至 2026-09-11","stats":"净盈亏 -13,572.34 元","rows":[["评分模型","A2 · 原表评分 · 连续"],["信号日期","2026-09-08 · Buy"],["模拟开仓","111170 · 多 1 手"],["初始 / 退出时止损","109430 / 109850"],["止盈价",114640],["模拟平仓","2026-09-11 · 108500 · 跳空止损"],["毛盈亏 / 成本（元）","-13,350.00 / 222.34"],["净盈亏（元）","-13,572.34"],["最大有利 / 不利波动（元）","5,800.00 / -13,350.00"],["初始止损风险（含成本）","8,922.34 元"],["归因","开盘越过止损位，按开盘价退出，损失超过初始风险。"],["验证实验","保持原信号，组合往返成本增加一跳。"],["组合验证区间","2026-08-25 至 2026-12-16"],["组合净额变化（元）","-400.00"]]},{"kind":"study","type":"pool","path":"mixed","name":"跨市场 · 沪深300、国债与黄金","product":"IF T AU","date":"2025-12-03 至 2026-12-16","stats":"B1 · 收益 +22.52% · 回撤 6.28% · 21 笔","decision":"signal-mixed","review":"trade-mixed"},{"product":"T","pool":"mixed","decision":"signal-mixed","review":"trade-mixed","kind":"decision","path":"signal-mixed","name":"十年期国债 T2703 · 收盘信号","date":"2026-12-01","stats":"81.33 · Buy","rows":[["评分模型","B1 · 趋势突破 · 经典"],["综合评分","81.33 · Buy"],["宏观来源","尚无当日留档 · 缺失"],["收盘价",110.3],["ATR（14）",0.1754],["账户预算","初始 100 万元 · 单笔上限 10% · 日上限 3% · 组合风险 5%"],["下一交易日开仓","2026-12-02 · 多 1 手 · 110.25"],["初始止损 / 止盈","109.985 / 110.78"],["计划风险（含成本）","3,091.00 元"],["执行方式","历史日线撮合，不可带入当日委托"]]},{"product":"T","pool":"mixed","decision":"signal-mixed","review":"trade-mixed","kind":"review","path":"trade-mixed","name":"十年期国债 T2703 · 到期退出复盘","date":"2026-12-02 至 2026-12-15","stats":"净盈亏 4,009.00 元","rows":[["评分模型","B1 · 趋势突破 · 经典"],["信号日期","2026-12-01 · Buy"],["模拟开仓","110.25 · 多 1 手"],["初始 / 退出时止损","109.985 / 110.355"],["止盈价",110.78],["模拟平仓","2026-12-15 · 110.695 · 到期退出"],["毛盈亏 / 成本（元）","4,450.00 / 441.00"],["净盈亏（元）","4,009.00"],["最大有利 / 不利波动（元）","4,850.00 / -950.00"],["初始止损风险（含成本）","3,091.00 元"],["归因","达到持仓天数上限，按当日收盘退出。"],["验证实验","保持原信号，组合往返成本增加一跳。"],["组合验证区间","2026-08-25 至 2026-12-16"],["组合净额变化（元）","703.00"]]},{"kind":"study","type":"single","path":"single-au","name":"黄金 · ATR 趋势跟踪","product":"AU","date":"2025-12-03 至 2026-12-16","stats":"A1 · 收益 +25.29% · 回撤 5.71% · 14 笔"},{"kind":"study","type":"single","path":"single-ag","name":"白银 · 宽幅止损","product":"AG","date":"2025-12-03 至 2026-12-16","stats":"B2 · 收益 +17.34% · 回撤 3.21% · 16 笔"},{"kind":"study","type":"single","path":"single-cu","name":"沪铜 · 支撑压力","product":"CU","date":"2025-12-03 至 2026-12-16","stats":"C1 · 收益 -0.89% · 回撤 1.86% · 1 笔 · 验证样本不足"},{"kind":"study","type":"single","path":"single-if","name":"沪深300 · 平台突破","product":"IF","date":"2025-12-03 至 2026-12-16","stats":"C2 · 收益 -1.70% · 回撤 1.70% · 1 笔 · 验证样本不足"},{"kind":"study","type":"single","path":"single-fu","name":"燃油 · 短周期退出","product":"FU","date":"2025-12-03 至 2026-12-16","stats":"A2 · 收益 +2.40% · 回撤 0.45% · 26 笔"}];
 return {action,decision,review,detail,examples,list,labels,remove:async id=>{profileStore.removeItem(prefix+id);await flushAccount()}};
})();
async function strategyPage(){
 const route=location.hash.split('/')[1],example=Favorites.examples.find(x=>x.path===route);
 let tab=Object.hasOwn(Favorites.labels,route)?route:'all';
 researchRoot.innerHTML='<h1>收藏中心</h1><section class="strategyList"><div class="flowTabs">'+Object.entries(Favorites.labels).map(([k,v])=>'<button data-flow="'+k+'">'+v+'</button>').join('')+'</div><div class="strategyHead"><input type="search" aria-label="搜索收藏" placeholder="搜索名称、品种或日期"><select id="archiveKind" aria-label="策略类型"><option value="all">全部类型</option><option value="single">单品种</option><option value="pool">组合账户</option></select></div><div id="archiveViewer"></div><div id="publicFlows"></div><h2>我的收藏</h2><small id="flowCount"></small><div class="strategyTools" id="flowLinks"></div><div id="savedStrategies"></div></section>';
 const root=$('savedStrategies'),search=researchRoot.querySelector('input'),summary=$('flowCount'),filter=$('archiveKind'),viewer=$('archiveViewer'),pub=$('publicFlows');
 const tabs=[...researchRoot.querySelectorAll('[data-flow]')];
 let items=[],error='',loading=true,group=example?.type||example?.kind||route;
 if(['pool','single'].includes(route)){tab='study';filter.value=route}
 function draw(){
  const q=search.value.toLowerCase().trim(),kind=filter.value;
  search.suggestions=()=>[...Favorites.examples.filter(x=>(tab==='all'||tab===x.kind)&&(kind==='all'||kind===x.type)),...items.filter(s=>(tab==='all'||tab==='study')&&(kind==='all'||(kind==='pool')===Pool.isPool(s)))].map(x=>[x.name,x.name,x.product||'', [defaults[x.product],x.date,...(x.range||[]),...(x.members||[]).map(v=>v.product)].join(' ')]);
  const match=x=>(tab==='all'||tab===x.kind)&&[x.name,x.product,defaults[x.product],x.date].join(' ').toLowerCase().includes(q);
  for(const b of tabs)b.setAttribute('aria-pressed',b.dataset.flow===tab);
  filter.hidden=!['all','study'].includes(tab);
  const cases=Favorites.examples.filter(x=>match(x)&&(kind==='all'||kind===x.type));
  const groups=Object.entries({pool:'组合策略',single:'单品种策略',decision:'每日决策',review:'复盘迭代'}).filter(([key])=>cases.some(x=>(x.type||x.kind)===key));
  if(!groups.some(([key])=>key===group))group=groups[0]?.[0];
  const visible=cases.filter(x=>(x.type||x.kind)===group);
  pub.innerHTML=cases.length?'<h2>公共案例　<a href="#cases">评分教学</a> <small>历史模拟 · '+cases.length+' 个</small></h2>'+
   (groups.length>1?'<div class="gallerySwitch">'+groups.map(([key,label])=>'<button type="button" data-group="'+key+'" aria-pressed="'+(key===group)+'">'+label+'</button>').join('')+'</div>':'')+
   '<div class="flowCards">'+visible.map(x=>'<a href="'+(x.type==='single'?'#lab/strategy/public-':'#strategies/')+x.path+'"><b>'+safe(x.name)+'</b><small>'+safe(x.date)+'</small><span>'+safe(x.stats)+' →</span></a>').join('')+'</div>':'';
  for(const b of pub.querySelectorAll('[data-group]'))b.onclick=()=>{group=b.dataset.group;reset()};
  $('flowLinks').innerHTML=[['study','#lab/AU','模拟复盘'],['study','#lab/scan','全局扫描'],['decision','#','品种决策'],['review','#lab/knowledge','归因知识库']].filter(([k])=>tab==='all'||tab===k).map(([,url,t])=>'<a href="'+url+'">'+t+' →</a>').join('');
  const list=items.filter(s=>(tab==='all'||tab==='study')&&(kind==='all'||(kind==='pool')===Pool.isPool(s))).filter(s=>[s.name,s.product,defaults[s.product],...s.range,...(s.members||[]).flatMap(k=>[k,defaults[k]])].join(' ').toLowerCase().includes(q));
  const snapshots=kind==='all'?Favorites.list().filter(match):[];
  summary.textContent='共 '+(list.length+snapshots.length)+' 条 · '+(account.uid?'仅自己可见':'游客临时收藏，刷新后清除')+(error?' · '+error:'');
  root.replaceChildren();
  for(const item of snapshots){
   const row=document.createElement('article');row.className='strategyRow';
   row.innerHTML='<h2>'+safe(item.name)+'</h2><small>'+safe(Favorites.labels[item.kind])+' · '+safe(item.date)+'</small><div class="strategyTools"><button>查看快照</button><button>取消收藏</button></div><div></div>';
   const [open,del]=row.querySelectorAll('button'),box=row.lastElementChild;
   open.onclick=()=>Favorites.detail(box,item,()=>box.replaceChildren());
   del.onclick=async()=>{if(confirm('确认取消收藏「'+item.name+'」？')){try{await Favorites.remove(item.id);draw()}catch(e){summary.textContent=e.message}}};
   root.append(row);
  }
  if(!list.length&&!snapshots.length){root.textContent=loading?'正在读取…':q?'没有匹配的个人收藏。':({all:'可在模拟复盘、品种执行计划或归因分析中收藏。',study:'在模拟复盘中收藏策略，或从全局扫描保存组合档案。',decision:'打开评分总览中的品种，在执行计划下点击「收藏决策」。',review:'在归因分析或归因知识库中点击「收藏复盘」。'})[tab];return}

  for(const item of list){
   const {name,id,product,range,params,net,dd,win,count}=item;
   const row=document.createElement('article');row.className='strategyRow';
   const pool=Pool.isPool(item);
   row.innerHTML=`<h2>${safe(name)}</h2><small>${safe(pool?'组合账户':(defaults[product]||product))} · ${safe(pool?(item.members||[]).join(' / '):product)}　${safe(range.join(' 至 '))}</small>
    <p>${safe(pool?'共享本金 '+number(params.capital)+' 元 · 组合风险 '+params.poolPct+'% · 同时持仓 '+params.slots+' 个':exitRuleText(params)+' · '+sizingText(params))}</p><dl>${[['净盈亏（元）',signedNumber(net)],['最大回撤',number(dd)+'%'],['胜率',win==null?'—':number(win)+'%'],['平仓',count+' 笔']].map(([label,value],i)=>'<div><dt>'+label+'</dt><dd class="'+(!i?(net>0?'profit':net<0?'loss':''):'')+'">'+safe(value)+'</dd></div>').join('')}</dl>
    <div class="strategyTools"><a class="runSaved" href="#lab/strategy/${encodeURIComponent(id)}">载入复测</a><button type="button">取消收藏</button></div>`;
   if(pool){
    const link=row.querySelector('a');link.href='#strategies';link.textContent='查看组合与复测';
    link.onclick=e=>{e.preventDefault();const box=$('archiveViewer');box.replaceChildren();const view=document.createElement('div');box.append(view);Pool.openArchive(id,view)};
   }
   const remove=row.querySelector('button');if(account.uid&&!item.macroStudy)Flow.mount(row,item);
   const versions=document.createElement('details'),head=document.createElement('summary');
   head.textContent='版本 V'+(item.revision||1)+' · 迭代记录';versions.append(head);
   for(const v of items.filter(v=>(v.root||v.id)===(item.root||item.id)).sort((a,b)=>a.created-b.created)){
    const p=document.createElement('p');
    const changes=Object.entries(v.changes||{}).map(([k,[before,after]])=>(settingsLabels[k]||sizingFields[k]||k)+' '+(before??'—')+' → '+(after??'—'));
    p.textContent=['V'+(v.revision||1),v.name,v.parentName?'源自 '+v.parentName:'初始版本',v.range.join(' 至 '),'净盈亏 '+number(v.net),...changes].join(' · ');
    versions.append(p)
   }
   row.append(versions);
   remove.onclick=async()=>{
    if(readLocal('desk-cloud-'+id,null)||['运行中','已暂停'].includes(Flow.load()[id]?.state)){summary.textContent='请先停止模拟，再取消收藏';return}
    if(!confirm('确认取消收藏「'+name+'」？'))return;
    remove.disabled=true;
    try{await strategyStore('remove',id);items=items.filter(x=>x.id!==id);$('archiveViewer').replaceChildren();draw()}
    catch(e){remove.disabled=false;summary.textContent=e.message}
   };
   root.append(row);
  }
 }
 function reset(){viewer.replaceChildren();if(example)history.replaceState(null,'','#strategies'+(tab==='all'?'':'/'+tab));draw()}
 search.oninput=reset;filter.onchange=reset;
 for(const b of tabs)b.onclick=()=>{tab=b.dataset.flow;filter.value='all';history.replaceState(null,'','#strategies'+(tab==='all'?'':'/'+tab));viewer.replaceChildren();draw()};
 draw();
 if(example){
  const panel=document.createElement('div');viewer.append(panel);
  if(example.type==='single'){location.replace('#lab/strategy/public-'+example.path);return}
  const links=document.createElement('div');links.className='strategyTools';
  links.innerHTML=[['pool','组合策略'],['decision','收盘决策'],['review','成交复盘']].map(([key,label])=>{
   const dest=key==='pool'?(example.pool||example.path):example[key];
   return dest===route?'':'<a href="#strategies/'+dest+'">'+label+' →</a>';
  }).join('');
  panel.before(links);
  if(example.kind==='study')Pool.openArchive(example.path,panel,true);
  else{
   Favorites.detail(panel,example,()=>location.hash='strategies');
   Favorites.action(panel,()=>example,example.kind==='decision'?'收藏决策':'收藏复盘');
  }
 }
 try{if(account.uid)await Flow.sync();items=await strategyStore('list')}catch(e){error='策略读取失败 · '+e.message}
 loading=false;if(root.isConnected)draw();
}

async function loadStrategy(id){
 const hash=location.hash;
 try{
  const entry=Favorites.examples.find(x=>x.type==='single'&&id==='public-'+x.path);
  const record=entry?await fetch('/gallery-'+entry.path+'.json?v=cases19').then(r=>{if(!r.ok)throw Error('案例暂时无法读取');return r.json()}):await strategyStore('read',id),f=record.facts;
  if(!Object.hasOwn(dataset,f.product))throw Error('当前没有该品种的行情。');
  const archivedSignals=Array.isArray(f.samples)&&f.samples.length>0;
  await ensureProducts([f.product],!!f.config.analytics?.consensus,archivedSignals);
  if(hash!==location.hash)return;
  clearStudy();lab.page='模拟复盘';lab.product=f.product;lab.range=f.range.slice();lab.params={...f.params};
  lab.source={archiveParent:entry?null:id,facts:f,sourceName:record.name,neutral:f.neutralMacro,fromFavorite:true,archivedSignals};
  renderLab();
  if(f.weightReport){
   const host=document.createElement('div');$('results').prepend(host);
   weightReport(host,f.weightReport)
  }
  if(record.parent&&lab.recent?.facts?.product===f.product){
   const parent=await strategyStore('read',record.parent);
   if(hash!==location.hash)return;
   const a=parent.facts,box=document.createElement('section');box.className='versionEvidence';$('results').prepend(box);
   if(a.range.join()===f.range.join()&&JSON.stringify(a.samples)===JSON.stringify(f.samples)){
    const series=lab.recent.series,old=simulate(series,a.params),next=simulate(series,f.params);
    box.textContent='V'+record.revision+' 对照 V'+parent.revision+' · 净额变化 ¥'+money(next.net-old.net)+' · 回撤变化 '+number(next.dd-old.dd)+' 个百分点';
    returnChart(box,{同区间:[curveRun('V'+parent.revision,series,old),curveRun('V'+record.revision,series,next)]},'同区间','父子版本对照')
   }else box.textContent='原版与新版日期或信号不同，未直接比较。'
  }
  if(entry){
   const nav=document.createElement('div');nav.className='strategyTools';
   nav.innerHTML='<a href="#strategies/single">← 单品种案例</a><small>公共案例 · 历史模拟</small>';
   (researchRoot.querySelector('.studySource')||$('results')).before(nav);publicCaseValidation(nav,record);
  }
 }catch(e){
  if(hash===location.hash)researchRoot.innerHTML='<section>'+safe(e.message)+' <a href="#strategies">返回收藏中心</a></section>';
 }
}

// Forward paper tracking. Never submit orders or access broker credentials.
const Flow=(()=>{
 const key='desk-paper-v1',load=()=>readLocal(key,{}),save=x=>writeLocal(key,x);
 const add=(host,tag,text)=>{const el=document.createElement(tag);el.textContent=text;host.append(el);return el};
 function action(host,text,fn){
  const b=add(host,'button',text);b.type='button';b.className='secondary';
  b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){add(host,'p',e.message)}finally{b.disabled=false}};return b
 }
 const latest=()=>universe.find(x=>x.dominant)?.day;
 const products=f=>Pool.isPool(f)?f.samples:[{product:f.product,params:f.params,cfg:f.config}];
 async function prepare(f){
  const legs=products(f);
  await ensureProducts(legs.map(l=>l.product),legs.some(l=>l.cfg.analytics?.consensus));
  return legs
 }
 function rows(l,start,end,archive){
  const p=l.product,frozen=new Map((archive||[]).map(x=>[x[0],x]));
  const data=lab.data[p].rows.flatMap((bar,i)=>{
   const [day,code]=bar;if(day<start||day>end)return [];
   if(frozen.size){
    const x=frozen.get(day);if(!x||x[1]!==code)throw Error('归档交易日或合约不匹配');
    return [{bar,day,code,points:x[2],source:x[3],score:x[4],signal:x[5],complete:x[6],adjusted:x[7],weights:x[8]}]
   }
   if(dataset[p][i]?.[0]!==day)throw Error(p+' 日线与信号未同步');
   return [{bar,...historyPoint(p,dataset[p][i],l.cfg)}]
  });
  if(data[0]?.day!==start||data.at(-1)?.day!==end)throw Error(p+' 缺少区间端点，已暂停计算');
  return data
 }
 function run(f,legs,ongoing=false){
  const pool=Pool.isPool(f),p=f.params;
  const r=pool?Pool.run(legs,p,ongoing):simulate(legs[0].rows,p,false,ongoing,ongoing?DaySession.day:!!f.config.dayEntry);
  r.days??=legs[0].rows.map(x=>x.day);
  if(r.days.length!==r.equity.length||!r.equity.every(x=>x>0&&Number.isFinite(x)))throw Error('权益不完整，停止验证');
  return r
 }
 const line=(name,r)=>({label:name,days:r.days,equity:r.equity,metrics:{net:r.equity.at(-1)-r.equity[0],count:r.trades.length,dd:r.dd,win:r.win}});
 function paper(f,start,end){
  const legs=products(f).map(l=>{
   const series=rows(l,start,end);
   if(!Pool.isPool(f))return {...l,rows:series};
   return {...Pool.freeze(l.product,l.name,l.cfg,l.params,series),sector:l.sector,margin:l.margin}
  });
  return {legs,result:start===end?null:run(f,legs,true)}
 }
 async function track(id){
  const before=load()[id];if(before?.state!=='运行中'||before.end===latest())return;
  const {facts:f}=await strategyStore('read',id);await prepare(f);
  const end=latest(),{legs,result:r}=paper(f,before.start,end);
  const all=load(),x=all[id];if(!x||x.token!==before.token||x.state!=='运行中')return;
  const points=legs.map(l=>l.rows.map(v=>[v.bar[0],v.bar[1],v.signal,v.score]));
  if(x.points?.some((a,i)=>JSON.stringify(DaySession.day?a.slice(0,-1):a)!==JSON.stringify(points[i].slice(0,DaySession.day?Math.max(0,a.length-1):a.length))))throw Error('历史信号已修订，保留上次结果，请核对');
  Object.assign(x,{end,points,error:'',signals:legs.map(l=>l.product+' '+l.rows.at(-1).signal),r:r&&{days:r.days,equity:r.equity,trades:r.trades.map(t=>({code:t.code,date:t.date||t.day,end:t.end,entry:t.entry,price:t.price,net:t.net,lots:t.lots,d:t.d,reason:t.reason})),positions:r.positions,dd:r.dd,win:r.win}});
  save(all)
 }
 async function sync(){
  for(const [id,x] of Object.entries(load()))if(x.state==='运行中'&&x.end!==latest())try{await track(id)}catch(e){const a=load();if(a[id]?.token===x.token){a[id].error=e.message;save(a)}}
 }
 function reviewHistory(row,item){
  const root=add(row,'div','');root.className='archiveReview';
  action(root,'历史成交复盘',async()=>{
   const old=root.querySelector('section');if(old){old.remove();return}
   const {facts:f}=await strategyStore('read',item.id),pool=Pool.isPool(f);
   if(!pool)await ensureProducts([f.product],false,true);
   const legs=pool?f.samples:[{...products(f)[0],rows:rows(products(f)[0],...f.range,f.samples)}];
   const r=run(f,legs);
   if(Math.abs(r.net-f.net)>.01||r.trades.length!==f.count)throw Error('重算结果与存档不符，已停止写入复盘');
   const box=add(root,'section','');
   add(box,'strong','历史模拟 · '+r.trades.length+' 笔 · 净额 ¥'+money(r.net));
   add(box,'p','使用归档信号与原版参数，不写入模拟账户或当前风险预算。');
   if(!r.trades.length)return;
   const fills=r.trades.map(t=>{
    const leg=pool?legs.find(x=>x.product===t.product):legs[0],entry=leg.rows[t.start].bar,unit=entry[10],fee=t.cost*t.lots;
    const gross=(t.price-t.entry)*t.d*unit*t.lots;
    if(entry[1]!==t.code||Math.abs(gross-fee-t.net)>.01)throw Error('成交与合约或费用不匹配');
    return {code:t.code,signalDate:t.signalDate,score:t.score,entryDay:t.date||t.day,date:t.end,side:t.d>0?'多':'空',price:t.entry,exit:t.price,lots:t.lots,fee,gross,net:t.net,stop:t.firstStop,target:t.target,risk:Math.abs(t.entry-t.firstStop)*unit*t.lots+fee,mae:t.mae,mfe:t.mfe,versionId:item.id,capital:f.params.capital,strategy:item.name,reason:'历史模拟 · '+t.reason,archive:true}
   });
   tradeJournal(box,fills,[]);box.scrollIntoView({block:'nearest'})
  })
 }
 function mount(row,item){
  const id=item.id,host=document.createElement('div');row.append(host);reviewHistory(row,item);if(!item.macroStudy)serverPaper(row,item);
  function draw(){
   host.replaceChildren();const x=load()[id],tools=add(host,'div','');tools.className='strategyTools';
   const change=async state=>{
    const a=load();
    if(!a[id])a[id]={start:latest(),token:crypto.randomUUID()};
    a[id].state=state;save(a);await sync();await flushAccount();draw()
   };
   const old=Object.keys(account.prefs||{}).filter(k=>k.startsWith('desk-run-')).map(k=>readLocal(k,null)).filter(v=>v?.id===id);
   if(old.length){const h=add(host,'details','');add(h,'summary','已结束记录 · '+old.length);for(const a of old)add(h,'p',a.start+' 至 '+(a.end||a.start)+' · '+(a.r?'权益 ¥'+money(a.r.equity.at(-1)):'暂无成交'))}
   if(!x){action(tools,'启动日频模拟',()=>change('运行中'));add(host,'small','从最新完整日线起跟踪，下个交易日开始撮合，不发柜台委托。');return}
   add(tools,'strong',x.state+' · '+x.start+' 至 '+(x.end||'等待数据'));
   if(x.state!=='已停止'){
    action(tools,x.state==='运行中'?'暂停跟踪':'恢复并补算',()=>change(x.state==='运行中'?'已暂停':'运行中'));
    action(tools,'停止',()=>change('已停止'))
   }else action(tools,'重新启动',async()=>{if(confirm('保留已结束的运行记录并从今天重新开始？')){const a=load();writeLocal('desk-run-'+x.token,{...x,id});delete a[id];save(a);await change('运行中')}});
   if(x.error)add(host,'p',x.error);
   add(host,'small',(x.signals||[]).join(' · ')+'　按日线更新，恢复时补算。执行页使用当前评分，关联版本只用于对照。');
   for(const product of item.members||[item.product]){
    const q=universe.find(y=>y.dominant&&y.product===product);
    if(q&&x.state==='运行中')action(tools,product+' 核对执行',()=>{lab.trackVersion={code:q.code,id};location.hash='contract/'+encodeURIComponent(q.code)})
   }
   if(!x.r)return;
   const r=x.r,box=add(host,'details','');add(box,'summary','权益 ¥'+money(r.equity.at(-1))+' · 持仓 '+r.positions.length+' · 平仓 '+r.trades.length);
   for(const t of r.positions)add(box,'p',t.code+' '+(t.d>0?'多':'空')+t.lots+' 手 · 入场 '+t.entry+' · 止损 '+t.stop+' · 止盈 '+t.target);
   const chart=add(box,'div',''),plots=[line('日频模拟',r)];
   const fills=readLocal('desk-fills',[]).filter(z=>z.simId&&z.versionId===id&&z.date>x.start&&z.date<=x.end);
   if(fills.length){
    const equity=r.days.map(d=>r.equity[0]+fills.filter(z=>z.date<=d).reduce((a,z)=>a+z.net,0));
    plots.push({days:r.days,equity,label:'SimNow 已平仓'});
    add(box,'small','柜台线仅计关联版本已匹配平仓，未计浮盈，手续费按预算估算。')
   }
   returnChart(chart,{跟踪:plots},'跟踪','同期表现');
   for(const t of r.trades.slice().reverse()){
    const p=add(box,'p',t.end+' · '+t.code+' '+t.lots+' 手 · '+t.entry+' → '+t.price+' · '+t.reason+' ¥'+money(t.net));
    action(p,'复盘',()=>{
     const review=add(box,'div','');
     tradeJournal(review,[{...t,date:t.end,price:t.entry,exit:t.price,capital:item.params.capital,strategy:item.name,side:t.d>0?'多':'空',versionId:id,reason:'日频模拟 · '+t.reason}],[]);
     review.scrollIntoView({block:'nearest'})
    })
   }
  }
  draw()
 }
 function trial(f,mode){
  const pool=Pool.isPool(f),legs=pool?f.samples:[{...products(f)[0],rows:rows(products(f)[0],...f.range,f.samples)}];
  const n=legs[0].rows.length,cut=Math.floor(n*.7);
  if(cut<2||n-cut<2)throw Error('可验证交易日不足');
  const test=legs.map(l=>({...l,rows:l.rows.slice(cut),prior:[]}));
  const params={...f.params};
  if(mode==='cost')params.slip=(params.slip||0)+1;
  else if(pool)params.poolPct=Math.max(.01,params.poolPct*.8);
  else params.hold=Math.max(1,Math.floor(params.hold*.8));
  if(JSON.stringify(params)===JSON.stringify(f.params))throw Error('已到参数下限，请选择其他实验');
  const candidate={...f,params},base=run(f,test),next=run(candidate,test),full=run(candidate,legs);
  const sufficient=[base,next].every(r=>r.trades.length>=3&&!r.unfilled?.length);
  return {base,next,sufficient,candidate:{...candidate,...(pool?{result:full}:{}),net:full.net,win:full.win,dd:full.dd,count:full.trades.length}}
 }
 function experiment(host,n){
  const panel=add(host,'section','');add(panel,'h3','原版本与候选版本验证');
  for(const v of lab.notes.filter(x=>x.parent===n.id&&x.validation))add(panel,'p',v.verdict+' · '+v.experiment);
  if(n.validation){add(panel,'p',n.verdict+' · '+n.experiment);return}
  const select=add(panel,'select','');select.setAttribute('aria-label','验证方案');
  select.add(new Option('收紧风险 · 持仓期限或组合风险降低 20%','risk'));select.add(new Option('成本压力 · 增加一跳滑点','cost'));if(n.trade.slip>0)select.value='cost';
  const out=add(panel,'div','');select.onchange=()=>out.replaceChildren();
  action(panel,'运行对照验证',async()=>{
   out.replaceChildren();const id=n.trade.versionId,record=await strategyStore('read',id),f=record.facts;
   if(!Pool.isPool(f))await ensureProducts([f.product],false,true);
   const mode=select.value,{base,next,sufficient,candidate}=trial(f,mode);
   const verdict=!sufficient?'样本不足':next.net>base.net&&next.dd<=base.dd?'支持假设':'不支持假设';
   const text=select.selectedOptions[0].text+' · '+base.days[0]+' 至 '+base.days.at(-1)+' · 净额差 ¥'+money(next.net-base.net)+' · 回撤差 '+number(next.dd-base.dd)+' 个百分点';
   add(out,'p',text+' · '+verdict+'。末段 30% 空仓起算，沿用原信号。每组至少 3 笔，仅供历史复核。');
   returnChart(out,{验证:[line('原版',base),line('候选',next)]},'验证','同区间验证');
   const entry={...n,id:crypto.randomUUID(),parent:n.id,title:('验证 · '+n.title).slice(0,120),verdict,experiment:text,validation:{mode,id,base:line('原版',base).metrics,next:line('候选',next).metrics}};
   delete entry.created;delete entry.summaryOnly;
   const submit=action(out,'写回知识库',async()=>{
    const res=await userRequest('/api/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(entry)});
    if(!res.ok)throw Error('写回失败，请核对权限');
    lab.notesReady=false;lab.notes=[{...entry,created:new Date().toISOString().slice(0,19).replace('T',' ')},...lab.notes.filter(x=>x.id!==entry.id)];submit.replaceWith(add(out,'span','已写回，原记录保留'))
   });
   if(sufficient){const store=action(out,'另存候选版本',async()=>{
    const v=await strategyStore('save','',{parent:id,name:record.name.slice(0,25)+' · '+mode+' '+Date.now(),facts:candidate});
    const link=add(out,'a','查看 V'+v.revision+' 与原版对照');link.href='#lab/strategy/'+encodeURIComponent(v.id);
    if(Pool.isPool(candidate)){link.href='#strategies';link.textContent='查看组合 V'+v.revision}
    entry.validation.child=v.id;store.replaceWith(link)
   })}
  })
 }
  function staging(host,series,params,facts,cut){
  const tool=add(host,'div','');tool.className='strategyTools';
  action(tool,'加入验证组合',()=>{
   const p=facts.product,cfg=facts.config;
   if(!p||!cfg||!series.every(x=>x.day===x.bar[0]))throw Error('缺少策略或日期');
   const basket=lab.validated??=new Map();
   basket.set(p,{p,cfg,params,series:series.slice(cut),end:series.at(-1).day});
   const dest=add(host,'div','');dest.className='validatedPool';
   host.querySelectorAll('.validatedPool').forEach(x=>{if(x!==dest)x.remove()});
   const render=()=>{
    dest.replaceChildren();add(dest,'p','本页验证组合 · '+[...basket.keys()].join(' / ')+' · 同品种保留最后一次选择');
    for(const k of basket.keys())action(dest,'移除 '+k,()=>{basket.delete(k);render()});
    if(basket.size<2)return;
    action(dest,'按共同验证期回测',async()=>{
     const items=[...basket.values()],start=items.map(x=>x.series[0].day).sort().at(-1),end=items.map(x=>x.end).sort()[0];
     await ensureProducts(items.map(x=>x.p));
     const legs=items.map(x=>Pool.freeze(x.p,modelName(x.cfg),x.cfg,x.params,x.series.filter(y=>y.day>=start&&y.day<=end)));
     if(legs.some(l=>l.rows.length<2))throw Error('验证区间没有足够重叠');
     const box=add(dest,'div','');Pool.show(box,legs,Pool.defaultsFor(params),{market:account.generation,mode:'参数验证组合',macro:MQ.stamp()||''})
    })
   };render()
  })
 }
 return {staging,mount,experiment,sync,paper,trial,load}
})();

if(typeof window!=='undefined'&&typeof account!=='undefined'&&account.uid){
 const advance=()=>{if(!document.hidden&&typeof universe!=='undefined'&&universe.length)Flow.sync().catch(()=>{})};
 setTimeout(advance,4000);setInterval(advance,60000);document.addEventListener('visibilitychange',advance)
}

function publicCaseValidation(anchor,record){
 const w=record.workflow;if(!w)return;
 const panel=document.createElement('section');panel.className='caseValidation';anchor.after(panel);
 const info=document.createElement('p');info.textContent=w.label+' · '+w.days+' 个交易日 · 初始资金 100 万元';
 const desc=document.createElement('p');desc.textContent='末段 30% 成本压力测试 · '+w.start+' 至 '+record.facts.range[1]+' · 往返增加一跳 · '+(w.sufficient?'净额变化 ¥'+money(w.next-w.base):'样本不足，暂不下结论');
 panel.append(info,desc);
 const buttons=document.createElement('div');buttons.className='strategyTools';panel.append(buttons);
 const plot=document.createElement('div');panel.append(plot);
 const check=document.createElement('button');check.textContent='复测验证区间';check.type='button';buttons.append(check);
 check.onclick=()=>{
  plot.replaceChildren();
  try{
   const {base,next}=Flow.trial(record.facts,'cost');
   if(Math.abs(base.net-w.base)>.01||Math.abs(next.net-w.next)>.01)throw Error('当前行情与归档结果有差异，请核对数据版本');
   const line=(label,r)=>({label,days:r.days,equity:r.equity,metrics:{net:r.net,dd:r.dd,win:r.win,count:r.trades.length}});
   returnChart(plot,{验证期:[line('原版',base),line('增加一跳',next)]},'验证期','同区间成本对照')
  }catch(e){plot.textContent=e.message}
 };
 const copy=document.createElement('button');copy.type='button';copy.className='secondary';copy.textContent=account.uid?'复制到我的策略':'登录后复制策略';buttons.append(copy);
 copy.onclick=async()=>{
  if(!account.uid){location.hash='account';return}
  copy.disabled=true;
  try{
   const facts=structuredClone(record.facts);delete facts.builtin;
   const v=await strategyStore('save','',{name:record.name+' · '+w.model+' · '+facts.range[1],facts});
   copy.remove();Flow.mount(panel,v)
  }catch(e){copy.disabled=false;desc.textContent=e.message}
 };
}


function serverPaper(row,item){
 if(!account.uid||!account.market||account.offlineCopy||account.permissions?.strategies===false)return;
 const k='desk-cloud-'+item.id,key='paper-result/'+item.id;
 const box=document.createElement('details');row.append(box);
 const title=document.createElement('summary'),body=document.createElement('div');box.append(title,body);
 function draw(result){
  const task=readLocal(k,null),r=result?.token===task?.token?result:null;
  title.textContent='服务器模拟 · '+(task?.state==='run'?(r?.error?'需核对':r?.end?'运行中':'等待首次计算'):task?.state==='pause'?'已暂停':'未启动');
  body.replaceChildren();
  const label=document.createElement('p');body.append(label);
  label.textContent='每 5 分钟检查完整日线，首次检查日为起点，次交易日开始模拟。暂停后恢复会补算。关闭浏览器仍运行，不发送委托。';
  const tools=document.createElement('div');tools.className='strategyTools';body.append(tools);
  const btn=(name,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=name;b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){label.textContent=e.message}finally{b.disabled=false}};tools.append(b)};
  async function update(state){writeLocal(k,state?{state,token:task?.token||crypto.randomUUID()}:null);await flushAccount();draw(result)}
  if(task?.state==='run')btn('暂停服务器模拟',()=>update('pause'));
  else btn(task?'恢复服务器模拟':'启动服务器模拟',()=>update('run'));
  if(task)btn('停止并重置',()=>{if(confirm('下次启动将从新的交易日起算，是否停止？'))return update(null)});
  btn('刷新运行结果',async()=>{const a=await accountAPI('');if(a.uid!==account.uid||a.prefs[k]!==account.prefs[k])throw Error('账号或任务已变化，请刷新页面');account.prefs[key]=a.prefs[key];draw(JSON.parse(a.prefs[key]||'null'))});
  if(!r)return;
  const s=document.createElement('p');body.append(s);
  s.textContent=(r.error||'')+(r.end?r.start+' 至 '+r.end+' · '+r.signals.join(' / ')+' · 权益 ¥'+number(r.equity.at(-1))+' · 平仓 '+r.count+' 笔 · 持仓 '+r.positions+' 项 · 最大回撤 '+number(r.dd)+'%':'');
  if(r.days?.length>1){const chart=document.createElement('div');body.append(chart);returnChart(chart,{服务器模拟:[{label:'影子账户',days:r.days,equity:r.equity}]})}
 }
 draw(JSON.parse(account.prefs[key]||'null'))
}

;
// Smart mode is a read-only decision layer. Execution always stays in the existing plan form.
(()=>{
 const key='cta-smart-mode',memo=new Map(),study=new Map();
 let smart=readLocal(key,true),scope='all',goal='均衡',years=1,run=0,progress='',busy=false,root,last='',pending='',selection='auto',savedList=[];
 const $s=id=>document.getElementById(id),esc=x=>safe(x),fmt=x=>Number.isFinite(x)?number(x):'—',cap=x=>Math.max(0,Math.min(100,x));
 const menu=[['','今日推荐','推荐','M3 18V6m0 12h18M6 14l5-5 4 3 6-7'],['watch','我的自选','自选','M12 3l3 6 6.5 1-4.8 4.7 1.1 6.3-5.8-3-5.8 3 1.1-6.3L2.5 10 9 9z'],['smart','策略中心','策略','M4 20V9h4v11zm6 0V4h4v16zm6 0V12h4v8z'],['trade','交易中心','交易','M3 7h17l-4-4M21 17H4l4 4'],['account','个人中心','我','M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 8 0 0 1 16 0']];
 const products=()=>universe.filter(q=>q.dominant&&(scope==='all'||favorites.includes(q.product)));
 const title=q=>defaults[q.product]||q.name.replace(/\d+$/,'');
 const session=()=>universe.find(q=>q.dominant)?.day;
 const opts=(id,values,v)=>'<select id="'+id+'" aria-label="'+({smScope:'研究范围',smGoal:'研究目标',smYears:'历史长度',smModel:'模型选择'}[id])+'">'+selectOptions(values,v)+'</select>';
 const defaultsForStudy=()=>({capital:readLocal('cta-budget',accountDefaults).capital,lots:1,fee:4,stop:1.5,target:3,trail:2,hold:10,losses:3,drawdown:5,cool:5,rollOpen:1,atrVersion:2,exit:'atr',budget:0,slip:1,extraFee:0});
 function usable(r,n){return !r.unfilled.length&&r.equity.length===n&&r.equity.every(x=>Number.isFinite(x)&&x>0)}
 function validate(rows,p){
  const r=simulate(rows,p),cost=simulate(rows,{...p,slip:(p.slip||0)+1});
  if(!usable(r,rows.length)||!usable(cost,rows.length))throw Error('持仓或权益异常');
  const segments=[0,1,2].map(k=>{const a=rows.slice(Math.floor(k*rows.length/3),Math.floor((k+1)*rows.length/3)),b=simulate(a,p);if(!usable(b,a.length))throw Error('验证期成交不完整');return b.net});
  const positive=segments.filter(x=>x>0).length;
  return {r,cost,positive,segments,good:r.trades.length>=3&&positive>=2&&cost.net>0&&r.net>0&&r.dd<=15};
 }
 function recent(q,cfg,n){
  const a=dataset[q.product].slice(-n);
  if(a.length<120||a.at(-1)[0]!==q.day||a.at(-1)[1]!==q.code)throw Error('历史不足或日期未对齐');
  return axSeries(q.product,cfg,a)
 }
 function inspect(q){
  const raw=assessment(q),v=evaluate(raw),state=v.complete?signal(v.score,config.cutoff):'待评';
  const live=liveFor(q),price=live?.[0]??q.close,d=state==='Buy'?1:state==='Sell'?-1:0;
  const h=memo.get(q.code),why=[],env=axEnvironment(q.bars),macro=macroInput(q,q.day);
  let plan,lots=0,quality=null,parts=[];
  if(d){
   if(!live)why.push('等待有效报价');
   else if(orderDate(q)<=q.day)why.push('报价未进入下一交易日');
   if(q.day!==session()||!(q.bars[0][4]>0)||q.bars[0][1]===q.bars[0][2])why.push('日线或流动性异常');
   if(h?.gaps>0.2)why.push('历史宏观覆盖不足');if(h?.fault)why.push('历史技术输入异常');if(h?.r&&h.r.dd>15)why.push('验证回撤超过 15%');if(!h?.good)why.push(h?.error||(!h?'待验证':h.r.trades.length<3?'验证不足 3 笔':'稳定性或成本检验未通过'));
   if(macro.fallback||macro.missing?.some(Boolean))why.push('宏观输入待核对');
   if(q.bars.length<41||!Number.isFinite(q.multiplier)||!(q.tick>0))why.push('合约信息或预热不足');if(!v.pass)why.push(raw.stops.includes('否决')?'止损已否决':'止损待确认');
   const z=exitScenarios(q,d,price,{atrDays:14,rangeDays:20,platformDays:5,paddingATR:.25,stopATR:1.5,targetATR:3});
   plan=preferredExit(q,z.plans);
   const b=plan?.budget;
   if(!plan)why.push('退出价不可用');
   else if(!b||b.estimated||b.stale)why.push('需确认风险预算');
   else if(b.paused||!(b.available>0)||!(b.lots>0)||b.usedMargin>=b.capital*.8)why.push('预算不足或保护中');
   else if(!(plan.ratio>=b.ratio))why.push('净盈亏比不足');
   else{
    lots=Math.min(b.lots,Math.floor(b.capital*.01/plan.risk));
    const draft=scanDraftLimits(q,v,state,plan);
    if(draft){lots=Math.min(lots,draft.lots);if(draft.reason!=='通过')why.push(draft.reason)}
    if(!(lots>0))why.push('超出参考风险额度');
    axChecklist(q,v,d,price,plan.target,Math.abs(price-plan.stop),lots,b.lots,b,why);
   }
   if(h?.r&&plan){
    const fit=v.dimensions.filter(x=>(parseFloat(x)-50)*d>0).length;
    parts=[Math.abs(v.score-50)*2,cap(50+h.cost.net/(h.r.equity[0]*.002)),h.positive*100/3,fit*20+(env.er>=.5?40:env.er>=.25?20:0),cap(plan.ratio*40)];
    quality=Math.round(parts.reduce((s,x,i)=>s+x*[.25,.25,.2,.15,.15][i],0));
    if(quality<70)why.push('机会质量不足 70');
   }
  }
  return {q,state,v,live,price,h,macro,env,quality,parts,plan,d,why,lots:why.length?0:lots,ready:!!(d&&quality>=70&&!why.length&&lots>0)}
 }
 function card(x){
  const {q,v,state,h,price,live,quality,env,macro,plan,why,parts}=x;
  const reason=why.length?why.slice(0,2).join(' · '):x.ready?'可核对计划':state==='Neutral'?'分数位于观望区间':'评分不完整';
  const dim=['微观','中观','宏观'].map((label,i)=>'<span>'+label+' <b>'+fmt(parseFloat(v.dimensions[2-i]))+'</b></span>').join('');
  return '<article class="smCard"><div class="smLine"><a href="#contract/'+esc(q.code)+'">'+esc(title(q))+' <small>'+esc(q.code)+'</small></a>'+tag(state)+'</div>'+
   '<div class="smScore"><div>综合评分<strong>'+fmt(v.score)+'</strong></div><div>机会质量<strong>'+(quality??'—')+'</strong></div><div>'+(live?'实时价':'收盘价')+'<strong>'+esc(price)+'</strong></div></div><div class="smDim">'+dim+'</div>'+
   '<p class="smWhy">'+(v.baseScore==null?'':esc(DaySession.text(v,true))+' · ')+esc(reason)+'</p>'+
   (plan?'<div class="smDim"><span>止损 <b>'+plan.stop+'</b></span><span>止盈 <b>'+plan.target+'</b></span><span>净盈亏比 <b>'+fmt(plan.ratio)+'</b></span></div>':'')+
   '<div class="smLine"><button class="smText" data-more="'+q.code+'">查看依据</button><a class="smGo" href="#contract/'+q.code+'" data-plan="'+q.code+'">'+(x.ready?'核对 '+x.lots+' 手计划':'查看计划限制')+'</a></div>'+
   '<div class="smReason" hidden><p>'+esc(env.trend)+' · '+esc(env.vol)+' · '+esc(macro.source)+'</p>'+
   (h?.r?'<p>末段验证 '+h.r.trades.length+' 笔 · 净额 ¥'+fmt(h.r.net)+' · 回撤 '+fmt(h.r.dd)+'% · 增加一跳后 ¥'+fmt(h.cost.net)+' · '+h.positive+'/3 段盈利</p>':'')+
   (parts.length?'<p>'+parts.map((n,i)=>['方向','成本后表现','稳定性','环境与方向','盈亏比'][i]+' '+fmt(n)).join(' · ')+'</p>':'')+
   (plan?'<p>'+esc(plan.name)+' · 单手风险 ¥'+fmt(plan.risk)+' · 参考 '+x.lots+' 手</p>':'')+'<p>'+esc(why.join('、'))+'</p><a href="#contract/'+q.code+'">逐项评分 →</a></div></article>'
 }
 function today(){
  const items=products().map(q=>{try{return inspect(q)}catch(e){return {q,error:e.message}}});
  const ordered=items.filter(x=>!x.error&&x.d).sort((a,b)=>Number(b.ready)-Number(a.ready)||(b.quality??-1)-(a.quality??-1)||Math.abs(b.v.score-50)-Math.abs(a.v.score-50));
  const ok=ordered.filter(x=>x.ready),b=riskBudget(session());
  const html='<div class="smHero"><div class="smLine"><h2>今日推荐</h2>'+scopeSelect()+'</div><small>'+session()+' 日线 · '+esc(modelName(config))+'</small><div class="smScore">'+[['主力品种',items.length],['方向信号',ordered.length],['可核对计划',ok.length]].map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')+'</div><div class="smLine"><span>'+(b&&!b.stale&&!b.estimated?'可用风险 ¥'+fmt(b.available):'风险预算待确认')+'</span><a href="#risk/budget">预算设置</a></div></div>'+
   '<div class="smLine"><h2>'+(ok.length?'优选机会':'暂无可执行优选')+'</h2><a href="#smart">一键研究 →</a></div>'+
   '<details class="smHint"><summary>推荐依据与风险限制</summary><p>近 252 日，末 30% 按当前规则验证。方向、成本后表现、稳定性、环境、盈亏比权重为 25 / 25 / 20 / 15 / 15。手数按 1% 与账户限额取低，执行页独立复核。质量分不是获利概率。</p></details>'+
   '<div class="smGrid">'+ok.map(card).join('')+'</div><h3>待核对 · '+(ordered.length-ok.length)+'</h3><div class="smGrid">'+ordered.filter(x=>!x.ready).map(card).join('')+'</div>'+
   '<details><summary>观望及数据不足 · '+(items.length-ordered.length)+'</summary>'+items.filter(x=>!x.d).map(x=>'<div class="smLine"><a href="#contract/'+x.q.code+'">'+esc(title(x.q))+'</a><span>'+esc(x.error||x.state)+' '+fmt(x.v?.score)+'</span></div>').join('')+'</details>';
  const focus=document.activeElement?.dataset?.more;const open=[...root.querySelectorAll('.smReason:not([hidden])')].map(e=>e.previousElementSibling.firstChild.dataset.more),expanded=[...root.querySelectorAll('details')].map(a=>a.open);
  root.innerHTML=html;root.querySelectorAll('details').forEach((a,i)=>a.open=!!expanded[i]);
  root.querySelectorAll('[data-more]').forEach(btn=>{const a=btn.parentElement.nextElementSibling;a.hidden=!open.includes(btn.dataset.more);btn.onclick=()=>{a.hidden=!a.hidden;btn.textContent=a.hidden?'查看依据':'收起依据'}});
  for(const btn of root.querySelectorAll('[data-more]')){if(open.includes(btn.dataset.more))btn.textContent='收起依据';if(btn.dataset.more===focus)btn.focus({preventScroll:true})}
  root.querySelectorAll('[data-plan]').forEach(el=>el.onclick=()=>{pending=el.dataset.plan;const item=ordered.find(x=>x.q.code===pending);if(item?.plan)lab.scanExit={code:pending,day:item.q.day,state:item.state,name:item.plan.name,stop:item.plan.stop,target:item.plan.target,reason:'智能推荐复核'}});
  $s('smScope').onchange=e=>{scope=e.target.value;draw()};
 }
 const scopeSelect=()=>opts('smScope',[['watch','我的自选'],['all','全部品种']],scope);
 async function checkHome(token){
  const targets=products().filter(q=>{try{const v=evaluate(assessment(q));return v.complete&&['Buy','Sell'].includes(signal(v.score,config.cutoff))&&!memo.has(q.code)}catch{return false}});
  let i=0;
  await Promise.all([1,2].map(async()=>{
   while(i<targets.length&&run===token){
    const q=targets[i++];
    try{await ensureProducts([q.product],!!config.analytics?.consensus);if(run!==token)return;
     const rows=recent(q,config,252);const h=validate(rows.slice(Math.floor(rows.length*.7)),defaultsForStudy());
     h.gaps=rows.filter(x=>/尚无|采用中性|默认中性|缺失|未录入|覆盖不足/.test(x.source)).length/rows.length;
     h.fault=rows.some(x=>!(x.bar[9]>0)||x.source==='异常行情已隔离'||Math.abs(dailyATR(studyBars(x.code,x.day)||[],14)-x.bar[9])>1e-5);
     memo.set(q.code,h)
    }catch(e){memo.set(q.code,{error:e.message})}
   }
  }));
  if(token===run&&targets.length)today()
 }
 async function researchOne(q,chosen){
  const id=q.product;
  await ensureProducts([id],!!chosen?.config.analytics?.consensus);
  const models=chosen?[chosen.config]:selection==='auto'?sixCodes.map(factory):[selection==='current'?structuredClone(config):factory(selection)];
  const penalty=goal==='稳健'?2:goal==='收益'?0.5:1;
  const trial=[],params=chosen?chosen.params:defaultsForStudy();
  if(!params.rollOpen)throw Error('换月口径可能前视');
  for(const cfg of models){
   const rows=recent(q,cfg,years*252),cut=Math.floor(rows.length*.7);
   for(const [stop,target] of chosen?[[params.stop,params.target]]:[[1.5,3],[1,2],[2,4]]){
    const p={...params,stop,target},r=simulate(rows.slice(0,cut),p);
    if(!gridIssue(r,cut))trial.push({cfg,p,rows,cut,utility:r.net-r.dd*p.capital*penalty/100});
   }
  }
  const top=trial.sort((a,b)=>b.utility-a.utility)[0];
  if(!top)throw Error('训练期有效交易不足 3 笔');
  let {cfg,p,rows,cut,utility}=top;
  const labelling=modelName(cfg);
  if(selection==='auto'){
   const original=cfg;
   for(const w of weightCandidates(original).slice(1,43)){
    const s={...original,weights:w.slice(0,9),extra:(original.extra||[]).map((x,k)=>({...x,weight:w[9+k]}))};
    const a=top.rows.slice(0,cut).map(x=>{const v=DaySession.adjust(baseEvaluate({...x,extra:s.extra,stops:[]},s.weights,s.curves||identityCurves,s),x);return {...x,...v,signal:signal(v.score,s.cutoff)}});
    const r=simulate(a,p),u=r.net-r.dd*p.capital*penalty/100;
    if(!gridIssue(r,cut)&&u>utility){cfg=s;utility=u}
   }
   if(cfg!==original)rows=recent(q,cfg,years*252);
  }
  let mismatch=0;
  for(const x of rows){
   const bars=studyBars(x.code,x.day);
   if(!bars?.length||x.source==='异常行情已隔离'||!(x.bar[9]>0)||Math.abs(dailyATR(bars,14)-x.bar[9])>1e-5||modelBars(bars,cfg).some((v,i)=>v!==x.points[i+2]&&!(Number.isFinite(v)&&Number.isFinite(x.points[i+2])&&Math.abs(v-x.points[i+2])<.011)))mismatch++
  }
  const tail=rows.slice(cut),v=validate(tail,p),r=simulate(rows,p);
  if(!usable(r,rows.length))throw Error('回测不完整');
  const gaps=rows.filter(x=>/尚无|采用中性|默认中性|缺失|未录入|覆盖不足/.test(x.source)).length;
  let unstable=0;
  for(let j=0;j<rows.length;j+=10){
   const x=rows[j],data=dataset[id],old=lab.data[id].rows,cache=axCache,i=data.length-rows.length+j;
   try{
    dataset[id]=data.slice(0,i+1);
    for(let k=Math.max(0,i-9);k<=i;k++){const r=data[k];dataset[id][k]=[r[0],r[1],r[2],(r[3]||[]).map((v,h)=>k+[1,5,10][h]>i?null:v),r[4]]}
    lab.data[id].rows=old.slice(0,i+1);axCache=new WeakMap();
    const prefix=historyPoint(id,dataset[id][i],cfg);
    if(prefix.score!==x.score||prefix.signal!==x.signal||prefix.complete!==x.complete)unstable++
   }finally{dataset[id]=data;lab.data[id].rows=old;axCache=cache}
  }
  const passed=!unstable&&v.good&&!mismatch&&gaps<=rows.length*.2;
  const facts={product:id,params:p,config:cfg,version:scoreVersion(cfg),range:[rows[0].day,q.day],samples:rows.map(axSnapshot),net:r.net,dd:r.dd,count:r.trades.length,win:r.win,market:account.generation||'local'};
  return {id,q,rows,tail,cfg,p,v,passed,unstable,mismatch,gaps,facts,labelling,total:trial.length}
 }
 function researchView(){
  const health=savedList.flatMap(x=>{
   const task=readLocal('desk-cloud-'+x.id,null),r=readLocal('paper-result/'+x.id,null);
   if(!task)return [];
   const state=task.state==='pause'?'已暂停':!r||r.token!==task.token?'等待首次计算':r.error?'数据待核对':r.end!==session()?'等待更新':r.count<3?'样本积累中':r.dd>Math.max(1,x.dd)*1.5?'回撤超出历史参考':r.equity.at(-1)<r.equity[0]?'累计亏损，建议复核':'跟踪中';
   return [[esc(x.name),state,r?.token===task.token?fmt(r.dd)+'%':'—']]
  });
  const list=[...study.values()],good=list.filter(x=>x.passed);
  root.innerHTML='<div class="smLine"><h2>智能研究</h2><a href="#strategies">收藏与运行 →</a></div><article class="smCard"><div class="smForm">'+scopeSelect()+opts('smGoal',['稳健','均衡','收益'].map(x=>[x,x+'优先']),goal)+opts('smYears',[1,3,5].map(x=>[x,'近 '+x+' 年']),years)+opts('smModel',[['auto','自动匹配六种组合'],['current','当前评分模型'],...sixCodes.map(k=>[k,modelName(factory(k))]),...savedList.filter(x=>x.version!=='portfolio-v1').map(x=>[x.id,'收藏 · '+x.name])],selection)+'</div><p>前 70% 选参，末 30% 独立验证并分三段检查。自动模式比较六种评分组合、三组 ATR 参数，再筛选因子权重。研究使用日线，保持此页打开。</p><button id="smRun">'+(busy?'停止研究':'开始智能研究')+'</button><p id="smStatus" role="status">'+esc(progress)+'</p></article><div class="smLine"><h3>通过 '+good.length+' / '+list.length+'</h3><a href="#lab/scan">专业扫描 →</a></div><div id="smPool"></div><div id="smOut"></div>';
  if(health.length)$s('smPool').insertAdjacentHTML('beforebegin','<h3>运行健康度</h3>'+table(['服务器模拟','状态','回撤'],health));
  for(const id of ['smScope','smGoal','smYears','smModel']){
   $s(id).disabled=busy;$s(id).onchange=e=>{const v=e.target.value;if(id==='smScope')scope=v;if(id==='smGoal')goal=v;if(id==='smYears')years=+v;if(id==='smModel')selection=v;study.clear();progress='';researchView()}
  }
  $s('smRun').onclick=async()=>{
   if(busy){run++;busy=false;progress='已停止，保留本次完成的结果';researchView();return}
   const t=++run;busy=true;study.clear();progress='读取策略与行情…';researchView();
   try{
    const chosen=savedList.some(x=>x.id===selection)?(await strategyStore('read',selection)).facts:null;
    const queue=chosen?universe.filter(q=>q.dominant&&q.product===chosen.product):products();
    for(const q of queue){
     if(t!==run)return;
     $s('smStatus').textContent=(study.size+1)+' / '+queue.length+' · '+title(q);
     await new Promise(ok=>setTimeout(ok,10));
     try{const result=await researchOne(q,chosen);if(t!==run)return;study.set(q.product,result)}
     catch(e){if(t!==run)return;study.set(q.product,{q,error:e.message})}
    }
    progress=queue.length?'研究完成，未修改评分设置或启动交易。':'没有可研究的主力品种'
   }catch(e){progress=e.message}finally{if(t===run){busy=false;researchView()}}
  };
  for(const x of list.sort((a,b)=>Number(!!b.passed)-Number(!!a.passed))){
   const el=document.createElement('article');el.className='smCard';$s('smOut').append(el);
   el.innerHTML='<div class="smLine"><h3>'+esc(title(x.q))+' · '+esc(x.q.code)+'</h3><b>'+(x.passed?'通过验证':'观察')+'</b></div>';
   if(x.error){el.append(x.error);continue}
   const v=x.v,r=v.r;
   el.insertAdjacentHTML('beforeend','<p>'+esc(x.labelling)+' · '+esc(exitRuleText(x.p))+'</p><div class="smDim"><span>验证净额 ¥'+fmt(r.net)+'</span><span>回撤 '+fmt(r.dd)+'%</span><span>'+r.trades.length+' 笔</span></div><p>盈利 '+v.positive+'/3 段 · 加一跳 ¥'+fmt(v.cost.net)+' · 宏观缺失或回退 '+x.gaps+'/'+x.rows.length+' 日 · 技术差异 '+x.mismatch+' 日 · 逐十日截断差异 '+x.unstable+' 次</p><details><summary>验证曲线与规则</summary><p>通过要求为至少 3 笔、2 段盈利、增加一跳后仍盈利、回撤不超过 15%、无技术差异、宏观缺失至多 20%。</p><div class="smPlot"></div>'+table(['规则','权重'],axLabels(x.cfg).map((n,i)=>[esc(n),fmt(axWeights(x.cfg)[i])]))+'</details><div class="strategyTools"><button type="button">收藏研究策略</button><a href="#lab/'+x.id+'">专业复盘</a></div>');
   el.querySelector('details').ontoggle=e=>{if(e.target.open&&!el.querySelector('svg'))returnChart(el.querySelector('.smPlot'),{验证期:[curveRun('基准',x.tail,r),curveRun('加一跳',x.tail,v.cost)]})};
   el.querySelector('button').onclick=async e=>{const btn=e.currentTarget;btn.disabled=true;try{const record=await strategyStore('save','',{name:x.id+' · 智能研究 '+comboCode(x.cfg)+' '+x.q.day+' '+Date.now().toString().slice(-5),facts:x.facts});const a=el.querySelector('.strategyTools a');a.href='#lab/strategy/'+record.id;a.textContent='重看已存策略';btn.textContent=account.uid?'已收藏':'临时收藏'}catch(err){btn.disabled=false;el.append(err.message)}}
  }
  const basket=good.length>=2?good.slice(0,12):list.filter(x=>x.v&&!x.mismatch&&!x.unstable).slice(0,12);
  if(basket.length>=2){
   const host=$s('smPool'),button=document.createElement('button');button.textContent=good.length>=2?'验证通过品种的组合风险':'查看观察组合风险（仅研究）';host.append(button);
   button.onclick=()=>{
    try{
     const ids=basket.map(x=>x.id),c=correlationMatrix(ids,60);
     if(!c)throw Error('相关性有效数据不足');
     const start=basket.map(x=>x.tail[0].day).sort().at(-1);
     const legs=basket.map(x=>Pool.freeze(x.id,x.labelling,x.cfg,x.p,x.tail.filter(y=>y.day>=start)));
     if(legs.some(l=>l.rows.map(x=>x.bar[0]).join()!==legs[0].rows.map(x=>x.bar[0]).join()))throw Error('交易日不一致');
     const part=document.createElement('div');host.replaceChildren(part);part.innerHTML='<p>最多取前 12 个品种。风险平价仅作参考，组合按下方独立预算回顾，不代表未参与筛选的样本外表现。</p>'+table(['品种','60 日风险平价参考'],ids.map((id,i)=>[id,fmt(c.weights[i]*100)+'%']));
     const view=document.createElement('div');host.append(view);Pool.show(view,legs,Pool.defaultsFor(basket[0].p),{market:account.generation,mode:'智能研究 · 筛选后回顾',macro:MQ.stamp()||''})
    }catch(e){button.textContent=e.message}
   }
  }
 }
 let updateHeader;
 function modeSwitch(){
  smart=!smart;if(account.uid)writeLocal(key,smart);
  if(location.hash)location.hash='';else draw()
 }
 function draw(){
  const hash=location.hash.slice(1),first=hash.split('/')[0],t=++run;
  if(busy){busy=false;progress='切换页面后已停止，保留已完成的结果'}
  if(first==='smart'||first==='watch')smart=true;
  document.body.classList.toggle('smActive',smart);
  const active=!hash||first==='smart';
  document.body.classList.toggle('smMain',smart&&active);
  root.hidden=!smart||!active;
  updateHeader(first);
  if(first==='account'&&$s('personalBody')&&!$s('accountMode')){
   const b=document.createElement('button');b.id='accountMode';b.className='secondary';b.textContent=smart?'切换专业模式':'切换智能模式';b.onclick=modeSwitch;$s('personalBody').prepend(b)
  }
  if(first==='watch'&&smart){if(!watchOnly)$s('watch').click();else board()}
  if(!smart||!active)return;
  if(!universe.length){root.textContent='正在读取最新完整交易日…';return}
  if(first==='smart'){
   researchView();
   strategyStore('list').then(a=>{if(run!==t||busy)return;savedList=a.filter(x=>!x.macroStudy);if(!savedList.some(x=>x.id===selection)&&!['auto','current',...sixCodes].includes(selection))selection='auto';researchView()}).catch(()=>{});
  }else{
   memo.clear();today();connectionInfo().then(()=>{if(run===t)today()});checkHome(t)
  }
 }
 function boot(){
  if(typeof universe==='undefined'||typeof dataset==='undefined'||typeof riskBudget==='undefined')return setTimeout(boot,100);
  root=document.createElement('div');root.id='smMain';$s('home').before(root);
  const desktop=document.querySelector('.desktopNav nav'),mobile=document.querySelector('main>.mobileTools');
  const original=[...desktop.children],bottom=[...mobile.children];
  const simple=menu.slice(0,4).map(([h,n])=>{
   const a=document.createElement('a');a.href='#'+h;a.textContent=n;return a
  });
  const compact=menu.slice(0,4).map(([h,,label,path])=>{
   const a=document.createElement('a');a.href='#'+h;a.className='settingsLink';
   a.innerHTML='<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>'+label;
   return a
  });
  compact.push(bottom[bottom.length-1]);
  updateHeader=first=>{
   const links=smart?simple:original,tools=smart?compact:bottom;
   if(desktop.firstElementChild!==links[0]){
    desktop.replaceChildren(...links);mobile.replaceChildren(...tools)
   }
   pro.querySelector('span').textContent=smart?'专业模式':'智能模式';
   pro.title='切换'+pro.textContent;
   if(smart||!first){
    const key=({contract:'watch',lab:'smart',compare:'smart',replay:'smart',risk:'trade',ctp:'account',settings:'account'}[first]??first);
    for(const a of [...links,...tools]){
     if(a.getAttribute('href')==='#'+key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')
    }
   }
  };
  const swapIcon='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16l-4-4M20 17H4l4 4"/></svg>';

  const pro=document.createElement('button');pro.type='button';pro.id='proMode';pro.innerHTML=swapIcon+'<span>智能模式</span>';pro.title='切换智能模式';pro.onclick=modeSwitch;
  const place=()=>{const mobile=matchMedia('(max-width:760px)').matches;const nav=document.querySelector(mobile?'main>.researchNav':'.desktopNav .navTools');if(pro.parentElement!==nav)nav.append(pro)};
  place();window.addEventListener('resize',place);
  function changed(){
   if(pending&&location.hash==='#contract/'+pending){
    const code=pending;pending='';let attempts=0;
    const wait=setInterval(()=>{if(location.hash!=='#contract/'+code||++attempts>160)clearInterval(wait);else if(!$s('analysis').hidden&&current()?.code===code&&$s('xQuick')){clearInterval(wait);contractPane('plan')}},100)
   }else pending='';
   setTimeout(draw,0)
  }
  window.addEventListener('hashchange',changed);
  let prev=null;
  setInterval(()=>{
   if(document.hidden)return;
   if(universe!==prev&&universe.length&&$s('status').hidden){prev=universe;draw()}
  },500);
  setInterval(()=>{
   if(smart&&!location.hash&&!document.hidden&&universe.length&&document.activeElement?.tagName!=='SELECT')today()
  },10000);
  if(universe.length&&$s('status').hidden)prev=universe;
  draw()
 }
 setTimeout(boot,0)
})();
