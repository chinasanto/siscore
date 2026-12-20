"""Point-in-time macro inputs and indicative reconstructions. No market orders."""
import itertools, bisect, csv, datetime as dt, math, sqlite3, os, json, gzip, tempfile, subprocess, shutil, fcntl
from collections import defaultdict
from pathlib import Path
from .store import ROOT, DB, TZ, delayed
from .sources import CATALOG

PROJECT=Path(__file__).resolve().parent.parent
MARKET=Path(os.environ['CTA_MARKET_DIR']) if 'CTA_MARKET_DIR' in os.environ else None
OUT=ROOT/'scores'
MIN={'日':252,'周':52,'月':36,'季':20}
WINDOW={'日':756,'周':156,'月':60,'季':40}
VERSION='macro-v1'
def ordinal(s):return dt.date.fromisoformat(s).toordinal()
def interp(chain,days):
    i=bisect.bisect_left(chain,(days,))
    if i<len(chain) and chain[i][0]==days:return math.log(chain[i][1])
    if not i or i==len(chain):return None
    t,a=chain[i-1];u,b=chain[i]
    if u-t>120:return None
    return math.log(a)+(math.log(b)-math.log(a))*(days-t)/(u-t)

def carry(chain):
    chain=sorted((t,c) for t,c in chain if 15<=t<=240 and c>0)
    near,far=interp(chain,90),interp(chain,150)
    return None if near is None or far is None else 365*(near-far)/60

def transformed(points,op,n):
    out=[]
    for i,(d,v) in enumerate(points):
        if i<n:continue
        b=points[i-n][1]
        if op=='rate' and b==0:continue
        z=v if op=='level' else v-b if op=='diff' else (v-b)/abs(b)
        if math.isfinite(z):out.append((d,z))
    return out

def standard(points,freq):
    # All ranks and moments use only earlier observations. Missing dates are never filled.
    values=[];ordered=[];total=sq=0.;result=[]
    for day,x in points:
        n=len(ordered)
        if n>=MIN[freq]:
            left=bisect.bisect_left(ordered,x);right=bisect.bisect_right(ordered,x)
            rank=(left+right)*50/n
            sd=math.sqrt(max(0,sq/n-(total/n)**2))
            z=50 if sd<1e-10 else max(0,min(100,50+20*(x-total/n)/sd))
            result.append((day,round(rank,2),round(z,2),n))
        bisect.insort(ordered,x);values.append(x);total+=x;sq+=x*x
        if len(ordered)>WINDOW[freq]:
            old=values[-WINDOW[freq]-1];ordered.pop(bisect.bisect_left(ordered,old));total-=old;sq-=old*old
    return result

def release_day(k,d):
    # A conservative proxy only. Historical revisions and exceptional release delays are unknown.
    freq=CATALOG[k]['freq'] if k in CATALOG else '日'
    return ordinal(d)+({'月':55,'季':60,'周':7}.get(freq,8 if k in ('DEXCHUS','DTWEXBGS') else 2 if k in ('DFII10','DGS10','T10YIE','DFF','GLD') else 1 if k.startswith('LME_') else 0))

