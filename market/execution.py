"""SimNow only. Persist broker reports independently of editable browser preferences."""
import csv,datetime as dt,gzip,hashlib,json,math,os,threading,time
from functools import lru_cache
from pathlib import Path
import accounts

locks=[threading.RLock() for _ in range(48)]
class Denied(ValueError):pass
def require(ok,message):
    if not ok:raise Denied(message)
def num(v):
    x=float(v)
    require(math.isfinite(x),'风险参数必须为有限数值')
    return x
def daystr(d):return dt.datetime.strptime(d,'%Y%m%d').date().isoformat()
def root():return Path(os.environ['CTA_MARKET_DIR'])
def identity(o):return hashlib.sha256((str(o.uid)+'/'+o.cfg['broker']+'/'+o.user).encode()).hexdigest()
def mutex(o):return locks[int(identity(o)[:4],16)%len(locks)]
def book(o,data=None):
    with accounts.db() as c:
        c.execute('CREATE TABLE IF NOT EXISTS simulation(owner TEXT PRIMARY KEY,body TEXT NOT NULL)')
        if data is not None:
            c.execute('REPLACE INTO simulation VALUES(?,?)',(identity(o),json.dumps(data,allow_nan=False)))
            return
        row=c.execute('SELECT body FROM simulation WHERE owner=?',(identity(o),)).fetchone()
        return json.loads(row[0]) if row else dict(tickets={},fills={},closed=[],open=[],warnings=[])
def prefs(uid):
    with accounts.db() as c:
        return {k:json.loads(v) for k,v in c.execute("SELECT k,v FROM prefs WHERE uid=? AND k IN ('desk-plans','desk-fills','cta-budget','cta-scoring-config','cta-guard','cta-parity','cta-execution-v1','cta-macro-by-product','cta-macro-templates-v1')",(uid,))}
@lru_cache(maxsize=3)
def market(folder):
    with gzip.open(folder/'home.json.gz') as f:h=json.load(f)
    with (folder/'catalog.csv').open() as f:cat={x['trading_code']:x for x in csv.DictReader(f)}
    return h['day'],{x['code']:x for x in h['universe']},cat
@lru_cache(maxsize=100)
def returns(folder,product):
    with gzip.open(folder/('history-'+product+'.json.gz')) as f:rows=json.load(f)['rows']
    return {r[0]:r[5]/r[8]-1 for r in rows[-60:] if r[8] and r[8]>0 and r[6]>0}
def correlation(folder,a,b):
    if a==b:return 1
    x,y=returns(folder,a),returns(folder,b);days=x.keys()&y.keys()
    require(len(days)>=10,'相关性样本不足')
    def center(v):
        mean=sum(v[k] for k in days)/len(days)
        return [v[k]-mean for k in days]
    u,v=center(x),center(y)
    den=math.sqrt(sum(i*i for i in u)*sum(i*i for i in v))
    require(den>0,'相关性不可计算')
    return sum(i*j for i,j in zip(u,v))/den
def quote(code,day):
    try:q=json.loads((root()/'live.json').read_text())['quotes'][code]
    except (OSError,KeyError,ValueError):raise Denied('没有该合约的实时报价')
    require(len(q)>=4 and q[3]==day and 0<=time.time()-num(q[2])<=15 and num(q[0])>0,'报价过期或交易日与柜台不一致')
    return num(q[0])
def read(o,op):
    r=o.call(dict(op=op))
    require('error' not in r,r.get('error','柜台查询失败'))
    return r
