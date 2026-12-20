import datetime as dt, sqlite3, os, math
from pathlib import Path
from contextlib import closing
from .sources import CATALOG,PUBLIC_SERIES,market_series

ROOT=Path(os.getenv('CTA_PRIVATE_DIR',Path(__file__).resolve().parents[1]/'private'))/'macro'
DB=ROOT/'macro.sqlite'
TZ=dt.timezone(dt.timedelta(hours=8))
def now():return dt.datetime.now(TZ).isoformat(timespec='seconds')
def initialize(db):
    db.executescript("""
    pragma journal_mode=WAL;
    create table if not exists observations(
      series text not null,period text not null,value real not null,seen_at text not null,
      released_at text,primary key(series,period,seen_at)) without rowid;
    create table if not exists updates(
      id integer primary key,job text,checked text,ok integer,added integer,message text);
    create index if not exists update_job on updates(job,id);
    create view if not exists latest as select series,period,value,max(seen_at) as seen_at,released_at
      from observations group by series,period;
    """)
def delayed(key,period,stamp):
    age=(dt.date.fromisoformat(stamp[:10])-dt.date.fromisoformat(period)).days
    return age>{'日':10,'周':17,'月':76,'季':160}[CATALOG[key]['freq']]

def save(db,job,batch,stamp,check_age=False):
    keys={k for k,m in CATALOG.items() if m['job']==job}
    if not keys or set(batch)!=keys:raise ValueError('schema')
    changed=[]
    accepted=0
    for k,rows in batch.items():
        old=dict(db.execute('select period,value from latest where series=?',(k,)))
        values={}
        for d,v in rows:
            x=float(v)
            if dt.date.fromisoformat(d).isoformat()!=d or d>stamp[:10] or not math.isfinite(x):raise ValueError('invalid')
            if (k.startswith('PMI_') and not 0<=x<=100) or (k.startswith(('WCE','WRE','stock_','long_','short_','GLD')) and x<0):raise ValueError('invalid')
            if d in values and values[d]!=x:raise ValueError('duplicate')
            values[d]=x
        if check_age and market_series(k) and (
                not values or delayed(k,max(values),stamp) or old and max(values)<max(old)):
            continue
        if not values or old and max(values)<max(old):raise ValueError('rollback')
        if check_age and delayed(k,max(values),stamp):raise ValueError('stale')
        accepted+=1
        changed.extend((k,d,x,stamp) for d,x in values.items() if old.get(d)!=x)
    if not accepted:raise ValueError("stale")
    with db:
        db.executemany('insert into observations(series,period,value,seen_at) values(?,?,?,?)',changed)
        db.execute("insert into updates(job,checked,ok,added,message) values(?,?,1,?,'')",(job,stamp,len(changed)))
    return len(changed)

def snapshot(key='',local=False,staff=False):
    if not DB.exists():return dict(items=[],logs=[])
    with closing(sqlite3.connect(DB.as_uri()+'?mode=ro',uri=True)) as db:
        db.row_factory=sqlite3.Row
        db.execute('begin')
        def visible(m):
            return local or staff or m['key'] in PUBLIC_SERIES
        if key:
            if key not in CATALOG or not visible(CATALOG[key]):return dict(rows=[])
            return dict(rows=[list(r) for r in db.execute('select period,value,seen_at from latest where series=? order by period desc limit 360',(key,))])
        logs=[dict(r) for r in db.execute('select * from updates order by id desc limit 60')]
        jobs={r['job']:r for r in db.execute('select *,max(id) from updates group by job')}
        spans={r[0]:r for r in db.execute('select series,min(period),max(period),count(distinct period) from observations group by series')}
        items=[]
        for k,m in CATALOG.items():
            log=jobs.get(m['job'])
            if not log:continue
            _,start,end,n=spans.get(k,(k,None,None,0))
            status='正常'
            if log['message']=='stale' or (end and delayed(k,end,now())):status='数据滞后'
            elif not log['ok']:status='更新失败'
            elif not n:status='暂无数据'
            elif (dt.datetime.now(TZ)-dt.datetime.fromisoformat(log['checked'])).total_seconds()>36*3600:status='待检查'
            vals=[] if not visible(m) or status=='数据滞后' else [r[0] for r in db.execute('select value from latest where series=? order by period desc limit 20',(k,))]
            items.append(dict(**m,start=start,end=end,count=n,status=status,values=vals[:2],spark=vals,visible=visible(m),checked=log['checked']))
        return dict(items=items,logs=logs)