def market_inputs():
    path=MARKET/'daily.sqlite' if MARKET else PROJECT/'outputs/期货日线.sqlite'
    cat=MARKET/'catalog.csv' if MARKET else PROJECT/'outputs/期货合约目录.csv'
    db=sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)
    try:
        db.execute('begin')
        days=[r[0] for r in db.execute('select distinct day from dominant order by day desc limit 2450')][::-1]
        dates={d:ordinal(d) for d in days}
        with cat.open(encoding='utf-8-sig') as f:
            meta={r['order_book_id']:(r['underlying_symbol'],r['listed_date'],r['de_listed_date'],ordinal(r['maturity_date'])) for r in csv.DictReader(f) if r['maturity_date']>='2000-01-01'}
        products=[p for p, in db.execute('select p from dominant where day=? order by p',(days[-1],))]
        mains=defaultdict(dict);returns=defaultdict(dict);curves=defaultdict(list)
        for p,d,c in db.execute('select p,day,code from dominant where day>=?',(days[0],)):mains[d][p]=c
        previous={}
        stream=db.execute('select day,contract,close,volume,open_interest from bars where day>=? and close>0 and volume>0 and low>0 and open between low and high and close between low and high order by day',(days[0],))
        indices={d:i for i,d in enumerate(days)}
        for d,bars in itertools.groupby(stream,lambda row:row[0]):
            if d not in indices:continue
            i=indices[d]
            chains=defaultdict(list);prices={}
            for _,c,x,v,oi in bars:
                if c not in meta:continue
                p,start,end,expiry=meta[c]
                if not start<=d<=end:continue
                prices[c]=x
                if c in previous and mains[d].get(p)==c:returns[p][i]=math.log(x/previous[c])
                if oi and oi>0:chains[p].append((expiry-dates[d],x))
            previous=prices
            for p,chain in chains.items():
                if p in mains[d]:
                    value=carry(chain)
                    if value is not None:curves[p].append((d,value))
        # Breadth is calculated on the historical universe, excluding the target.
        broad=defaultdict(list);rolling={}
        for p,rs in returns.items():
            rolling[p]={}
            for i in range(60,len(days)):
                vals=[rs[j] for j in range(i-59,i+1) if j in rs]
                if len(vals)==60:rolling[p][i]=sum(vals)>0
        for i,d in enumerate(days):
            active={p:r[i] for p,r in rolling.items() if i in r}
            n=len(active);pos=sum(active.values())
            for p in products:
                count=n-int(p in active)
                if count>=10:broad[p].append((d,(pos-active.get(p,0))/count))
        return days[-1260:],products,mains,curves,broad
    finally:db.close()

def observations(cutoff,known=None):
    instant=dt.datetime.fromisoformat(cutoff.replace('Z','+00:00'))
    if instant.tzinfo is None:raise ValueError('missing cutoff timezone')
    cutoff=instant.astimezone(TZ).isoformat()
    db=sqlite3.connect(DB.as_uri()+'?mode=ro',uri=True)
    raw=defaultdict(list)
    try:
        db.execute('begin')
        for k,d,v,release,_ in db.execute("""select series,period,value,released_at,max(seen_at) from observations
                where seen_at<=? and (released_at is null or released_at<=?)
                group by series,period order by series,period""",(cutoff,cutoff)):
            if d>cutoff[:10]:continue
            raw[k].append((d,v))
            if known is not None and release:
                at=dt.datetime.fromisoformat(release).astimezone(TZ)
                known[k,d]=at.date().toordinal()+int(at.time()>dt.time(19,30))
    finally:db.close()
    for k in list(raw):
        if k.startswith('long_'):
            p=k[5:];short=dict(raw.get('short_'+p,[]))
            if known:
                for d,_ in raw[k]:
                    limit=max(known.get((k,d),0),known.get(('short_'+p,d),0))
                    if limit:known['NET_'+p,d]=limit
            raw['NET_'+p]=[(d,(v-short[d])/(v+short[d])) for d,v in raw[k] if d in short and v+short[d]>0]
    return raw

def availability(key,points,known):
    # Delay dependent ranks and differences too, including their warm-up observations.
    floor=0
    for d,_ in points:
        floor=max(floor,release_day(key,d),known.get((key,d),0))
        yield d,floor

def factor_series(key,points,op,n,days,live,known=None):
    freq=CATALOG[key]['freq'] if key in CATALOG else '日'
    normalized=standard(transformed(points,op,n),freq)
    limits=dict(availability(key,points,known or {}))
    releases=[limits[d] for d,*_ in normalized]
    maxage={'日':10,'周':17,'月':76,'季':160}[freq]
    out=[]
    for d in days:
        t=ordinal(d)
        i=len(normalized)-1 if live and d==days[-1] else bisect.bisect_right(releases,t)-1
        if i<0 or t-ordinal(normalized[i][0])>maxage:out.append(None)
        else:out.append(normalized[i][1:3])
    return out