def reconcile(b,rows,cat,fee):
    # CTP returns the full session in execution order. No fabricated basis for carried inventory.
    for t in rows:
        k='|'.join(str(t[x]).strip() for x in ('TradingDay','ExchangeID','TradeID','InstrumentID','Direction'))
        if k in b['fills'] or not t['TradeID'].strip():continue
        code=t['InstrumentID'];side=t['Direction'];off=t['OffsetFlag'];qty=int(t['Volume'])
        require(qty>0 and num(t['Price'])>0 and side in ('0','1'),'成交回报异常')
        b['fills'][k]=t
        rec=b['tickets'].get(t.get('ticket'),{})
        if off=='0':
            b['open'].append(dict(code=code,side=side,qty=qty,price=t['Price'],day=t['TradingDay'],ticket=t.get('ticket',''),key=k,fee=fee))
            continue
        if off in ('1','3','4') and code in cat:
            parent=rec.get('parent')
            for lot in sorted(b['open'],key=lambda x:x['ticket']!=parent) if parent else b['open']:
                if not qty:break
                if parent and lot['ticket']!=parent:continue
                if not lot['qty'] or lot['code']!=code or lot['side']==side:continue
                today=lot['day']==t['TradingDay']
                if (off=='3' and not today) or (off=='4' and today):continue
                n=min(qty,lot['qty']);qty-=n;lot['qty']-=n
                m=num(cat[code]['contract_multiplier']);sign=1 if side=='1' else -1
                gross=sign*(t['Price']-lot['price'])*m*n
                origin=b['tickets'].get(lot['ticket'],{})
                b['closed'].append(dict(simId=k+'/'+lot['key'],code=cat[code]['order_book_id'],date=daystr(t['TradingDay']),
                    side='多' if sign==1 else '空',lots=n,price=lot['price'],exit=t['Price'],gross=round(gross,2),
                    net=round(gross-lot['fee']*n,2),capital=origin.get('capital',0),strategy=origin.get('strategy','SimNow'),
                    versionId=origin.get('versionId',''),plan=origin.get('plan',''),reason=rec.get('reason','模拟平仓'),
                    slip=round(sign*(lot['price']-origin.get('price',lot['price']))*m*n,2),
                    risk=origin.get('risk',0)*n,entryDay=daystr(lot['day']),fee=lot['fee']*n))
        if qty:b['warnings'].append(k+' 缺少开仓依据，未计入盈亏')
    b['open']=[l for l in b['open'] if l['qty']]
def snapshot(o,b):
    snap=read(o,'snapshot')
    _,_,cat=market((root()/'current').resolve())
    budget=prefs(o.uid).get('cta-budget') or {}
    reconcile(b,snap['trades'],cat,num(budget.get('fee',0)))
    for row in b['closed']:
        row.setdefault('accountRef',identity(o)[:16])
    o.last_snapshot=time.monotonic()
    o.monitor_error=''
    for ticket,record in b['tickets'].items():
        if not record.get('protect'):continue
        if record.get('guardDay',record['day'])!=snap['day']:
            record.update(protect=False,state='跨日失效')
            b['warnings'].append(record['code']+' '+str(snap['day'])+' 开始时原保护跨日失效，续期情况见当前监控列表')
            continue
        if record.get('guardDay') and not any(x['ticket']==ticket for x in b['open']):
            record.update(protect=False,state='已结束')
            continue
        if not record.get('fired'):continue
        child=next((x for x in snap['orders'] if b['tickets'].get(x.get('ticket'),{}).get('parent')==ticket),None)
        if child:
            done=child['OrderStatus'] in ('0','2','4','5')
            remaining=sum(x['qty'] for x in b['open'] if x['ticket']==ticket)
            if done and remaining:
                record['state']='保护委托结束，仍有 '+str(remaining)+' 手，需人工核对，未自动重报'
            elif not done:
                record['state']='保护已报，已成交 '+str(child['VolumeTraded'])+' 手'

    for order in snap['orders']:
        t=order.get('ticket');rec=b['tickets'].get(t,{})
        if not rec.get('protect'):continue
        if order['OrderStatus'] in ('0','2','4','5') and not any(x['ticket']==t for x in b['open']):
            filled=sum(x['Volume'] for x in snap['trades'] if x.get('ticket')==t)
            if filled>=order['VolumeTraded']:
                rec.update(protect=False,state='已结束')
    book(o,b)
    return snap
