import base64, hashlib, hmac, json, os, re, tempfile, threading, time, urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

FILE=Path(__file__).resolve().parent/'飞书配置.json'
lock=threading.RLock()
zone=timezone(timedelta(hours=8))
from accounts import DATA
from http.cookies import SimpleCookie
import secrets
context=threading.local()
temporary={}
def bind(uid,cookies):
    guest=SimpleCookie(cookies).get('cta_guest')
    context.user=uid
    context.guest=guest.value if guest else ''
def read():
    if hasattr(context,'user'):
        if context.user:
            file=DATA/f'feishu-{context.user}.json'
            if file.exists():return json.loads(file.read_text())
        elif context.guest in temporary:
            return temporary[context.guest][1].copy()
        return dict(enabled=False,at='16:00',scope='watch',events=['Buy','Sell'],hook='',secret='',logs=[],rows=[],day='')

    if FILE.exists():return json.loads(FILE.read_text())
    return dict(enabled=False,at='16:00',scope='watch',events=['Buy','Sell'],hook=os.getenv('CTA_FEISHU_WEBHOOK',''),secret=os.getenv('CTA_FEISHU_SECRET',''),logs=[],rows=[],day='')
def write(s):
    target=FILE
    if hasattr(context,'user'):
        if not context.user:
            if context.guest:temporary[context.guest]=(time.time()+3600,s)
            return
        target=DATA/f'feishu-{context.user}.json'
    with tempfile.NamedTemporaryFile(mode='w',dir=target.parent,delete=False) as f:
        json.dump(s,f,ensure_ascii=False)
    os.replace(f.name,target)
def public():
    with lock:
        s=read()
        return dict(configured=bool(s['hook']),signed=bool(s['secret']),**{k:s[k] for k in ['enabled','at','events','scope','logs','day']})
def configure(data):
    with lock:
        s=read()
        for k in ['at','scope','events','enabled']:s[k]=data[k]
        if data.get('hook'):s['hook']=data['hook'].strip()
        if data.get('clearSecret'):s['secret']=''
        elif data.get('secret'):s['secret']=data['secret'].strip()
        if s['hook'] and not re.fullmatch(r'https://open.feishu.cn/open-apis/bot/v2/hook/[a-zA-Z0-9-]+',s['hook']):raise ValueError()
        if type(s['enabled'])!=bool or (s['enabled'] and not s['hook']):raise ValueError()
        if not re.fullmatch('(?:[01][0-9]|2[0-3]):[0-5][0-9]',s['at']) or s['scope'] not in ('watch','all'):raise ValueError()
        if not s['events'] or not set(s['events'])<={'Buy','Sell','Neutral','roll','risk'}:raise ValueError()
        write(s)
def sync(data):
    with lock:
        s=read()
        if not s['hook']:return
        day=datetime.strptime(data['day'],'%Y-%m-%d').date().isoformat()
        if day<s['day']:return
        rows=data['rows']
        if len(rows)>500:raise ValueError()
        for r in rows:
            if not re.fullmatch('[A-Za-z0-9]{2,20}',r['code']) or not re.fullmatch('[A-Za-z0-9]{2,20}',r['old']):raise ValueError()
            if any(r[k] not in ('Buy','Sell','Neutral') for k in ('prev','current')) or not 0<=r['score']<=100:raise ValueError()
        risk=data.get('risk','')
        if risk not in ('','stale','pause','blocked','low'):raise ValueError()
        if day!=s['day'] or rows!=s['rows'] or risk!=s.get('risk',''):
            s.update(day=day,rows=rows,risk=risk)
            write(s)
def push(s,msg):
    payload={'msg_type':'text','content':{'text':msg}}
    if s['secret']:
        stamp=str(int(time.time()))
        key=(stamp+'\n'+s['secret']).encode()
        payload.update(timestamp=stamp,sign=base64.b64encode(hmac.new(key,b'',hashlib.sha256).digest()).decode())
    req=urllib.request.Request(s['hook'],data=json.dumps(payload,ensure_ascii=False).encode(),headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=8) as res:ack=json.load(res)
    return ack.get('code',ack.get('StatusCode'))==0
def send(msg=None,now=None):
    with lock:
        s=read()
        now=now or datetime.now(zone)
        day=now.date().isoformat()
        kind='手动' if msg else '自动'
        if not s['hook']:return 503
        if msg is None:
            if not s['enabled'] or now.strftime('%H:%M')<s['at'] or s.get('attempt')==day:return
            if s['day']!=day:return
            lines=[]
            warnings={'stale':'交易日已变更，请重新确认预算','pause':'连续亏损，已进入冷静期','blocked':'风险预算已耗尽','low':'风险预算余额不足 20%'}
            if 'risk' in s['events'] and s.get('risk') in warnings:
                lines.append('账户风险提醒 · '+warnings[s['risk']])
            for r in s['rows']:
                if s['scope']=='watch' and not r['watch']:continue
                flip=r['prev']!=r['current'] and r['current'] in s['events']
                roll=r['old']!=r['code'] and 'roll' in s['events']
                if flip or roll:
                    lines.append((r['old']+' → ' if roll else '')+r['code']+' '+r['prev']+' → '+r['current']+' '+str(r['score']))
            if not lines:return
            msg='CTA 主力信号变化 '+day+'\n'+'\n'.join(lines)
            s['attempt']=day
        s['logs']= [[now.strftime('%Y-%m-%d %H:%M:%S'),kind,'发送中']]+s['logs'][:19]
        write(s)
        try:ok=push(s,msg)
        except (OSError,ValueError,AttributeError):ok=False
        s['logs'][0][2]='成功' if ok else '失败，请检查机器人或网络'
        write(s)
        return 204 if ok else 502
def loop():
    while True:
        try:
            if hasattr(context,'user'):del context.user
            send()
            for file in DATA.glob('feishu-*.json'):
                context.user=int(file.stem.split('-')[1])
                send()
            with lock:
                for key,(expiry,_) in list(temporary.items()):
                    if expiry<time.time():temporary.pop(key,None);continue
                    context.user=0;context.guest=key;send()
        except Exception:print('飞书调度检查失败',flush=True)
        time.sleep(30)
