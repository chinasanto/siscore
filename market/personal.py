"""One ephemeral trader process per signed-in browser session. No market credentials."""
import json, os, re, secrets, subprocess, sys, threading, time, tempfile, select
from pathlib import Path
import accounts
from market import execution
root=Path(__file__).resolve().parents[1]
sessions={}
lock=threading.RLock()
def profiles():
    return {f'SimNow-{port}':dict(mode='sim',broker='9999',front=f'tcp://182.254.243.31:{port}',app='simnow_client_test',auth='0000000000000000') for port in (30001,30002,30003)}
def shared_config(path):
    data=json.loads(path.read_text())
    if 'sealed' in data:
        from cryptography.fernet import Fernet
        data=json.loads(Fernet((path.parent/'.simnow-feed.key').read_bytes()).decrypt(data['sealed'].encode()))
    return data

def save_shared(path,cfg):
    import integrations
    from cryptography.fernet import Fernet
    key=path.parent/'.simnow-feed.key'
    if not key.exists():
        with os.fdopen(os.open(key,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as f:
            f.write(Fernet.generate_key())
    token=Fernet(key.read_bytes()).encrypt(json.dumps(cfg).encode()).decode()
    integrations.save(path,dict(sealed=token))

def reserved(profile,user):
    base=os.getenv('CTA_MARKET_DIR')
    paths=[root/'数据连接.json',accounts.DATA/'public-ctp.json']
    if base:paths.append(Path(base)/'ctp.json')
    for path in paths:
        if path.exists():
            x=shared_config(path)
            if x.get('broker')==profile['broker'] and str(x.get('user','')).strip().casefold()==user.casefold():return True
    return False
class Trader:
    def __init__(self,cfg):
        self.directory=tempfile.TemporaryDirectory()
        self.io=threading.Lock()
        self.used=time.monotonic()
        self.cfg=cfg
        self.challenge=None
        py=root/'work/rqenv/bin/python'
        if (root/'venv/bin/python').exists():py=root/'venv/bin/python'
        self.proc=subprocess.Popen([str(py) if py.exists() else sys.executable,'-Bu',str(root/'market/trader.py')],
            cwd=self.directory.name,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            env={**{k:v for k,v in os.environ.items() if k in ('PATH','LANG','LOCPATH','LD_LIBRARY_PATH')},**(dict(LOCPATH=str(root/'locale'),LANG='en_US.UTF-8') if (root/'locale').exists() else {})})
    def close(self):
        if self.proc.poll() is None:
            self.proc.terminate()
            try:self.proc.wait(3)
            except subprocess.TimeoutExpired:self.proc.kill();self.proc.wait()
        self.proc.stdin.close();self.proc.stdout.close()
        self.directory.cleanup()
    def call(self,d):
        self.proc.stdin.write((json.dumps(d)+'\n').encode());self.proc.stdin.flush()
        if not select.select([self.proc.stdout],[],[],18)[0]:raise TimeoutError()
        return json.loads(self.proc.stdout.readline())
def stop(token):
    with lock:obj=sessions.pop(token,None)
    if obj:
        if hasattr(obj,'finished'):obj.finished.set()
        with obj.io:obj.close()
def sweep():
    while True:
        time.sleep(15)
        with lock:items=list(sessions.items())
        if not items:continue
        with accounts.db() as db:
            for token,obj in items:
                if (time.monotonic()-obj.used>900 and not getattr(obj,'armed',False)) or not db.execute('select 1 from sessions where token=? and expires>?',(token,time.time())).fetchone():
                    stop(token)
# Keep secrets separate from the account database and preference exports.
guards=[threading.Lock() for _ in range(64)]
retry={}
def vault(uid):
    import base64,hmac
    from cryptography.fernet import Fernet
    key=accounts.DATA/'simnow.key'
    with lock:
        if not key.exists():
            with os.fdopen(os.open(key,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),'wb') as f:
                f.write(secrets.token_bytes(32))
        seed=key.read_bytes()
    if len(seed)!=32:raise ValueError()
    with accounts.db() as db:
        secret=db.execute('select secret from users where id=?',(uid,)).fetchone()[0]
    return Fernet(base64.urlsafe_b64encode(hmac.digest(seed,str(uid).encode()+b':'+secret,'sha256')))
def handle(h):
    u=accounts.session(h)
    def reply(obj,status=200):return accounts.reply(h,obj,status)
    if not u:return reply({'error':'请先登录'},401)
    if h.headers.get('X-CTA-User')!=str(u[0]):return reply({'error':'账号已变更'},409)
    token=u[2]
    try:
        n=int(h.headers.get('Content-Length',0))
        if not 0<n<=4096:raise ValueError()
        d=json.loads(h.rfile.read(n));op=d['op']
        if op not in ('forget','disconnect') and not accounts.allowed(u[0],'ctp'):
            return reply({'error':'个人模拟交易权限已关闭'},403)
        if op in ('public','sim','disable','feedStatus','reconnect'):
            if not is_admin(u):return reply({'error':'仅超级用户可操作'},403)
            if op=='sim':return reply({'error':'请在个人账户中选择线路'},400)
            return reply(setup(u,d))
        restoring=op=='resume'
        choices=profiles()
        uid=u[0]
        path=accounts.DATA/('simnow-%d.enc'%uid)
        with guards[uid%len(guards)]:
            if accounts.session(h)!=u:return reply({'error':'登录已失效'},401)
            with lock:obj=sessions.get(token)
            if op=='forget':
                path.unlink(missing_ok=True)
                retry.pop(uid,None)
                with lock:keys=[k for k,v in sessions.items() if v.uid==uid]
                for k in keys:stop(k)
                return reply({'message':'已取消自动登录并清除凭据，已报委托不会自动撤销'})
            if op in ('status','resume') and obj:
                if obj.proc.poll() is not None or (time.monotonic()-obj.used>900 and not getattr(obj,'armed',False)) or reserved(obj.cfg,obj.user) or obj.cfg!=choices.get(obj.name):
                    stop(token);obj=None
                elif op=='resume':
                    with obj.io:failed=bool(obj.call({'op':'ping'}).get('error'))
                    if failed:stop(token);obj=None
            if op=='resume':
                if obj or not path.exists():return reply({})
                if retry.get(uid,0)>time.monotonic():return reply({'error':'自动登录已暂停，请稍后重试或重新登记'})
                try:
                    d=json.loads(vault(uid).decrypt(path.read_bytes()))
                except Exception:
                    return reply({'error':'凭据已失效，请重新登记'})
                retry[uid]=time.monotonic()+120
                op='connect'
            with lock:obj=sessions.get(token)
            if op=='status':
                return reply(dict(remembered=path.exists(),admin=is_admin(u),options=[dict(name=k,mode=v['mode']) for k,v in choices.items()],connected=bool(obj and obj.proc.poll() is None),account=obj.label if obj else ''))
            if op=='disconnect':stop(token);return reply({'message':'连接已断开，未成交委托不会自动撤销'})
            if op=='connect':
                name=d['name'];cfg=choices[name];user=d['user'].strip()
                if not re.fullmatch('[1-9][0-9]{0,11}',user) or not isinstance(d['password'],str) or not 0<len(d['password'].encode())<=40:raise ValueError()
                if reserved(cfg,user):return reply({'error':'该账户不可用于个人交易'},403)
                if cfg['mode']!='sim':
                    return reply({'error':'实盘需要已授权的本人账户及 HTTPS 环境'},403)
                with lock:
                    if reserved(cfg,user):return reply({'error':'该账户不可用于个人交易'},403)
                    if token in sessions:return reply({'error':'请先断开原连接'},409)
                    if any(x.user==user and x.cfg['broker']==cfg['broker'] for x in sessions.values()):return reply({'error':'该模拟账户已有连接，请先在原会话断开'},409)
                    if len(sessions)>=12:return reply({'error':'连接已满'},503)
                    obj=Trader(cfg);obj.label=name+' · '+('实盘' if cfg['mode']=='live' else '模拟')+' · 尾号 '+user[-4:]
                    obj.uid=uid;obj.name=name;obj.user=user;sessions[token]=obj
                with obj.io:result=obj.call(dict(op='connect',user=user,password=d['password'],config={k:cfg.get(k,'') for k in ['broker','front','app','auth','mode']}))
                if result.get('error'):
                    stop(token)
                    if restoring and result['error']=='柜台错误 3':
                        path.unlink(missing_ok=True)
                        result['error']+='，请核对模拟账号和密码后重新登记'
                elif accounts.session(h)!=u:
                    stop(token);return reply({'error':'登录已失效'},401)
                elif d.get('remember') is True:
                    try:
                        blob=vault(uid).encrypt(json.dumps(dict(name=name,user=user,password=d['password'],remember=True)).encode())
                        with tempfile.NamedTemporaryFile(dir=accounts.DATA,delete=False) as f:
                            f.write(blob)
                        os.replace(f.name,path)
                        retry.pop(uid,None)
                    except Exception:
                        path.unlink(missing_ok=True)
                        result['message']+=' · 加密保存失败，仅本次登录'
                else:path.unlink(missing_ok=True)
                if 'error' not in result:
                    obj.token=token;obj.finished=threading.Event()
                    with execution.mutex(obj):
                        obj.armed=any(v.get('protect') and not v.get('fired') for v in execution.book(obj)['tickets'].values())
                    threading.Thread(target=execution.monitor,args=(obj,),daemon=True).start()
                return reply(result)
        if not obj:return reply({'error':'请连接个人账户'},401)
        if choices.get(obj.name)!=obj.cfg or reserved(obj.cfg,obj.user) or (time.monotonic()-obj.used>900 and not getattr(obj,'armed',False)):
            stop(token);return reply({'error':'连接已过期或配置已变化'},403)
        with obj.io:
            obj.used=time.monotonic()
            if op in ('funds','positions','trades','orders'):return reply(obj.call({'op':op}))
            if op in ('snapshot','disarm'):return reply(execution.report(obj,d))
            if op=='preview':
                obj.challenge=None
                if d['kind']=='cancel':
                    req=dict(op='cancel',key=d['key'])
                elif d['kind']=='renew':req=dict(op='renew',ticket=d['ticket'])
                elif d['kind']=='order':
                    req=dict(op='order',code=d['code'],direction=d['direction'],offset=d['offset'],price=d['price'],lots=d['lots'],plan=d.get('plan',''),versionId=d.get('versionId',''),
                             stop=d.get('stop'),target=d.get('target'),protect=d.get('protect') is True and d['offset']=='0')
                else:raise ValueError()
                result=execution.execute(obj,req,True)
                if 'error' in result:return reply(result)
                nonce=secrets.token_urlsafe(24);obj.challenge=(nonce,time.monotonic()+30,req)
                return reply(dict(nonce=nonce,mode=obj.cfg['mode'],message=obj.label+' · '+result['message']))
            if op!='confirm':raise ValueError()
            challenge=obj.challenge;obj.challenge=None
            if not challenge or challenge[0]!=d.get('nonce') or challenge[1]<time.monotonic() or d.get('mode')!=obj.cfg['mode']:
                return reply({'error':'确认已失效，请重新预览'},409)
            with accounts.db() as db:
                if not db.execute('select 1 from sessions where token=? and expires>?',(token,time.time())).fetchone():return reply({'error':'请重新登录'},401)
                accounts.event(db,u[0],'个人 CTP · '+obj.cfg['mode']+' · '+{'order':'委托请求','cancel':'撤单请求','renew':'隔夜保护续期'}[challenge[2]['op']])
            result=execution.execute(obj,challenge[2],False)
            if result.get('ticket') and challenge[2].get('protect'):obj.armed=True
            return reply(result)
    except execution.Denied as e:return reply({'error':str(e)},400)
    except (OSError,EOFError,json.JSONDecodeError):
        stop(token);return reply({'error':'柜台连接中断，请重新连接并查询委托状态，勿重复提交'},503)
    except (TypeError,ValueError,KeyError,AttributeError):
        return reply({'error':'请核对账户与操作参数'},400)

def is_admin(u):
    if not u:return False
    with accounts.db() as db:
        return bool(db.execute("select 1 from sqlite_master where type='table' and name='superusers'").fetchone() and db.execute("select 1 from superusers where uid=? and email=lower(?) and uid not in (select uid from test_users)",u[:2]).fetchone())

def setup(u,d):
    import integrations,ipaddress
    if not is_admin(u):return {'error':'仅超级用户可配置共享行情'}
    def front(value):
        m=re.fullmatch(r'tcp://([0-9.]+):([0-9]{1,5})',value)
        if not m or not ipaddress.IPv4Address(m[1]).is_global or not 0<int(m[2])<65536:raise ValueError()
        return value
    if d['op']=='feedStatus':
        base=os.getenv('CTA_MARKET_DIR')
        if not base or os.getenv('CTA_OFFLINE_COPY'):return dict(available=False)
        path=Path(base)/'ctp.json'
        if not path.exists():return dict(available=True,configured=False)
        cfg=shared_config(path)
        live=path.parent/'live.json'
        state='等待行情服务连接'
        if live.exists() and live.stat().st_mtime>=max(path.stat().st_mtime,time.time()-12):
            state=json.loads(live.read_text()).get('state',state)
        return dict(available=True,configured=True,suffix=cfg['user'][-4:],port=cfg['front'].split(':')[-1],state=state)
    if os.getenv('CTA_OFFLINE_COPY'):return {'error':'本地副本不提供共享推送'}
    base=os.getenv('CTA_MARKET_DIR')
    if d['op']=='disable':
        if base:
            path=Path(base);(path/'ctp.json').unlink(missing_ok=True);(path/'live.json').unlink(missing_ok=True)
        else:
            integrations.action({'action':'stop'})
            (accounts.DATA/'public-ctp.json').unlink(missing_ok=True)
        return {'message':'共享行情已关闭'}
    if not base:return {'error':'当前环境未启用行情服务'}
    if d['op']=='reconnect':
        with lock:
            path=Path(base)/'ctp.json'
            if not path.exists():return {'error':'请先配置行情账户'}
            save_shared(path,shared_config(path))
        return {'message':'已请求使用保存的凭据重新连接'}
    if d.get('public') is not True or not re.fullmatch('[1-9][0-9]{0,11}',d['user']) or not 0<len(d['password'].encode())<=40:raise ValueError()
    cfg=dict(front=front(d['front']),broker='9999',user=d['user'],password=d['password'],public=True)
    if cfg['front'].split(':')[1]!='//182.254.243.31' or cfg['front'].split(':')[-1] not in ('30011','30012','30013','40011'):raise ValueError()
    with lock:
        if any(v.user==cfg['user'] for v in sessions.values()):return {'error':'此账户已连接个人交易，请先断开'}
        save_shared(Path(base)/'ctp.json',cfg)
    return {'message':'已提交行情连接，等待柜台回报'}