def check_plan(p,req,s,day,generation,q,trade_day):
    f=p['fields'];r=p['result'];d=1 if req['direction']=='0' else -1
    require(p['market']==generation and p['code']==q['code'] and f['xDay']==day and f['xOrderDay']==trade_day,'计划已过期或主力已换月，请重新生成')
    require(r['allowed'] is True and int(f['xSide'])==d and req['lots']<=r['lots'],'计划不允许执行或方向、手数不符')
    require(all(num(f[k])==num(req[v]) for k,v in [('xPrice','price'),('xStop','stop'),('xTarget','target')]),'价格与计划不一致')
    require(p.get('rules')==[s.get('cta-scoring-config'),s.get('cta-guard')],'评分或检查条件已修改')
    key='/'.join([q['code'],day,'composite' if r.get('model','excel')=='excel' else r['model']])
    require(p.get('override')==((s.get('cta-execution-v1') or {}).get('saved') or {}).get(key),'已修改当日评分，请重新生成计划')
    require(p.get('macro')==[(s.get('cta-macro-by-product') or {}).get(q.get('product')),s.get('cta-macro-templates-v1')],'宏观设置已变化，请重新生成计划')
    cutoff=num(r['scoreConfig']['cutoff']);score=num(r['directionScore'])
    require(cutoff==num((s.get('cta-scoring-config') or {}).get('cutoff',70)) and 0<=score<=100,'评分阈值不符')
    require(50<=cutoff<=100 and (score-50)*d>0 and (score-50)*d>=cutoff-50,'计划信号失效')
    require(0<=time.time()-dt.datetime.fromisoformat(p['saved'].replace('Z','+00:00')).timestamp()<=86400,'计划已超过 24 小时')
