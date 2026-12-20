"""Export validated RQ session data. Layout: base day, code, execution day,
night close, night OI, day open/high/low/volume, prior close, prior OI."""
import collections,datetime as dt,gzip,json,os,sqlite3,sys,csv,math
from pathlib import Path
root=Path(__file__).resolve().parents[1]
folder=root/'web'/'day32'
def write(name,data):
 folder.mkdir(exist_ok=True)
 path=folder/(name+'.json')
 tmp=path.with_suffix('.part')
 tmp.write_text(json.dumps(data,separators=(',',':'),allow_nan=False))
 tmp.chmod(0o644);tmp.replace(path)
def history():
 w=root/'work/bars31'
 con=sqlite3.connect('file:'+str(w/'sessions.sqlite')+'?mode=ro',uri=True)
 packed=collections.defaultdict(list)
 for file in sorted((w/'cache').glob('*.gz')):
  groups=collections.defaultdict(list)
  for line in gzip.open(file):
   k,d,t,*v=json.loads(line)
   if '08:00'<t[11:16]<'16:00':groups[k,d].append((t,*v))
  for p,d,k,b,c,oi,o in con.execute("select product,day,contract,base_day,base_close,base_oi,o from snapshots where phase='day_open' and day like ? order by day",(file.stem+'%',)):
   r=sorted(groups[k,d]);assert r[0][1]==o
   n=con.execute("select c,oi from snapshots where product=? and day=? and phase='night_close'",(p,d)).fetchone() or (None,None)
   packed[p].append([b,k,d,*n,o,max(x[2] for x in r),min(x[3] for x in r),sum(x[5] for x in r),c,oi])
 assert sum(map(len,packed.values()))==120648
 for p,a in packed.items():write(p,a)
 write('recent',{p:[x for x in a if x[0]>='2026-09-01'] for p,a in packed.items()})
 write('updates',{})
if __name__=='__main__' and 'history' in sys.argv:history()

def update():
 import rqdatac as rq
 base=Path(os.environ['CTA_MARKET_DIR'])
 db=sqlite3.connect('file:'+str(base/'daily.sqlite')+'?mode=ro',uri=True)
 now=dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
 today=now.date().isoformat()
 rq.init('license',(base/'rq.key').read_text().strip())
 # A pre-open run must never consult a later daily close for the correction.
 cal=[str(d)[:10] for d in rq.get_trading_dates('2026-12-16',today)]
 hours={r['order_book_id']:r['trading_hours'] for r in csv.DictReader((base/'catalog.csv').open())}
 updates=folder/'updates.json'
 existing=json.loads(updates.read_text()) if updates.exists() else {}
 archive=base/'night-final.json'
 ticks=json.loads(archive.read_text()) if archive.exists() else {}
 result=collections.defaultdict(dict)
 for p,rows in existing.items():
  for x in rows:result[p][x[0]]=x
 def minutes(s):
  h,m=map(int,s.split(':'));return h*60+m
 def slots(text):
  out=[]
  for span in text.split(','):
   a,b=map(minutes,span.split('-'))
   out.extend(i%1440 for i in range(a+14,b+1+1440*(b<a),15))
  return out
 fields=['open','high','low','close','volume','open_interest','trading_date']
 for b,d in list(zip(cal,cal[1:]))[-4:]:
  if d<='2026-12-17':continue
  completed=d<today or now.hour>=16
  rows=db.execute('select p,code,close,open_interest from dominant join bars on contract=code and dominant.day=bars.day where dominant.day=?',(b,)).fetchall()
  codes=[k for p,k,c,oi in rows if k in hours]
  groups=collections.defaultdict(list)
  for i in range(0,len(codes) if completed else 0,24):
   z=rq.get_price(codes[i:i+24],d,d,frequency='15m',fields=fields,expect_df=True,adjust_type='none')
   if z is None:continue
   for (k,t),v in zip(z.index,z[fields].itertuples(index=False,name=None)):
    if str(v[-1])[:10]==d:groups[k].append((str(t)[:19],*v[:-1]))
  n=0
  for p,k,c,oi in rows:
   if k not in hours or not c or oi is None:continue
   spec=slots(hours[k]);night=[a for a in spec if a>=1260 or a<=150]
   am=[a for a in spec if 480<a<960]
   r=sorted(groups[k])
   if any(not all(map(math.isfinite,x[1:])) or not 0<x[3]<=min(x[1],x[4])<=max(x[1],x[4])<=x[2] or min(x[5:])<0 for x in r):continue
   ns=[x for x in r if x[0][11:16]>='21:00' or x[0][11:16]<='02:30']
   if ns and ([minutes(x[0][11:16]) for x in ns]!=night or ns[0][0][:10]!=b):continue
   if not completed and night:
    tick=ticks.get(k)
    if not tick or tick[0]!=d.replace('-','') or minutes(tick[1][:5]) not in (night[-1]-1,night[-1]):continue
    if not (0<tick[2]<1e12 and 0<tick[3]<1e12):continue
    ns=[tick]
   values=[None]*4
   if completed:
    a=r[len(ns):]
    if not a or [minutes(x[0][11:16]) for x in a]!=am or any(x[0][:10]!=d for x in a):continue
    ref=db.execute('select open,high,low,close,volume,open_interest from bars where day=? and contract=?',(d,k)).fetchone()
    full=[r[0][1],max(x[2] for x in r),min(x[3] for x in r),r[-1][4],sum(x[5] for x in r),r[-1][6]]
    if not ref or any(y is None or abs(x-y)>1e-6 for x,y in zip(full,ref)):continue
    values=[a[0][1],max(x[2] for x in a),min(x[3] for x in a),sum(x[5] for x in a)]
   elif b in result[p] and result[p][b][5]:continue
   result[p][b]=[b,k,d,*(ns[-1][4:6] if ns else [None,None]),*values,c,oi];n+=1
  print(d,'closed' if completed else 'preopen',n,'of',len(rows),flush=True)
 if result:write('updates',{p:list(a.values()) for p,a in result.items()})
if __name__=='__main__' and 'update' in sys.argv:update()
