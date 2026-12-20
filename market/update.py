"""Incremental exchange-day data. Only the publisher can switch the visible generation."""
import os,sqlite3,datetime as dt,json,sys,shutil,fcntl,traceback,math
from pathlib import Path
import rqdatac as rq
from rqdatac.services.basic import get_tick_size
base=Path(os.getenv('CTA_MARKET_DIR','/var/lib/siscore/market'))
today=lambda:dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
def log(msg):
 print(today().isoformat(timespec='seconds'),msg,flush=True)
def sync(db,repair=False):
 through=db.execute('select max(day) from bars').fetchone()[0]
 end=(today().date()-dt.timedelta(days=today().hour<16)).isoformat()
 calendar=[str(d)[:10] for d in rq.get_trading_dates('2000-01-01',end)]
 end=calendar[-1]
 if end<through:raise ValueError('calendar behind source')
 catalog=rq.all_instruments(type='Future')
 catalog=catalog[catalog.order_book_id.str.fullmatch(r'[A-Za-z]+\d{1,2}(?:0[1-9]|1[012])')].copy()
 catalog.to_csv(base/'catalog.csv',index=False)
 fields=['open','high','low','close','volume','open_interest']
 start=calendar[-10] if repair else (dt.date.fromisoformat(through)+dt.timedelta(days=1)).isoformat()
 if start<=end:
  ids=catalog[catalog.de_listed_date.astype(str)>=start].order_book_id.tolist()
  with db:
   for j in range(0,len(ids),50):
    frame=rq.get_price(ids[j:j+50],start_date=start,end_date=end,frequency='1d',fields=fields,adjust_type='none',expect_df=True)
    if frame is None:continue
    db.executemany('insert or replace into bars values(?,?,?,?,?,?,?,?)',[(str(c),str(d)[:10],*v) for (c,d),v in zip(frame.index,frame[fields].itertuples(index=False,name=None))])
   for day in calendar:
    if through<day<=end and db.execute('select count(*) from bars where day=? and close>0',(day,)).fetchone()[0]<.85*db.execute('select count(*) from bars where day=? and close>0',(through,)).fetchone()[0]:raise ValueError('incomplete day '+day)
 log('daily '+through+' -> '+end)
 codes=[r[0] for r in db.execute('select contract from bars where day=? and close>0',(end,))]
 active=sorted(set(catalog[catalog.order_book_id.isin(codes)].underlying_symbol))
 db.executescript('create table if not exists dominant(p text,day text,code text,primary key(p,day));create table if not exists calendar(day text primary key);create table if not exists ticks(code text primary key,tick real);')
 with db:db.executemany('insert or ignore into calendar values(?)',[(d,) for d in calendar])
 for i,p in enumerate(active):
  last=db.execute('select max(day) from dominant where p=?',(p,)).fetchone()[0]
  if last==end and not repair:continue
  begin='2000-01-01' if not last else min(last,start)
  series=rq.futures.get_dominant(p,begin,end)
  if series is None:continue
  with db:db.executemany('insert or replace into dominant values(?,?,?)',[(p,str(d)[:10],str(c)) for d,c in series.items() if str(c) not in ('nan','None')])
  if i%15==0:log('dominant '+str(i+1)+'/'+str(len(active)))
 latest=dict(db.execute('select p,code from dominant where day=?',(end,)))
 if len(latest)<len(active)*.9 or set(latest.values())-set(codes):raise ValueError('incomplete dominant')
 missing=[x[0] for x in db.execute('select distinct contract from bars except select code from ticks')]
 for j in range(0,len(missing),300):
  try:
   ticks=get_tick_size(missing[j:j+300])
   with db:db.executemany('insert or replace into ticks values(?,?)',[(k,float(v)) for k,v in ticks.items() if v>0 and math.isfinite(v)])
  except Exception:log('tick fallback '+str(j))
 log('main '+str(len(latest)))
 return calendar,latest
def minutes(db,calendar,latest,repair):
 md=sqlite3.connect(base/'minutes.sqlite',timeout=30)
 md.execute('create table if not exists candles(p text,period int,day text,ts text,code text,o real,h real,l real,c real,v real,primary key(p,period,day,ts)) without rowid')
 fields=['open','high','low','close','volume','trading_date']
 for freq in [60,15,5]:
  last=md.execute('select max(day) from candles where period=?',(freq,)).fetchone()[0]
  start=calendar[-30] if not last else min(calendar[-10] if repair else calendar[-2],last)
  mapping={(code,day):p for p,day,code in db.execute('select p,day,code from dominant where day>=?',(start,))}
  codes=sorted(set(c for c,d in mapping))
  with md:
   for j in range(0,len(codes),12):
    frame=rq.get_price(codes[j:j+12],start_date=start,end_date=calendar[-1],frequency=str(freq)+'m',fields=fields,expect_df=True,adjust_type='none')
    if frame is None:continue
    rows=[]
    for (code,ts),v in zip(frame.index,frame[fields].itertuples(index=False,name=None)):
     day=str(v[5])[:10];p=mapping.get((code,day))
     if p and all(math.isfinite(x) for x in v[:5]) and v[2]>0 and v[1]>=max(v[0],v[3]) and v[2]<=min(v[0],v[3]) and v[4]>=0:rows.append((p,freq,day,str(ts)[:19],code,*v[:5]))
    md.executemany('insert or replace into candles values(?,?,?,?,?,?,?,?,?,?)',rows)
  log('minutes '+str(freq)+' '+str(md.execute('select count(*),count(distinct p),max(day) from candles where period=?',(freq,)).fetchone()))
 md.close()
if __name__=='__main__':
 lock=open(base/'job.lock','w');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 dbpath=base/'daily.sqlite'
 if not dbpath.exists():shutil.copyfile(base/'seed/期货日线.sqlite',dbpath)
 db=sqlite3.connect(dbpath,timeout=45)
 db.execute('create index if not exists byday on bars(day,contract)')
 args=sys.argv[1:]
 if 'publish' not in args:
  rq.init('license',(base/'rq.key').read_text().strip())
  calendar,latest=sync(db,'repair' in args)
  try:minutes(db,calendar,latest,'repair' in args)
  except Exception as e:log('minute update failed '+type(e).__name__)
 if 'fetch' not in args:
  from build import publish
  publish(base,db)
 log('complete')
