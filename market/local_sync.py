"""Local preview: pin one public release per page, never send account data."""
import hashlib
import gzip,json,os,re,subprocess,tempfile,threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]/'outputs'/'market-cache'
ORIGIN='https://cta.qtoken.top'
lock=threading.Lock()
asset_pattern=re.compile(r'/market-v/([0-9]{14})/(home|expanded|risk|rules-[a-zA-Z]{1,8}|(?:delta-)?(?:history|minutes)-[a-zA-Z]{1,8})[.]json')

def request(path,timeout=6):
    # No local credentials, cookies, redirects, or shell interpolation.
    result=subprocess.run(['curl','-q','-fsS','--compressed','--connect-timeout','3','--max-time',str(timeout),ORIGIN+path],
                          capture_output=True,check=True,timeout=timeout+2)
    return json.loads(result.stdout)

def write(path,raw):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(raw)
    os.replace(f.name,path)

def asset(root,key):
    path=root/(key+'.json.gz')
    if path.is_file():
        with gzip.open(path,'rt') as stream:return json.load(stream)
    version=root.name[1:]
    value=request('/market-v/'+version+'/'+key+'.json',18)
    if key=='home' and value['version']!=version:raise ValueError('wrong release')
    if key.startswith('history-'):
        info=json.loads((root/'status.json').read_text())
        product=key.split('-')[-1]
        code=next(row[1] for row in info['items'] if row[0]==product)
        if value['research'][-1][:2]!=[info['day'],code] or len(value['research'])!=len(value['rows']):raise ValueError('history')
    write(path,gzip.compress(json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode(),compresslevel=3))
    return value

def pin_macro(status, summary):
    products=summary['products']
    day=status['day']
    if (not summary['stamp'] or summary['day']!=day or
        set(products)!={row[0] for row in status['items']} or
        any(not rows or rows[-1][:2]!=[day,1] for rows in products.values())):
        raise ValueError('incomplete macro release')
    payload=json.dumps(summary,sort_keys=True,allow_nan=False,separators=(',',':')).encode()
    key=hashlib.sha256(payload).hexdigest()
    folder=ROOT/'macro'/key
    folder.mkdir(parents=True,exist_ok=True)
    if not (folder/'summary.gz').exists():write(folder/'summary.gz',gzip.compress(payload,3))
    return key

def macro_folder(key,symbol):
    if not re.fullmatch('[0-9a-f]{64}',key) or not re.fullmatch('summary|[A-Z]{1,4}',symbol):
        raise ValueError('bad macro request')
    folder=ROOT/'macro'/key
    if symbol!='summary' and not (folder/(symbol+'.gz')).exists():
        with gzip.open(folder/'summary.gz','rt') as f:summary=json.load(f)
        tail=summary['products'][symbol]
        packet=request('/api/macro/scores?product='+symbol,20)
        if packet['stamp']!=summary['stamp'] or packet['rows'][-len(tail):]!=tail:
            raise ValueError('wrong macro release')
        write(folder/(symbol+'.gz'),gzip.compress(json.dumps(packet,allow_nan=False,separators=(',',':')).encode(),3))
    return folder

def synchronize():
    with lock:
        link=ROOT/'current'
        old=json.loads((link/'status.json').read_text()) if (link/'status.json').exists() else {}
        try:
            with ThreadPoolExecutor(2) as pool:
                future=pool.submit(request,'/api/macro/scores',15)
                try:status=request('/api/market/status',4)
                except (subprocess.SubprocessError,ValueError):
                    status=request('/api/market/status',5)
                summary=future.result()
            version=status['version']
            if not re.fullmatch('[0-9]{14}',version) or not re.fullmatch(r'\d{4}-\d\d-\d\d',status['day']):raise ValueError('version')
            if status['day']<old.get('day','') or version<old.get('version',''):raise ValueError('rollback')
            root=ROOT/('v'+version)
            if version!=old.get('version') or not (root/'home.json.gz').is_file():
                root.mkdir(parents=True,exist_ok=True)
                with ThreadPoolExecutor(2) as pool:
                    home,expanded=pool.map(lambda name:asset(root,name),['home','expanded'])
                codes={row[0]:row[1] for row in status['items']}
                if not codes or len(codes)!=status['main'] or home['day']!=status['day'] or home['version']!=version:raise ValueError('status mismatch')
                if len(expanded)!=status['active'] or {q['product']:q['code'] for q in home['universe']}!=codes:raise ValueError('universe mismatch')
                for p,code in codes.items():
                    if home['data'][p]['research'][-1][:2]!=[status['day'],code]:raise ValueError('incomplete release')
                write(root/'main.json',json.dumps(dict(day=status['day'],contracts=codes)).encode())
            status['macroPin']=pin_macro(status,summary)
            write(root/'status.json',json.dumps(status,ensure_ascii=False).encode())
            if link.resolve()!=root:
                tmp=ROOT/('pending-'+version)
                tmp.unlink(missing_ok=True)
                tmp.symlink_to(root.name)
                os.replace(tmp,link)
            return dict(market=True,mirror=True,generation=version,macroPin=status['macroPin'],day=status['day'],offline=False)
        except (OSError,subprocess.SubprocessError,ValueError,TypeError,KeyError,IndexError):
            return dict(market=bool(old),mirror=bool(old),generation=old.get('version'),macroPin=old.get('macroPin'),day=old.get('day'),offline=True)

def serve(handler,path):
    from . import api
    match=asset_pattern.fullmatch(path)
    if not match:return handler.send_error(404)
    version,key=match.groups()
    root=ROOT/('v'+version)
    if not (root/'status.json').is_file() or root.name>(ROOT/'current').resolve().name:return handler.send_error(404)
    if not (root/(key+'.json.gz')).is_file():
        try:asset(root,key)
        except (OSError,subprocess.SubprocessError,ValueError,TypeError,KeyError,IndexError,StopIteration):return handler.send_error(503)
    return api.public(handler,path,ROOT)
