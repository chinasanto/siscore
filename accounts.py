"""Email verification, isolated preferences and activity for the local CTA service."""
import gzip,hashlib,hmac,json,os,re,secrets,smtplib,sqlite3,ssl,time
from contextlib import closing,contextmanager
from email.message import EmailMessage
from http.cookies import SimpleCookie,CookieError
from pathlib import Path

ROOT=Path(__file__).resolve().parent
DATA=Path(os.getenv('CTA_PRIVATE_DIR',ROOT/'private'))
DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
@contextmanager
def db():
    with closing(sqlite3.connect(DATA/'users.sqlite',timeout=10)) as c,c:
        yield c
with db() as c:
    c.executescript("""
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,salt BLOB,secret BLOB);
    CREATE TABLE IF NOT EXISTS test_users(uid INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
    CREATE TABLE IF NOT EXISTS codes(email TEXT PRIMARY KEY,digest TEXT,sent INTEGER,tries INTEGER);
    CREATE TABLE IF NOT EXISTS attempts(key TEXT,at INTEGER);
    CREATE TABLE IF NOT EXISTS strategies(uid INTEGER NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,meta TEXT NOT NULL,body BLOB NOT NULL,PRIMARY KEY(uid,id),UNIQUE(uid,name));
    CREATE TABLE IF NOT EXISTS prefs(uid INTEGER,k TEXT,v TEXT,PRIMARY KEY(uid,k));
    CREATE TABLE IF NOT EXISTS user_access(uid INTEGER PRIMARY KEY, permissions TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,uid INTEGER,at INTEGER,event TEXT);
    CREATE INDEX IF NOT EXISTS by_user ON events(uid,id);
    """)
def mail_config():
    if os.getenv('CTA_OFFLINE_COPY')=='1':return dict(host='',user='',sender='')
    file=DATA/'smtp.json'
    settings=json.loads(file.read_text()) if file.exists() else {}
    # Accept the existing webhost / qtoken mail environment without copying its secrets.
    env=dict(os.environ)
    path=os.getenv('CTA_SMTP_ENV_FILE','')
    if path and Path(path).is_file():
        for line in Path(path).read_text().splitlines():
            key,_,value=line.strip().removeprefix('export ').partition('=')
            if key.startswith('FCO_SMTP_'):env.setdefault(key,value.strip().strip(chr(34)+chr(39)))
    fco={k:env.get('FCO_SMTP_'+v,'') for k,v in {'host':'HOST','port':'PORT','user':'USERNAME','password':'PASSWORD','sender':'FROM'}.items()}
    if fco['host']:fco['mode']='ssl' if env.get('FCO_SMTP_SSL','').lower() in ('1','true','yes','on') else 'starttls'
    return {k:os.getenv('CTA_SMTP_'+k.upper(),settings.get(k,fco.get(k,''))) for k in ('host','port','user','password','sender','mode')}
def mail_ready():
    cfg=mail_config()
    return bool(cfg['host'] and (cfg['sender'] or cfg['user']))
def local_outbox(h):
    return (not mail_ready() and not os.getenv('CTA_PUBLIC_ORIGIN') and
            os.getenv('FCO_REQUIRE_SMTP','0').lower() not in ('1','true','yes','on') and
            h.server.server_address[0] in ('127.0.0.1','::1') and
            h.headers.get('Host','').split(':')[0] in ('localhost','127.0.0.1'))
def local_code(email,code):
    folder=DATA/'email'
    folder.mkdir(mode=0o700,exist_ok=True)
    fd=os.open(folder/'email-outbox.jsonl',os.O_WRONLY|os.O_CREAT|os.O_APPEND,0o600)
    with os.fdopen(fd,'a') as f:
        f.write(json.dumps(dict(email=email,code=code,expires=int(time.time())+600))+'\n')
def send_code(email,code,reset=False):
    cfg=mail_config()
    msg=EmailMessage()
    msg['From']=cfg['sender'] or cfg['user']
    msg['To']=email
    msg['Subject']='AI量化 · 密码重置验证码' if reset else 'AI量化 · 邮箱激活验证码'
    purpose='密码重置验证码' if reset else '注册激活码'
    msg.set_content(f'您的{purpose}为 {code}，10 分钟内有效。请勿转发。如非本人申请，请忽略此邮件。')
    ctx=ssl.create_default_context()
    tls=cfg['mode']=='starttls'
    client=smtplib.SMTP if tls else smtplib.SMTP_SSL
    with client(cfg['host'],int(cfg['port'] or (587 if tls else 465)),timeout=12,**({} if tls else {'context':ctx})) as smtp:
        if tls:smtp.starttls(context=ctx)
        if cfg['user']:smtp.login(cfg['user'],cfg['password'])
        smtp.send_message(msg)
