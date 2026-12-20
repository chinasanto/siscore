"""SI subscription ledger. Amounts are integer fen. Only signed provider events grant paid access."""
import calendar, datetime as dt, json, os, re, secrets, sqlite3, time
from decimal import Decimal
from urllib.parse import parse_qsl, urlsplit
import hashlib, hmac
import accounts
from market.personal import is_admin

ORIGIN='https://si.qtoken.top'
NOTIFY=ORIGIN+'/api/billing/notify'
PLANS={'standard':('标准版',0,3,0,0),'plus':('Plus',2999,30,10,3),'pro':('Pro',18800,300,200,None),'institution':('机构版',88800,2000,1000,None)}
CHANNELS={'wx':'微信支付','ali':'支付宝'}
GATEWAY='https://api.ndow.cn/submit.php'
TYPES={'wx':'wxpay','ali':'alipay'}
TZ=dt.timezone(dt.timedelta(hours=8))
with accounts.db() as c:
    c.executescript("""
    CREATE TABLE IF NOT EXISTS si_settings(id INTEGER PRIMARY KEY,rev INTEGER,enabled INTEGER,plans TEXT,approved INTEGER);
    INSERT OR IGNORE INTO si_settings VALUES(1,0,0,'[]',0);
    CREATE TABLE IF NOT EXISTS si_channels(id INTEGER PRIMARY KEY,kind TEXT,appid TEXT,encrypted TEXT,host TEXT,active INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS si_current ON si_channels(kind) WHERE active=1;
    CREATE TABLE IF NOT EXISTS si_orders(oid TEXT PRIMARY KEY,uid INTEGER,plan TEXT,fen INTEGER,channel INTEGER,created INTEGER,status TEXT,provider TEXT,paid INTEGER,starts INTEGER,ends INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS si_provider ON si_orders(provider) WHERE provider IS NOT NULL;
    CREATE INDEX IF NOT EXISTS si_owner ON si_orders(uid,created);
    CREATE TABLE IF NOT EXISTS si_checkout(oid TEXT PRIMARY KEY,links TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS si_draft ON si_orders(uid,plan) WHERE status='draft';
    CREATE TABLE IF NOT EXISTS si_usage(uid INTEGER,day TEXT,kind TEXT,n INTEGER,PRIMARY KEY(uid,day,kind));
    CREATE TABLE IF NOT EXISTS si_audit(at INTEGER,actor INTEGER,action TEXT,detail TEXT);
    CREATE TABLE IF NOT EXISTS si_seats(owner INTEGER,member INTEGER UNIQUE,PRIMARY KEY(owner,member));
    """)
def now():return int(time.time())
def month(t):
    d=dt.datetime.fromtimestamp(t,TZ)
    y,m=d.year+d.month//12,d.month%12+1
    return int(d.replace(year=y,month=m,day=min(d.day,calendar.monthrange(y,m)[1])).timestamp())
def audit(c,actor,action,detail):
    c.execute('INSERT INTO si_audit VALUES(?,?,?,?)',(now(),actor,action,detail))
def cipher():
    from cryptography.fernet import Fernet
    return Fernet((accounts.DATA/'si-billing.key').read_bytes().strip())
def canonical(d):
    return '&'.join(f'{k}={d[k]}' for k in sorted(d) if k not in ('sign','sign_type') and type(d[k]) in (str,int) and d[k]!='').encode()

def sign(d,key):
    return hashlib.md5(canonical(d)+key.encode('utf-8')).hexdigest()

def verified(d,key):
    sig=d.get('sign','')
    return (d.get('sign_type','MD5')=='MD5' and bool(re.fullmatch('[a-fA-F0-9]{32}',sig))
            and hmac.compare_digest(sig.lower(),sign(d,key)))

def config(c):
    rev,enabled,plans,approved=c.execute('SELECT rev,enabled,plans,approved FROM si_settings WHERE id=1').fetchone()
    channels={k:dict(appid=a,host=h,configured=True) for k,a,h in c.execute('SELECT kind,appid,host FROM si_channels WHERE active=1 AND host=?',(GATEWAY,))}
    return dict(rev=rev,enabled=bool(enabled),plans=json.loads(plans),approved=bool(approved),channels=channels,notify=NOTIFY)
