"""Bounded process cache. Cache keys separate local/private/public access."""
import copy, gzip, re, threading,time
from . import store

lock=threading.RLock()
entries={}
def version():
    files=[store.DB,store.DB.with_name(store.DB.name+'-wal')]
    stamps=[]
    for p in files:
        try:stamps.append(p.stat().st_mtime_ns)
        except FileNotFoundError:stamps.append(0)
    return '-'.join(map(str,stamps))

def snapshot(series,local,staff):
    if series and series not in store.CATALOG:return {'rows':[]}
    stamp=version()
    key=(bool(local or staff),series)
    with lock:
        item=entries.get(key)
        if not item or item[0]!=stamp or time.monotonic()-item[1]>300:
            value=store.snapshot(series,local,staff)
            if not series:value['revision']=stamp
            if len(entries)>=128:entries.pop(next(iter(entries)))
            entries[key]=(stamp,time.monotonic(),value)
        return copy.deepcopy(entries[key][2])

def scores(handler,symbol):
    if not re.fullmatch('summary|[A-Z]{1,4}',symbol):return handler.send_error(404)
    file=store.ROOT/'scores/current'/(symbol+'.gz')
    try:payload=file.read_bytes()
    except FileNotFoundError:return handler.send_error(404)
    zipped='gzip' in handler.headers.get('Accept-Encoding','')
    if not zipped:payload=gzip.decompress(payload)
    handler.send_response(200)
    handler.send_header('Content-Type','application/json')
    handler.send_header('Cache-Control','private, no-store')
    if zipped:handler.send_header('Content-Encoding','gzip')
    handler.send_header('Content-Length',str(len(payload)))
    handler.end_headers()
    handler.wfile.write(payload)