def digest(s):return hashlib.sha256(s.encode()).hexdigest()
def session(h):
    try:
        cookie=SimpleCookie(h.headers.get('Cookie','')).get('cta_session')
    except CookieError:return None
    if not cookie:return None
    with db() as c:
        row=c.execute('SELECT users.id,email,token FROM sessions JOIN users ON users.id=uid WHERE token=? AND expires>?',(digest(cookie.value),time.time())).fetchone()
        if row and not local_outbox(h) and c.execute('SELECT 1 FROM test_users WHERE uid=?',(row[0],)).fetchone():return None
        return row
def reply(h,obj,status=200,cookie=None):
    data=json.dumps(obj,ensure_ascii=False,allow_nan=False).encode()
    h.send_response(status)
    h.send_header('Content-Type','application/json; charset=utf-8')
    h.send_header('Cache-Control','no-store')
    if h.path=='/api/account' and 'cta_guest=' not in h.headers.get('Cookie',''):
        h.send_header('Set-Cookie','cta_guest='+secrets.token_urlsafe(22)+'; HttpOnly; SameSite=Strict; Path=/')
    if cookie is not None:
        h.send_header('Set-Cookie','cta_guest='+secrets.token_urlsafe(22)+'; HttpOnly; SameSite=Strict; Path=/')
        secure='; Secure' if os.getenv('CTA_PUBLIC_ORIGIN','').startswith('https://') else ''
        h.send_header('Set-Cookie',f'cta_session={cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age={604800 if cookie else 0}'+secure)
    h.send_header('Content-Length',str(len(data)));h.end_headers();h.wfile.write(data)
def event(c,uid,label):
    c.execute('INSERT INTO events(uid,at,event) VALUES(?,?,?)',(uid,int(time.time()),label[:160]))
