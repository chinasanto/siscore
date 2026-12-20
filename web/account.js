'use strict';
let account={uid:0,prefs:{}},queued={},activity=[],timer,saving=Promise.resolve();
const guestNotes=[],guestBackups=new Map();
const profileStore={
 getItem(k){return account.prefs[k]??null},
 setItem(k,v){
  if(this.getItem(k)===v)return;
  account.prefs[k]=v;
  if(account.uid){queued[k]=v;deferSave()}
 },
 removeItem(k){delete account.prefs[k];if(account.uid){queued[k]=null;deferSave()}}
};
function audit(label){
 if(!account.uid)return;
 activity.push(label);deferSave();
}
function deferSave(){clearTimeout(timer);timer=setTimeout(flushAccount,150)}
async function accountAPI(path,body){
 const response=await fetch('/api/account'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:JSON.stringify(body).length<14000}:{cache:'no-store',headers:{'X-CTA-User':String(account.uid)}});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'保存失败');
 return data;
}
function flushAccount(){
 clearTimeout(timer);
 if(!account.uid||(!Object.keys(queued).length&&!activity.length))return saving;
 const patch=queued,events=activity;queued={};activity=[];
 saving=saving.catch(()=>{}).then(async()=>{
  try{
   await accountAPI('/state',{uid:account.uid,patch,events});
   document.getElementById('saveError').hidden=true;
  }catch(e){
   queued={...patch,...queued};activity=events.concat(activity);
   const bar=document.getElementById('saveError');bar.hidden=false;bar.textContent='未同步 · '+e.message+' · 点击重试';
   throw e;
  }
 });
 saving.catch(()=>{});
 return saving;
}
async function userRequest(url,options={}){
 if(!account.uid&&url.startsWith('/api/notes')){
  if(options.body)guestNotes.unshift({...JSON.parse(options.body),created:new Date().toISOString().slice(0,19).replace('T',' ')});
  return new Response(JSON.stringify(guestNotes));
 }
 if(!account.uid&&url==='/api/sync'){
  const {id,payload}=JSON.parse(options.body);
  if(payload){guestBackups.set(id,payload);return new Response(null,{status:204})}
  return new Response(JSON.stringify({payload:guestBackups.get(id)}),{status:guestBackups.has(id)?200:404});
 }
 const res=await fetch(url,{...options,headers:{...options.headers,'X-CTA-User':String(account.uid)}});
 if(res.status===409)throw Error('会话已切换，请刷新');
 return res;
}
const sessionChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('cta-account-changed'):null;
if(sessionChannel)sessionChannel.onmessage=()=>location.reload();
function changedAccount(){sessionChannel?.postMessage('changed');location.reload()}
let openCtaTools;
function accountPanel(){
 const requested=new URLSearchParams(location.search).get('subscribe');
 const checkout=['standard','plus','pro','institution'].includes(requested)?'/checkout.html?plan='+requested:'';
 let promptLogin=!!checkout;
 if(account.uid&&checkout){location.replace(checkout);return}
 const panel=document.getElementById('accountDialog'),body=document.getElementById('accountContent');
 document.querySelectorAll('.accountAccess').forEach(btn=>{
  if(!btn.closest('.mobileTools'))btn.textContent='个人中心';btn.title=account.email||'游客模式 · 操作仅在当前页面有效';
  btn.onclick=()=>{location.hash='account'};
 });
 document.getElementById('saveError').onclick=flushAccount;
 document.getElementById('closeAccount').onclick=()=>panel.close();
 if(location.hash==='#forgot-password'&&!account.uid){history.replaceState(null,'',location.pathname+location.search);panel.showModal();recover('')}

 function protectRoutes(){
  const path=location.hash;
  if((!account.admin&&/^#(?:account\/(?:sync|history|users)|data|macro\/quality)(?:[/?]|$)/.test(path))||
     (account.permissions?.ctp===false&&/^#(?:ctp|trade\/orders)(?:[/?]|$)/.test(path))){
    history.replaceState(null,'',location.pathname+location.search+'#account')
  }
 }
 protectRoutes();window.addEventListener('hashchange',protectRoutes,true);
 let afterLogin='';
 if(!account.uid){
  const locked=hash=>/^#(?:settings|ctp|trade\/orders|account\/(?:sync|fills|history)|macro\/(?:templates|quality)|(?:risk|lab)\/budget|data)(?:\/|$)/.test(hash);
  let previous='';
  function requireLogin(hash){
   afterLogin=hash;
   if(!panel.open)panel.showModal();
   entry(false);
   body.querySelector('h2').insertAdjacentHTML('afterend','<p>登录后可使用此功能。游客使用系统默认参数。</p>');
  }
  function checkRoute(event){
   if(!locked(location.hash)){previous=location.hash;return}
   event?.stopImmediatePropagation();const target=location.hash;
   history.replaceState(null,'',location.pathname+location.search+previous);
   requireLogin(target);
  }
  checkRoute();
  window.addEventListener('hashchange',checkRoute,true);
  document.addEventListener('click',e=>{
   const hash=e.target.closest('a')?.hash;
   if(locked(hash)&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopImmediatePropagation();requireLogin(hash)}
  },true);
  panel.addEventListener('close',()=>{if(!panel.open)afterLogin=''});
 }
 openCtaTools=key=>{location.hash=key==='ctp'?'ctp':'account/'+key};
 panel.addEventListener('close',()=>{if(!panel.open)body.replaceChildren()});
 window.renderPersonalPage=()=>{
  const page=document.getElementById('personalPage'),key=location.hash.slice(1);
  const tabs=[['account','我的账户'],['settings','因子规则'],['macro/templates','宏观配置'],['risk/budget','资金与风控'],['ctp','CTP 账户'],['account/fills','成交记录'],['trade','交易计划'],['trade/orders','持仓与委托'],['trade/review','交易复盘']];
  const active=['account/users','account/sync','account/history'].includes(key)||tabs.some(t=>t[0]===key)&&/^(account|ctp|trade)(\/|$)/.test(key);
  const trading=key.startsWith('trade')||key==='account/fills';
  const links=trading?[...tabs.slice(-3,-1),tabs.at(-4),tabs.at(-1),['lab/knowledge','归因知识库']]:tabs.slice(0,-4);
  if(!trading){
   links.splice(2,0,['settings/manual','人工宏观']);

   if(account.admin)links.push(['account/users','用户管理'],['account/sync','设备同步'],['account/history','操作记录'],['data','数据管理'],['macro/quality','数据质量'])
  }
  const menu=links.filter(([k])=>account.permissions?.ctp!==false||!['ctp','trade/orders'].includes(k)).map(([k,n])=>'<a href="#'+k+'" '+(k===key||key.startsWith(k+'/')&&k==='macro/templates'?'aria-current="page"':'')+'>'+n+'</a>').join('');
  document.getElementById('configNav')?.remove();
  if(!active&&links.some(([k])=>k===key||k==='macro/templates'&&key.startsWith(k+'/'))){
   const nav=document.createElement('nav');nav.className='routeStrip';nav.id='configNav';nav.innerHTML=menu;page.parentElement.insertBefore(nav,document.getElementById('research'));
  }
  page.hidden=!active;page.replaceChildren();document.querySelector('main').classList.toggle('showPersonal',active);
  if(!active)return;
  if(panel.open)panel.close();
  page.innerHTML='<nav class="personalTabs" aria-label="功能导航">'+menu+'</nav><section id="personalBody"></section>';
  if(key==='account')page.querySelector('.personalTabs a').insertAdjacentHTML('afterend','<a class="siPlans" href="/pricing.html">订阅方案</a>');
  if(key==='account'&&account.uid){
    const slot=page.querySelector('.siPlans');
    slot.insertAdjacentHTML('afterend','<a href="/membership.html">我的订阅</a>'+(account.admin?'<a href="/membership.html#admin">订阅管理</a>':''));
  }
  const host=page.querySelector('section');
  if(key==='account/users'&&account.admin)showUserAdmin(host);
  else if(trading)tradeCenter(host,key);
  else if(key==='account/sync'){host.id='syncTools';syncTools();if(account.admin&&account.market)host.insertAdjacentHTML('afterbegin','<p><a href="#data">行情数据管理</a></p>')}
  else if(!account.uid){
   host.innerHTML='<h2>'+(key==='ctp'?'CTP 设置':'个人中心')+'</h2><p>'+(key==='ctp'?'登录后可连接自己的 SimNow 模拟账户。':'登录后可管理个人账户和连接模拟账户。')+'</p><button type="button" id="loginHere">登录</button>';
   host.querySelector('button').onclick=()=>{panel.showModal();entry(false)};
   if(promptLogin&&key==='account'){promptLogin=false;host.querySelector('button').click()}
  }else if(key==='ctp')ctpView(host);
  else historyView(host);
  window.scrollTo(0,0)
 };
 function entry(register){
  body.innerHTML=`<div class="loginPane"><h2>${register?'邮箱注册':'登录 AI量化'}${account.offlineCopy?'<small>本机测试</small>':''}</h2>
  <form id="accountForm">
  <label>邮箱<input type="email" autocomplete="email" placeholder="请输入邮箱" required name="email"></label>
  ${register?'<div><label for="activateCode">邮箱激活码</label><div class="verifyRow"><input id="activateCode" name="code" required maxlength="8" autocomplete="one-time-code"><button type="button" id="sendCode">发送验证码</button></div></div>':''}
  <div><div class="loginLine"><label for="loginPassword">密码</label>${register?'':'<button type="button" class="loginText" id="forgotPassword">忘记密码？</button>'}</div>
  <input type="password" id="loginPassword" placeholder="${register?'至少 10 位':'请输入密码'}" required minlength="10" maxlength="128" name="password" autocomplete="${register?'new-password':'current-password'}"></div>
  <p role="status"></p><button class="loginSubmit" type="submit">${register?'激活并登录':'登录'}</button></form>
  <div class="loginLine loginFoot"><button class="loginText" id="swapAuth">${register?'返回登录':'邮箱注册'}</button><button class="loginText" id="continueGuest">游客访问</button></div></div>`;
  const form=body.querySelector('form'),msg=form.querySelector('p');
  if(!register)document.getElementById('forgotPassword').onclick=()=>recover(form.elements.email.value);
  document.getElementById('swapAuth').onclick=()=>entry(!register);
  document.getElementById('continueGuest').onclick=()=>panel.close();
  if(register){
   if(!account.mail)msg.textContent=account.outbox?'本机测试模式 · 验证码写入私有发件箱。启用真实 SMTP 后需重新注册，测试数据隔离。':'尚未配置发信服务，请在本机运行 python3 configure_mail.py。';
   document.getElementById('sendCode').onclick=async e=>{
    if(!form.elements.email.reportValidity())return;
    const b=e.currentTarget;b.disabled=true;msg.textContent='正在发送…';
    try{const sent=await accountAPI('/code',{email:form.elements.email.value});msg.textContent=sent.outbox?'测试码已写入 private/email/email-outbox.jsonl，10 分钟有效。':'验证码已发送，10 分钟内有效。';setTimeout(()=>b.disabled=false,60000)}
    catch(err){msg.textContent=err.message;b.disabled=false}
   };
  }
  form.onsubmit=async e=>{
   e.preventDefault();if(form.dataset.busy)return;form.dataset.busy='1';const btn=e.submitter||form.querySelector('button[type=submit]');btn.disabled=true;
   try{await accountAPI(register?'/activate':'/login',Object.fromEntries(new FormData(form)));if(checkout){sessionChannel?.postMessage('changed');location.replace(checkout);return}if(afterLogin)history.replaceState(null,"",afterLogin);changedAccount()}
   catch(err){msg.textContent=err.message;delete form.dataset.busy;btn.disabled=false}
  };
 }
 function recover(email){
  if(account.offlineCopy){
   body.innerHTML='<div class="loginPane"><h2>找回密码</h2><p>本机副本不发送邮件。请在官网重置密码，再同步本机账号。</p><a href="https://si.qtoken.top/#forgot-password" target="_blank" rel="noopener">前往官网找回密码</a><button class="loginText" id="backLogin">返回登录</button></div>';
   body.querySelector('#backLogin').onclick=()=>entry(false);return
  }
  body.innerHTML='<h2>找回密码</h2><p>验证码 10 分钟内有效。重置后所有设备须重新登录。</p><form id="recoverForm"><label>注册邮箱<input type="email" required name="email" autocomplete="email"></label><label>重置验证码<div class="verifyRow"><input name="code" autocomplete="one-time-code" maxlength="8" required><button type="button" id="resetSend">发送验证码</button></div></label><label>新密码（10 至 128 位）<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" required></label><label>确认新密码<input name="repeat" type="password" autocomplete="new-password" required></label><p role="status"></p><button type="submit">重置密码</button></form><button id="backLogin" class="loginText">返回登录</button>';
  const f=body.querySelector('form'),m=f.querySelector('p'),a=f.elements,b=f.querySelector('#resetSend');
  a.email.value=email;
  function back(){entry(false);body.querySelector('input[name=email]').value=a.email.value}
  body.querySelector('#backLogin').onclick=back;
  b.onclick=async()=>{
   if(!a.email.reportValidity()||b.disabled)return;
   b.disabled=true;m.textContent='正在发送…';
   try{await accountAPI('/reset-code',{email:a.email.value});m.textContent='如果该邮箱已注册，请查收重置验证码。';setTimeout(()=>b.disabled=false,60000)}
   catch(err){m.textContent=err.message;b.disabled=false}
  };
  f.onsubmit=async e=>{
   e.preventDefault();if(f.dataset.busy)return;
   if(a.password.value!==a.repeat.value){m.textContent='两次密码不一致';return}
   f.dataset.busy='1';
   try{await accountAPI('/reset',{email:a.email.value,password:a.password.value,code:a.code.value});if(f.isConnected){back();body.querySelector('form p').textContent='密码已重置，请使用新密码登录。'}}
   catch(err){m.textContent=err.message;delete f.dataset.busy}
  };
 }
 async function historyView(body){
  body.innerHTML='<h2>我的账户</h2><p id="emailName"></p><div class="actions"><button id="signOut">退出登录</button><button id="importOld" hidden>导入升级前的本机设置</button></div><h3>操作历史</h3><div id="eventList"></div><button id="moreEvents">加载更多</button><p role="status"></p>';
  document.getElementById('emailName').textContent=account.email;
  const log=account.admin&&location.hash==='#account/history';
  if(!account.admin){
   body.querySelector('#eventList').previousElementSibling.textContent='';
   body.querySelector('#moreEvents').textContent=''
  }
  if(!log){
   personalModels(body);DaySession.panel(body);
   const footer=document.createElement('footer');footer.className='userFoot';
   footer.append(body.querySelector('#emailName'),body.querySelector('#signOut'));
   body.append(footer);
   body.querySelector('h2').hidden=true
  }
  for(const node of body.children)if(node.matches('h2,#emailName,.actions'))node.hidden=log||node.matches('h2');
  for(const node of body.querySelectorAll(':scope > h3,#eventList,#moreEvents'))node.hidden=!log;
  const list=document.getElementById('eventList'),more=document.getElementById('moreEvents'),message=body.querySelector('[role=status]');
  const legacy=Object.keys(localStorage).filter(k=>/^(cta-|desk-|excel\/)/.test(k));
  const upload=document.getElementById('importOld');upload.hidden=!legacy.length;
  upload.onclick=async()=>{
   if(!confirm('将此浏览器升级前的个人设置、记录和快照导入当前账号并覆盖同名数据？请确认它们属于你。'))return;
   for(const k of legacy)profileStore.setItem(k,localStorage.getItem(k));
   audit('导入本机旧记录');await flushAccount();location.reload();
  };
  document.getElementById('signOut').onclick=async()=>{
   try{await flushAccount();await accountAPI('/logout',{uid:account.uid});changedAccount()}
   catch(err){message.textContent=err.message}
  };
  let before='';
  more.onclick=async()=>{
   try{
    await flushAccount();const data=await accountAPI('/history'+before);
    for(const [id,time,title] of data.rows){
     const row=document.createElement('p');row.textContent=new Date(time*1000).toLocaleString('zh-CN')+'　'+title;list.append(row);before='?before='+id;
    }
    more.hidden=!data.more;
   }catch(e){message.textContent=e.message}
  };
  if(log)more.click();
 }
}
function trackWorkspace(){
 const area=()=>location.hash.slice(1).split('/')[0]||'home';
 const pages={account:'个人中心',ctp:'CTP 设置',home:'评分总览',contract:'品种详情',risk:'风险管理',lab:'交易研究',compare:'方案对照',settings:'评分设置',replay:'交易回放',cases:'评分案例',efficacy:'规则统计'};
 const page=()=>{
  const name=pages[area()]||'工作台';
  const instrument=document.querySelector('#analysis:not([hidden]) #symbol, #research:not([hidden]) :is(#studyProduct,#labProduct,#atProduct,#rollProduct)');
  return name+(instrument?.value?' · '+instrument.value:'');
 };
 window.addEventListener('hashchange',()=>audit('进入 · '+page()));
 document.addEventListener('click',e=>{
  const btn=e.target.closest('button,summary,a');
  if(!btn||btn.closest('dialog,#personalPage')||btn.id==='saveError')return;
  const label=btn.getAttribute('aria-label')||btn.title||btn.innerText.trim().replace(/\s+/g,' ');
  if(label)audit(page()+' · '+label.slice(0,64));
 },true);
 document.addEventListener('change',e=>{
  const x=e.target;
  if(x.closest('dialog,#personalPage,#connForm,#syncTools')||!x.matches('input,textarea,select')||x.type==='password')return;
  const label=x.getAttribute('aria-label')||x.labels?.[0]?.firstChild?.textContent||x.id;
  const value=x.matches('select')?x.selectedOptions[0]?.textContent:x.type==='checkbox'?(x.checked?'开启':'关闭'):['date','number','range'].includes(x.type)?x.value:'已编辑';
  audit(page()+' · '+String(label).slice(0,28)+' · '+String(value).slice(0,36));
 },true);
 document.addEventListener('submit',e=>{if(!e.target.closest('dialog,#personalPage'))audit(page()+' · 提交 '+(e.submitter?.innerText||'表单'))},true);
 window.addEventListener('pagehide',flushAccount);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)flushAccount()});
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
}
function siLevel(n){return !account.subscription?.enforced||account.subscription.level>=n}
async function siUse(kind){
 if(!account.subscription?.enforced)return true;
 try{
  const r=await fetch('/api/billing/use',{method:'POST',headers:{'Content-Type':'application/json','X-CTA-User':String(account.uid)},body:JSON.stringify({kind})});
  const d=await r.json();if(!r.ok)throw Error(d.error);return true;
 }catch(e){alert(e.message);return false}
}
async function bootDesk(){
 const scripts=['ctp','market-conditions','macro-engine','macro-client','exits','desk','models','analytics','returns','market','strategies','app','roll-prices','lab','research','portfolio'].map(k=>'/'+k+'.js?v=si-data5-'+(['app','strategies'].includes(k)?'all35-':'')+(k==='strategies'?'nav29':k==='lab'?'risk26':['app','desk','ctp','models','portfolio','strategies'].includes(k)?'mode25':(k==='models'?'budget17':k==='ctp'?'feed17':'mob17'))+'-'+(['desk','models'].includes(k)?'plan2':['app','analytics','desk','exits','models','macro-client','macro-engine','research'].includes(k)?'quick1':['app','analytics','exits'].includes(k)?'autoexit1':['models','desk','analytics','exits'].includes(k)?'ind1':['app','desk','models','analytics','market-conditions','research'].includes(k)?'cont1':['exits'].includes(k)?'detail1':['models','analytics'].includes(k)?'audit1':k==='research'?'align1':'gallery1'));
 const session=typeof localSnapshot!=='undefined'&&localSnapshot?localSnapshot:accountAPI('');
 for(const href of scripts){
  const link=document.createElement('link');link.rel='preload';link.as='script';link.href=href;document.head.append(link);
 }
 account=await session;
 await new Promise((resolve,reject)=>{const t=document.createElement('script');t.src='/day-session.js?v=ds34';t.onload=resolve;t.onerror=reject;document.head.append(t)});
 await DaySession.init();
 accountPanel();if(account.uid)trackWorkspace();
 await Promise.all(scripts.map(src=>
  new Promise((resolve,reject)=>{const tag=document.createElement('script');tag.async=false;tag.src=src;tag.onload=resolve;tag.onerror=reject;document.body.append(tag)})));
 window.addEventListener('hashchange',window.renderPersonalPage);
 syncStudyBudget();updateModelLabel(config);
 window.renderPersonalPage();
 if(location.hash.startsWith('#macro'))prepareMacro();
 else if(!navigator.connection?.saveData&&!/2g/.test(navigator.connection?.effectiveType||'')){
  const idle=window.requestIdleCallback||((fn)=>setTimeout(fn,120));
  idle(()=>{if(!document.hidden&&!location.hash)prepareMacro()});
 }
 await loadUniverse().catch(()=>{$('status').textContent='无法读取行情服务'});
}
bootDesk().catch(()=>{const el=document.getElementById('saveError');el.hidden=false;el.textContent='服务暂不可用，点击重新加载';el.onclick=()=>location.reload()});

