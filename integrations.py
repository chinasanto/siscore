"""Local-only data connections. No order submission."""
import datetime as dt,json,os,re,subprocess,tempfile,threading,time
from pathlib import Path
ROOT=Path(__file__).resolve().parent
CFG=ROOT/'数据连接.json'
PYTHON=ROOT/'work/rqenv/bin/python'
lock=threading.Lock()
job=None
md=None
last='尚未更新'
attempt=''
temporary={}
def cfg():
 if os.environ.get('CTA_JOB_CONFIG'):return json.loads(os.environ['CTA_JOB_CONFIG'])
 return json.loads(CFG.read_text()) if CFG.exists() else {}
def save(path,data):
 with tempfile.NamedTemporaryFile(dir=path.parent,mode='w',delete=False) as f:
  json.dump(data,f,ensure_ascii=False,allow_nan=False)
 os.replace(f.name,path)
def profile(owner):
 if owner is None:return cfg()
 if isinstance(owner,str):
  item=temporary.get(owner)
  return item[1] if item and item[0]>time.time() else cfg()
 from accounts import DATA
 path=DATA/f'feed-{owner}.json'
 return json.loads(path.read_text()) if path.exists() else cfg()
def status(owner=None):
 x=profile(owner);live={}
 if md and md.poll() is None:
  try:live=json.loads((ROOT/'work/live.json').read_text())
  except (ValueError,OSError):pass
 return dict(licensed=bool(x.get('license') or os.getenv('RQ_LICENSE')),auto=x.get('auto',False),at=x.get('at','18:30'),state=last,running=job is not None and job.poll() is None,ctp=bool(md and md.poll() is None),feed=live.get('state','连接中') if md and md.poll() is None else '未连接',quotes=live.get('quotes',{}) if time.time()-live.get('time',0)<90 else {})
def action(d,owner=None):
 global md,job,last
 with lock:
  x=profile(owner)
  if d['action']=='config':
   if d.get('license'):x['license']=d['license'].strip()
   if d.get('front'):
    if not re.fullmatch(r'tcp://[a-zA-Z0-9.-]+:[0-9]{1,5}',d['front']):raise ValueError()
    if not all(d.get(k) for k in ('broker','user','password')):raise ValueError()
    x.update({k:d[k] for k in ('broker','user','password','front')})
   if not re.fullmatch('(?:[01][0-9]|2[0-3]):[0-5][0-9]',d['at']):raise ValueError()
   x.update(auto=d.get('auto') is True,at=d['at'])
   if x['auto'] and not (x.get('license') or os.getenv('RQ_LICENSE')):raise ValueError()
   if isinstance(owner,str):
    temporary[owner]=(time.time()+3600,x)
   elif owner:
    from accounts import DATA
    save(DATA/f'feed-{owner}.json',x)
   else:save(CFG,x)
  elif d['action']=='daily':
   if not (x.get('license') or os.getenv('RQ_LICENSE')):raise ValueError()
   if job and job.poll() is None:return
   job=subprocess.Popen([str(PYTHON),'work/daily.py'],cwd=ROOT,env={**os.environ,'CTA_JOB_CONFIG':json.dumps(x)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   last='更新中'
   def done(proc):
    global last
    result=proc.wait()
    if job is proc:last={0:'数据已更新，请刷新',2:'没有更新的完整日线'}.get(result,'更新失败，原数据已保留。请检查授权和网络。')
   threading.Thread(target=done,args=(job,),daemon=True).start()
  elif d['action']=='start':
   from accounts import DATA
   x=json.loads((DATA/'public-ctp.json').read_text())
   if not x.get('front'):raise ValueError()
   if md and md.poll() is None:return
   save(ROOT/'work/live.json',{})
   md=subprocess.Popen([str(PYTHON),'work/market_feed.py',str(os.getpid())],cwd=ROOT,env={**os.environ,'CTA_JOB_CONFIG':json.dumps(x)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  elif d['action']=='stop':
   if md and md.poll() is None:md.terminate()
  else:raise ValueError()
def loop():
 global attempt
 while True:
  try:
   from accounts import DATA
   with lock:
    for k,(expiry,_) in list(temporary.items()):
     if expiry<time.time():temporary.pop(k,None)
   now=dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
   for owner in [None]+[int(p.stem.split('-')[1]) for p in DATA.glob('feed-*.json')]+list(temporary):
    x=profile(owner)
    if x.get('auto') and now.weekday()<5 and now.strftime('%H:%M')>=x['at'] and attempt!=str(now.date()):
     attempt=str(now.date());action({'action':'daily'},owner)
  except Exception:pass
  time.sleep(30)