def assess(o,b,req,snap):
    require(o.cfg['mode']=='sim','仅允许模拟账户')
    code=req['code'];lots=req['lots'];direction=req['direction'];off=req['offset']
    require(type(lots)==int and lots>0 and direction in ('0','1') and off in ('0','1','3','4'),'委托参数无效')
    positions=[x for x in snap['positions'] if x['Position']>0]
    pending=[x for x in snap['orders'] if x['OrderStatus'] not in ('0','2','4','5')]
    if off!='0':
        held=[x for x in positions if x['InstrumentID']==code and x['PosiDirection']==('2' if direction=='1' else '3')]
        limit=sum(x['Position'] if off=='1' else x['TodayPosition'] if off=='3' else x['Position']-x['TodayPosition'] for x in held)
        require(lots<=limit and not any(x['InstrumentID']==code for x in pending),'平仓超过持仓或已有在途委托')
        return dict(message='仅减仓',day=snap['day'])
    folder=(root()/'current').resolve();day,main,cat=market(folder)
    require(code in cat and cat[code]['order_book_id'] in main,'仅允许当前主力合约开仓')
    q=main[cat[code]['order_book_id']];trade_day=daystr(snap['day'])
    require(q['dominant'] and day<=trade_day,'合约或交易日无效')
    s=prefs(o.uid);cfg=s.get('cta-budget') or {}
    require(cfg.get('asOf')==day and not cfg.get('disabled') and not cfg.get('estimated'),'请按最新日线确认风险预算')
    plan=req.get('plan','')
    if plan:
        found=next((p for p in s.get('desk-plans',[]) if p['id']==plan),None)
        require(found,'计划不存在，请同步后重试')
        require(not found.get('versionId') or found['versionId']==req.get('versionId'),'关联策略版本已变更')
        check_plan(found,req,s,day,folder.name[1:],q,trade_day)
        stamp=hashlib.sha256(json.dumps(found,sort_keys=True).encode()).hexdigest()
        require(req.setdefault('planStamp',stamp)==stamp,'预览后计划发生变化')
        require(not any(x.get('plan')==plan for x in b['tickets'].values()),'计划已有委托')
    require(not pending,'存在在途委托，请先核对回报')
    require(not b.get('uncertain'),'上一笔柜台回报不明，暂停开仓，请核对回报')
    orders={x['ticket'] for x in snap['orders'] if x.get('ticket')}
    require(not any(t not in orders and x['day']==snap['day'] for t,x in b['tickets'].items()),'上一笔委托回报未确认')
    fund=snap['fund'];capital=min(num(cfg['capital']),num(fund['Balance']))
    price=num(req['price']);stop=num(req['stop']);target=num(req['target']);sign=1 if direction=='0' else -1
    req.update(stop=stop,target=target)
    live=quote(q['code'],snap['day']);tick=num(q['tick']);m=num(q['multiplier'])
    require(all(x>0 and abs(x/tick-round(x/tick))<1e-6 for x in [price,stop,target]),'价格必须符合最小跳动')
    require(abs(price-live)<=max(tick*2,live*.005),'委托价偏离最新价，请重新测算')
    require(all((x-stop)*sign>0 and (target-x)*sign>0 for x in (live,price)),'止损、止盈方向错误或行情已越界')
    fee=num(cfg['fee']);slip=num(cfg['slip']);cost=fee+slip*tick*m
    require(min(fee,slip,num(cfg['openRisk']),num(cfg['usedMargin']),num(cfg['ratio']))>=0 and all(0<num(cfg[k])<=100 for k in ('tradePct','dayPct')),'预算参数无效')
    risk=abs(price-stop)*m+cost;rr=(abs(target-price)*m-cost)/risk
    require(rr>=num(cfg['ratio']),'扣除成本后盈亏比不足')
    margin=num(cat[code]['margin_rate'])*price*m
    available=min(num(fund['Available']),capital-max(num(cfg['usedMargin']),num(fund['CurrMargin'])+num(fund['FrozenMargin'])))
    require(margin>0 and available>0,'保证金不可用')
    gross=related=heldrisk=own=0
    sector=next((g for g in cfg.get('sectors',[]) if q['product'] in g),[q['product']])
    for pos in positions:
        inst=pos['InstrumentID'];size=pos['Position'];spec=cat[inst]
        value=num(spec['contract_multiplier'])*size*max(num(pos['SettlementPrice']),num(pos['PreSettlementPrice']))
        require(value>0,'持仓估值缺失')
        if spec['underlying_symbol'] in sector:gross+=value
        if spec['underlying_symbol']==q['product']:own+=value
        if cfg.get('corrPct') and abs(correlation(folder,q['product'],spec['underlying_symbol']))>=num(cfg['corrThreshold']):related+=value
        side='0' if pos['PosiDirection']=='2' else '1'
        legs=[x for x in b['open'] if x['code']==inst and x['side']==side]
        require(sum(x['qty'] for x in legs)==size and all(x['ticket'] in b['tickets'] for x in legs),'持仓缺少可核对的止损记录，暂停加仓')
        heldrisk+=sum(x['qty']*b['tickets'][x['ticket']]['risk'] for x in legs)
    used=max(heldrisk,num(cfg['openRisk']),max(0,-sum(x['PositionProfit'] for x in positions)))
    ledger=sorted([x for x in s.get('desk-fills',[]) if not x.get('simId')]+b['closed'],key=lambda x:x['date'])
    today=dt.date.fromisoformat(trade_day)
    limits=[capital*num(cfg['tradePct'])/100]
    for k,start in [('dayPct',today),('weekPct',today-dt.timedelta(days=today.weekday())),('monthPct',today.replace(day=1))]:
        if cfg.get(k):
            loss=sum(max(0,-num(x['net'])) for x in ledger if start.isoformat()<=x['date']<=trade_day)
            limits.append(capital*num(cfg[k])/100-used-loss)
    n=int(cfg.get('lossCount',0))
    if n and len(ledger)>=n and all(x['net']<0 for x in ledger[-n:]):
        with gzip.open(folder/('history-'+q['product']+'.json.gz')) as f:bars=json.load(f)['rows']
        require(sum(ledger[-1]['date']<x[0]<trade_day for x in bars)>=int(cfg['coolDays']),'连续亏损冷静期')
    caps=[min(limits)/risk,available/margin]
    for k,held in [('sectorPct',gross),('corrPct',related)]:
        if cfg.get(k):caps.append((capital*num(cfg[k])/100-held)/(price*m))
    if cfg.get('liquidPct'):caps.append(q['bars'][0][4]*num(cfg['liquidPct'])/100)
    parity=s.get('cta-parity') or {}
    if q['product'] in parity.get('amounts',{}):
        require(parity['day']==day,'风险平价配置已过期')
        caps.append((num(parity['amounts'][q['product']])-own)/(price*m))
    maxlots=max(0,math.floor(min(caps)))
    require(lots<=maxlots,'风险或资金上限不足，最多 '+str(maxlots)+' 手')
    version=req.get('versionId','');name='SimNow'
    if version:
        with accounts.db() as c:row=c.execute('SELECT meta FROM strategies WHERE uid=? AND id=?',(o.uid,version)).fetchone()
        require(row,'策略版本不存在');meta=json.loads(row[0])
        require(meta['product']==q['product'] or q['product'] in meta.get('members',[]),'策略品种不符')
        name=meta['name']
    return dict(day=snap['day'],risk=risk,capital=capital,strategy=name,versionId=version,plan=plan,quote=q['code'],
                message=f"最新 {live} · 预算上限 {maxlots} 手 · 风险 {risk*lots:.2f} 元 · 净盈亏比 {rr:.2f}")