def strategies(h,uid,query=None,payload=None):
    def fail(message,status=400):
        return reply(h,{'error':message},status)
    if payload is None:
        key=query.get('id',[''])[0]
        with db() as c:
            if key:
                row=c.execute('SELECT body FROM strategies WHERE uid=? AND id=?',(uid,key)).fetchone()
                if not row:return fail('收藏已移除',404)
                return reply(h,json.loads(gzip.decompress(row[0])))
            rows=c.execute('SELECT meta FROM strategies WHERE uid=? ORDER BY rowid DESC',(uid,)).fetchall()
        return reply(h,[json.loads(r[0]) for r in rows])
    with db() as c:
        if payload.get('remove'):
            removed=c.execute('DELETE FROM strategies WHERE uid=? AND id=?',(uid,str(payload['remove']))).rowcount
            if not removed:return fail('收藏已移除',404)
            event(c,uid,'取消收藏策略')
            return reply(h,dict(ok=True))
        name=payload.get('name')
        if not isinstance(name,str) or not 1<=len(name.strip())<=48:return fail('请输入 1 至 48 个字符的策略名称')
        name=name.strip()
        f=payload.get('facts')
        if not isinstance(f,dict) or not isinstance(f.get('config'),dict) or not isinstance(f.get('params'),dict):return fail('缺少评分方案或交易参数')
        if not re.fullmatch('[a-zA-Z]{1,8}',str(f.get('product',''))) or not isinstance(f.get('samples'),list) or len(f['samples'])<2:return fail('缺少品种或历史信号')
        if not isinstance(f.get('range'),list) or len(f['range'])!=2 or not all(re.fullmatch(r'\d{4}-\d\d-\d\d',str(d)) for d in f['range']):return fail('日期区间无效')
        pool=f.get('version')=='portfolio-v1'
        if pool:
            legs=f['samples']
            members=[v.get('product') for v in legs if isinstance(v,dict)]
            if (f['product']!='BASKET' or f['config'].get('kind')!='portfolio' or not isinstance(f.get('result'),dict)
                or len(members)!=len(legs) or any(not isinstance(k,str) or not re.fullmatch('[A-Za-z]{1,8}',k) for k in members)
                or len(set(members))!=len(legs)):return fail('组合成员无效或重复')
            dates=f['result'].get('days')
            if (not isinstance(dates,list) or len(dates)<2 or [dates[0],dates[-1]]!=f['range']
                or not all(isinstance(d,str) and re.fullmatch(r'\d{4}-\d\d-\d\d',d) for d in dates)
                or dates!=sorted(set(dates)) or not isinstance(f['result'].get('equity'),list)
                or len(f['result']['equity'])!=len(dates)):return fail('组合权益与交易日不匹配')
            for leg in legs:
                rows=leg.get('rows')
                if (not isinstance(leg.get('cfg'),dict) or not isinstance(leg.get('params'),dict) or not isinstance(rows,list)
                    or len(rows)!=len(dates) or any(not isinstance(r,dict) or not isinstance(r.get('bar'),list)
                    or len(r['bar'])<11 or r['bar'][0]!=d for r,d in zip(rows,dates))):return fail('组合行情与交易日不匹配')
        if any(type(v) not in (float,int) for k,v in f['params'].items() if k!='exit') or f['params'].get('exit') not in (('portfolio',) if pool else ('atr','range','break')):return fail('退出参数无效')
        meta={k:f[k] for k in ('product','range','params','version','net','dd','win','count')}
        if pool:meta.update(members=members)
        meta.update(name=name,id=secrets.token_hex(16),created=int(time.time()*1000))
        parent=payload.get('parent')
        meta.update(root=meta['id'],revision=1)
        if parent:
            if not isinstance(parent,str):return fail('版本编号无效')
            row=c.execute('SELECT meta FROM strategies WHERE uid=? AND id=?',(uid,parent)).fetchone()
            if not row:return fail('原档案已删除或不可用',409)
            previous=json.loads(row[0])
            if previous['product']!=f['product'] or (previous['version']=='portfolio-v1')!=pool:return fail('版本类型或品种不符')
            meta.update(root=previous.get('root',parent),parent=parent,parentName=previous['name'],revision=previous.get('revision',1)+1,
                        changes={k:[previous['params'].get(k),f['params'].get(k)] for k in set(previous['params'])|set(f['params']) if previous['params'].get(k)!=f['params'].get(k)})
        body=gzip.compress(json.dumps(dict(**meta,facts=f),ensure_ascii=False,allow_nan=False,separators=(',',':')).encode(),compresslevel=3)
        import billing
        c.execute('BEGIN IMMEDIATE')
        sub=billing.access(c,uid)
        if sub['enforced']:
            level=sub['level']
            if (pool or parent) and level<2:return fail('组合策略和版本管理需要 Pro 版',403)
            if c.execute('SELECT count(*) FROM strategies WHERE uid=?',(uid,)).fetchone()[0]>=tuple(billing.PLANS.values())[level][2]:
                return fail('已达到当前方案的策略收藏上限',403)
        try:c.execute('INSERT INTO strategies(uid,id,name,meta,body) VALUES(?,?,?,?,?)',(uid,meta['id'],name,json.dumps(meta,ensure_ascii=False),body))
        except sqlite3.IntegrityError:return fail('已经有同名策略，请换个名称',409)
        event(c,uid,'收藏策略 · '+name)
    return reply(h,meta)

ACCESS_KEYS=('login','ctp','strategies','notes')
def access(c,uid):
    row=c.execute('SELECT permissions,revision FROM user_access WHERE uid=?',(uid,)).fetchone()
    return (json.loads(row[0]),row[1]) if row else (dict.fromkeys(ACCESS_KEYS,True),0)

def allowed(uid,key):
    with db() as c:return access(c,uid)[0][key]

