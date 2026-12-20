"""Local RQData backfill. Only completed session snapshots are published."""
import csv,sqlite3,json,gzip,sys,getpass,collections,math,datetime as dt,os
from pathlib import Path
root=Path(__file__).resolve().parent.parent
w=root/'work/bars31'
base=root/'private/offline-1217/market'
db=sqlite3.connect('file:'+str(base/'daily.sqlite')+'?mode=ro',uri=True)
start='2020-01-01'
days=[a for a, in db.execute("select day from calendar where day>='2019-12-01' order by day")]
dom={(p,d):k for p,d,k in db.execute("select p,day,code from dominant where day>='2019-12-01'")}
daily={(k,d):v for k,d,*v in db.execute("select * from bars where day>='2019-12-01'")}
with gzip.open(w/'input.gz') as f:
 f.readline(); extra,m,b=map(json.loads,f)
days=sorted(set(days+[a for a, in extra]))
dom.update({(p,d):k for p,d,k in m})
daily.update({(k,d):v for k,d,*v in b})
prev=dict(zip(days[1:],days))
hours={r['order_book_id']:r['trading_hours'] for r in csv.DictReader(open(base/'catalog.csv'))}
targets=collections.defaultdict(dict)
for (p,d),k in dom.items():
 if d>=start and (p,prev[d]) in dom:
  code=dom[p,prev[d]]
  targets[d[:7]][code,d]=p
if 'fetch' in sys.argv:
 import rqdatac as rq
 rq.init('license',os.getenv('RQ_LICENSE') or getpass.getpass('本机授权：'))
 fields=['open','high','low','close','volume','open_interest','trading_date']
 def fetch(item):
  month,t=item
  file=w/'cache'/(month+'.gz')
  if file.exists():return
  dates=sorted({d for k,d in t});codes=sorted({k for k,d in t})
  n=0
  with gzip.open(file.with_suffix('.tmp'),'wt',compresslevel=1) as out:
   for i in range(0,len(codes),40):
    frame=rq.get_price(codes[i:i+40],dates[0],dates[-1],frequency='15m',fields=fields,adjust_type='none',expect_df=True)
    if frame is None:continue
    for (k,ts),v in zip(frame.index,frame[fields].itertuples(index=False,name=None)):
     d=str(v[-1])[:10]
     if (k,d) in t:
      out.write(json.dumps([k,d,str(ts)[:19],*v[:-1]])+'\n');n+=1
  if not n:raise RuntimeError(month)
  file.with_suffix('.tmp').replace(file);print(month,n,flush=True)
 import concurrent.futures,time
 def retry(item):
  for attempt in range(4):
   try:return fetch(item)
   except Exception as exc:
    print(item[0],type(exc).__name__,flush=True)
    if attempt==3:raise
    time.sleep(2**attempt)
 with concurrent.futures.ThreadPoolExecutor(3) as pool:
  list(pool.map(retry,sorted(targets.items())))
 print('complete')
def mins(s):
 h,m=map(int,s.split(':'));return h*60+m
def slots(spec):
 out=[]
 for span in spec.split(','):
  a,b=map(mins,span.split('-'))
  out.extend(i%1440 for i in range(a+14,b+1+1440*(b<a),15))
 return out
def agg(rows):
 return [rows[0][1],max(r[2] for r in rows),min(r[3] for r in rows),rows[-1][4],sum(r[5] for r in rows),rows[-1][6]]
def build():
 out=sqlite3.connect(w/'sessions.tmp')
 out.executescript('''drop table if exists snapshots;
 create table snapshots(product text,day text,contract text,phase text,asof text,o real,h real,l real,c real,volume real,oi real,base_day text,base_close real,base_oi real,primary key(product,day,phase)) without rowid;''')
 skip=collections.Counter();bad=open(w/'excluded.csv','w');count=0
 for month,t in sorted(targets.items()):
  groups=collections.defaultdict(list)
  with gzip.open(w/'cache'/(month+'.gz')) as f:
   for line in f:
    k,d,*r=json.loads(line);groups[k,d].append(r)
  for (k,d),p in t.items():
   rows=sorted(groups[k,d]);basebar=daily.get((k,prev[d]));ref=daily.get((k,d))
   def reject(reason):
    skip[reason]+=1;print(p,k,d,reason,file=bad,sep=',')
   if not rows or not basebar or not ref or not hours.get(k):reject('missing');continue
   if any(not all(map(math.isfinite,r[1:])) or not 0<r[3]<=min(r[1],r[4])<=max(r[1],r[4])<=r[2] or min(r[5:])<0 for r in rows):reject('invalid');continue
   session=hours[k]
   if p in ('T','TF','TS'):
    session=('09:16' if d<'2020-07-20' else '09:31')+'-11:30,13:01-15:15'
   spec=slots(session);night=[r for r in rows if r[0][11:16]>='21:00' or r[0][11:16]<='02:30'];am=rows[len(night):]
   if not am or any(r[0][:10]!=d for r in am) or [mins(r[0][11:16]) for r in rows]!=(spec if night else [i for i in spec if 480<i<1000]):reject('slots');continue
   if night and (night[0][0][:10]!=prev[d] or any(r[0][:10]>d for r in night) or any(dt.datetime.fromisoformat(y[0])-dt.datetime.fromisoformat(x[0])!=dt.timedelta(minutes=15) for x,y in zip(night,night[1:]))):reject('date');continue
   if not all(a is not None and abs(a-b)<1e-6 for a,b in zip(ref,agg(rows))):reject('daily');continue
   if not basebar[3] or basebar[5] is None:reject('base');continue
   def save(phase,ts,vals):
    out.execute('insert into snapshots values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(p,d,k,phase,ts,*vals,prev[d],basebar[3],basebar[5]))
   if night:save('night_close',night[-1][0],agg(night))
   stamp=dt.datetime.fromisoformat(am[0][0])-dt.timedelta(minutes=15)
   save('day_open',str(stamp),[am[0][1],None,None,am[0][1],None,None])
   save('day_15m',am[0][0],agg(night+am[:1]))
   save('day_close',am[-1][0],agg(rows));count+=1
 bad.close();out.commit()
 print(count,skip,out.execute('select phase,count(*),count(distinct product),min(day),max(day) from snapshots group by phase').fetchall())
 print(out.execute("select * from snapshots where product='AU' and day='2026-12-17'").fetchall())
 assert out.execute('pragma integrity_check').fetchone()==('ok',)
 out.close();(w/'sessions.tmp').replace(w/'sessions.sqlite')
if 'build' in sys.argv:build()