def renew(o,b,snap,req,preview):
    ticket=req['ticket'];r=b['tickets'][ticket];day=snap['day']
    require(o.cfg['mode']=='sim' and accounts.allowed(o.uid,'ctp'),'仅允许个人模拟账户')
    require(r.get('state')=='跨日失效' and not r.get('protect') and not r.get('fired') and r['offset']=='0' and day>r.get('guardDay',r['day']),'当前保护不可续期')
    lots=[x for x in b['open'] if x['ticket']==ticket]
    qty=sum(x['qty'] for x in lots)
    require(qty>0 and all(x['day']<day and x['code']==r['code'] and x['side']==r['direction'] for x in lots),'无可核验的隔夜仓位')
    exchanges={b['fills'][x['key']]['ExchangeID'] for x in lots}
    require(len(exchanges)==1,'无法核对交易所')
    held=[x for x in snap['positions'] if x['InstrumentID']==r['code'] and x['PosiDirection']==('2' if r['direction']=='0' else '3')]
    require(sum(x['Position']-x['TodayPosition'] for x in held)==qty and sum(x['Position'] for x in held)==qty,'隔夜持仓不一致或混有其他仓位')
    require(not any(x['InstrumentID']==r['code'] and x['OrderStatus'] not in ('0','2','4','5') for x in snap['orders']),'有在途委托，暂停续期')
    price=quote(r['quote'],day)
    sign=1 if r['direction']=='0' else -1
    require((price-r['stop'])*sign>0 and (r['target']-price)*sign>0,'价格已越界，请人工核对平仓')
    stamp=[day,qty,r['stop'],r['target'],r['code'],r['direction']]
    if preview:
        req['stamp']=stamp
        return dict(message=f"{day} · 仅续期本交易日 · {r['code']} {'多' if sign==1 else '空'} {qty} 手 · 现价 {price} · 止损 {r['stop']} · 止盈 {r['target']} · 触发自动模拟限价平仓，不保证成交。")
    require(req.get('stamp')==stamp,'仓位或交易日已变更，请重新预览')
    r.update(guardDay=day,exchange=next(iter(exchanges)),protect=True,state='隔夜仓监控中')
    book(o,b);o.armed=True
    return dict(message='已恢复当日保护，未提交开仓委托')

def execute(o,req,preview):
    if req['op']=='cancel':return o.call(dict(op='preview',request=req) if preview else req)
    with mutex(o):
        b=book(o);snap=snapshot(o,b)
        if req['op']=='renew':return renew(o,b,snap,req,preview)
        check=assess(o,b,req,snap)
        if preview:
            result=o.call(dict(op='preview',request=req))
            if 'error' not in result:
                result['message']+=' · '+check['message']
                if req.get('protect'):result['message']+=f" · 授权监控止损 {req['stop']} / 止盈 {req['target']}，触发时限价平仓，可能不成交"
            return result
        require(accounts.allowed(o.uid,'ctp'),'模拟交易权限已关闭')
        if req.get('offset')=='0':
            b['uncertain']=True;book(o,b)
        result=o.call(req)
        if req.get('offset')=='0':
            b.pop('uncertain',None)
            if not result.get('ticket'):book(o,b)
        if result.get('ticket'):
            b['tickets'][result['ticket']]={**req,**check,'state':'等待回报'}
            book(o,b)
        return result