def membership(c,uid):
    t=now()
    row=c.execute("""SELECT plan,max(ends) FROM si_orders WHERE uid=? AND status IN ('paid','refunding') AND starts<=? AND ends>? GROUP BY plan ORDER BY CASE plan WHEN 'institution' THEN 3 WHEN 'pro' THEN 2 ELSE 1 END DESC LIMIT 1""",(uid,t,t)).fetchone()
    team=c.execute("""SELECT owner,max(ends) FROM si_seats JOIN si_orders ON owner=uid WHERE member=? AND plan='institution' AND status IN ('paid','refunding') AND starts<=? AND ends>? GROUP BY owner""",(uid,t,t)).fetchone()
    if team and (not row or row[0]!='institution'):return 'institution',team[1],team[0]
    if row:
        last=row[1]
        for start,end in c.execute("SELECT starts,ends FROM si_orders WHERE uid=? AND plan=? AND starts>? AND status IN ('paid','refunding') ORDER BY starts",(uid,row[0],t)):
            if start>last:break
            last=max(last,end)
        return row[0],last,uid
    return ('standard',0,uid)
def access(c,uid):
    plan,end,owner=membership(c,uid)
    level=list(PLANS).index(plan)
    on=bool(c.execute('SELECT enabled FROM si_settings WHERE id=1').fetchone()[0])
    if uid and c.execute("SELECT 1 FROM sqlite_master WHERE name='superusers'").fetchone() and c.execute('SELECT 1 FROM superusers s JOIN users u ON u.id=s.uid AND lower(u.email)=s.email WHERE uid=? AND uid NOT IN (SELECT uid FROM test_users)',(uid,)).fetchone():level=3
    return dict(plan=plan,end=end,owner=owner,level=level if on else 3,enforced=on)
def require(ok,msg='请求无效'):
    if not ok:raise ValueError(msg)
def save(c,u,d):
    old=config(c)
    require(d['rev']==old['rev'],'配置已变化，请刷新')
    plans=d['plans']
    require(type(plans)==list and all(p in tuple(PLANS)[1:] for p in plans))
    on=d['enabled'] is True
    approved=d['approved'] is True
    pid=d['pid'].strip()
    kinds=[k for k in CHANNELS if d['channels'].get(k) is True]
    existing=c.execute('SELECT appid,encrypted FROM si_channels WHERE active=1 AND host=? LIMIT 1',(GATEWAY,)).fetchone()
    if kinds:
        require(re.fullmatch('[1-9][0-9]{0,17}',pid),'请填写数字商户 ID')
        key=d.get('key','').strip()
        if key:
            require(re.fullmatch('[!-~]{8,256}',key),'请检查商户密钥 KEY')
            enc=cipher().encrypt(key.encode()).decode()
        else:
            require(existing and existing[0]==pid,'请填写商户密钥 KEY')
            enc=existing[1]
    else:require(not d.get('key'),'请至少选择一个支付渠道')
    c.execute('UPDATE si_channels SET active=0 WHERE active=1')
    for k in kinds:
        c.execute('INSERT INTO si_channels(kind,appid,encrypted,host,active) VALUES(?,?,?,?,1)',(k,pid,enc,GATEWAY))
    channels=config(c)['channels']
    require(not on or (approved and channels and plans and accounts.mail_ready() and os.getenv('CTA_PUBLIC_ORIGIN')==ORIGIN),'请确认商户准入、发信、渠道和上架方案')
    c.execute('UPDATE si_settings SET rev=rev+1,enabled=?,plans=?,approved=? WHERE id=1',(on,json.dumps(plans),approved))
    audit(c,u[0],'收款配置',('开放 ' if on else '关闭 ')+','.join(plans)+' / '+','.join(channels))
def grant(c,oid,uid,plan,status,provider=None):
    t=now()
    start=next_start(c,uid,t) if provider else max(t,c.execute("SELECT coalesce(max(ends),0) FROM si_orders WHERE uid=? AND plan=? AND status IN ('paid','refunding')",(uid,plan)).fetchone()[0])
    end=month(start)
    c.execute('UPDATE si_orders SET status=?,provider=?,paid=?,starts=?,ends=? WHERE oid=?',(status,provider,t,start,end,oid))
    audit(c,uid,'开通 '+plan,oid)
