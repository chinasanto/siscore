import csv,json,gzip,datetime as dt,subprocess,os,shutil,sqlite3,collections,math,bisect,re
from pathlib import Path
from increment import publish_delta
def dump(v):return json.dumps(v,ensure_ascii=False,allow_nan=False,separators=(',',':'))
def packed(root,name,v):
 with gzip.open(root/(name+'.json.gz'),'wt',encoding='utf8',compresslevel=5) as f:f.write(dump(v))
def now():return dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
def compact(x,n):
 idx=x['indices'][-n:];rows=x['rows'][-n:];bounds={}
 for i,b in zip(idx,rows):
  q=bounds.setdefault(b[1],[0,i+4]);q[1]=i+4
 return dict(rows=rows,indices=[i-bounds[b[1]][0] for i,b in zip(idx,rows)],bars={c:x['bars'][c][s:e] for c,(s,e) in bounds.items()},research=x['research'][-n:],scores=x['scores'][-n:],chain=x['chain'])
def publish(base,db):
 stamp=now().strftime('%Y%m%d%H%M%S')
 stage=base/('v'+stamp);stage.mkdir()
 meta={x['order_book_id']:x for x in csv.DictReader((base/'catalog.csv').open())}
 ticks=dict(db.execute('select code,tick from ticks'))
 day=db.execute('select max(day) from bars').fetchone()[0]
 main=dict(db.execute('select p,code from dominant where day=?',(day,)))
 if not main:raise ValueError('no dominant')
 current=db.execute('select contract,close,volume,open_interest from bars where day=? and close>0 order by volume desc,contract',(day,)).fetchall()
 chain=collections.defaultdict(list);universe=[]
 for code,c,v,oi in current:
  m=meta[code];p=m['underlying_symbol'];dominant=main.get(p)==code
  chain[p].append([code,m['maturity_date'],c,v,oi])
  bars=db.execute('select open,high,low,close,volume,open_interest from bars where contract=? and day<=? and close>0 order by day desc',(code,day)).fetchall()
  universe.append(dict(code=code,day=day,product=p,dominant=dominant,name=m['symbol'],close=c,volume=v,multiplier=float(m['contract_multiplier']),tick=ticks.get(code),bars=bars))
 if len([q for q in universe if q['dominant']])!=len(main):raise ValueError('missing active contracts')
 md=sqlite3.connect(base/'minutes.sqlite')
 md.execute('create table if not exists candles(p text,period int,day text,ts text,code text,o real,h real,l real,c real,v real,primary key(p,period,day,ts)) without rowid')
 quality=dict(db.execute("""select 'invalid',count(*) from bars where close is null or low<=0 or close<=0 or high<low or high<max(open,close) or low>min(open,close) or volume<0 or open_interest<0"""))
 quality['idle']=db.execute('select count(*) from bars where volume=0 and (high<max(open,close) or low>min(open,close))').fetchone()[0]
 quality['duplicate']=db.execute('select count(*) from (select contract,day from bars group by contract,day having count(*)>1)').fetchone()[0]
 quality['missingDays']=db.execute('select count(*) from calendar where day not in (select distinct day from bars) and day>= (select min(day) from bars)').fetchone()[0]
 quality['missingMain']=db.execute('select count(*) from dominant d left join bars b on d.day=b.day and d.code=b.contract where b.close is null or b.close<=0').fetchone()[0]
 if db.execute('pragma quick_check').fetchone()[0]!='ok' or quality['missingMain'] or quality['duplicate']:raise ValueError('integrity check failed')
 total,codes,first=db.execute('select count(*),count(distinct contract),min(day) from bars').fetchone()
 info=dict(day=day,version=stamp,first=first,total=total,contracts=codes,active=len(current),main=len(main),quality=quality,items=[],minutes=md.execute('select period,min(day),max(day),count(*),count(distinct p) from candles group by period').fetchall(),built=now().isoformat(timespec='seconds'))
 starter={};home={};risk={};rolls=[];cal=[r[0] for r in db.execute('select day from calendar order by day')]
 with subprocess.Popen(['node',str(Path(__file__).with_name('score.cjs'))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as node:
  for p,latest in sorted(main.items()):
   if not re.fullmatch('[A-Za-z]+',p):raise ValueError('product')
   days=db.execute('select day,code from dominant where p=? and day<=? order by day',(p,day)).fetchall()
   x=dict(rows=[],indices=[],bars={},forward=[],chain=sorted(chain[p],key=lambda a:-(a[-1] or 0)))
   pos={};atr_cache={}
   for d,code in days:
    if code not in pos:
     raw=db.execute('select day,open,high,low,close,volume,open_interest from bars where contract=? and close>0 and day<=? order by day',(code,day)).fetchall()
     pos[code]={b[0]:j for j,b in enumerate(raw)};x['bars'][code]=[list(b[1:]) for b in raw]
    i=pos[code][d];bars=x['bars'][code];x['indices'].append(i)
    def ret(h):
     if i+h>=len(bars) or not bars[i+1][0] or bars[i+1][4]<=0 or bars[i+h][4]<=0:return None
     return round(100*(bars[i+h][3]/bars[i+1][0]-1),6)
    x['forward'].append([ret(h) for h in [1,5,10]])
    if code not in atr_cache:
     seq=[None];value=0
     for j in range(1,len(bars)):
      _,hi,lo=bars[j][:3];prev=bars[j-1][3]
      tr=max(hi-lo,abs(hi-prev),abs(lo-prev))
      if j<=14:
       value+=tr
       if j==14:value/=14
      else:value=(13*value+tr)/14
      seq.append(value if j>=14 else None)
     atr_cache[code]=seq
    atr=atr_cache[code][i]
    tick=ticks.get(code) or ticks[latest]
    x['rows'].append([d,code,*bars[i],bars[i-1][3] if i else None,atr,float(meta[code]['contract_multiplier']),tick,code in ticks])
    if len(x['rows'])>1 and x['rows'][-2][1]!=code:
     old=x['rows'][-2][1]
     quote=db.execute('select open from bars where contract=? and day=? and volume>0 and low>0 and open between low and high',(old,d)).fetchone()
     x['rows'][-1].append([old,quote[0] if quote else None])
   node.stdin.write(dump(x)+'\n');node.stdin.flush();x.update(json.loads(node.stdout.readline()));del x['forward']
   if days[-1][1]!=latest or len(x['scores'])!=len(days):raise ValueError(p)
   if len(days)>1 and days[-2][1]!=latest:rolls.append([p,days[-2][1],latest])
   missing=len(cal)-bisect.bisect_left(cal,days[0][0])-len(days)
   info['items'].append([p,latest,days[0][0],len(days),*x['scores'][-1],missing])
   if p=='AU':starter[p]=x['rules']
   packed(stage,'rules-'+p,x.pop('rules'))
   packed(stage,'history-'+p,x)
   publish_delta(stage,'history-'+p,x,packed)
   home[p]=compact(x,21);risk[p]=dict(rows=x['rows'][-120:],chain=x['chain'])
   candles=md.execute('select period,day,substr(ts,12,5),o,h,l,c,v from candles where p=? and day<=? order by ts,period',(p,day)).fetchall()
   packed(stage,'minutes-'+p,candles)
   publish_delta(stage,'minutes-'+p,[list(c) for c in candles],packed)
  node.stdin.close()
 info['rolls']=rolls
 packed(stage,'risk',risk);packed(stage,'expanded',universe)
 packed(stage,'home',dict(day=day,version=stamp,starter=starter,previous=(base/'current').resolve().name[1:] if (base/'current').exists() else '',data=home,universe=[q for q in universe if q['dominant']]))
 (stage/'status.json').write_text(dump(info))
 (stage/'main.json').write_text(dump(dict(day=day,contracts=main)))
 shutil.copyfile(base/'catalog.csv',stage/'catalog.csv')
 (base/('link'+stamp)).symlink_to(stage.name);os.replace(base/('link'+stamp),base/'current')
 for old in sorted((d for d in base.iterdir() if re.fullmatch(r'v[0-9]{14}',d.name) and d.is_dir() and not d.is_symlink() and (d/'status.json').exists()),reverse=True)[3:]:
  if old!=stage:shutil.rmtree(old)
 print('published',stamp,first,day,total,quality,flush=True)