def protect(o,b):
    for ticket,r in list(b['tickets'].items()):
        if not r.get('protect') or r.get('fired') or r.get('offset')!='0':continue
        try:
            guard_day=r.get('guardDay',r['day'])
            price=quote(r['quote'],guard_day);sign=1 if r['direction']=='0' else -1
            reason='止损' if (price-r['stop'])*sign<=0 else '止盈' if (price-r['target'])*sign>=0 else ''
            if not reason:
                r['state']='监控中';continue
            snap=snapshot(o,b)
            require(snap['day']==guard_day,'跨交易日，请重新核对持仓')
            if not r.get('protect'):continue
            entries=[x for x in b['open'] if x['ticket']==ticket]
            size=sum(x['qty'] for x in entries)
            require(size>0,'未检测到可匹配仓位')
            related=[x for x in b['open'] if x['code']==r['code'] and x['side']==r['direction']]
            held=sum(x['Position'] for x in snap['positions'] if x['InstrumentID']==r['code'] and x['PosiDirection']==('2' if sign==1 else '3'))
            require(held==sum(x['qty'] for x in related),'持仓与成交记录不符，请人工核对')
            require(not any(x.get('parent') and x.get('code')==r['code'] and x.get('day')==snap['day'] and not any(y.get('ticket')==k for y in snap['orders']) for k,x in b['tickets'].items()),'上一笔保护回报待核实')
            exchange=r.get('exchange') or next(x['ExchangeID'] for x in snap['orders'] if x.get('ticket')==ticket)
            req=dict(op='order',code=r['code'],lots=size,price=quote(r['quote'],guard_day),
                     direction='1' if sign==1 else '0',offset=('4' if guard_day!=r['day'] else '3') if exchange in ('SHFE','INE') else '1')
            require((req['price']-r['stop'])*sign<=0 if reason=='止损' else (req['price']-r['target'])*sign>=0,'价格已回到区间')
            assess(o,b,req,snap)
            require(accounts.allowed(o.uid,'ctp'),'权限已关闭')
            with accounts.db() as c:
                require(c.execute('SELECT 1 FROM sessions WHERE token=? AND expires>? AND uid=?',(o.token,time.time(),o.uid)).fetchone(),'登录已过期')
            r.update(fired=True,state=reason+'请求待核实');book(o,b)
            result=o.call(req)
            if result.get('ticket'):
                b['tickets'][result['ticket']]={**req,'day':guard_day,'reason':reason,'parent':ticket}
                r['state']=reason+'已报，待核对成交'
            else:r['state']=result.get('error','回报不明，请人工核对')
        except (Denied,KeyError,StopIteration,ValueError) as e:r['state']='暂停 · '+str(e)
def monitor(o):
    while not o.finished.wait(3):
        try:
            with o.io,mutex(o):
                if o.finished.is_set() or o.proc.poll() is not None:return
                b=book(o)
                o.armed=any(r.get('protect') and not r.get('fired') for r in b['tickets'].values())
                if not accounts.allowed(o.uid,'ctp'):continue
                if (o.armed and not hasattr(o,'last_snapshot')) or time.monotonic()-getattr(o,'last_snapshot',o.used)>45:
                    snapshot(o,b)
                if not o.armed:continue
                before=json.dumps(b['tickets'])
                protect(o,b)
                if before!=json.dumps(b['tickets']):book(o,b)
        except (OSError,EOFError,ValueError,KeyError,TypeError) as e:
            o.monitor_error='监控异常，请核对柜台后重连'
            if isinstance(e,(EOFError,TimeoutError)):
                if o.proc.poll() is None:o.proc.terminate()
                return

def report(o,d):
    with mutex(o):
        b=book(o)
        if d['op']=='disarm':
            r=b['tickets'][d['ticket']];r.update(protect=False,state='监控已关闭');book(o,b)
            return {'message':'已关闭监控，未撤销已报委托'}
        snap=snapshot(o,b)
        return dict(**snap,accountRef=identity(o)[:16],heldRisk=sum(x['qty']*b['tickets'].get(x['ticket'],{}).get('risk',0) for x in b['open']),closed=b['closed'],renewable=[dict(ticket=t,code=r['code'],stop=r['stop'],target=r['target']) for t,r in b['tickets'].items() if r.get('state')=='跨日失效' and not r.get('fired') and any(x['ticket']==t for x in b['open'])],warnings=b['warnings'][-10:]+([o.monitor_error] if getattr(o,'monitor_error',None) else []),monitor=[
            dict(ticket=k,code=r['code'],state=r['state'],stop=r['stop'],target=r['target'],fired=r.get('fired',False))
            for k,r in b['tickets'].items() if r.get('protect')])
