import gzip,json,os,re,secrets,sqlite3,time
from pathlib import Path
from urllib.parse import parse_qs
base=Path(os.environ['CTA_MARKET_DIR']) if os.getenv('CTA_MARKET_DIR') else None

def repair(h):
    key=base/'admin.key'
    if not key.exists() or not secrets.compare_digest(h.headers.get('X-Repair-Key','').encode(),key.read_bytes().strip()) or not key.stat().st_size:
        return h.send_error(403)
    try:(base/'repair.request').touch(exist_ok=False)
    except FileExistsError:return h.send_error(409)
    h.send_response(202);h.send_header('Content-Length','0');h.end_headers()

def public(h,path):
    # Only immutable public market products may be cached by an edge.
    m=re.fullmatch(r'/market-v/([0-9]{14})/(home|risk|expanded|rules-[A-Za-z]{1,8}|(?:delta-)?(?:history|minutes)-[A-Za-z]{1,8})[.]json',path)
    if not m:return h.send_error(404)
    root=base/('v'+m[1])
    if not (root/'status.json').exists() or root.name>(base/'current').resolve().name:return h.send_error(404)
    try:payload=(root/(m[2]+'.json.gz')).read_bytes()
    except FileNotFoundError:return h.send_error(404)
    h.send_response(200)
    if 'gzip' in h.headers.get('Accept-Encoding',''):h.send_header('Content-Encoding','gzip')
    else:payload=gzip.decompress(payload)
    h.send_header('Vary','Accept-Encoding')
    h.send_header('Cache-Control','public,max-age=31536000,immutable')
    h.send_header('Content-Type','application/json;charset=utf-8')
    h.send_header('Content-Length',str(len(payload)));h.end_headers();h.wfile.write(payload)

def read(h,url):
    root=(base/'current').resolve()
    query=parse_qs(url.query)
    if query.get('v') and 'v'+query['v'][0]!=root.name:return h.send_error(409)
    k=url.path.split('/')[-1]
    zipped=False
    if url.path=='/api/universe':
        expanded=query.get('expanded')==['1']
        with gzip.open(root/('expanded.json.gz' if expanded else 'home.json.gz')) as f:data=json.load(f)
        if not expanded:data=data['universe']
    elif url.path=='/api/market/instruments':
        import csv
        with gzip.open(root/'expanded.json.gz') as f:
            contracts=json.load(f)
        with (root/'catalog.csv').open(encoding='utf-8-sig') as f:
            directory={r['order_book_id']:(r['trading_code'],r['exchange']) for r in csv.DictReader(f)}
        data=[]
        for q in contracts:
            trade,exchange=directory.get(q['code'],('',''))
            if re.fullmatch(r'[a-zA-Z]{1,4}[0-9]{3,4}',trade):
                data.append([q['code'],trade,q['product'],q['name'],exchange,q['dominant']])
        data.sort(key=lambda r:(not r[5],r[0]))
    elif url.path=='/api/bars':
        code=query.get('contract',[''])[0]
        with sqlite3.connect('file:'+str(base/'daily.sqlite')+'?mode=ro',uri=True) as db:
            db.row_factory=sqlite3.Row
            data=[dict(r) for r in db.execute('select * from bars where contract=? and day<=? order by day',(code,json.loads((root/'main.json').read_text())['day']))]
        if not data:return h.send_error(404)
    elif k in ('status','live'):
        enabled=(base/'ctp.json').exists()
        live=base/'live.json'
        feed=dict(state='等待连接' if enabled else '未配置',quotes={})
        if enabled and live.exists() and time.time()-live.stat().st_mtime<12:
            feed=json.loads(live.read_text())
            feed['quotes']={c:q for c,q in feed['quotes'].items() if time.time()-q[2]<90}
            if not feed['quotes'] and feed['state']=='已接收行情':feed['state']='等待新行情'
        data=dict(licensed=(base/'rq.key').exists(),ctp=enabled,feed=feed['state'],quotes=feed['quotes'],state='日线与分钟线')
        if k=='status':
            log=base/'jobs.log'
            data.update(json.loads((root/'status.json').read_text()),jobs=log.read_text().splitlines()[-10:] if log.exists() else [])
    else:
        if k in ('history','minutes'):
            p=query.get('p',[''])[0]
            if not re.fullmatch('[A-Za-z]{1,8}',p):return h.send_error(400)
            k+='-'+p
        elif k not in ('home','expanded','risk'):return h.send_error(404)
        path=root/(k+'.json.gz')
        if not path.is_file():return h.send_error(404)
        payload=path.read_bytes();zipped=True
    if k=='status':
        import accounts
        from market.personal import is_admin
        if not is_admin(accounts.session(h)):
            data={key:data[key] for key in ('version','day','items','main','active') if key in data}
    if not zipped:payload=json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
    h.send_response(200)
    if zipped:
        if 'gzip' in h.headers.get('Accept-Encoding',''):h.send_header('Content-Encoding','gzip')
        else:payload=gzip.decompress(payload)
    h.send_header('Cache-Control','private,no-store');h.send_header('Vary','Accept-Encoding')
    h.send_header('Content-Type','application/json;charset=utf-8');h.send_header('Content-Length',str(len(payload)));h.end_headers();h.wfile.write(payload)