;
// Search the current market snapshot without changing native select values or form names.
(()=>{
 const instruments='select:is(#symbol,#caseData,#studyProduct,#serverProduct,#rollProduct,#labProduct,#kbProduct,#atProduct,#macroProduct,#mcProduct,#mqProduct,#axSymbol,#rP)';
 const selects=instruments+',select:is(.addSectorProduct,#userPicker,#mcA,#mcB,#mxSource,#studyRule,#atStrategy,#tradePick,#choosePlan,#revision,#oldModel,#vary,#atSignal),select:not([multiple]):has(option:nth-of-type(10))';
 const fields='input[type=search],#lookup,#fillText,#ctpOrder input[name=code]';
 const style=document.createElement('style');
 style.textContent=`
 #instrumentMenu{position:fixed;z-index:10000;background:white;color:#193450;border:1px solid #cbd8e9;border-radius:10px;box-shadow:0 8px 30px #17345b25;padding:5px;box-sizing:border-box;font-size:14px}
 #instrumentMenu input{width:100%;margin:0 0 4px;height:42px;font-size:16px;box-sizing:border-box}
 #instrumentRows{overflow:auto;overscroll-behavior:contain;touch-action:pan-y}
 #instrumentRows [role=option]{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px;cursor:pointer;border-radius:6px;min-height:42px;box-sizing:border-box}
 #instrumentRows [aria-selected=true]{background:#eaf2ff;color:#164da4}
 #instrumentRows small{font-size:12px;color:#516681;text-align:right}
 #instrumentRows p{margin:10px;color:#536986}
 #ctpOrder input[name=code],#lookup{padding-right:28px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='8'%3E%3Cpath d='M1 1l6 6 6-6' fill='none' stroke='%23576b82' stroke-width='1.6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center}
 `;document.head.append(style);
 const names={MA:'甲醇',RB:'螺纹钢',HC:'热轧卷板 热卷',TA:'精对苯二甲酸 PTA',CJ:'红枣',FG:'玻璃',SH:'烧碱',RU:'天然橡胶',SA:'纯碱',AL:'沪铝',SF:'硅铁',BU:'沥青',RM:'菜粕',SR:'白糖',SM:'锰硅',SP:'纸浆',AP:'苹果',AO:'氧化铝',SN:'沪锡',CF:'棉花',BR:'丁二烯橡胶',PX:'对二甲苯',UR:'尿素',SS:'不锈钢',ZN:'沪锌',NR:'20号胶',PF:'短纤',OI:'菜籽油',SC:'原油',NI:'沪镍',PK:'花生',LU:'低硫燃料油',PR:'瓶片',PB:'沪铅',PL:'丙烯',AD:'铸造铝合金',EC:'集运指数欧线',BC:'国际铜',CY:'棉纱',OP:'胶版印刷纸',RS:'油菜籽',WR:'线材',JR:'粳稻',PM:'普麦',RI:'早籼稻',WH:'强麦'};
 function column(el){
  const pos=el.selectionStart,start=el.value.lastIndexOf('\n',pos-1)+1;
  const line=el.value.slice(start).split('\n')[0],first=line.search(/[,，\t]/);
  if(first<0)return;
  const from=start+first+1,to=from+line.slice(first+1).split(/[,，\t]/)[0].length;
  if(pos>=from&&pos<=to&&el.selectionEnd<=to)return {from,to,word:el.value.slice(from,to)};
 }
 let pending,version='',active;
 const norm=s=>String(s||'').normalize('NFKC').toUpperCase().replace(/[\s·.-]/g,'');
 function catalog(){
  const day=universe[0]?.day||'';
  if(!pending||version!==day){
   version=day;
   pending=fetch('/api/market/instruments',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()}).catch(e=>{pending=null;throw e});
  }
  return pending;
 }
 function close(){
  if(!active)return;
  const {box,input,anchor}=active;active=null;
  box.remove();input.removeAttribute('aria-activedescendant');input.removeAttribute('aria-controls');anchor.setAttribute('aria-expanded','false');
 }
 function open(anchor,initial=''){
  const csv=anchor.id==='fillText';
  if(csv&&!column(anchor)){close();return}
  if(anchor.disabled||active?.anchor===anchor)return;
  close();
  const select=anchor.tagName==='SELECT',ctp=!!anchor.closest('#ctpOrder');
  const box=document.createElement('div');box.id='instrumentMenu';
  const input=select?document.createElement('input'):anchor;
  if(select){input.placeholder=anchor.matches(instruments)?'输入名称、代码或月份':'输入关键词筛选';input.value=initial;input.setAttribute('aria-label',anchor.matches(instruments)?'过滤品种或合约':'过滤选项');box.append(input)}
  const list=document.createElement('div');list.id='instrumentRows';list.role='listbox';box.append(list);
  document.body.append(box);anchor.setAttribute('aria-expanded','true');input.setAttribute('aria-controls',list.id);
  input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','true');
  let rows=[],matches=[],index=-1;
  function place(){
   if(!anchor.isConnected||!anchor.offsetWidth)return close();
   const a=anchor.getBoundingClientRect(),v=window.visualViewport,top=v?.offsetTop||0,bottom=top+(v?.height||innerHeight);
   const w=Math.min(innerWidth-16,Math.max(286,a.width)),above=a.top-top>bottom-a.bottom&&bottom-a.bottom<220;
   box.style.width=w+'px';box.style.left=Math.max(8,Math.min(a.left,innerWidth-w-8))+'px';
   list.style.maxHeight=Math.max(80,Math.min(300,(above?a.top-top:bottom-a.bottom)-(select?72:26)))+'px';
   box.style.top=Math.max(top+4,Math.min(bottom-box.offsetHeight-4,above?a.top-box.offsetHeight-4:a.bottom+4))+'px';
  }
  function choose(row){
   if(!row)return;
   close();
   if(csv){const field=column(anchor);if(!field)return;anchor.setRangeText(row.value,field.from,field.to,'end');anchor.focus()}
   else anchor.value=row.value;
   if(!select)anchor.setCustomValidity('');
   anchor.dispatchEvent(new Event('input',{bubbles:true}));anchor.dispatchEvent(new Event('change',{bubbles:true}));
   if(select)anchor.focus({preventScroll:true});else if(matchMedia('(pointer:coarse)').matches&&!csv)anchor.blur();
  }
  function mark(i){
   list.children[index]?.setAttribute('aria-selected','false');index=i;
   const el=list.children[index];if(!el)return;
   el.setAttribute('aria-selected','true');input.setAttribute('aria-activedescendant',el.id);el.scrollIntoView({block:'nearest'});
  }
  function draw(){
   const q=norm(csv?column(input)?.word:input.value);index=-1;list.replaceChildren();input.removeAttribute('aria-activedescendant');
   matches=rows.filter(r=>!q||r.key.includes(q));
   if(q)matches.sort((a,b)=>rank(a)-rank(b));
   function rank(r){return r.codes.includes(q)?0:r.codes.some(k=>k.startsWith(q))?1:2}
   let n=0;
   function append(){
    const end=Math.min(matches.length,n+60);
    for(;n<end;n++){
     const r=matches[n],el=document.createElement('div'),note=document.createElement('small');
     el.role='option';el.id='instrumentOption'+n;el.textContent=r.label;note.textContent=r.note;el.append(note);
     el.onmousedown=e=>e.preventDefault();el.onclick=()=>choose(r);list.append(el);
    }
   }
   append();list.scrollTop=0;list.onscroll=()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-50)append()};
   if(!matches.length)message('没有匹配项，请更换名称或代码');
   place();
  }
  function message(text){const p=document.createElement('p');p.textContent=text;list.replaceChildren(p);place()}
  function key(e){
   if(e.isComposing)return;
   if(e.key==='Escape'||e.key==='Tab'){close();if(e.key==='Escape'){e.preventDefault();anchor.focus()}return}
   if(e.key==='Enter'){if(csv&&index<0){close();return}e.preventDefault();if(index>=0||matches.length===1)choose(matches[Math.max(0,index)]);return}
   if(['ArrowDown','ArrowUp'].includes(e.key)&&matches.length){e.preventDefault();mark(Math.max(0,Math.min(list.children.length-1,index+(e.key==='ArrowDown'?1:-1))))}
  }
  active={anchor,input,box,key,draw,place};
  if(select&&(!matchMedia('(pointer:coarse)').matches||initial))input.focus({preventScroll:true});
  if(anchor.suggestions||(select&&!anchor.matches(instruments))){
   const source=anchor.suggestions?anchor.suggestions():Array.from(anchor.options).filter(o=>!o.disabled&&!o.hidden).map(o=>[o.value,o.text,o.value===o.text?'':o.value]);
   rows=source.map(([value,label,note='',extra=''])=>({value,label,note,codes:[norm(value)],key:norm([label,value,note,extra].join(' '))}));
   draw();return
  }
  function fill(data=[]){
   if(active?.box!==box)return;
   const byCode=new Map(data.map(r=>[r[0],r])),main=new Map(universe.filter(x=>x.dominant).map(x=>[x.product,x]));
   function row(value,label,note,code,product,trade,name){
    const codes=[code,trade,product].map(norm);
    return {value,label,note,codes,key:[label,name,defaults[product],names[product],(defaults[product]||names[product]||"")+String(code).replace(/^[A-Za-z]*/,""),...codes].map(norm).join('|')};
   }
   if(ctp||csv)rows=data.map(([code,trade,p,name,exchange,dominant])=>row(csv?code:trade,(csv?code:trade)+' · '+(defaults[p]||names[p]||name),[exchange,dominant?'主力':'',trade.toUpperCase()!==code?code:''].filter(Boolean).join(' · '),code,p,trade,name));
   else if(select)rows=Array.from(anchor.options).filter(o=>!o.disabled&&!o.hidden).map(o=>{
    const x=main.get(o.value),code=x?.code||o.value,t=byCode.get(code),p=x?.product||t?.[2]||o.value;
    const title=defaults[p]||names[p]||(x?.name||t?.[3]||'').replace(/\d{3,4}$/,'');
    const label=title&&norm(title)!==norm(p)?title+' · '+(x?p:code):o.text;
    return row(o.value,label,x?.code||t?.[4]||'',code,p,t?.[1],x?.name||t?.[3]);
   });
   else rows=universe.filter(x=>!watchOnly||favorites.includes(x.product)).map(x=>row(x.code,(defaults[x.product]||names[x.product]||x.name)+' · '+x.code,x.dominant?'主力':'',x.code,x.product,byCode.get(x.code)?.[1],x.name));
   draw();
  }
  if(!ctp&&!csv)fill();else message('正在读取合约目录…');
  catalog().then(fill).catch(()=>{if((ctp||csv)&&active?.box===box)message('目录暂不可用，请重新打开重试')});
 }
 document.addEventListener('pointerdown',e=>{if(active&&!active.box.contains(e.target)&&e.target!==active.anchor)close();
  if(e.pointerType==='mouse'&&e.target.matches(selects)&&!e.target.disabled){e.preventDefault();open(e.target)}},true);
 document.addEventListener('mousedown',e=>{if(e.target.matches(selects))e.preventDefault()},true);
 document.addEventListener('click',e=>{if(e.target.matches(selects)){e.preventDefault();open(e.target)}else if(e.target.matches(fields)){open(e.target);if(e.target.id==='fillText')active?.draw()}},true);
 document.addEventListener('input',e=>{
  if(e.target.matches(fields)){e.target.setCustomValidity('');if(e.isTrusted)open(e.target)}
  if(active?.input===e.target)active.draw();
 },true);
 document.addEventListener('keydown',e=>{
  if(active?.input===e.target)return active.key(e);
  if(e.target.matches(selects)&&!e.ctrlKey&&!e.metaKey&&(['Enter','ArrowDown',' '].includes(e.key)||e.key.length===1)){e.preventDefault();open(e.target,e.key.length===1?e.key.trim():'')}
  else if(e.target.matches(fields)&&e.key==='ArrowDown'){e.preventDefault();open(e.target)}
 },true);
 document.addEventListener('focusin',e=>{if(active&&e.target!==active.anchor&&!active.box.contains(e.target))close()});
 window.addEventListener('hashchange',close);window.addEventListener('resize',()=>active?.place());
 window.visualViewport?.addEventListener('resize',()=>active?.place());window.visualViewport?.addEventListener('scroll',()=>active?.place());
 window.addEventListener('scroll',e=>{if(active&&!active.box.contains(e.target))active.place()},true);
 window.resolveInstrument=async field=>{
  const data=await catalog().catch(()=>null),code=norm(field.value);
  const hit=data?.find(r=>[norm(r[0]),norm(r[1])].includes(code));
  if(!hit){field.setCustomValidity(data?'请选择完整的有效合约代码':'合约目录暂不可用，请稍后重试');field.reportValidity();return false}
  field.value=hit[1];field.setCustomValidity('');close();return true;
 };
})();