def packet(path,data):
    with gzip.open(path,'wt',compresslevel=4) as f:json.dump(data,f,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def build():
    os.umask(0o077)
    OUT.mkdir(exist_ok=True,parents=True)
    with (OUT/'build.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        return _build_locked()

def _build_locked():
    start=dt.datetime.now(TZ)
    days,products,mains,curves,broad=market_inputs()
    day=days[-1]
    live=day==str(start.date()) and (19,30)<=(start.hour,start.minute)<(21,0)
    stamp=start.isoformat(timespec='seconds')
    known={}
    raw=observations(stamp,known)
    for p in products:
        raw['CARRY_'+p]=curves[p];raw['BREADTH_'+p]=broad[p]
    cache={}
    stage=Path(tempfile.mkdtemp(dir=OUT))
    node=shutil.which('node') or str(Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node')
    script=PROJECT/'web/macro-engine.js'
    definitions=json.loads(subprocess.check_output([node,str(script),'templates',*products]))
    archive=OUT/'archive';archive.mkdir(exist_ok=True)
    # Only the published generation can recover an interrupted archive move.
    pending=OUT/'current'/'freeze'
    if pending.is_file():
        with gzip.open(pending,'rt') as stream:
            captured=json.load(stream)['day']
        pending.replace(archive/(captured+'.gz'))
    snapshots={}
    for f in sorted(archive.glob('*.gz'))[-1260:]:
        with gzip.open(f,'rt') as stream:
            record=json.load(stream)
            if record['version']==VERSION and record['day']<=day:snapshots[record['day']]=record
    # Only the first generation can commit a day's immutable snapshot.
    # A product added later must never appear as a historical capture.
    capturing=live and day not in snapshots
    current={'version':VERSION,'day':day,'captured':stamp,'records':{}}
    try:
        for p in products:
            template=definitions[p];fields={};meta={}
            for rule in template['rules']:
                k=rule['key'];pts=raw.get(k,[])
                if not pts:continue
                for lag in sorted(set([rule['lag'],rule['alt']])):
                    spec=(k,rule['op'],lag)
                    if spec not in cache:cache[spec]=factor_series(k,pts,rule['op'],lag,days,live,known)
                    fields[rule['id']+':'+str(lag)]=cache[spec]
                last=len(pts)-1 if live else bisect.bisect_right([v for _,v in availability(k,pts,known)],ordinal(day))-1
                if last>=0:meta[k]=[pts[last][0],last+1]
            data=[]
            for i,d in enumerate(days):
                if p not in mains[d]:continue
                old=snapshots.get(d,{}).get('records',{}).get(p)
                if old:
                    row=old['row']
                    if d==day:meta=old['meta']
                else:row=[d,int(capturing and d==day),{k:v[i] for k,v in fields.items() if v[i] is not None}]
                data.append(row)
            current['records'][p]={'row':data[-1],'meta':meta}
            packet(stage/(p+'.gz'),dict(rows=data,meta=meta))
        if capturing:
            packet(stage/'freeze',current)
        subprocess.run([node,str(script),'publish',str(stage),stamp,day],check=True)
        (stage/'ready').write_text(day)
        tmp=OUT/'next';tmp.unlink(missing_ok=True);tmp.symlink_to(stage.name);tmp.replace(OUT/'current')
        if (stage/'freeze').exists():
            (stage/'freeze').replace(archive/(day+'.gz'))
        old=sorted((p for p in OUT.glob('tmp*') if (p/'ready').is_file()),key=lambda x:x.stat().st_mtime)
        for obsolete in old[:-3]:
            if obsolete!=stage:shutil.rmtree(obsolete)
        print('macro scores',day,len(products),'captured' if capturing else 'reused' if day in snapshots else 'research',flush=True)
    except Exception:
        if (OUT/'current').resolve()!=stage:shutil.rmtree(stage,ignore_errors=True)
        raise
if __name__=='__main__':build()