def settle(c,d):
    oid=d['out_trade_no']
    row=c.execute('SELECT o.uid,o.plan,o.fen,o.status,o.provider,x.appid,x.encrypted,x.kind FROM si_orders o JOIN si_channels x ON x.id=o.channel WHERE o.oid=? AND x.host=?',(oid,GATEWAY)).fetchone()
    require(row)
    uid,plan,fen,state,prev,pid,enc,kind=row
    require(verified(d,cipher().decrypt(enc.encode()).decode()))
    require(d['pid']==pid and d['type']==TYPES[kind] and d['trade_status']=='TRADE_SUCCESS')
    require(re.fullmatch(r'[0-9]{1,10}(?:[.][0-9]{1,2})?',d['money']) and Decimal(d['money'])*100==fen)
    require(re.fullmatch('[A-Za-z0-9_-]{1,80}',d['trade_no']))
    ref='eld:'+pid+':'+d['trade_no']
    if prev:
        require(prev==ref);return
    require(state=='pending')
    grant(c,oid,uid,plan,'paid',ref)
    c.execute('DELETE FROM si_checkout WHERE oid=?',(oid,))

def submission(oid,pid,kind,plan,fen,enc):
    key=cipher().decrypt(enc.encode()).decode()
    fields=dict(pid=pid,type=TYPES[kind],out_trade_no=oid,notify_url=NOTIFY,
                return_url=ORIGIN+'/api/billing/return',name='SI 量化研究软件 '+PLANS[plan][0]+' 月度订阅',
                money=f'{fen//100}.{fen%100:02d}',sign_type='MD5')
    fields['sign']=sign(fields,key)
    return dict(oid=oid,action=GATEWAY,fields=fields)

def next_start(c,uid,t):
    return max(t,c.execute("SELECT coalesce(max(ends),0) FROM si_orders WHERE uid=? AND status IN ('paid','refunding')",(uid,)).fetchone()[0])

def quote(c,uid,plan):
    require(plan in PLANS,'无此方案')
    t=now();name,fen,cap,tests,scans=PLANS[plan]
    cfg=config(c)
    active,end,owner=membership(c,uid)
    start=next_start(c,uid,t)
    available=cfg['enabled'] and cfg['approved'] and plan in cfg['plans'] and owner==uid
    draft=c.execute("SELECT oid FROM si_orders WHERE uid=? AND plan=? AND status='draft'",(uid,plan)).fetchone()
    pending=c.execute("SELECT oid,plan,created,kind FROM si_orders JOIN si_channels ON channel=si_channels.id WHERE uid=? AND status='pending' AND created>? ORDER BY created DESC LIMIT 1",(uid,t-300)).fetchone()
    return dict(plan=plan,name=name,fen=fen,cap=cap,tests=tests,scans=scans,uid=uid,current=active,currentEnd=end,team=owner!=uid,
                starts=start if fen else 0,ends=month(start) if fen else 0,deferred=start>t,
                channels=list(cfg['channels']) if available else [],rev=cfg['rev'],
                draft=draft[0] if draft else None,pending=dict(oid=pending[0],plan=pending[1],expires=pending[2]+300,kind=pending[3]) if pending else None)

def draft_order(c,uid,plan):
    require(plan in PLANS and PLANS[plan][1]>0,'请先选择付费方案')
    row=c.execute("SELECT oid FROM si_orders WHERE uid=? AND plan=? AND status='draft'",(uid,plan)).fetchone()
    if row:return row[0]
    t=now()
    require(c.execute('SELECT count(*) FROM si_orders WHERE uid=? AND created>?',(uid,t-600)).fetchone()[0]<12,'操作频繁，请稍后再试')
    oid='SI'+secrets.token_hex(14)
    c.execute("INSERT INTO si_orders(oid,uid,plan,fen,created,status) VALUES(?,?,?,?,?,'draft')",(oid,uid,plan,PLANS[plan][1],t))
    return oid

def create(u,d):
    uid=u[0];plan=d['plan'];kind=d['channel'];t=now()
    with accounts.db() as c:
        c.execute('BEGIN IMMEDIATE')
        cfg=config(c)
        require(cfg['enabled'] and cfg['approved'] and plan in cfg['plans'] and kind in cfg['channels'],'此方案或支付渠道尚未开放')
        _,_,owner=membership(c,uid)
        last=next_start(c,uid,0)
        require(owner==uid,'请由团队主账号续费')
        require(d.get('revision')==cfg['rev'] and d.get('fen')==PLANS[plan][1] and d.get('after')==(last if last>t else 0),'价格、权益或渠道已变化，请刷新确认')
        require(c.execute("SELECT 1 FROM si_orders WHERE oid=? AND uid=? AND plan=? AND status='draft' AND fen=?",(d['oid'],uid,plan,PLANS[plan][1])).fetchone(),'订单状态已变化，请刷新')
        require(c.execute('SELECT count(*) FROM si_orders WHERE uid=? AND created>? AND channel IS NOT NULL',(uid,t-600)).fetchone()[0]<8,'下单过于频繁，请稍后再试')
        require(not c.execute("SELECT 1 FROM si_orders WHERE uid=? AND status='pending' AND created>?",(uid,t-300)).fetchone(),'已有待支付订单，请等待五分钟后重试')
        cid,appid,enc,host=c.execute('SELECT id,appid,encrypted,host FROM si_channels WHERE active=1 AND kind=?',(kind,)).fetchone()
        oid=d['oid'];name,fen=PLANS[plan][:2]
        c.execute("UPDATE si_orders SET channel=?,created=?,status='pending' WHERE oid=?",(cid,t,oid))
        c.execute('DELETE FROM si_checkout WHERE oid IN (SELECT oid FROM si_orders WHERE created<=? OR status!=?)',(t-300,'pending'))
        require(host==GATEWAY)
        return submission(oid,appid,kind,plan,fen,enc)
