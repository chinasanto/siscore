"""Run in a throwaway SI directory. No provider or mail requests."""
import tempfile,sys,os,json,threading,http.client,urllib.parse,hashlib,datetime as dt
from pathlib import Path
tmp=tempfile.TemporaryDirectory()
os.environ.update(CTA_PRIVATE_DIR=tmp.name,CTA_PUBLIC_ORIGIN='https://si.qtoken.top',CTA_SMTP_HOST='example.invalid',CTA_SMTP_SENDER='tester@example.invalid')
os.environ.pop('CTA_MARKET_DIR',None)
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from cryptography.fernet import Fernet
import server,billing as b,accounts
(accounts.DATA/'si-billing.key').write_bytes(Fernet.generate_key())
with accounts.db() as c:
 c.execute('create table superusers(uid integer primary key,email text)')
 for uid in range(1,8):
  email=str(uid)+'@example.invalid'
  c.execute('insert into users(id,email) values(?,?)',(uid,email))
  c.execute('insert into sessions values(?,?,?)',(accounts.digest('session'+str(uid)),uid,b.now()+600))
  if uid==1:c.execute('insert into superusers values(1,?)',(email,))
httpd=server.ThreadingHTTPServer(('127.0.0.1',0),server.Handler)
threading.Thread(target=httpd.serve_forever,daemon=True).start()
def req(path,uid=1,d=None,status=200,origin=b.ORIGIN):
 c=http.client.HTTPConnection(*httpd.server_address,timeout=5)
 headers={'Content-Type':'application/json','X-CTA-User':str(uid),'Origin':origin,'Cookie':'cta_session=session'+str(uid)}
 payload=json.dumps(d) if d is not None else None
 if path=='notify':
  path+='?'+urllib.parse.urlencode(d);d=None;payload=None
 c.request('GET' if d is None else 'POST','/api/billing/'+path,payload,headers)
 res=c.getresponse();raw=res.read();c.close()
 assert res.status==status,(path,res.status,raw[:120])
 return raw if status!=200 or raw==b'success' else json.loads(raw)
assert not req('public',0)['enforced']
req('admin',0,status=401);req('admin',2,status=403)
cfg=req('admin')
assert not cfg['enabled']
req('save',2,{},403);req('save',1,{},403,'https://other.invalid')
order={'plan':'plus','channel':'wx','fen':1}
req('create',2,order,400)
for plan,fen in [('standard',0),('plus',2999),('pro',18800),('institution',88800)]:
 assert req('quote?plan='+plan,0)['fen']==fen
 if fen:
  draft=req('draft',2,dict(plan=plan,fen=1))['oid']
  assert req('draft',2,dict(plan=plan))['oid']==draft
  assert req('quote?plan='+plan,2)['draft']==draft
  req('cancel',3,dict(oid=draft),400)
  req('cancel',2,dict(oid=draft))
req('draft',0,dict(plan='plus'),401)
req('draft',2,dict(plan='standard'),400)
order['oid']=req('draft',2,dict(plan='plus'))['oid']
req('create',2,order,400)
key=platform='test-only-merchant-key'
sk='wrong-test-key'
assert b.sign({'b':'二','a':'1','empty':'','sign_type':'MD5'},key)==hashlib.md5(('a=1&b=二'+key).encode()).hexdigest()
config=dict(rev=0,enabled=True,approved=True,plans=['plus','pro','institution'],channels=dict(wx=True,ali=True),pid='12345',key=key)
req('save',1,dict(config,key='invalid'),400)
req('save',1,config)
assert key not in json.dumps(req('admin'))
req('save',1,config,400)
req('use',2,{'kind':'test'},400)
order.update(revision=1,after=0)
req('create',2,order,400)
order['fen']=2999
req('create',3,order,400)
o=req('create',2,order)
assert req('resume',2,dict(oid=o['oid']))['fields']['money']=='29.99'
assert b.verified(o['fields'],key) and o['fields']['type']=='wxpay'
req('return?out_trade_no='+o['oid'],0,status=303)
req('resume',3,dict(oid=o['oid']),400)
req('cancel',2,dict(oid=o['oid']),400)
req('create',2,order,400)
assert not req('me',3)['orders']
def event(state='TRADE_SUCCESS',amount='29.99',code=200,secret=platform):
 d=dict(pid='12345',out_trade_no=o['oid'],trade_no='provider01',trade_status=state,money=amount,type='wxpay',extra='测试',sign_type='MD5')
 d['sign']=b.sign(d,secret)
 result=req('notify',0,d,code)
 if code==200:assert result==b'success'
event(secret=sk,code=400);event(amount='0.01',code=400);event('WAIT',code=400)
assert req('me',2)['plan']=='standard'
event();end=req('me',2)['end'];event();assert req('me',2)['end']==end
for _ in range(3):req('use',2,{'kind':'scan'})
req('use',2,{'kind':'scan'},400)
req('grant',1,dict(uid=2,plan='institution'))
for i in range(3,7):req('seat',2,dict(email=str(i)+'@example.invalid'))
req('seat',2,dict(email='7@example.invalid'),400)
assert req('me',3)['owner']==2
req('revoke',1,dict(oid=next(x['oid'] for x in req('me',2)['orders'] if x['kind']=='admin')))
assert req('me',3)['level']==0
assert dt.datetime.fromtimestamp(b.month(int(dt.datetime(2028,1,31,tzinfo=b.TZ).timestamp())),b.TZ).day==29
for i,(plan,fen) in enumerate([('plus',2999),('pro',18800),('institution',88800)]):
 uid=7
 draft=req('draft',uid,dict(plan=plan))['oid']
 q=req('quote?plan='+plan,uid)
 assert q['deferred']==(i>0)
 expected=fen/100
 created=req('create',uid,dict(plan=plan,oid=draft,channel='ali',revision=q['rev'],fen=fen,after=q['starts'] if i else 0))
 assert created['fields']['type']=='alipay' and created['fields']['money']==f'{expected:.2f}'
 receipt=dict(pid='12345',out_trade_no=draft,trade_no='test'+str(i),trade_status='TRADE_SUCCESS',money=f'{expected:.2f}',type='alipay',timestamp=str(b.now()))
 receipt['sign']=b.sign(receipt,platform)
 req('notify',0,receipt)
 row=next(r for r in req('me',uid)['orders'] if r['oid']==draft)
 assert row['status']==('scheduled' if i else 'paid')
 assert not i or row['start']==prior
 prior=row['end']
orig=b.now
b.now=lambda:prior+1
assert req('me',7)['plan']=='standard'
b.now=orig
httpd.shutdown()
print('PASS: permission, origin, checkout toggle, config, secret masking, order isolation, amounts, signatures, replay, quota, MD5, seats, revocation, calendar month')