def manage(h,u,payload=None):
    from market import personal
    def fail(text,status=403):return reply(h,{'error':text},status)
    if not personal.is_admin(u) or h.headers.get('X-CTA-User')!=str(u[0]):return fail('仅超级管理员可操作')
    with db() as c:
        if payload is None:
            rows=[]
            for uid,email,admin,last in c.execute("""SELECT id,email,EXISTS(SELECT 1 FROM superusers s WHERE s.uid=users.id AND s.email=lower(users.email) AND s.uid NOT IN (SELECT uid FROM test_users)),
                (SELECT at FROM events WHERE uid=users.id AND event='登录' ORDER BY id DESC LIMIT 1)
                FROM users ORDER BY id DESC"""):
                flags,rev=access(c,uid)
                rows.append(dict(uid=uid,email=email,admin=bool(admin),last=last,permissions=flags,revision=rev))
            return reply(h,dict(rows=rows))
        uid=payload.get('target')
        flags=payload.get('permissions')
        if (type(uid)!=int or not isinstance(flags,dict) or set(flags)!=set(ACCESS_KEYS)
                or any(type(x)!=bool for x in flags.values())):return fail('权限参数无效',400)
        c.execute('BEGIN IMMEDIATE')
        if uid==u[0] or c.execute('SELECT 1 FROM superusers WHERE uid=?',(uid,)).fetchone():return fail('不可修改管理员权限')
        if not c.execute('SELECT 1 FROM users WHERE id=?',(uid,)).fetchone():return fail('账号不存在',404)
        old,rev=access(c,uid)
        if payload.get('revision')!=rev:return fail('权限已变更，请刷新后重试',409)
        c.execute('INSERT OR REPLACE INTO user_access VALUES(?,?,?)',(uid,json.dumps(flags),rev+1))
        if not flags['login']:c.execute('DELETE FROM sessions WHERE uid=?',(uid,))
        event(c,u[0],'调整用户 #'+str(uid)+' 权限 '+','.join(k+'='+str(int(flags[k])) for k in ACCESS_KEYS if old[k]!=flags[k]))
    if not flags['ctp'] or not flags['login']:
        with personal.lock:keys=[k for k,v in personal.sessions.items() if v.uid==uid]
        for key in keys:personal.stop(key)
    return reply(h,dict(revision=rev+1))

def get(h,path,query):
    u=session(h)
    if path=='/api/account/users':return manage(h,u)
    if path=='/api/account/history':
        from market.personal import is_admin
        if not is_admin(u):return reply(h,{'error':'仅超级管理员可查看'},403)
    if path=='/api/account':
        result=dict(market=bool(os.getenv('CTA_MARKET_DIR')),uid=u[0] if u else 0,email=u[1] if u else '',mail=mail_ready(),outbox=local_outbox(h),prefs={})
        import billing
        with db() as c:result['subscription']=billing.access(c,result['uid'])
        result['offlineCopy']=os.getenv('CTA_OFFLINE_COPY')=='1'
        if result['market']:
            result['generation']=(Path(os.environ['CTA_MARKET_DIR'])/'current').resolve().name[1:]
        if u:
            with db() as c:
                result['permissions']=access(c,u[0])[0]
                result['prefs']=dict(c.execute('SELECT k,v FROM prefs WHERE uid=?',(u[0],)))
                result['admin']=bool(c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='superusers'").fetchone() and
                    c.execute('SELECT 1 FROM superusers WHERE uid=? AND email=lower(?) AND uid NOT IN (SELECT uid FROM test_users)',u[:2]).fetchone())
        return reply(h,result)
    if not u:return reply(h,{'error':'请先登录'},401)
    if h.headers.get('X-CTA-User',str(u[0]))!=str(u[0]):return reply(h,{'error':'会话已切换，请刷新'},409)
    if path=='/api/account/strategies':return strategies(h,u[0],query=query)
    before=query.get('before',['9223372036854775807'])[0]
    with db() as c:
        items=c.execute('SELECT id,at,event FROM events WHERE uid=? AND id<? ORDER BY id DESC LIMIT 51',(u[0],before)).fetchall()
    reply(h,dict(rows=items[:50],more=len(items)>50))