async function showUserAdmin(host){
 if(!account.admin)return;
 host.innerHTML='<h2>用户管理</h2><label>选择用户<select id="userPicker" disabled></select></label><p id="userInfo"></p><form id="accessForm" hidden><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:8px"></div><button style="margin-top:14px;min-height:44px">保存权限</button></form><p role="status">读取中…</p>';
 const picker=host.querySelector('select'),info=host.querySelector('#userInfo'),form=host.querySelector('form'),msg=host.querySelector('[role=status]');
 const names={login:'允许登录',ctp:'个人 SimNow',strategies:'新增与删除策略档案',notes:'写入归因知识库'};
 async function request(payload){
  const r=await userRequest('/api/account/users',payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{cache:'no-store'});
  const data=await r.json();if(!r.ok)throw Error(data.error||'请求失败');return data
 }
 try{
  const {rows}=await request();
  for(const u of rows)picker.add(new Option(u.email,u.uid));
  picker.disabled=false;
  for(const [key,title] of Object.entries(names)){
   const label=document.createElement('label'),box=document.createElement('input');
   label.style.cssText='display:flex;align-items:center;gap:10px;min-height:46px;background:#f3f6fb;padding:0 12px;border-radius:8px';
   box.type='checkbox';box.name=key;box.style.cssText='width:18px;height:18px;margin:0';label.append(box,title);form.firstChild.append(label)
  }
  const selected=()=>rows[picker.selectedIndex];
  picker.onchange=()=>{
   const u=selected();msg.textContent='';
   info.textContent=rows.length+' 个用户 · '+(u.admin?'超级管理员':u.permissions.login?'普通用户':'已停用')+' · 最近登录 '+(u.last?new Date(u.last*1000).toLocaleString('zh-CN'):'暂无记录');
   form.hidden=u.admin;
   for(const k of Object.keys(names))form.elements[k].checked=u.permissions[k]
  };
  picker.onchange();
  form.onsubmit=async e=>{
   e.preventDefault();const u=selected();if(u.admin||picker.disabled)return;
   const permissions=Object.fromEntries(Object.keys(names).map(k=>[k,form.elements[k].checked]));
   if((u.permissions.login&&!permissions.login||u.permissions.ctp&&!permissions.ctp)&&!confirm('确认修改 '+u.email+' 的权限？停用登录或模拟交易会断开相应连接，已报委托不会自动撤销。'))return;
   picker.disabled=true;for(const el of form.elements)el.disabled=true;
   try{
    const result=await request({target:u.uid,permissions,revision:u.revision});
    Object.assign(u,{permissions,revision:result.revision});picker.onchange();msg.textContent='已保存 · '+u.email
   }catch(err){msg.textContent=err.message}finally{picker.disabled=false;for(const el of form.elements)el.disabled=false}
  }
 }catch(err){msg.textContent=err.message}
}