def body(h):
    n=int(h.headers.get('Content-Length',0));require(0<n<=16384)
    raw=h.rfile.read(n).decode()
    require(h.headers.get_content_type()=='application/json')
    d=json.loads(raw,parse_float=str);require(isinstance(d,dict));return d
def orders(c,uid):
    rows=c.execute("""SELECT oid,uid,plan,fen,created,status,starts,ends,coalesce(kind,CASE WHEN oid LIKE 'MG%' THEN 'admin' ELSE 'none' END) FROM si_orders LEFT JOIN si_channels ON channel=si_channels.id WHERE (? IS NULL OR uid=?) ORDER BY created DESC,si_orders.rowid DESC LIMIT 100""",(uid,uid))
    return [dict(oid=o,uid=u,plan=p,fen=f,created=t,status=('expired' if s=='pending' and t+300<=now() else 'scheduled' if s=='paid' and a>now() else 'ended' if s=='paid' and e<=now() else s),start=a,end=e,kind=k) for o,u,p,f,t,s,a,e,k in rows]
def handle(h):
    def fail(text,status=400):return accounts.reply(h,dict(error=text),status)
    op=urlsplit(h.path).path.split('/')[-1]
    post=h.command=='POST'
    try:
        if not post and op in ('notify','return'):
            url=urlsplit(h.path)
            require(url.path=='/api/billing/'+op and len(url.query)<10000)
            pairs=parse_qsl(url.query,keep_blank_values=True,max_num_fields=80)
            require(len(dict(pairs))==len(pairs))
            d=dict(pairs)
            if op=='return':
                oid=d.get('out_trade_no','')
                require(re.fullmatch('SI[a-f0-9]{28}',oid))
                h.send_response(303);h.send_header('Location','/membership.html?order='+oid)
                h.send_header('Cache-Control','no-store');h.send_header('Referrer-Policy','no-referrer');h.end_headers();return
            with accounts.db() as c:
                c.execute('BEGIN IMMEDIATE');settle(c,d)
            h.send_response(200);h.send_header('Cache-Control','no-store');h.send_header('Content-Type','text/plain');h.send_header('Content-Length','7');h.end_headers();h.wfile.write(b'success');return
        u=accounts.session(h);uid=u[0] if u else 0
        if op=='notify':return fail('仅支持支付通知',405)
        if not post and op=='quote':
            from urllib.parse import parse_qs
            with accounts.db() as c:
                return accounts.reply(h,quote(c,uid,parse_qs(urlsplit(h.path).query).get('plan',[''])[0]))
        if not post and op=='public':
            with accounts.db() as c:
                cfg=config(c)
                return accounts.reply(h,dict(uid=uid,**access(c,uid),plans=cfg['plans'] if cfg['enabled'] else [],channels=list(cfg['channels']) if cfg['enabled'] else []))
        if not u:return fail('请先登录',401)
        if h.headers.get('X-CTA-User')!=str(uid):return fail('账号已切换，请刷新',409)
        if op in ('admin','save','grant','revoke') and not is_admin(u):return fail('仅超级管理员可操作',403)
        d=body(h) if post else {}
        if post and op=='create':return accounts.reply(h,create(u,d))
        with accounts.db() as c:
            if post:c.execute('BEGIN IMMEDIATE')
            if not post and op=='me':
                info=access(c,uid)
                seats=[r[0] for r in c.execute('SELECT email FROM users JOIN si_seats ON member=id WHERE owner=?',(uid,))]
                return accounts.reply(h,dict(**info,orders=orders(c,uid),seats=seats))
            if not post and op=='admin':
                users=[dict(uid=i,email=e,**access(c,i)) for i,e in c.execute('SELECT id,email FROM users ORDER BY id DESC')]
                return accounts.reply(h,dict(**config(c),users=users,orders=orders(c,None),audit=c.execute('SELECT at,actor,action,detail FROM si_audit ORDER BY rowid DESC LIMIT 50').fetchall()))
            if not post:return fail('无此接口',404)
            if op=='draft':
                plan=d['plan']
                require(membership(c,uid)[2]==uid,'请由机构主账号管理订阅')
                require(not quote(c,uid,plan)['pending'],'已有待支付订单，请先查看订单')
                return accounts.reply(h,dict(oid=draft_order(c,uid,plan)))
            if op=='cancel':
                require(c.execute("UPDATE si_orders SET status='cancelled' WHERE uid=? AND oid=? AND status='draft'",(uid,d['oid'])).rowcount==1,'仅可取消未提交支付的本人订单')
            elif op=='resume':
                row=c.execute("SELECT appid,kind,plan,fen,encrypted FROM si_orders JOIN si_channels ON si_channels.id=channel WHERE uid=? AND oid=? AND status='pending' AND created>? AND host=?",(uid,d['oid'],now()-300,GATEWAY)).fetchone()
                cfg=config(c)
                require(row and cfg['enabled'] and row[2] in cfg['plans'] and cfg['channels'].get(row[1],{}).get('appid')==row[0],'支付已超时或渠道已关闭，请刷新订单')
                return accounts.reply(h,submission(d['oid'],*row))
            elif op=='save':save(c,u,d)
            elif op=='grant':
                target=int(d['uid']);plan=d['plan']
                require(plan in tuple(PLANS)[1:] and c.execute('SELECT 1 FROM users WHERE id=?',(target,)).fetchone())
                oid='MG'+secrets.token_hex(12)
                c.execute("INSERT INTO si_orders(oid,uid,plan,fen,created,status) VALUES(?,?,?,0,?,'pending')",(oid,target,plan,now()))
                grant(c,oid,target,plan,'paid');audit(c,uid,'人工授权',oid)
            elif op=='revoke':
                require(c.execute("UPDATE si_orders SET status='revoked' WHERE oid=? AND channel IS NULL AND status='paid'",(d['oid'],)).rowcount==1,'只可撤销人工授权')
                audit(c,uid,'撤销授权',d['oid'])
            elif op=='seat':
                plan,end,owner=membership(c,uid)
                require(plan=='institution' and owner==uid,'需要机构版主账号')
                row=c.execute('SELECT id FROM users WHERE email=?',(d['email'].strip().lower(),)).fetchone()
                require(row and row[0]!=uid,'请填写已注册的其他用户邮箱')
                if d.get('remove'):c.execute('DELETE FROM si_seats WHERE member=? AND owner=?',(row[0],uid))
                else:
                    require(c.execute('SELECT count(*) FROM si_seats WHERE owner=?',(uid,)).fetchone()[0]<4,'机构席位已满')
                    c.execute('INSERT INTO si_seats VALUES(?,?)',(uid,row[0]))
                audit(c,uid,'调整席位',str(row[0]))
            elif op=='use':
                info=access(c,uid);k=d['kind'];require(k in ('scan','test'))
                limit=tuple(PLANS.values())[info['level']][3 if k=='test' else 4]
                day=dt.datetime.now(TZ).date().isoformat()
                if info['enforced'] and limit is not None:
                    count=c.execute('SELECT n FROM si_usage WHERE uid=? AND day=? AND kind=?',(uid,day,k)).fetchone()
                    require((count[0] if count else 0)<limit,'当前方案额度不足，请查看订阅方案')
                    c.execute('INSERT INTO si_usage VALUES(?,?,?,1) ON CONFLICT(uid,day,kind) DO UPDATE SET n=n+1',(uid,day,k))
            else:return fail('无此接口',404)
        return accounts.reply(h,dict(ok=True))
    except (KeyError,TypeError,AttributeError,ValueError,OverflowError,sqlite3.IntegrityError) as exc:
        return fail('通知校验失败' if op=='notify' else (str(exc) if type(exc)==ValueError and str(exc) and '\u4e00'<=str(exc)[0]<='\u9fff' else '参数不正确、记录重复或配置已变更'))
    except Exception as exc:
        print('billing',op,type(exc).__name__,flush=True)
        return fail('订阅服务暂不可用',503)