def post(h):
    def error(msg,status=400):return reply(h,dict(error=msg),status)
    try:
        size=int(h.headers.get('Content-Length',0))
        if not 0<size<=(16000000 if h.path in ('/api/account/state','/api/account/strategies') else 4096):return error('请求过大',413)
        payload=json.loads(h.rfile.read(size))
        if not isinstance(payload,dict):return error('请求无效')
        op=h.path.split('/')[-1]
        now=int(time.time())
        u=session(h)
        if op=='users':return manage(h,u,payload)
        if op=='strategies' and u and not allowed(u[0],'strategies'):return error('无策略档案修改权限',403)
        if op in ('state','logout','strategies'):
            if not u or payload.get('uid')!=u[0]:return error('账户已变更或登录已过期，请刷新',401)
            if op=='strategies':return strategies(h,u[0],payload=payload)
            with db() as c:
                if op=='logout':
                    c.execute('DELETE FROM sessions WHERE token=?',(u[2],));event(c,u[0],'退出登录')
                else:
                    patch=payload.get('patch',{})
                    if not isinstance(patch,dict):raise ValueError()
                    if patch.get('cta-execution-v1') is not None:
                        import billing
                        if not billing.access(c,u[0])['level']:
                            new=json.loads(patch['cta-execution-v1']).get('favorites',[])
                            old=c.execute("SELECT v FROM prefs WHERE uid=? AND k='cta-execution-v1'",(u[0],)).fetchone()
                            prior=json.loads(old[0]).get('favorites',[]) if old else []
                            if not isinstance(new,list) or (len(new)>5 and not set(new).issubset(prior)):
                                return error('标准版最多自选 5 个品种，已有自选可以保留',403)
                    for k,v in patch.items():
                        if not re.fullmatch(r'(cta-|desk-|excel/)[a-zA-Z0-9_/-]{1,100}',k):raise ValueError()
                        if v is None:c.execute('DELETE FROM prefs WHERE uid=? AND k=?',(u[0],k))
                        elif isinstance(v,str):c.execute('INSERT OR REPLACE INTO prefs VALUES(?,?,?)',(u[0],k,v))
                        else:raise ValueError()
                    for item in payload.get('events',[])[:200]:
                        if isinstance(item,str):event(c,u[0],item)
            if op=='logout':
                from market.personal import stop
                stop(u[2])
            return reply(h,{},cookie='' if op=='logout' else None)
        if op not in ('code','activate','login','reset-code','reset'):return error('操作无效')
        email=str(payload.get('email','')).strip().lower()
        if len(email)>254 or not re.fullmatch(r'[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,63}',email):return error('请填写有效邮箱')
        reset=op in ('reset-code','reset')
        sending=op in ('code','reset-code')
        address='reset:'+email if reset else email
        local=local_outbox(h)
        prefix=('local:' if local else 'smtp:')+('reset:' if reset else '')
        if reset and local:return error('本机未配置发信服务，请在注册账号的网站找回密码。',503)
        if not sending:
            password=payload.get('password','')
            if not isinstance(password,str) or not 10<=len(password)<=128:return error('密码长度须为 10 至 128 位')
        if sending and not mail_ready() and not local:return error('发信服务尚未配置，请在服务器配置 SMTP 后重试。',503)
        key=op+':'+digest(email)
        with db() as c:
            c.execute('DELETE FROM attempts WHERE at<=?',(now-600,))
            c.execute('DELETE FROM codes WHERE sent<=?',(now-600,))
            c.execute('DELETE FROM sessions WHERE expires<=?',(now,))
            ipkey=op+':'+h.client_address[0]
            for bucket,cap in [(ipkey,60),(key,6 if sending else 15)]:
                count,first=c.execute('SELECT count(*),min(at) FROM attempts WHERE key=?',(bucket,)).fetchone()
                if count>=cap:
                    wait=max(1,int(first+600-now)+1)
                    return reply(h,dict(error=f'尝试过于频繁，请在 {wait} 秒后重试',retryAfter=wait),429)
            if sending:
                if c.execute('SELECT 1 FROM codes WHERE email=? AND sent>?',(address,now-60)).fetchone():return error('请等待 60 秒再发送',429)
                code=secrets.token_hex(4).upper()
                c.execute('INSERT OR REPLACE INTO codes VALUES(?,?,?,0)',(address,digest(prefix+code),now))
                deliver=not reset or bool(c.execute('SELECT 1 FROM users WHERE email=? AND id NOT IN (SELECT uid FROM test_users)',(email,)).fetchone())
            ip_attempt=c.execute('INSERT INTO attempts VALUES(?,?)',(ipkey,now)).lastrowid
            c.execute('INSERT INTO attempts VALUES(?,?)',(key,now))
        if sending:
            try:
                if reset:
                    if deliver:send_code(email,code,reset=True)
                elif local:local_code(email,code)
                else:send_code(email,code)
            except (OSError,smtplib.SMTPException,ValueError):
                with db() as c:c.execute('DELETE FROM codes WHERE email=? AND digest=?',(address,digest(prefix+code)))
                return error('邮件发送失败，请检查发信服务配置。',503)
            return reply(h,dict(sent=True,outbox=local))
        if reset:
            with db() as c:
                c.execute('BEGIN IMMEDIATE')
                row=c.execute('SELECT digest,tries FROM codes WHERE email=? AND sent>?',(address,now-600)).fetchone()
                target=c.execute('SELECT id FROM users WHERE email=? AND id NOT IN (SELECT uid FROM test_users)',(email,)).fetchone()
                if not row or row[1]>=5 or not hmac.compare_digest(row[0],digest(prefix+str(payload.get('code','')).strip().upper())) or not target:
                    c.execute('UPDATE codes SET tries=tries+1 WHERE email=?',(address,))
                    return error('重置验证码错误或已失效')
                uid=target[0]
                salt=secrets.token_bytes(16)
                secret=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,600000)
                c.execute('UPDATE users SET salt=?,secret=? WHERE id=?',(salt,secret,uid))
                c.execute('DELETE FROM sessions WHERE uid=?',(uid,))
                c.execute('DELETE FROM codes WHERE email IN (?,?)',(address,email))
                c.execute('DELETE FROM attempts WHERE key IN (?,?)',(key,'login:'+digest(email)))
                event(c,uid,'邮箱重置密码')
            return reply(h,dict(reset=True))
        with db() as c:
            if op=='activate':
                c.execute('BEGIN IMMEDIATE')
                row=c.execute('SELECT digest,tries FROM codes WHERE email=? AND sent>?',(email,now-600)).fetchone()
                if not row or row[1]>=5 or not hmac.compare_digest(row[0],digest(('local:' if local_outbox(h) else 'smtp:')+str(payload.get('code','')).strip().upper())):
                    c.execute('UPDATE codes SET tries=tries+1 WHERE email=?',(email,))
                    return error('激活码错误或已失效')
                c.execute('DELETE FROM codes WHERE email=?',(email,))
                existing=c.execute('SELECT id FROM users WHERE email=?',(email,)).fetchone()
                if existing:
                    if not local_outbox(h) and c.execute('SELECT 1 FROM test_users WHERE uid=?',existing).fetchone():
                        c.execute("UPDATE users SET email=? WHERE id=?",('retired-test-'+str(existing[0]),existing[0]))
                        c.execute('DELETE FROM sessions WHERE uid=?',existing)
                    else:return error('该邮箱已激活，请登录')
                salt=secrets.token_bytes(16)
                secret=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,600000)
                uid=c.execute('INSERT INTO users(email,salt,secret) VALUES(?,?,?)',(email,salt,secret)).lastrowid
                if local_outbox(h):c.execute('INSERT INTO test_users VALUES(?)',(uid,))
                event(c,uid,'本机测试激活' if local_outbox(h) else '邮箱激活')
            else:
                row=c.execute('SELECT id,salt,secret FROM users WHERE email=?',(email,)).fetchone()
                secret=hashlib.pbkdf2_hmac('sha256',password.encode(),row[1] if row else bytes(16),600000)
                if not row or not hmac.compare_digest(row[2],secret):return error('邮箱或密码错误，或账户尚未激活',401)
                uid=row[0]
                if not local_outbox(h) and c.execute('SELECT 1 FROM test_users WHERE uid=?',(uid,)).fetchone():return error('测试账号需使用真实邮箱重新激活',401)
            if op=='login':
                c.execute('BEGIN IMMEDIATE')
                if not c.execute('SELECT 1 FROM users WHERE id=? AND secret=?',(uid,secret)).fetchone():return error('密码已更改，请重新登录',401)
                c.execute('DELETE FROM attempts WHERE key=? AND at<=?',(key,now))
                c.execute('DELETE FROM attempts WHERE rowid=? AND key=? AND at=?',(ip_attempt,ipkey,now))
            if not access(c,uid)[0]['login']:return error('账号已停用，请联系管理员',403)
            token=secrets.token_urlsafe(32)
            c.execute('INSERT INTO sessions VALUES(?,?,?)',(digest(token),uid,now+604800));event(c,uid,'登录')
        return reply(h,dict(uid=uid),cookie=token)
    except (TypeError,ValueError,KeyError):return error('参数格式不正确')
